import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { exigirEmpresa, somenteContador } from '../auth.js';
import { badRequest, notFound } from '../errors.js';
import { lerPlanoCsv, planoParaCsv } from '../plano-csv.js';

const router = Router();

const TIPOS = ['ATIVO', 'PASSIVO', 'PATRIMONIO', 'RECEITA', 'DESPESA'];

// Plano de contas da empresa (lista plana ordenada; a árvore é montada no front).
// O saldo usa fn_saldo_conta, que soma as subcontas por CTE recursiva.
router.get('/empresas/:id/contas', async (req, res) => {
  const id = exigirEmpresa(req, req.params.id);
  const { rows } = await query(
    `SELECT cc.id, cc.codigo, cc.nome, cc.tipo, cc.natureza, cc.analitica, cc.ativa,
            cc.conta_pai_id AS "contaPaiId",
            fn_saldo_conta(cc.id) AS saldo,
            EXISTS (SELECT 1 FROM item_lancamento i WHERE i.conta_contabil_id = cc.id) AS "temMovimento",
            EXISTS (SELECT 1 FROM conta_contabil f WHERE f.conta_pai_id = cc.id) AS "temSubcontas"
     FROM conta_contabil cc
     WHERE cc.cliente_id = $1
     ORDER BY string_to_array(cc.codigo, '.')::int[]`,
    [id],
  );
  res.json(rows);
});

router.post('/empresas/:id/contas', somenteContador, async (req, res) => {
  const clienteId = exigirEmpresa(req, req.params.id);
  const codigo = String(req.body?.codigo || '').trim();
  const nome = String(req.body?.nome || '').trim();
  const analitica = req.body?.analitica !== false;
  if (!/^[0-9]+(\.[0-9]+)*$/.test(codigo)) throw badRequest('Código inválido. Use o formato 1.1.01.001.');
  if (!nome) throw badRequest('Informe o nome da conta.');

  let tipo = req.body?.tipo;
  let natureza = req.body?.natureza;
  let contaPaiId = null;
  if (codigo.includes('.')) {
    const codigoPai = codigo.replace(/\.[0-9]+$/, '');
    const { rows } = await query(
      'SELECT id, tipo, natureza, analitica FROM conta_contabil WHERE cliente_id = $1 AND codigo = $2',
      [clienteId, codigoPai],
    );
    const pai = rows[0];
    if (!pai) throw badRequest(`A conta superior ${codigoPai} não existe. Crie-a primeiro.`);
    if (pai.analitica) throw badRequest(`A conta ${codigoPai} é analítica e não pode ter subcontas.`);
    contaPaiId = pai.id;
    tipo = pai.tipo; // subconta herda tipo e natureza do grupo
    natureza = pai.natureza;
  } else if (!TIPOS.includes(tipo) || !['D', 'C'].includes(natureza)) {
    throw badRequest('Conta de primeiro nível precisa de tipo e natureza.');
  }

  const conta = await withTransaction(req.usuario.id, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO conta_contabil (cliente_id, conta_pai_id, codigo, nome, tipo, natureza, analitica)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [clienteId, contaPaiId, codigo, nome, tipo, natureza, analitica],
    );
    return rows[0];
  });
  res.status(201).json(conta);
});

// Exporta o plano em CSV (também serve de modelo para importação).
router.get('/empresas/:id/contas/csv', async (req, res) => {
  const id = exigirEmpresa(req, req.params.id);
  const { rows } = await query(
    `SELECT codigo, nome, tipo, natureza, analitica, ativa FROM conta_contabil
     WHERE cliente_id = $1 ORDER BY string_to_array(codigo, '.')::int[]`,
    [id],
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="plano_de_contas_${id}.csv"`);
  res.send(planoParaCsv(rows));
});

class Simulacao extends Error {}

/**
 * Importação do plano de contas em CSV (RF07). Tudo ou nada: se alguma
 * linha tiver erro, nada é gravado. Com simular=true a importação roda
 * dentro de uma transação que é desfeita no fim — a prévia mostra
 * exatamente o que aconteceria, com as mesmas regras do banco.
 * Contas que já existem (mesmo código) só têm o nome atualizado.
 */
router.post('/empresas/:id/contas/importar', somenteContador, async (req, res) => {
  const clienteId = exigirEmpresa(req, req.params.id);
  const csv = String(req.body?.csv || '');
  if (csv.length > 2_000_000) throw badRequest('Arquivo grande demais (máximo 2 MB).');
  const simular = req.body?.simular === true;
  const { contas, erros } = lerPlanoCsv(csv);
  const resumo = { criadas: 0, atualizadas: 0, iguais: 0, total: contas.length };
  if (erros.length) return res.json({ aplicado: false, ...resumo, erros });

  try {
    await withTransaction(req.usuario.id, async (db) => {
      const { rows } = await db.query(
        'SELECT id, codigo, nome, tipo, natureza, analitica, EXISTS (SELECT 1 FROM item_lancamento i WHERE i.conta_contabil_id = cc.id) AS mov FROM conta_contabil cc WHERE cliente_id = $1',
        [clienteId],
      );
      const existentes = new Map(rows.map((r) => [r.codigo, r]));
      for (const c of contas) {
        const atual = existentes.get(c.codigo);
        if (atual) {
          if (atual.nome !== c.nome) {
            await db.query('UPDATE conta_contabil SET nome = $2 WHERE id = $1', [atual.id, c.nome]);
            resumo.atualizadas++;
          } else resumo.iguais++;
          continue;
        }
        let { tipo, natureza } = c;
        let paiId = null;
        if (c.codigo.includes('.')) {
          const codPai = c.codigo.replace(/\.[0-9]+$/, '');
          const pai = existentes.get(codPai);
          if (!pai) { erros.push(`Linha ${c.linha}: a conta superior ${codPai} não existe (inclua-a no arquivo).`); continue; }
          if (pai.analitica) {
            if (pai.mov) { erros.push(`Linha ${c.linha}: a conta ${codPai} é analítica e tem lançamentos; não pode receber subcontas.`); continue; }
            await db.query('UPDATE conta_contabil SET analitica = FALSE WHERE id = $1', [pai.id]);
            pai.analitica = false;
          }
          paiId = pai.id;
          tipo = pai.tipo;
          natureza = pai.natureza;
        } else if (!tipo || !natureza) {
          erros.push(`Linha ${c.linha}: a conta de primeiro nível ${c.codigo} precisa de tipo e natureza.`);
          continue;
        }
        const r = await db.query(
          `INSERT INTO conta_contabil (cliente_id, conta_pai_id, codigo, nome, tipo, natureza, analitica, ativa)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [clienteId, paiId, c.codigo, c.nome, tipo, natureza, c.analitica, c.ativa],
        );
        existentes.set(c.codigo, { id: r.rows[0].id, codigo: c.codigo, nome: c.nome, tipo, natureza, analitica: c.analitica, mov: false });
        resumo.criadas++;
      }
      if (erros.length || simular) throw new Simulacao();
    });
  } catch (err) {
    if (!(err instanceof Simulacao)) throw err;
    return res.json({ aplicado: false, simulado: simular, ...resumo, erros });
  }
  res.json({ aplicado: true, ...resumo, erros: [] });
});

async function contaDoUsuario(req) {
  const { rows } = await query('SELECT id, cliente_id FROM conta_contabil WHERE id = $1', [req.params.id]);
  if (!rows[0]) throw notFound('Conta não encontrada.');
  exigirEmpresa(req, rows[0].cliente_id);
  return rows[0];
}

// Edita nome e situação. O código não muda: ele identifica a conta nos
// relatórios e na exportação.
router.put('/contas/:id', somenteContador, async (req, res) => {
  const conta = await contaDoUsuario(req);
  const nome = String(req.body?.nome || '').trim();
  if (!nome) throw badRequest('Informe o nome da conta.');
  const ativa = req.body?.ativa !== false;
  await withTransaction(req.usuario.id, (db) =>
    db.query('UPDATE conta_contabil SET nome = $2, ativa = $3 WHERE id = $1', [conta.id, nome, ativa]),
  );
  res.json({ id: conta.id, nome, ativa });
});

// Exclusão: o ON DELETE RESTRICT do banco impede apagar conta com
// lançamentos ou subcontas; o erro volta como mensagem amigável.
router.delete('/contas/:id', somenteContador, async (req, res) => {
  const conta = await contaDoUsuario(req);
  await withTransaction(req.usuario.id, (db) => db.query('DELETE FROM conta_contabil WHERE id = $1', [conta.id]));
  res.status(204).end();
});

export default router;
