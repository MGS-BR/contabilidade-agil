import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { exigirEmpresa, idsEmpresas, somenteContador } from '../auth.js';
import { badRequest, notFound } from '../errors.js';
import { PLANO_PADRAO } from '../plano-padrao.js';
import { hashSenha, validarPessoa, validarSenha } from './admin.js';

const router = Router();

const REGIMES = ['SIMPLES_NACIONAL', 'LUCRO_PRESUMIDO', 'LUCRO_REAL', 'MEI'];
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const texto = (v) => {
  const t = String(v ?? '').trim();
  return t === '' ? null : t;
};

function normalizarEmpresa(body) {
  const e = {
    razaoSocial: texto(body.razaoSocial),
    nomeFantasia: texto(body.nomeFantasia),
    cnpj: digitos(body.cnpj),
    inscricaoEstadual: texto(body.inscricaoEstadual),
    inscricaoMunicipal: texto(body.inscricaoMunicipal),
    regimeTributario: texto(body.regimeTributario),
    cnae: digitos(body.cnae) || null,
    email: texto(body.email)?.toLowerCase() ?? null,
    telefone: texto(body.telefone),
    responsavel: texto(body.responsavel),
    logradouro: texto(body.logradouro),
    numero: texto(body.numero),
    complemento: texto(body.complemento),
    bairro: texto(body.bairro),
    cidade: texto(body.cidade),
    uf: texto(body.uf)?.toUpperCase() ?? null,
    cep: digitos(body.cep) || null,
  };
  if (e.inscricaoEstadual && /^isent/i.test(e.inscricaoEstadual)) e.inscricaoEstadual = null;
  const faltando = [];
  if (!e.razaoSocial) faltando.push('Razão social');
  if (!e.cnpj) faltando.push('CNPJ');
  if (!e.email) faltando.push('E-mail');
  if (!e.uf) faltando.push('UF');
  if (faltando.length) throw badRequest(`Preencha: ${faltando.join(', ')}.`);
  if (e.cnpj.length !== 14) throw badRequest('CNPJ deve ter 14 dígitos.');
  if (!REGIMES.includes(e.regimeTributario)) throw badRequest('Selecione o regime tributário.');
  return e;
}

const SELECT_EMPRESA = `
  SELECT c.id, c.razao_social AS "razaoSocial", c.nome_fantasia AS "nomeFantasia", c.cnpj,
         c.inscricao_estadual AS "inscricaoEstadual", c.inscricao_municipal AS "inscricaoMunicipal",
         c.regime_tributario AS "regimeTributario", c.cnae, c.email, c.telefone, c.responsavel,
         c.logradouro, c.numero, c.complemento, c.bairro, c.cidade, c.uf, c.cep, c.status, c.criado_em AS "criadoEm",
         (SELECT count(*) FROM documento d WHERE d.cliente_id = c.id)::int AS documentos,
         (SELECT count(*) FROM lancamento l WHERE l.cliente_id = c.id)::int AS lancamentos,
         (SELECT count(*) FROM lancamento l WHERE l.cliente_id = c.id
            AND l.status IN ('PENDENTE','CORRIGIDO'))::int AS "lancamentosPendentes",
         GREATEST(c.atualizado_em,
                  (SELECT max(d.data_upload) FROM documento d WHERE d.cliente_id = c.id),
                  (SELECT max(l.atualizado_em) FROM lancamento l WHERE l.cliente_id = c.id)) AS "ultimaAtualizacao",
         (SELECT string_agg(u.nome, ', ' ORDER BY u.nome) FROM usuario_cliente uc
            JOIN usuario u ON u.id = uc.usuario_id
           WHERE uc.cliente_id = c.id AND uc.papel = 'RESPONSAVEL') AS contadores
  FROM cliente c`;

// Lista as empresas da carteira do usuário
router.get('/', async (req, res) => {
  const { rows } = await query(
    `${SELECT_EMPRESA} WHERE c.id = ANY($1) ORDER BY COALESCE(c.nome_fantasia, c.razao_social)`,
    [idsEmpresas(req)],
  );
  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const id = exigirEmpresa(req, req.params.id);
  const { rows } = await query(`${SELECT_EMPRESA} WHERE c.id = $1`, [id]);
  if (!rows[0]) throw notFound();
  res.json(rows[0]);
});

// Cadastra empresa, vincula o contador como responsável, copia o plano
// de contas padrão e (opcional) cria o acesso do cliente — tudo numa transação.
router.post('/', somenteContador, async (req, res) => {
  const e = normalizarEmpresa(req.body || {});
  const acessoEmail = texto(req.body?.acessoEmail)?.toLowerCase();
  const acessoSenha = String(req.body?.acessoSenha || '');
  const acessoNome = texto(req.body?.acessoNome) || e.responsavel || e.razaoSocial;
  if (acessoEmail) validarSenha(acessoSenha);
  const planoVazio = req.body?.planoInicial === 'VAZIO'; // RF07: o plano será importado depois

  const id = await withTransaction(req.usuario.id, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO cliente (escritorio_id, razao_social, nome_fantasia, cnpj, inscricao_estadual, inscricao_municipal,
                            regime_tributario, cnae, email, telefone, responsavel, logradouro, numero, complemento,
                            bairro, cidade, uf, cep)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
      [req.usuario.escritorioId, e.razaoSocial, e.nomeFantasia, e.cnpj, e.inscricaoEstadual, e.inscricaoMunicipal,
        e.regimeTributario, e.cnae, e.email, e.telefone, e.responsavel, e.logradouro, e.numero, e.complemento,
        e.bairro, e.cidade, e.uf, e.cep],
    );
    const clienteId = rows[0].id;
    await db.query("INSERT INTO usuario_cliente (usuario_id, cliente_id, papel) VALUES ($1, $2, 'RESPONSAVEL')", [req.usuario.id, clienteId]);

    if (!planoVazio) {
      await db.query(
        `INSERT INTO conta_contabil (cliente_id, codigo, nome, tipo, natureza, analitica)
         SELECT $1, p->>0, p->>1, p->>2, p->>3, (p->>4)::boolean FROM jsonb_array_elements($2::jsonb) p`,
        [clienteId, JSON.stringify(PLANO_PADRAO)],
      );
    }
    await db.query(
      `UPDATE conta_contabil f SET conta_pai_id = p.id
       FROM conta_contabil p
       WHERE f.cliente_id = $1 AND p.cliente_id = $1 AND f.codigo LIKE '%.%'
         AND p.codigo = regexp_replace(f.codigo, '\\.[0-9]+$', '')`,
      [clienteId],
    );

    if (acessoEmail) {
      const hash = await hashSenha(acessoSenha);
      const u = await db.query(
        `INSERT INTO usuario (escritorio_id, nome, email, senha_hash, perfil) VALUES ($1,$2,$3,$4,'CLIENTE') RETURNING id`,
        [req.usuario.escritorioId, acessoNome, acessoEmail, hash],
      );
      await db.query("INSERT INTO usuario_cliente (usuario_id, cliente_id, papel) VALUES ($1, $2, 'ACESSO')", [u.rows[0].id, clienteId]);
    }
    return clienteId;
  });
  const { rows } = await query(`${SELECT_EMPRESA} WHERE c.id = $1`, [id]);
  res.status(201).json(rows[0]);
});

router.put('/:id', somenteContador, async (req, res) => {
  const id = exigirEmpresa(req, req.params.id);
  const e = normalizarEmpresa(req.body || {});
  await withTransaction(req.usuario.id, (db) =>
    db.query(
      `UPDATE cliente SET razao_social=$2, nome_fantasia=$3, cnpj=$4, inscricao_estadual=$5, inscricao_municipal=$6,
              regime_tributario=$7, cnae=$8, email=$9, telefone=$10, responsavel=$11, logradouro=$12,
              numero=$13, complemento=$14, bairro=$15, cidade=$16, uf=$17, cep=$18
       WHERE id = $1`,
      [id, e.razaoSocial, e.nomeFantasia, e.cnpj, e.inscricaoEstadual, e.inscricaoMunicipal, e.regimeTributario,
        e.cnae, e.email, e.telefone, e.responsavel, e.logradouro, e.numero, e.complemento, e.bairro, e.cidade,
        e.uf, e.cep],
    ),
  );
  const { rows } = await query(`${SELECT_EMPRESA} WHERE c.id = $1`, [id]);
  res.json(rows[0]);
});

// Ativar/inativar (RF06). Empresas não são excluídas: o histórico
// fiscal precisa ficar guardado (RN02/RN07).
router.patch('/:id/status', somenteContador, async (req, res) => {
  const id = exigirEmpresa(req, req.params.id);
  const status = req.body?.status;
  if (!['ATIVO', 'INATIVO'].includes(status)) throw badRequest('Status inválido.');
  await withTransaction(req.usuario.id, (db) => db.query('UPDATE cliente SET status = $2 WHERE id = $1', [id, status]));
  res.json({ id, status });
});

/* ---------------------------------------------------------------------
   Acessos do cliente (RF05, RF06): o contador responsável cria, edita,
   redefine a senha, ativa/desativa e remove os usuários que entram no
   portal em nome da empresa.
   --------------------------------------------------------------------- */
const SELECT_ACESSO = `
  SELECT u.id, u.nome, u.email, u.ativo, u.criado_em AS "criadoEm", uc.concedido_em AS "concedidoEm",
         (SELECT count(*) FROM usuario_cliente o WHERE o.usuario_id = u.id)::int AS "totalEmpresas"
  FROM usuario_cliente uc JOIN usuario u ON u.id = uc.usuario_id
  WHERE uc.cliente_id = $1 AND uc.papel = 'ACESSO'`;

async function acessoDaEmpresa(req) {
  const empresaId = exigirEmpresa(req, req.params.id);
  const { rows } = await query(`${SELECT_ACESSO} AND u.id = $2`, [empresaId, Number(req.params.usuarioId)]);
  if (!rows[0]) throw notFound('Acesso não encontrado nesta empresa.');
  return { empresaId, acesso: rows[0] };
}

router.get('/:id/acessos', somenteContador, async (req, res) => {
  const empresaId = exigirEmpresa(req, req.params.id);
  const { rows } = await query(`${SELECT_ACESSO} ORDER BY u.nome`, [empresaId]);
  res.json(rows);
});

// Cria um usuário-cliente; se o e-mail já for de um usuário-cliente do
// escritório (dono de outra empresa), só dá acesso a esta empresa também.
router.post('/:id/acessos', somenteContador, async (req, res) => {
  const empresaId = exigirEmpresa(req, req.params.id);
  const { nome, email } = validarPessoa(req.body);
  const { rows: existe } = await query('SELECT id, perfil, escritorio_id FROM usuario WHERE lower(email) = $1', [email]);
  const atual = existe[0];
  if (atual && (atual.perfil !== 'CLIENTE' || atual.escritorio_id !== req.usuario.escritorioId)) {
    throw badRequest('Este e-mail já é usado por outro tipo de usuário.');
  }
  const senha = atual ? null : validarSenha(req.body?.senha);
  const hash = senha ? await hashSenha(senha) : null;
  const usuarioId = await withTransaction(req.usuario.id, async (db) => {
    let uid = atual?.id;
    if (!uid) {
      const r = await db.query(
        `INSERT INTO usuario (escritorio_id, nome, email, senha_hash, perfil) VALUES ($1,$2,$3,$4,'CLIENTE') RETURNING id`,
        [req.usuario.escritorioId, nome, email, hash],
      );
      uid = r.rows[0].id;
    }
    const r = await db.query(
      `INSERT INTO usuario_cliente (usuario_id, cliente_id, papel) VALUES ($1, $2, 'ACESSO')
       ON CONFLICT (usuario_id, cliente_id) DO NOTHING RETURNING usuario_id`,
      [uid, empresaId],
    );
    if (!r.rows[0]) throw badRequest('Este usuário já tem acesso a esta empresa.');
    return uid;
  });
  const { rows } = await query(`${SELECT_ACESSO} AND u.id = $2`, [empresaId, usuarioId]);
  res.status(201).json({ ...rows[0], vinculadoExistente: Boolean(atual) });
});

router.put('/:id/acessos/:usuarioId', somenteContador, async (req, res) => {
  const { empresaId, acesso } = await acessoDaEmpresa(req);
  const { nome, email } = validarPessoa(req.body);
  await withTransaction(req.usuario.id, (db) => db.query('UPDATE usuario SET nome = $2, email = $3 WHERE id = $1', [acesso.id, nome, email]));
  const { rows } = await query(`${SELECT_ACESSO} AND u.id = $2`, [empresaId, acesso.id]);
  res.json(rows[0]);
});

router.post('/:id/acessos/:usuarioId/senha', somenteContador, async (req, res) => {
  const { acesso } = await acessoDaEmpresa(req);
  const hash = await hashSenha(validarSenha(req.body?.senha));
  await withTransaction(req.usuario.id, (db) => db.query('UPDATE usuario SET senha_hash = $2 WHERE id = $1', [acesso.id, hash]));
  res.json({ id: acesso.id, senhaRedefinida: true });
});

// Desativar bloqueia o login do usuário (em todas as empresas dele).
router.patch('/:id/acessos/:usuarioId/status', somenteContador, async (req, res) => {
  const { acesso } = await acessoDaEmpresa(req);
  if (typeof req.body?.ativo !== 'boolean') throw badRequest('Informe se o acesso fica ativo ou não.');
  await withTransaction(req.usuario.id, (db) => db.query('UPDATE usuario SET ativo = $2 WHERE id = $1', [acesso.id, req.body.ativo]));
  res.json({ id: acesso.id, ativo: req.body.ativo });
});

// Remove o acesso a ESTA empresa. O usuário continua existindo (o
// histórico de documentos enviados por ele aponta para o cadastro).
router.delete('/:id/acessos/:usuarioId', somenteContador, async (req, res) => {
  const { empresaId, acesso } = await acessoDaEmpresa(req);
  await withTransaction(req.usuario.id, async (db) => {
    await db.query("DELETE FROM usuario_cliente WHERE usuario_id = $1 AND cliente_id = $2 AND papel = 'ACESSO'", [acesso.id, empresaId]);
    // Sem nenhuma empresa, o login não serve para nada: desativa.
    if (acesso.totalEmpresas <= 1) await db.query('UPDATE usuario SET ativo = FALSE WHERE id = $1', [acesso.id]);
  });
  res.status(204).end();
});

export default router;
