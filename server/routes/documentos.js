import { Router } from 'express';
import multer from 'multer';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { query, withTransaction } from '../db.js';
import { exigirEmpresa, idsEmpresas, somenteContador } from '../auth.js';
import { badRequest, notFound } from '../errors.js';
import { lerArquivo, marcarDisponiveis, salvarArquivo } from '../storage.js';
import { classificarDocumento } from '../processamento/classificador.js';
import { TIPOS_PROCESSADOS, enfileirar, reprocessar } from '../processamento/fila.js';

const router = Router();

const MAX_BYTES = 10 * 1024 * 1024; // RF09
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 20 } });

const IMAGEM_PDF = ['pdf', 'jpg', 'jpeg', 'png'];
export const TIPOS_DOCUMENTO = {
  NOTA_FISCAL: IMAGEM_PDF,
  COMPROVANTE: IMAGEM_PDF,
  EXTRATO: IMAGEM_PDF,
  XML_NFE: ['xml'],
  JSON_CONTABIL: ['json'],
  CONTRATO: IMAGEM_PDF,
  OUTRO: [...IMAGEM_PDF, 'xml', 'json'],
};

/** Chave de acesso de 44 dígitos de um XML de NF-e, se houver. */
export function extrairChaveNFe(buffer) {
  const xml = buffer.toString('utf8');
  const m = xml.match(/<chNFe>\s*(\d{44})\s*<\/chNFe>/) || xml.match(/Id\s*=\s*"NFe(\d{44})"/);
  return m ? m[1] : null;
}

const SELECT_DOCUMENTO = `
  SELECT d.id, d.cliente_id AS "empresaId", COALESCE(c.nome_fantasia, c.razao_social) AS empresa,
         d.nome_arquivo AS "nomeArquivo", d.tipo_documento AS tipo, d.formato, d.tamanho_bytes AS tamanho,
         d.tipo_processamento AS processamento, d.status, d.motivo_rejeicao AS "motivoRejeicao",
         d.chave_acesso_nfe AS "chaveNFe", d.data_upload AS "dataUpload", d.caminho_arquivo AS caminho,
         u.nome AS "enviadoPor",
         a.nivel_confianca AS confianca, fn_classificar_confianca(a.nivel_confianca) AS "faixaConfianca",
         a.status AS "statusAnalise", a.dados_extraidos->>'erro' AS "motivoFalha",
         COALESCE(a.dados_extraidos->'avisos', '[]'::jsonb) AS avisos, a.dados_extraidos AS dados, a.motor,
         (SELECT count(*) FROM lancamento l WHERE l.documento_id = d.id)::int AS sugestoes,
         EXISTS (SELECT 1 FROM lancamento l WHERE l.documento_id = d.id AND l.status = 'APROVADO') AS lancado,
         (SELECT max(l.aprovado_em) FROM lancamento l WHERE l.documento_id = d.id) AS "dataLancamento"
  FROM documento d
  JOIN cliente c ON c.id = d.cliente_id
  JOIN usuario u ON u.id = d.enviado_por
  LEFT JOIN analise_documento a ON a.documento_id = d.id`;

/**
 * Empresas consultadas: uma (empresa=ID) ou, para o contador, a carteira
 * inteira (empresa=todas) — usado pela fila de revisão (RF20).
 */
export function empresasDaConsulta(req) {
  if (req.query.empresa === 'todas' && req.usuario.perfil === 'CONTADOR') return idsEmpresas(req);
  return [exigirEmpresa(req, req.query.empresa)];
}

/** Filtros de período (AAAA-MM-DD) sobre a coluna informada. */
export function filtroPeriodo(req, coluna, params) {
  let sql = '';
  for (const [campo, op] of [['inicio', '>='], ['fim', '<=']]) {
    const v = req.query[campo];
    if (!v) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw badRequest('Período inválido.');
    params.push(v);
    sql += ` AND ${coluna}::date ${op} $${params.length}`;
  }
  return sql;
}

router.get('/documentos', async (req, res) => {
  const params = [empresasDaConsulta(req)];
  let filtro = '';
  if (req.query.status && req.query.status !== 'all') {
    params.push(String(req.query.status).split(','));
    filtro += ` AND d.status = ANY($${params.length})`;
  }
  if (req.query.q) {
    params.push(`%${String(req.query.q).toLowerCase()}%`);
    filtro += ` AND (lower(d.nome_arquivo) LIKE $${params.length} OR lower(d.tipo_documento) LIKE $${params.length})`;
  }
  filtro += filtroPeriodo(req, 'd.data_upload', params);
  const { rows } = await query(
    `${SELECT_DOCUMENTO} WHERE d.cliente_id = ANY($1) ${filtro} ORDER BY d.data_upload DESC, d.id DESC LIMIT 1000`,
    params,
  );
  res.json(await marcarDisponiveis(rows));
});

// Status atual de alguns documentos (a tela consulta enquanto há
// documentos em processamento — RF11/RF19).
router.get('/documentos/status', async (req, res) => {
  const ids = String(req.query.ids || '').split(',').map(Number).filter(Number.isInteger).slice(0, 100);
  if (!ids.length) return res.json([]);
  const { rows } = await query(
    `SELECT d.id, d.status, d.cliente_id AS "empresaId", a.dados_extraidos->>'erro' AS "motivoFalha",
            (SELECT count(*) FROM lancamento l WHERE l.documento_id = d.id)::int AS sugestoes
     FROM documento d LEFT JOIN analise_documento a ON a.documento_id = d.id
     WHERE d.id = ANY($1) AND d.cliente_id = ANY($2)`,
    [ids, idsEmpresas(req)],
  );
  res.json(rows);
});

// Upload (RF08–RF10, RF12, RF16, RN04). Cada arquivo é gravado na sua
// própria transação: um duplicado não impede os outros de entrarem.
// XML de NF-e e JSON contábil vão para a fila de processamento (RF19).
router.post('/empresas/:id/documentos', upload.array('arquivos', 20), async (req, res) => {
  const clienteId = exigirEmpresa(req, req.params.id);
  const tipoEscolhido = req.body?.tipo || 'AUTO';
  const automatico = tipoEscolhido === 'AUTO';
  if (!automatico && !TIPOS_DOCUMENTO[tipoEscolhido]) throw badRequest('Tipo de documento inválido.');
  if (!req.files?.length) throw badRequest('Adicione pelo menos um arquivo.');
  const empresa = req.usuario.empresas.find((e) => e.id === clienteId);
  if (empresa?.status === 'INATIVO') throw badRequest('Empresa inativa não recebe documentos.');

  const resultados = [];
  const paraProcessar = [];
  for (const f of req.files) {
    // multer entrega o nome em latin1; converte para UTF-8 (acentos)
    const nome = Buffer.from(f.originalname, 'latin1').toString('utf8');
    const ext = path.extname(nome).slice(1).toLowerCase();
    const tipo = automatico && TIPOS_DOCUMENTO.OUTRO.includes(ext) ? classificarDocumento(nome, ext, f.buffer) : tipoEscolhido;
    const aceitos = automatico ? TIPOS_DOCUMENTO.OUTRO : TIPOS_DOCUMENTO[tipo];
    if (!aceitos.includes(ext)) {
      resultados.push({ nomeArquivo: nome, ok: false, erro: `Formato .${ext || '?'} não aceito${automatico ? '' : ' para este tipo'}.` });
      continue;
    }
    const hash = createHash('sha256').update(f.buffer).digest('hex');
    const chave = ext === 'xml' ? extrairChaveNFe(f.buffer) : null;
    const caminho = `clientes/${clienteId}/${hash}.${ext}`;
    const processar = TIPOS_PROCESSADOS.includes(tipo);
    // XML/JSON que não são NF-e nem lançamentos (tipo "Outro") só ficam guardados.
    const status = processar ? 'PENDENTE' : ext === 'xml' || ext === 'json' ? 'IMPORTADO' : 'PENDENTE';
    try {
      const doc = await withTransaction(req.usuario.id, async (db) => {
        const { rows } = await db.query(
          `INSERT INTO documento (cliente_id, enviado_por, nome_arquivo, tipo_documento, formato, tamanho_bytes,
                                  hash_sha256, chave_acesso_nfe, caminho_arquivo, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, status, tipo_documento AS tipo, tipo_processamento AS processamento`,
          [clienteId, req.usuario.id, nome, tipo, ext.toUpperCase(), f.size, hash, chave, caminho, status],
        );
        // Mesma transação: se gravar o arquivo falhar, o registro é desfeito (RNF13).
        await salvarArquivo(db, { documentoId: rows[0].id, caminho, buffer: f.buffer });
        return rows[0];
      });
      if (processar) paraProcessar.push(doc.id);
      resultados.push({ nomeArquivo: nome, ok: true, ...doc, tamanho: f.size, chaveNFe: chave, tipoDetectado: automatico ? tipo : null, emFila: processar });
    } catch (err) {
      const msg = {
        uq_documento_hash: 'Este arquivo já foi enviado para esta empresa.',
        uq_documento_chave: 'Esta NF-e já foi enviada para esta empresa.',
        ck_documento_tamanho: 'Arquivo vazio.',
        ck_arquivo_tamanho: 'Arquivo vazio.',
      }[err.constraint];
      if (!msg) throw err;
      resultados.push({ nomeArquivo: nome, ok: false, erro: msg });
    }
  }
  paraProcessar.forEach(enfileirar); // depois do commit: a fila enxerga os registros
  res.status(201).json(resultados);
});

router.get('/documentos/:id/arquivo', async (req, res) => {
  const { rows } = await query(
    'SELECT id, cliente_id, nome_arquivo, formato, caminho_arquivo FROM documento WHERE id = $1',
    [req.params.id],
  );
  const d = rows[0];
  if (!d) throw notFound('Documento não encontrado.');
  exigirEmpresa(req, d.cliente_id);
  const conteudo = await lerArquivo(d.id, d.caminho_arquivo);
  if (!conteudo) {
    throw notFound('O arquivo não está disponível no servidor (documento de demonstração ou enviado antes do armazenamento no banco).');
  }
  const tipos = { PDF: 'application/pdf', JPG: 'image/jpeg', JPEG: 'image/jpeg', PNG: 'image/png', XML: 'application/xml', JSON: 'application/json' };
  res.setHeader('Content-Type', tipos[d.formato] || 'application/octet-stream');
  const disposicao = req.query.download ? 'attachment' : 'inline';
  res.setHeader('Content-Disposition', `${disposicao}; filename*=UTF-8''${encodeURIComponent(d.nome_arquivo)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(conteudo);
});

// Nova tentativa de processamento (fluxo 8a / RF18).
router.post('/documentos/:id/reprocessar', somenteContador, async (req, res) => {
  const { rows } = await query('SELECT cliente_id FROM documento WHERE id = $1', [req.params.id]);
  if (!rows[0]) throw notFound('Documento não encontrado.');
  exigirEmpresa(req, rows[0].cliente_id);
  const r = await reprocessar(Number(req.params.id), req.usuario.id);
  if (r.erro) throw badRequest(r.erro);
  res.status(202).json({ id: Number(req.params.id), status: 'PENDENTE' });
});

// Rejeição com justificativa (RF24): usa a procedure do banco, que
// reprova os lançamentos sugeridos e registra a revisão.
router.post('/documentos/:id/rejeitar', somenteContador, async (req, res) => {
  const { rows } = await query('SELECT cliente_id FROM documento WHERE id = $1', [req.params.id]);
  if (!rows[0]) throw notFound('Documento não encontrado.');
  exigirEmpresa(req, rows[0].cliente_id);
  const motivo = String(req.body?.motivo || '').trim();
  const r = await withTransaction(req.usuario.id, (db) =>
    db.query('CALL sp_reprovar_documento($1, $2, $3, NULL)', [Number(req.params.id), req.usuario.id, motivo]),
  );
  res.json({ lancamentosReprovados: r.rows[0].p_qtd_reprovados });
});

export default router;
