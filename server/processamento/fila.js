import { query, withTransaction } from '../db.js';
import { lerArquivo } from '../storage.js';
import { carregarPlano } from './contas.js';
import { ErroLeitura, lerNFe, sugerirLancamentoNFe } from './nfe.js';
import { lerJsonContabil } from './json.js';

/**
 * Processamento em segundo plano (RF19): o upload só grava o arquivo e
 * responde; a leitura do XML/JSON e a geração das sugestões acontecem
 * aqui, uma de cada vez, enquanto o usuário continua navegando. A tela
 * acompanha o status (PENDENTE → PROCESSANDO → IMPORTADO ou FALHA).
 *
 * A fila fica em memória. Se o servidor reiniciar no meio, os documentos
 * que ficaram PENDENTE/PROCESSANDO são retomados na inicialização
 * (retomarPendentes). Documentos PDF/imagem esperam o módulo de OCR + IA.
 */
export const TIPOS_PROCESSADOS = ['XML_NFE', 'JSON_CONTABIL'];

const fila = [];
let rodando = null;

export function enfileirar(documentoId) {
  if (!fila.includes(documentoId)) fila.push(documentoId);
  if (!rodando) rodando = new Promise((resolve) => setImmediate(() => rodar().finally(resolve)));
}

/** Resolve quando a fila esvaziar (usado nos testes e no desligamento). */
export async function aguardarFila() {
  while (rodando) await rodando;
}

async function rodar() {
  try {
    while (fila.length) {
      const id = fila.shift();
      try {
        await processarDocumento(id);
      } catch (err) {
        console.error(`[fila] documento ${id}:`, err);
      }
    }
  } finally {
    rodando = null;
  }
}

export async function retomarPendentes() {
  const { rows } = await query(
    `SELECT d.id FROM documento d
     WHERE d.tipo_documento = ANY($1) AND d.status IN ('PENDENTE', 'PROCESSANDO')
       AND NOT EXISTS (SELECT 1 FROM analise_documento a WHERE a.documento_id = d.id)
     ORDER BY d.data_upload, d.id`,
    [TIPOS_PROCESSADOS],
  );
  rows.forEach((r) => enfileirar(r.id));
  return rows.length;
}

const MOTOR = { XML_NFE: 'XML_PARSER', JSON_CONTABIL: 'JSON_IMPORT' };

async function registrarFalha(doc, mensagem, dadosParciais = {}) {
  await withTransaction(doc.enviado_por, async (db) => {
    await db.query(
      `INSERT INTO analise_documento (documento_id, motor, nivel_confianca, dados_extraidos, status)
       VALUES ($1, $2, NULL, $3, 'FALHA')
       ON CONFLICT (documento_id) DO UPDATE
         SET motor = EXCLUDED.motor, nivel_confianca = NULL, dados_extraidos = EXCLUDED.dados_extraidos,
             status = 'FALHA', data_analise = now()`,
      [doc.id, MOTOR[doc.tipo_documento], JSON.stringify({ ...dadosParciais, erro: mensagem })],
    );
    await db.query("UPDATE documento SET status = 'FALHA' WHERE id = $1", [doc.id]);
  });
}

/** Mensagem curta para erros vindos das procedures/constraints. */
function mensagemDoBanco(err) {
  return String(err.message || err).replace(/^Lançamento rejeitado: |^Referência inválida: /, '');
}

export async function processarDocumento(documentoId) {
  // 1) Marca como PROCESSANDO numa transação curta (a tela já vê o status).
  //    O UPDATE condicional impede que dois processos peguem o mesmo documento.
  const { rows } = await query(
    `UPDATE documento d SET status = 'PROCESSANDO'
     FROM cliente c
     WHERE d.id = $1 AND c.id = d.cliente_id AND d.tipo_documento = ANY($2)
       AND d.status IN ('PENDENTE', 'PROCESSANDO')
     RETURNING d.id, d.cliente_id, d.enviado_por, d.tipo_documento, d.caminho_arquivo, c.cnpj, c.status AS cliente_status`,
    [documentoId, TIPOS_PROCESSADOS],
  );
  const doc = rows[0];
  if (!doc) return { ignorado: true };

  // 2) Lê e interpreta o arquivo.
  let resultado;
  try {
    const buffer = await lerArquivo(doc.id, doc.caminho_arquivo);
    if (!buffer) throw new ErroLeitura('O arquivo não está disponível no servidor. Envie de novo.');
    if (doc.cliente_status !== 'ATIVO') throw new ErroLeitura('A empresa está inativa e não aceita lançamentos.');
    if (doc.tipo_documento === 'XML_NFE') {
      const nota = lerNFe(buffer);
      const plano = await carregarPlano({ query }, doc.cliente_id);
      resultado = sugerirLancamentoNFe(nota, { cnpjEmpresa: doc.cnpj, plano });
    } else {
      resultado = lerJsonContabil(buffer);
      resultado.confianca = null; // importação direta: não há o que "adivinhar"
    }
  } catch (err) {
    if (!(err instanceof ErroLeitura)) throw err;
    await registrarFalha(doc, err.message);
    return { status: 'FALHA', erro: err.message };
  }

  // 3) Grava análise + sugestões numa transação: tudo ou nada.
  try {
    await withTransaction(doc.enviado_por, async (db) => {
      await db.query(
        `INSERT INTO analise_documento (documento_id, motor, nivel_confianca, dados_extraidos, status)
         VALUES ($1, $2, $3, $4, 'CONCLUIDA')`,
        [doc.id, MOTOR[doc.tipo_documento], resultado.confianca, JSON.stringify(resultado.dados)],
      );
      for (const l of resultado.lancamentos) {
        await db.query("CALL sp_registrar_lancamento($1, $2, $3, $4, $5, $6, 'IMPORTACAO', NULL, NULL)", [
          doc.cliente_id, doc.enviado_por, l.data, l.descricao, JSON.stringify(l.itens), doc.id,
        ]);
      }
      await db.query("UPDATE documento SET status = 'IMPORTADO' WHERE id = $1", [doc.id]);
    });
    return { status: 'IMPORTADO', lancamentos: resultado.lancamentos.length };
  } catch (err) {
    // Conta inexistente no plano, usuário desativado etc.: vira falha
    // com a mensagem do banco, e o documento pode ser reprocessado.
    if (!err.code) throw err;
    const msg = mensagemDoBanco(err);
    await registrarFalha(doc, msg, resultado.dados);
    return { status: 'FALHA', erro: msg };
  }
}

/** Nova tentativa (fluxo 8a do caso de uso) para documento com falha. */
export async function reprocessar(documentoId, usuarioId) {
  const r = await withTransaction(usuarioId, async (db) => {
    const { rows } = await db.query(
      `SELECT d.id, d.status, d.tipo_documento,
              EXISTS (SELECT 1 FROM lancamento l WHERE l.documento_id = d.id) AS tem_lancamento
       FROM documento d WHERE d.id = $1 FOR UPDATE`,
      [documentoId],
    );
    const d = rows[0];
    if (!TIPOS_PROCESSADOS.includes(d.tipo_documento)) return { erro: 'Só XML de NF-e e JSON contábil são processados automaticamente nesta versão.' };
    const semSugestao = d.status === 'IMPORTADO' && !d.tem_lancamento;
    if (d.status !== 'FALHA' && !semSugestao) return { erro: 'Só documentos com falha (ou importados sem sugestão) podem ser processados de novo.' };
    await db.query('DELETE FROM analise_documento WHERE documento_id = $1', [d.id]);
    await db.query("UPDATE documento SET status = 'PENDENTE' WHERE id = $1", [d.id]);
    return { ok: true };
  });
  if (r.ok) enfileirar(documentoId);
  return r;
}
