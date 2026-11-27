import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query, withTransaction } from '../db.js';
import { somenteAdmin } from '../auth.js';
import { badRequest, forbidden, notFound } from '../errors.js';

/**
 * Área do administrador (RF03, RNF03): contas de contadores e de outros
 * administradores, carteira de empresas de cada contador e situação de
 * todos os acessos do escritório. O administrador não lança nem aprova:
 * isso continua sendo do contador responsável (RN01).
 */
const router = Router();
router.use('/admin', somenteAdmin);

export const SENHA_MIN = 6;
export const hashSenha = (senha) => bcrypt.hash(senha, 10);

export function validarSenha(senha) {
  const s = String(senha || '');
  if (s.length < SENHA_MIN) throw badRequest(`A senha precisa ter ao menos ${SENHA_MIN} caracteres.`);
  return s;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export function validarPessoa(body, { exigirEmail = true } = {}) {
  const nome = String(body?.nome || '').trim();
  const email = String(body?.email || '').trim().toLowerCase();
  if (nome.length < 3) throw badRequest('Informe o nome completo.');
  if (exigirEmail && !EMAIL.test(email)) throw badRequest('Informe um e-mail válido.');
  return { nome, email };
}

const SELECT_USUARIO = `
  SELECT u.id, u.nome, u.email, u.perfil, u.crc, u.ativo, u.criado_em AS "criadoEm",
         u.senha_hash NOT LIKE '$2%' AS servico,
         COALESCE((SELECT json_agg(json_build_object('id', c.id, 'nome', COALESCE(c.nome_fantasia, c.razao_social),
                                    'papel', uc.papel, 'status', c.status)
                                    ORDER BY COALESCE(c.nome_fantasia, c.razao_social))
                   FROM usuario_cliente uc JOIN cliente c ON c.id = uc.cliente_id
                   WHERE uc.usuario_id = u.id), '[]') AS empresas
  FROM usuario u`;

async function usuarioDoEscritorio(req, id) {
  const { rows } = await query(`${SELECT_USUARIO} WHERE u.id = $1 AND u.escritorio_id = $2`, [Number(id), req.usuario.escritorioId]);
  if (!rows[0]) throw notFound('Usuário não encontrado.');
  if (rows[0].servico) throw forbidden('Conta de serviço do sistema: não pode ser alterada.');
  return rows[0];
}

/** Troca a carteira (papel RESPONSAVEL) do contador pela lista informada. */
async function definirCarteira(db, req, usuarioId, empresas) {
  const ids = [...new Set((Array.isArray(empresas) ? empresas : []).map(Number).filter(Number.isInteger))];
  if (ids.length) {
    const { rows } = await db.query('SELECT id FROM cliente WHERE id = ANY($1) AND escritorio_id = $2', [ids, req.usuario.escritorioId]);
    if (rows.length !== ids.length) throw badRequest('Há empresas que não pertencem ao escritório.');
  }
  await db.query("DELETE FROM usuario_cliente WHERE usuario_id = $1 AND papel = 'RESPONSAVEL' AND NOT (cliente_id = ANY($2))", [usuarioId, ids]);
  await db.query(
    `INSERT INTO usuario_cliente (usuario_id, cliente_id, papel)
     SELECT $1, unnest($2::bigint[]), 'RESPONSAVEL'
     ON CONFLICT (usuario_id, cliente_id) DO NOTHING`,
    [usuarioId, ids],
  );
}

router.get('/admin/resumo', async (req, res) => {
  const { rows } = await query(
    `SELECT
       (SELECT count(*) FROM usuario WHERE escritorio_id = $1 AND perfil = 'CONTADOR' AND ativo)::int AS "contadoresAtivos",
       (SELECT count(*) FROM usuario WHERE escritorio_id = $1 AND perfil = 'CLIENTE' AND ativo)::int AS "acessosClientesAtivos",
       (SELECT count(*) FROM usuario WHERE escritorio_id = $1 AND NOT ativo)::int AS "usuariosInativos",
       (SELECT count(*) FROM cliente WHERE escritorio_id = $1 AND status = 'ATIVO')::int AS "empresasAtivas",
       (SELECT count(*) FROM cliente c WHERE c.escritorio_id = $1 AND c.status = 'ATIVO'
          AND NOT EXISTS (SELECT 1 FROM usuario_cliente uc JOIN usuario u ON u.id = uc.usuario_id
                          WHERE uc.cliente_id = c.id AND uc.papel = 'RESPONSAVEL' AND u.ativo))::int AS "empresasSemResponsavel",
       (SELECT count(*) FROM documento d JOIN cliente c ON c.id = d.cliente_id
          WHERE c.escritorio_id = $1 AND d.data_upload >= date_trunc('month', now()))::int AS "documentosNoMes",
       (SELECT count(*) FROM lancamento l JOIN cliente c ON c.id = l.cliente_id
          WHERE c.escritorio_id = $1 AND l.status IN ('PENDENTE','CORRIGIDO'))::int AS "lancamentosPendentes"`,
    [req.usuario.escritorioId],
  );
  res.json(rows[0]);
});

router.get('/admin/usuarios', async (req, res) => {
  const { rows } = await query(
    `${SELECT_USUARIO} WHERE u.escritorio_id = $1
     ORDER BY CASE u.perfil WHEN 'ADMIN' THEN 0 WHEN 'CONTADOR' THEN 1 ELSE 2 END, u.nome`,
    [req.usuario.escritorioId],
  );
  res.json(rows);
});

router.get('/admin/empresas', async (req, res) => {
  const { rows } = await query(
    `SELECT c.id, COALESCE(c.nome_fantasia, c.razao_social) AS nome, c.razao_social AS "razaoSocial", c.cnpj, c.status,
            COALESCE((SELECT json_agg(json_build_object('id', u.id, 'nome', u.nome) ORDER BY u.nome)
                      FROM usuario_cliente uc JOIN usuario u ON u.id = uc.usuario_id
                      WHERE uc.cliente_id = c.id AND uc.papel = 'RESPONSAVEL' AND u.ativo), '[]') AS responsaveis
     FROM cliente c WHERE c.escritorio_id = $1
     ORDER BY COALESCE(c.nome_fantasia, c.razao_social)`,
    [req.usuario.escritorioId],
  );
  res.json(rows);
});

// Cadastro de contador ou administrador. Clientes são cadastrados pelo
// contador, junto com a empresa (RF05).
router.post('/admin/usuarios', async (req, res) => {
  const { nome, email } = validarPessoa(req.body);
  const perfil = req.body?.perfil;
  if (!['CONTADOR', 'ADMIN'].includes(perfil)) throw badRequest('Perfil inválido: escolha Contador ou Administrador.');
  const crc = String(req.body?.crc || '').trim() || null;
  if (perfil === 'CONTADOR' && !crc) throw badRequest('Informe o registro no CRC do contador.');
  const senha = validarSenha(req.body?.senha);
  const hash = await hashSenha(senha);

  const id = await withTransaction(req.usuario.id, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO usuario (escritorio_id, nome, email, senha_hash, perfil, crc)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.usuario.escritorioId, nome, email, hash, perfil, perfil === 'CONTADOR' ? crc : null],
    );
    if (perfil === 'CONTADOR') await definirCarteira(db, req, rows[0].id, req.body?.empresas);
    return rows[0].id;
  });
  res.status(201).json(await usuarioDoEscritorio(req, id));
});

router.put('/admin/usuarios/:id', async (req, res) => {
  const atual = await usuarioDoEscritorio(req, req.params.id);
  const { nome, email } = validarPessoa(req.body);
  const crc = String(req.body?.crc || '').trim() || null;
  if (atual.perfil === 'CONTADOR' && !crc) throw badRequest('Informe o registro no CRC do contador.');
  await withTransaction(req.usuario.id, async (db) => {
    await db.query('UPDATE usuario SET nome = $2, email = $3, crc = $4 WHERE id = $1', [
      atual.id, nome, email, atual.perfil === 'CONTADOR' ? crc : null,
    ]);
    if (atual.perfil === 'CONTADOR' && req.body?.empresas !== undefined) {
      await definirCarteira(db, req, atual.id, req.body.empresas);
    }
  });
  res.json(await usuarioDoEscritorio(req, atual.id));
});

router.patch('/admin/usuarios/:id/status', async (req, res) => {
  const atual = await usuarioDoEscritorio(req, req.params.id);
  const ativo = req.body?.ativo;
  if (typeof ativo !== 'boolean') throw badRequest('Informe se o usuário fica ativo ou não.');
  if (atual.id === req.usuario.id && !ativo) throw badRequest('Você não pode desativar o seu próprio acesso.');
  await withTransaction(req.usuario.id, (db) => db.query('UPDATE usuario SET ativo = $2 WHERE id = $1', [atual.id, ativo]));
  res.json({ id: atual.id, ativo });
});

router.post('/admin/usuarios/:id/senha', async (req, res) => {
  const atual = await usuarioDoEscritorio(req, req.params.id);
  const hash = await hashSenha(validarSenha(req.body?.senha));
  await withTransaction(req.usuario.id, (db) => db.query('UPDATE usuario SET senha_hash = $2 WHERE id = $1', [atual.id, hash]));
  res.json({ id: atual.id, senhaRedefinida: true });
});

export default router;
