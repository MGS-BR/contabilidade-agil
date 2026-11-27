import { Router } from 'express';
import { query } from '../db.js';
import { idsEmpresas } from '../auth.js';
import { badRequest, forbidden } from '../errors.js';

/**
 * Consulta da trilha de auditoria (RF28, RF29, RNF15), lida da view
 * vw_auditoria. Contador vê os eventos das empresas da sua carteira;
 * administrador vê tudo do escritório (inclusive usuários). Cliente não
 * tem acesso.
 */
const router = Router();

router.use('/auditoria', (req, _res, next) => {
  if (!['CONTADOR', 'ADMIN'].includes(req.usuario.perfil)) return next(forbidden('Auditoria disponível para contadores e administradores.'));
  next();
});

const CAMPOS = `
  v.id, v.tabela, v.registro_id AS "registroId", v.operacao, v.ocorrido_em AS "ocorridoEm",
  v.usuario_nome AS usuario, v.usuario_perfil AS perfil, v.cliente_id AS "empresaId",
  COALESCE(c.nome_fantasia, c.razao_social) AS empresa, v.campos_alterados AS "camposAlterados",
  v.dados_anteriores AS antes, v.dados_novos AS depois`;

/** Condição de escopo do usuário logado sobre vw_auditoria (alias v). */
function escopo(req, params) {
  if (req.usuario.perfil === 'ADMIN') {
    params.push(req.usuario.escritorioId);
    return `v.escritorio_id = $${params.length}`;
  }
  params.push(idsEmpresas(req));
  return `v.cliente_id = ANY($${params.length})`;
}

// Histórico completo de um documento ou de um lançamento, incluindo os
// registros ligados a ele (lançamentos do documento e suas partidas).
router.get('/auditoria/historico', async (req, res) => {
  const tabela = req.query.tabela;
  const id = Number(req.query.registro);
  if (!['documento', 'lancamento'].includes(tabela) || !Number.isInteger(id)) throw badRequest('Informe tabela (documento ou lancamento) e registro.');

  const params = [id, tabela];
  // Lançamentos ligados (inclusive já excluídos: vêm do próprio log).
  const lancamentos = tabela === 'lancamento'
    ? 'SELECT $1::bigint'
    : `SELECT DISTINCT x.registro_id FROM log_auditoria x
        WHERE x.tabela = 'lancamento'
          AND (COALESCE(x.dados_novos, x.dados_anteriores)->>'documento_id')::bigint = $1`;
  const cond = escopo(req, params);
  const { rows } = await query(
    `WITH lancs AS (${lancamentos})
     SELECT ${CAMPOS}
     FROM vw_auditoria v LEFT JOIN cliente c ON c.id = v.cliente_id
     WHERE ${cond}
       AND ( (v.tabela = $2::text AND v.registro_id = $1)
          OR (v.tabela = 'lancamento' AND v.registro_id IN (SELECT * FROM lancs))
          OR (v.tabela = 'item_lancamento'
              AND (COALESCE(v.dados_novos, v.dados_anteriores)->>'lancamento_id')::bigint IN (SELECT * FROM lancs)) )
     ORDER BY v.ocorrido_em, v.id`,
    params,
  );
  res.json(rows);
});

// Pesquisa geral na trilha, com filtros.
router.get('/auditoria', async (req, res) => {
  const params = [];
  let filtro = escopo(req, params);
  if (req.query.empresa) {
    params.push(Number(req.query.empresa));
    filtro += ` AND v.cliente_id = $${params.length}`;
  }
  if (req.query.tabela && req.query.tabela !== 'all') {
    params.push(String(req.query.tabela));
    filtro += ` AND v.tabela = $${params.length}`;
  }
  if (req.query.operacao && req.query.operacao !== 'all') {
    params.push(String(req.query.operacao));
    filtro += ` AND v.operacao = $${params.length}`;
  }
  for (const [campo, op] of [['inicio', '>='], ['fim', '<']]) {
    const v = req.query[campo];
    if (!v) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw badRequest('Período inválido.');
    params.push(v);
    filtro += campo === 'fim'
      ? ` AND v.ocorrido_em < ($${params.length}::date + 1)`
      : ` AND v.ocorrido_em >= $${params.length}::date`;
  }
  const limite = Math.min(Math.max(Number(req.query.limite) || 100, 1), 500);
  params.push(limite);
  const { rows } = await query(
    `SELECT ${CAMPOS}
     FROM vw_auditoria v LEFT JOIN cliente c ON c.id = v.cliente_id
     WHERE ${filtro}
     ORDER BY v.ocorrido_em DESC, v.id DESC
     LIMIT $${params.length}`,
    params,
  );
  res.json(rows);
});

export default router;
