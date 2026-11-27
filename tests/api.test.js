/**
 * Testes de integração da API contra um PostgreSQL real.
 *
 *   DATABASE_URL=postgres://usuario:senha@localhost:5432/banco_de_teste npm test
 *
 * ATENÇÃO: o banco indicado é APAGADO e recriado (npm run db:reset).
 */
import '../server/env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { setupDatabase } from '../server/setup-db.js';
import { pool } from '../server/db.js';
import { aguardarFila } from '../server/processamento/fila.js';
import { definirFetch } from '../server/consultas.js';
import { gerarNFe } from './fixtures/nfe.js';
import { readFileSync } from 'node:fs';

let server;
let base;

before(async () => {
  await setupDatabase({ reset: true, log: () => {} });
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  server?.close();
  await pool.end();
});

async function api(method, path, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(base + path, { method, headers, body: payload });
  const tipo = res.headers.get('content-type') || '';
  const data = tipo.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}

async function login(email, perfil) {
  const r = await api('POST', '/auth/login', { body: { email, senha: 'senha123', perfil } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.token;
}

const CARLOS = 'carlos.silva@agilcontabil.com.br'; // contador das empresas 1–5
const MARIANA = 'mariana.costa@agilcontabil.com.br'; // contador das empresas 6–10
const JOAO = 'joao@abccomercio.com.br'; // cliente da ABC (1) e do Comércio Silva (4)
const ADMIN = 'fernanda.rocha@agilcontabil.com.br'; // administradora do escritório 1

test('health check conecta no banco', async () => {
  const r = await api('GET', '/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
});

test('login: senha errada, aba errada e conta de serviço são barrados; admin entra na aba dele', async () => {
  assert.equal((await api('POST', '/auth/login', { body: { email: CARLOS, senha: 'errada' } })).status, 401);
  const aba = await api('POST', '/auth/login', { body: { email: CARLOS, senha: 'senha123', perfil: 'CLIENTE' } });
  assert.equal(aba.status, 403);
  assert.match(aba.data.erro, /Contador/);
  assert.equal((await api('POST', '/auth/login', { body: { email: 'ia@agilcontabil.com.br', senha: 'senha123' } })).status, 401);
  const adm = await api('POST', '/auth/login', { body: { email: ADMIN, senha: 'senha123', perfil: 'ADMIN' } });
  assert.equal(adm.status, 200);
  assert.equal(adm.data.usuario.tipo, 'ADMIN');
  assert.deepEqual(adm.data.usuario.empresas, []);
  assert.equal((await api('POST', '/auth/login', { body: { email: ADMIN, senha: 'senha123', perfil: 'CONTADOR' } })).status, 403);
  assert.equal((await api('GET', '/empresas')).status, 401);
});

test('login do contador traz a carteira; do cliente, só as próprias empresas', async () => {
  const r = await api('POST', '/auth/login', { body: { email: CARLOS, senha: 'senha123', perfil: 'CONTADOR' } });
  assert.equal(r.data.usuario.tipo, 'CONTADOR');
  assert.deepEqual(r.data.usuario.empresas.map((e) => e.id).sort((a, b) => a - b), [1, 2, 3, 4, 5]);
  const c = await api('POST', '/auth/login', { body: { email: JOAO, senha: 'senha123', perfil: 'CLIENTE' } });
  assert.deepEqual(c.data.usuario.empresas.map((e) => e.id).sort(), [1, 4]);
});

test('controle de acesso por empresa', async () => {
  const carlos = await login(CARLOS);
  const joao = await login(JOAO);
  assert.equal((await api('GET', '/documentos?empresa=6', { token: carlos })).status, 403);
  assert.equal((await api('GET', '/documentos?empresa=1', { token: joao })).status, 200);
  assert.equal((await api('GET', '/documentos?empresa=2', { token: joao })).status, 403);
  assert.equal((await api('GET', '/lancamentos?empresa=1', { token: joao })).status, 403); // cliente não acessa lançamentos
});

test('dashboard do contador usa números reais', async () => {
  const r = await api('GET', '/dashboard/contador', { token: await login(CARLOS) });
  assert.equal(r.status, 200);
  assert.ok(r.data.lancamentosPendentes >= 3);
  assert.equal(r.data.documentosRecentes.length, 5);
  assert.ok(r.data.painel.every((p) => [1, 2, 3, 4, 5].includes(p.empresaId)));
});

test('empresas: CNPJ inválido é recusado; cadastro válido cria plano de contas e acesso do cliente', async () => {
  const carlos = await login(CARLOS);
  const empresa = {
    razaoSocial: 'Papelaria Teste Ltda', nomeFantasia: 'Papelaria Teste', regimeTributario: 'SIMPLES_NACIONAL',
    email: 'contato@papelariateste.com.br', uf: 'SP', cidade: 'Sorocaba', cep: '18035-000',
    acessoEmail: 'dono@papelariateste.com.br', acessoSenha: 'senha123', acessoNome: 'Dono da Papelaria',
  };
  const ruim = await api('POST', '/empresas', { token: carlos, body: { ...empresa, cnpj: '12.345.678/0001-90' } });
  assert.equal(ruim.status, 400);
  assert.match(ruim.data.erro, /CNPJ inválido/);

  const ok = await api('POST', '/empresas', { token: carlos, body: { ...empresa, cnpj: '68.135.792/0001-45' } });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  const contas = await api('GET', `/empresas/${ok.data.id}/contas`, { token: carlos });
  assert.equal(contas.data.length, 51);
  assert.ok(contas.data.find((c) => c.codigo === '1.1.01.001').contaPaiId);

  const dup = await api('POST', '/empresas', { token: carlos, body: { ...empresa, acessoEmail: '', cnpj: '68135792000145' } });
  assert.equal(dup.status, 409);

  const cliente = await login('dono@papelariateste.com.br', 'CLIENTE');
  assert.ok(cliente);
});

test('plano de contas: criar, regras de hierarquia e exclusão protegida', async () => {
  const carlos = await login(CARLOS);
  const nova = await api('POST', '/empresas/1/contas', { token: carlos, body: { codigo: '3.1.01.007', nome: 'Seguros' } });
  assert.equal(nova.status, 201, JSON.stringify(nova.data));
  const sobAnalitica = await api('POST', '/empresas/1/contas', { token: carlos, body: { codigo: '1.1.01.001.01', nome: 'X' } });
  assert.equal(sobAnalitica.status, 400);
  const semPai = await api('POST', '/empresas/1/contas', { token: carlos, body: { codigo: '9.9.9', nome: 'X' } });
  assert.equal(semPai.status, 400);

  const contas = (await api('GET', '/empresas/1/contas', { token: carlos })).data;
  const bancos = contas.find((c) => c.codigo === '1.1.01.002');
  assert.equal(bancos.temMovimento, true);
  const del = await api('DELETE', `/contas/${bancos.id}`, { token: carlos });
  assert.equal(del.status, 409);
  assert.match(del.data.erro, /lançamentos/);
  assert.equal((await api('DELETE', `/contas/${nova.data.id}`, { token: carlos })).status, 204);
});

test('lançamentos: manual balanceado nasce aprovado; desbalanceado é barrado', async () => {
  const carlos = await login(CARLOS);
  const ruim = await api('POST', '/lancamentos', { token: carlos, body: {
    empresaId: 1, data: '2026-11-12', descricao: 'Teste',
    itens: [{ conta: '1.1.01.001', tipo: 'D', valor: 100 }, { conta: '4.1.01.001', tipo: 'C', valor: 90 }] } });
  assert.equal(ruim.status, 400);
  assert.match(ruim.data.erro, /Débitos/);

  const ok = await api('POST', '/lancamentos', { token: carlos, body: {
    empresaId: 1, data: '2026-11-12', descricao: 'Compra de cadeira',
    itens: [{ conta: '1.2.03.001 - Móveis e Utensílios', tipo: 'D', valor: 899.9 }, { conta: '1.1.01.002', tipo: 'C', valor: 899.9 }] } });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.status, 'APROVADO');
});

test('lançamentos: aprovar, corrigir, reprovar e imutabilidade', async () => {
  const carlos = await login(CARLOS);
  const mariana = await login(MARIANA);

  assert.equal((await api('POST', '/lancamentos/1/aprovar', { token: mariana })).status, 403);
  const ap = await api('POST', '/lancamentos/1/aprovar', { token: carlos, body: { observacao: 'Conferido' } });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.equal(ap.data.documentoStatus, 'APROVADO');

  const editarAprovado = await api('PUT', '/lancamentos/1', { token: carlos, body: {
    data: '2026-11-09', descricao: 'x', itens: [{ conta: '1.1.01.001', tipo: 'D', valor: 1 }, { conta: '1.1.01.002', tipo: 'C', valor: 1 }] } });
  assert.equal(editarAprovado.status, 400);
  assert.equal((await api('DELETE', '/lancamentos/1', { token: carlos })).status, 400);

  // Corrige a sugestão 18 (ABC): valor muda, status vira CORRIGIDO
  const corr = await api('PUT', '/lancamentos/18', { token: carlos, body: {
    data: '2026-11-11', descricao: 'Serviço de limpeza - NF 980 (corrigido)', observacao: 'Desconto de R$ 50 não lido pela IA.',
    itens: [{ conta: '3.1.01.006', tipo: 'D', valor: 1400 }, { conta: '2.1.02.001', tipo: 'C', valor: 1400 }] } });
  assert.equal(corr.status, 200, JSON.stringify(corr.data));
  const lista = (await api('GET', '/lancamentos?empresa=1', { token: carlos })).data;
  const l18 = lista.find((l) => l.id === 18);
  assert.equal(l18.status, 'CORRIGIDO');
  assert.equal(l18.valorTotal, 1400);
  assert.equal(l18.revisoes.at(-1).acao, 'CORRECAO');

  // Correção desbalanceada: o constraint trigger desfaz tudo no COMMIT
  const desb = await api('PUT', '/lancamentos/18', { token: carlos, body: {
    data: '2026-11-11', descricao: 'x', itens: [{ conta: '3.1.01.006', tipo: 'D', valor: 10 }, { conta: '2.1.02.001', tipo: 'C', valor: 9 }] } });
  assert.equal(desb.status, 400);
  assert.match(desb.data.erro, /Partidas dobradas/);
  const depois = (await api('GET', '/lancamentos?empresa=1', { token: carlos })).data.find((l) => l.id === 18);
  assert.equal(depois.valorTotal, 1400);

  assert.equal((await api('POST', '/lancamentos/19/reprovar', { token: carlos, body: { motivo: 'curto' } })).status, 400);
  const rep = await api('POST', '/lancamentos/19/reprovar', { token: carlos, body: { motivo: 'Valor diverge do comprovante enviado.' } });
  assert.equal(rep.status, 200);

  // A auditoria registrou quem aprovou
  const { rows } = await pool.query(
    "SELECT usuario_app_id FROM contabil.log_auditoria WHERE tabela = 'lancamento' AND registro_id = 1 AND operacao = 'U' ORDER BY id DESC LIMIT 1");
  assert.equal(rows[0].usuario_app_id, 3);
});

test('documentos: upload, duplicidade, XML com chave, formato errado e download', async () => {
  const joao = await login(JOAO, 'CLIENTE');
  const pdf = Buffer.from('%PDF-1.4 nota fiscal de teste ' + Date.now());
  const form = new FormData();
  form.append('tipo', 'NOTA_FISCAL');
  form.append('arquivos', new Blob([pdf], { type: 'application/pdf' }), 'nota_teste.pdf');
  form.append('arquivos', new Blob(['texto'], { type: 'text/plain' }), 'errado.txt');
  const up = await api('POST', '/empresas/1/documentos', { token: joao, form });
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.equal(up.data[0].ok, true);
  assert.equal(up.data[0].status, 'PENDENTE');
  assert.equal(up.data[1].ok, false);

  const form2 = new FormData();
  form2.append('tipo', 'NOTA_FISCAL');
  form2.append('arquivos', new Blob([pdf]), 'copia.pdf');
  const dup = await api('POST', '/empresas/1/documentos', { token: joao, form: form2 });
  assert.match(dup.data[0].erro, /já foi enviado/);

  const chave = '35261112345678000195550010000099991000000017';
  const xml = `<?xml version="1.0"?><nfeProc><NFe><infNFe Id="NFe${chave}"></infNFe></NFe></nfeProc>`;
  const form3 = new FormData();
  form3.append('tipo', 'XML_NFE');
  form3.append('arquivos', new Blob([xml]), 'nfe_9999.xml');
  const x = await api('POST', '/empresas/1/documentos', { token: joao, form: form3 });
  assert.equal(x.data[0].status, 'PENDENTE'); // vai para a fila (RF19)
  assert.equal(x.data[0].emFila, true);
  assert.equal(x.data[0].chaveNFe, chave);
  await aguardarFila();
  const docs = await api('GET', `/documentos?empresa=1&status=FALHA`, { token: joao });
  const falha = docs.data.find((d) => d.id === x.data[0].id);
  assert.ok(falha, 'XML sem dados da nota vira FALHA');
  assert.match(falha.motivoFalha, /data de emissão/);

  // O binário fica no banco (sobrevive a deploy no Render).
  const { rows } = await pool.query('SELECT octet_length(conteudo)::int AS n FROM contabil.arquivo_documento WHERE documento_id = $1', [up.data[0].id]);
  assert.equal(rows[0].n, pdf.length);

  const down = await fetch(`${base}/documentos/${up.data[0].id}/arquivo`, { headers: { Authorization: `Bearer ${joao}` } });
  assert.equal(down.status, 200);
  assert.equal(Buffer.from(await down.arrayBuffer()).toString(), pdf.toString());

  const semArquivo = await api('GET', '/documentos/1/arquivo', { token: joao });
  assert.equal(semArquivo.status, 404);

  const outra = new FormData();
  outra.append('tipo', 'NOTA_FISCAL');
  outra.append('arquivos', new Blob(['x']), 'a.pdf');
  assert.equal((await api('POST', '/empresas/2/documentos', { token: joao, form: outra })).status, 403);
});

test('documentos: rejeição exige justificativa e reprova as sugestões', async () => {
  const mariana = await login(MARIANA);
  assert.equal((await api('POST', '/documentos/20/rejeitar', { token: mariana, body: { motivo: 'ruim' } })).status, 400);
  const r = await api('POST', '/documentos/20/rejeitar', { token: mariana, body: { motivo: 'Boleto sem autenticação; envie o comprovante.' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.lancamentosReprovados, 1);
});

test('relatórios: gerar, conteúdo fecha, cliente só vê depois de liberado', async () => {
  const carlos = await login(CARLOS);
  const joao = await login(JOAO, 'CLIENTE');
  const bal = await api('POST', '/relatorios', { token: carlos, body: { empresaId: 1, tipo: 'BALANCETE', inicio: '2026-10-01', fim: '2026-11-30' } });
  assert.equal(bal.status, 201);
  const conteudo = (await api('GET', `/relatorios/${bal.data.id}`, { token: carlos })).data.conteudo;
  assert.ok(conteudo.linhas.length > 0);
  assert.equal(Math.round(conteudo.totais.debito * 100), Math.round(conteudo.totais.credito * 100));

  const balanco = await api('POST', '/relatorios', { token: carlos, body: { empresaId: 1, tipo: 'BALANCO', inicio: '2026-01-01', fim: '2026-11-30' } });
  assert.equal((await api('GET', `/relatorios/${balanco.data.id}`, { token: carlos })).data.conteudo.fechado, true);

  for (const tipo of ['DRE', 'RAZAO', 'DIARIO']) {
    const r = await api('POST', '/relatorios', { token: carlos, body: { empresaId: 1, tipo, inicio: '2026-10-01', fim: '2026-11-30' } });
    assert.equal((await api('GET', `/relatorios/${r.data.id}`, { token: carlos })).status, 200, tipo);
  }

  assert.equal((await api('GET', `/relatorios/${bal.data.id}`, { token: joao })).status, 404);
  assert.equal((await api('POST', `/relatorios/${bal.data.id}/enviar`, { token: carlos })).status, 200);
  assert.equal((await api('GET', `/relatorios/${bal.data.id}`, { token: joao })).status, 200);
  const visiveis = (await api('GET', '/relatorios', { token: joao })).data;
  assert.ok(visiveis.every((r) => r.enviadoCliente));
});

test('exportação CSV não repete lançamentos (RF27)', async () => {
  const carlos = await login(CARLOS);
  const ex = await api('POST', '/empresas/2/exportacoes', { token: carlos, body: { inicio: '2026-11-01', fim: '2026-11-30' } });
  assert.equal(ex.status, 201, JSON.stringify(ex.data));
  assert.ok(ex.data.quantidade >= 1);
  const resp = await fetch(`${base}/exportacoes/${ex.data.id}/csv`, { headers: { Authorization: `Bearer ${carlos}` } });
  const bytes = Buffer.from(await resp.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // BOM UTF-8 (Excel)
  assert.ok(bytes.subarray(3).toString('utf8').startsWith('data;lancamento'));
  const de_novo = await api('POST', '/empresas/2/exportacoes', { token: carlos, body: { inicio: '2026-11-01', fim: '2026-11-30' } });
  assert.equal(de_novo.status, 404);
});

test('dashboard do cliente calcula indicadores do período', async () => {
  const joao = await login(JOAO, 'CLIENTE');
  const r = await api('GET', '/dashboard/cliente?empresa=1&inicio=2026-01-01&fim=2026-11-30', { token: joao });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.meses.length, 11);
  assert.ok(r.data.totais.receita > 0);
  assert.ok(r.data.indicadores.caixaFinal > 0);
  assert.equal((await api('GET', '/dashboard/cliente?empresa=1&inicio=2026-12-01&fim=2026-01-01', { token: joao })).status, 400);
});

/* =====================================================================
   Versão 2: administrador, acessos de clientes, consultas de CNPJ/CEP,
   importação do plano, processamento em segundo plano, fila e auditoria
   ===================================================================== */

const fixture = (nome) => JSON.parse(readFileSync(new URL(`./fixtures/${nome}`, import.meta.url), 'utf8'));
const resposta = (status, corpo) => ({ status, json: async () => corpo });

async function enviar(token, empresa, tipo, nome, conteudo) {
  const form = new FormData();
  form.append('tipo', tipo);
  form.append('arquivos', new Blob([conteudo]), nome);
  const r = await api('POST', `/empresas/${empresa}/documentos`, { token, form });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data[0];
}

test('admin: cadastra contador com carteira, redefine senha, desativa; contador não entra na área admin', async () => {
  const adm = await login(ADMIN, 'ADMIN');
  const carlos = await login(CARLOS);
  assert.equal((await api('GET', '/admin/usuarios', { token: carlos })).status, 403);

  const lista = await api('GET', '/admin/usuarios', { token: adm });
  assert.ok(lista.data.some((u) => u.email === CARLOS && u.perfil === 'CONTADOR'));
  assert.ok(lista.data.every((u) => u.email !== 'paulo@prismacontabil.com.br'), 'só usuários do próprio escritório');
  const servico = lista.data.find((u) => u.servico);
  assert.equal((await api('POST', `/admin/usuarios/${servico.id}/senha`, { token: adm, body: { senha: 'outra123' } })).status, 403);

  assert.equal((await api('POST', '/admin/usuarios', { token: adm, body: { nome: 'Sem CRC', email: 'semcrc@agilcontabil.com.br', perfil: 'CONTADOR', senha: 'senha123' } })).status, 400);
  const novo = await api('POST', '/admin/usuarios', {
    token: adm,
    body: { nome: 'Lúcia Mendes', email: 'lucia.mendes@agilcontabil.com.br', perfil: 'CONTADOR', crc: 'SP-300100/O-1', senha: 'inicial1', empresas: [11, 12] },
  });
  assert.equal(novo.status, 201, JSON.stringify(novo.data));
  assert.deepEqual(novo.data.empresas.map((e) => e.id).sort((a, b) => a - b), [11, 12]);

  const lucia = await api('POST', '/auth/login', { body: { email: 'lucia.mendes@agilcontabil.com.br', senha: 'inicial1', perfil: 'CONTADOR' } });
  assert.deepEqual(lucia.data.usuario.empresas.map((e) => e.id).sort((a, b) => a - b), [11, 12]);

  const edit = await api('PUT', `/admin/usuarios/${novo.data.id}`, { token: adm, body: { nome: 'Lúcia Mendes', email: 'lucia.mendes@agilcontabil.com.br', crc: 'SP-300100/O-1', empresas: [13] } });
  assert.deepEqual(edit.data.empresas.map((e) => e.id), [13]);
  assert.equal((await api('POST', `/admin/usuarios/${novo.data.id}/senha`, { token: adm, body: { senha: '123' } })).status, 400);
  assert.equal((await api('POST', `/admin/usuarios/${novo.data.id}/senha`, { token: adm, body: { senha: 'trocada9' } })).status, 200);
  assert.equal((await api('POST', '/auth/login', { body: { email: 'lucia.mendes@agilcontabil.com.br', senha: 'trocada9' } })).status, 200);

  assert.equal((await api('PATCH', `/admin/usuarios/${novo.data.id}/status`, { token: adm, body: { ativo: false } })).status, 200);
  assert.equal((await api('POST', '/auth/login', { body: { email: 'lucia.mendes@agilcontabil.com.br', senha: 'trocada9' } })).status, 403);
  assert.equal((await api('PATCH', '/admin/usuarios/1/status', { token: adm, body: { ativo: false } })).status, 400, 'não se desativa');

  const resumo = await api('GET', '/admin/resumo', { token: adm });
  assert.ok(resumo.data.contadoresAtivos >= 4);
});

test('acessos do cliente: contador cria, redefine senha, desativa, vincula existente e remove (RF05/RF06)', async () => {
  const carlos = await login(CARLOS);
  const criado = await api('POST', '/empresas/2/acessos', { token: carlos, body: { nome: 'Paula Gomes', email: 'paula@xyzcomercio.com.br', senha: 'paula123' } });
  assert.equal(criado.status, 201, JSON.stringify(criado.data));
  const paula = criado.data.id;
  assert.equal((await api('POST', '/auth/login', { body: { email: 'paula@xyzcomercio.com.br', senha: 'paula123', perfil: 'CLIENTE' } })).status, 200);

  assert.equal((await api('POST', `/empresas/2/acessos/${paula}/senha`, { token: carlos, body: { senha: 'nova4567' } })).status, 200);
  assert.equal((await api('POST', '/auth/login', { body: { email: 'paula@xyzcomercio.com.br', senha: 'nova4567' } })).status, 200);
  await api('PATCH', `/empresas/2/acessos/${paula}/status`, { token: carlos, body: { ativo: false } });
  assert.equal((await api('POST', '/auth/login', { body: { email: 'paula@xyzcomercio.com.br', senha: 'nova4567' } })).status, 403);

  // E-mail de cliente que já existe: só ganha acesso à empresa (sem nova senha)
  const vinc = await api('POST', '/empresas/2/acessos', { token: carlos, body: { nome: 'João Silva', email: JOAO } });
  assert.equal(vinc.status, 201);
  assert.equal(vinc.data.vinculadoExistente, true);
  assert.equal((await api('POST', '/empresas/2/acessos', { token: carlos, body: { nome: 'Carlos', email: CARLOS, senha: 'x123456' } })).status, 400);
  const joaoId = vinc.data.id;
  assert.equal((await api('DELETE', `/empresas/2/acessos/${joaoId}`, { token: carlos })).status, 204);
  const lista = await api('GET', '/empresas/2/acessos', { token: carlos });
  assert.ok(!lista.data.some((a) => a.id === joaoId));
  assert.equal((await api('POST', '/auth/login', { body: { email: JOAO, senha: 'senha123' } })).status, 200, 'continua ativo nas outras empresas');

  const mariana = await login(MARIANA);
  assert.equal((await api('GET', '/empresas/2/acessos', { token: mariana })).status, 403);
});

test('consulta de CNPJ: BrasilAPI com fallback para a Minha Receita', async () => {
  const carlos = await login(CARLOS);
  const urls = [];
  definirFetch(async (url) => {
    urls.push(url);
    if (url.includes('brasilapi')) return resposta(500, { message: 'erro' });
    return resposta(200, fixture('cnpj-brasilapi.json'));
  });
  try {
    const r = await api('GET', '/consultas/cnpj/19.131.243.0001-97', { token: carlos });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.fonte, 'Minha Receita');
    assert.equal(r.data.razaoSocial, 'OPEN KNOWLEDGE BRASIL');
    assert.equal(r.data.logradouro, 'Avenida Paulista 37');
    assert.equal(r.data.numero, '37');
    assert.equal(r.data.bairro, 'Bela Vista');
    assert.equal(r.data.cidade, 'Sao Paulo');
    assert.equal(r.data.cep, '01311902');
    assert.equal(r.data.cnae, '9430800');
    assert.equal(r.data.telefone, '(11) 2385-1939');
    assert.equal(r.data.ativa, true);
    assert.deepEqual(urls, ['https://brasilapi.com.br/api/cnpj/v1/19131243000197', 'https://minhareceita.org/19131243000197']);

    // Cache: a segunda consulta não chama as APIs de novo.
    await api('GET', '/consultas/cnpj/19131243000197', { token: carlos });
    assert.equal(urls.length, 2);

    definirFetch(async (url) => (url.includes('brasilapi') ? resposta(200, fixture('cnpj-brasilapi.json')) : resposta(500, {})));
    assert.equal((await api('GET', '/consultas/cnpj/19131243000197', { token: carlos })).data.fonte, 'BrasilAPI');

    definirFetch(async () => resposta(404, { message: 'CNPJ não encontrado' }));
    assert.equal((await api('GET', '/consultas/cnpj/45678901000175', { token: carlos })).status, 404);
    definirFetch(async () => { throw new TypeError('fetch failed'); });
    assert.equal((await api('GET', '/consultas/cnpj/45678901000175', { token: carlos })).status, 503);
    assert.equal((await api('GET', '/consultas/cnpj/11111111111111', { token: carlos })).status, 400);
    assert.equal((await api('GET', '/consultas/cnpj/19131243000197', { token: await login(JOAO, 'CLIENTE') })).status, 403);
  } finally {
    definirFetch(null);
  }
});

test('consulta de CEP: ViaCEP com fallback para a BrasilAPI', async () => {
  const carlos = await login(CARLOS);
  try {
    definirFetch(async (url) => (url.includes('viacep') ? resposta(200, fixture('cep-viacep.json')) : resposta(500, {})));
    const via = await api('GET', '/consultas/cep/18010-000', { token: carlos });
    assert.equal(via.data.fonte, 'ViaCEP');
    assert.deepEqual([via.data.logradouro, via.data.bairro, via.data.cidade, via.data.uf], ['Rua da Penha', 'Centro', 'Sorocaba', 'SP']);

    definirFetch(async (url) => (url.includes('viacep') ? resposta(200, { erro: 'true' }) : resposta(200, fixture('cep-brasilapi.json'))));
    const br = await api('GET', '/consultas/cep/18010000', { token: carlos });
    assert.equal(br.data.fonte, 'BrasilAPI');
    assert.equal(br.data.logradouro, 'Rua da Penha');

    definirFetch(async (url) => (url.includes('viacep') ? resposta(200, { erro: true }) : resposta(404, { message: 'CEP NAO ENCONTRADO' })));
    assert.equal((await api('GET', '/consultas/cep/99999999', { token: carlos })).status, 404);
    assert.equal((await api('GET', '/consultas/cep/123', { token: carlos })).status, 400);
  } finally {
    definirFetch(null);
  }
});

test('empresa: endereço com número/bairro e plano vazio para importação', async () => {
  const carlos = await login(CARLOS);
  const r = await api('POST', '/empresas', {
    token: carlos,
    body: {
      razaoSocial: 'Open Knowledge Brasil', cnpj: '19131243000197', regimeTributario: 'LUCRO_REAL', email: 'contato@ok.org.br', uf: 'SP',
      logradouro: 'Avenida Paulista', numero: '37', complemento: 'Andar 4', bairro: 'Bela Vista', cidade: 'São Paulo', cep: '01311902',
      planoInicial: 'VAZIO',
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.numero, '37');
  assert.equal(r.data.bairro, 'Bela Vista');
  const contas = await api('GET', `/empresas/${r.data.id}/contas`, { token: carlos });
  assert.equal(contas.data.length, 0);
});

test('plano de contas: prévia, importação tudo-ou-nada e exportação CSV (RF07)', async () => {
  const carlos = await login(CARLOS);
  await login(CARLOS);
  const { data: empresas } = await api('GET', '/empresas', { token: carlos });
  const vazia = empresas.find((e) => e.cnpj === '19131243000197').id;
  const csv = [
    'codigo;nome;tipo;natureza;analitica',
    '1;ATIVO;Ativo;D;',
    '1.1;Ativo Circulante;;;',
    '1.1.01;Disponível;;;',
    '1.1.01.001;Caixa Geral;;;',
    '1.1.01.002;"Banco; conta movimento";;;',
    '2;PASSIVO;Passivo;Credora;N',
    '2.1;Fornecedores a pagar;;;S',
    '3;RECEITAS;Receita;C;',
    '3.1;Doações recebidas;;;',
  ].join('\n');

  const previa = await api('POST', `/empresas/${vazia}/contas/importar`, { token: carlos, body: { csv, simular: true } });
  assert.equal(previa.status, 200);
  assert.equal(previa.data.aplicado, false);
  assert.equal(previa.data.criadas, 9);
  assert.equal((await api('GET', `/empresas/${vazia}/contas`, { token: carlos })).data.length, 0, 'prévia não grava');

  const ruim = await api('POST', `/empresas/${vazia}/contas/importar`, { token: carlos, body: { csv: `${csv}\n9.9.9;Órfã;;;\nabc;Inválida;;;` } });
  assert.equal(ruim.data.aplicado, false);
  assert.ok(ruim.data.erros.some((e) => /abc/.test(e)));
  assert.equal((await api('GET', `/empresas/${vazia}/contas`, { token: carlos })).data.length, 0);
  const orfa = await api('POST', `/empresas/${vazia}/contas/importar`, { token: carlos, body: { csv: `${csv}\n9.9.9;Órfã;;;` } });
  assert.ok(orfa.data.erros.some((e) => /9\.9 não existe/.test(e)));

  const ok = await api('POST', `/empresas/${vazia}/contas/importar`, { token: carlos, body: { csv } });
  assert.equal(ok.data.aplicado, true, JSON.stringify(ok.data));
  const contas = (await api('GET', `/empresas/${vazia}/contas`, { token: carlos })).data;
  const porCodigo = Object.fromEntries(contas.map((c) => [c.codigo, c]));
  assert.equal(porCodigo['1.1.01.002'].nome, 'Banco; conta movimento');
  assert.equal(porCodigo['1.1.01.002'].analitica, true);
  assert.equal(porCodigo['1.1'].analitica, false);
  assert.equal(porCodigo['2.1'].tipo, 'PASSIVO');
  assert.equal(porCodigo['3.1'].natureza, 'C');

  const de_novo = await api('POST', `/empresas/${vazia}/contas/importar`, { token: carlos, body: { csv: csv.replace('Caixa Geral', 'Caixa') } });
  assert.equal(de_novo.data.atualizadas, 1);
  assert.equal(de_novo.data.iguais, 8);

  const exp = await fetch(`${base}/empresas/${vazia}/contas/csv`, { headers: { Authorization: `Bearer ${carlos}` } });
  const texto = await exp.text();
  assert.match(texto, /^﻿?codigo;nome;tipo;natureza;analitica;ativa/);
  assert.match(texto, /1\.1\.01\.002;"Banco; conta movimento";ATIVO;D;S;S/);
  const reimport = await api('POST', `/empresas/${vazia}/contas/importar`, { token: carlos, body: { csv: texto, simular: true } });
  assert.equal(reimport.data.iguais, 9);
});

test('NF-e XML: processamento em segundo plano gera sugestão por regras e aprovação fecha o documento (RF13/RF19)', async () => {
  const joao = await login(JOAO, 'CLIENTE');
  const carlos = await login(CARLOS);
  const compra = gerarNFe({ numero: '5001', itens: [{ descricao: 'Arroz 5kg', ncm: '10063021', cfop: '5102', quantidade: 20, valor: 480 }, { descricao: 'Feijão 1kg', ncm: '07133319', cfop: '5102', quantidade: 30, valor: 270 }] });
  const enviado = await enviar(joao, 1, 'AUTO', 'nota_fornecedor.xml', compra);
  assert.equal(enviado.tipoDetectado, 'XML_NFE');
  assert.equal(enviado.status, 'PENDENTE');
  await aguardarFila();

  const status = await api('GET', `/documentos/status?ids=${enviado.id}`, { token: joao });
  assert.equal(status.data[0].status, 'IMPORTADO');
  assert.equal(status.data[0].sugestoes, 1);

  const lancs = await api('GET', '/lancamentos?empresa=1&origem=IMPORTACAO&status=PENDENTE', { token: carlos });
  const l = lancs.data.find((x) => x.documento?.id === enviado.id);
  assert.ok(l, 'sugestão criada');
  assert.equal(l.valorTotal, 750);
  assert.equal(l.data, '2026-11-10');
  assert.deepEqual(l.itens.map((i) => [i.conta, i.tipo, i.valor]), [['1.1.03.001', 'D', 750], ['2.1.02.001', 'C', 750]]);
  assert.equal(l.documento.motor, 'XML_PARSER');
  assert.equal(l.documento.confianca, 90); // compra: revenda presumida
  assert.equal(l.documento.dados.operacao, 'Compra');
  assert.equal(l.documento.dados.itens.length, 2);

  const ap = await api('POST', `/lancamentos/${l.id}/aprovar`, { token: carlos, body: {} });
  assert.equal(ap.status, 200);
  const doc = (await api('GET', `/documentos?empresa=1`, { token: joao })).data.find((d) => d.id === enviado.id);
  assert.equal(doc.status, 'APROVADO');

  // Venda em dinheiro + PIX, com troco
  const venda = gerarNFe({
    numero: '7001', emitente: { cnpj: '12345678000195', nome: 'Empresa ABC Ltda' }, destinatario: { cnpj: '11222333000181', nome: 'Cliente Atacado' },
    itens: [{ descricao: 'Produto', ncm: '00000000', cfop: '5102', quantidade: 1, valor: 100 }],
    pagamentos: [{ tPag: '01', valor: 70 }, { tPag: '17', valor: 40 }], troco: 10,
  });
  const v = await enviar(carlos, 1, 'XML_NFE', 'venda.xml', venda);
  await aguardarFila();
  const lv = (await api('GET', '/lancamentos?empresa=1&origem=IMPORTACAO', { token: carlos })).data.find((x) => x.documento?.id === v.id);
  assert.deepEqual(lv.itens.map((i) => [i.conta, i.tipo, i.valor]), [['1.1.01.001', 'D', 60], ['1.1.01.002', 'D', 40], ['4.1.01.001', 'C', 100]]);

  // A mesma chave não entra de novo (RF10)
  const dup = await api('POST', '/empresas/1/documentos', { token: joao, form: (() => { const f = new FormData(); f.append('tipo', 'AUTO'); f.append('arquivos', new Blob([compra.replace('Arroz', 'Arroz tipo 1')]), 'outra.xml'); return f; })() });
  assert.match(dup.data[0].erro, /NF-e já foi enviada/);
});

test('falhas de leitura ficam com status FALHA, motivo e nova tentativa (RF18)', async () => {
  const joao = await login(JOAO, 'CLIENTE');
  const carlos = await login(CARLOS);
  const deOutra = await enviar(joao, 1, 'XML_NFE', 'nao_e_minha.xml', gerarNFe({ numero: '8001', destinatario: { cnpj: '98765432000198', nome: 'XYZ' } }));
  const quebrado = await enviar(joao, 1, 'AUTO', 'lancamentos.json', '{"lancamentos": [ {"data": "2026-11-0');
  const desbalanceado = await enviar(joao, 1, 'JSON_CONTABIL', 'errado.json', JSON.stringify({ lancamentos: [{ data: '2026-11-05', descricao: 'Teste', partidas: [{ conta: '1.1.01.001', tipo: 'D', valor: 10 }, { conta: '4.1.01.001', tipo: 'C', valor: 9 }] }] }));
  const contaInexistente = await enviar(joao, 1, 'JSON_CONTABIL', 'conta.json', JSON.stringify([{ data: '2026-11-05', descricao: 'Teste', partidas: [{ conta: '9.9.9', tipo: 'D', valor: 10 }, { conta: '4.1.01.001', tipo: 'C', valor: 10 }] }]));
  await aguardarFila();
  const docs = (await api('GET', '/documentos?empresa=1&status=FALHA', { token: joao })).data;
  const motivo = (id) => docs.find((d) => d.id === id)?.motivoFalha || '';
  assert.match(motivo(deOutra.id), /não é desta empresa/);
  assert.match(motivo(quebrado.id), /JSON inválido/);
  assert.match(motivo(desbalanceado.id), /diferentes de créditos/);
  assert.match(motivo(contaInexistente.id), /9\.9\.9/);

  assert.equal((await api('POST', `/documentos/${quebrado.id}/reprocessar`, { token: joao })).status, 403, 'cliente não reprocessa');
  assert.equal((await api('POST', `/documentos/${quebrado.id}/reprocessar`, { token: carlos })).status, 202);
  await aguardarFila();
  const depois = (await api('GET', `/documentos/status?ids=${quebrado.id}`, { token: carlos })).data[0];
  assert.equal(depois.status, 'FALHA');

  const dash = await api('GET', '/dashboard/contador', { token: carlos });
  assert.ok(dash.data.documentosComFalha >= 4);
});

test('JSON contábil importa vários lançamentos; classificação automática pelo nome (RF16)', async () => {
  const carlos = await login(CARLOS);
  const json = {
    lancamentos: [
      { data: '2026-11-03', descricao: 'Venda balcão', partidas: [{ conta: '1.1.01.001', debito: '1.250,00' }, { conta: '4.1.01.001', credito: 1250 }] },
      { data: '2026-11-04', descricao: 'Conta de luz', itens: [{ conta: '3.1.01.002', tipo: 'D', valor: 310.4 }, { conta: '1.1.01.002', tipo: 'C', valor: 310.4, historico: 'Débito automático' }] },
    ],
  };
  const d = await enviar(carlos, 3, 'AUTO', 'movimento_novembro.json', JSON.stringify(json));
  assert.equal(d.tipoDetectado, 'JSON_CONTABIL');
  await aguardarFila();
  const lancs = (await api('GET', '/lancamentos?empresa=3&origem=IMPORTACAO', { token: carlos })).data.filter((l) => l.documento?.id === d.id);
  assert.equal(lancs.length, 2);
  assert.equal(lancs.find((l) => l.descricao === 'Venda balcão').valorTotal, 1250);

  const extrato = await enviar(carlos, 3, 'AUTO', 'Extrato_Banco_Outubro.pdf', '%PDF-1.4 extrato');
  assert.equal(extrato.tipoDetectado, 'EXTRATO');
  assert.equal(extrato.status, 'PENDENTE');
  assert.equal(extrato.emFila, false, 'PDF aguarda o módulo de OCR + IA');
  const recibo = await enviar(carlos, 3, 'AUTO', 'recibo-aluguel.png', 'PNG fake');
  assert.equal(recibo.tipoDetectado, 'COMPROVANTE');
});

test('fila de revisão: todas as empresas, filtros de status, origem e período (RF20)', async () => {
  const carlos = await login(CARLOS);
  const todas = await api('GET', '/lancamentos?empresa=todas&status=PENDENTE,CORRIGIDO&ordem=antigos', { token: carlos });
  assert.equal(todas.status, 200);
  assert.ok(todas.data.length > 0);
  assert.ok(todas.data.every((l) => [1, 2, 3, 4, 5].includes(l.empresaId) && ['PENDENTE', 'CORRIGIDO'].includes(l.status)));
  assert.ok(new Set(todas.data.map((l) => l.empresaId)).size > 1, 'mistura empresas');
  const criados = todas.data.map((l) => l.criadoEm);
  assert.deepEqual(criados, [...criados].sort(), 'mais antigos primeiro');

  const periodo = await api('GET', '/lancamentos?empresa=todas&inicio=2026-11-01&fim=2026-11-30', { token: carlos });
  assert.ok(periodo.data.every((l) => l.data >= '2026-11-01' && l.data <= '2026-11-30'));
  assert.equal((await api('GET', '/lancamentos?empresa=todas&inicio=ontem', { token: carlos })).status, 400);

  const docs = await api('GET', '/documentos?empresa=todas&status=FALHA', { token: carlos });
  assert.ok(docs.data.length >= 4 && docs.data.every((d) => d.status === 'FALHA'));
  assert.equal((await api('GET', '/documentos?empresa=todas', { token: await login(JOAO, 'CLIENTE') })).status, 403);
});

test('auditoria: histórico do lançamento e pesquisa por escopo (RF28/RF29)', async () => {
  const carlos = await login(CARLOS);
  const mariana = await login(MARIANA);
  const adm = await login(ADMIN, 'ADMIN');
  const l = (await api('GET', '/lancamentos?empresa=1&origem=IMPORTACAO&status=APROVADO', { token: carlos })).data[0];
  const hist = await api('GET', `/auditoria/historico?tabela=lancamento&registro=${l.id}`, { token: carlos });
  assert.equal(hist.status, 200);
  const ops = hist.data.map((e) => `${e.tabela}:${e.operacao}`);
  assert.ok(ops.includes('lancamento:I') && ops.includes('lancamento:U') && ops.includes('item_lancamento:I'));
  const aprovacao = hist.data.find((e) => e.tabela === 'lancamento' && e.operacao === 'U');
  assert.ok(aprovacao.camposAlterados.includes('status'));
  assert.equal(aprovacao.usuario, 'Carlos Silva');
  assert.equal(aprovacao.antes.status, 'PENDENTE');
  assert.equal(aprovacao.depois.status, 'APROVADO');

  const doc = await api('GET', `/auditoria/historico?tabela=documento&registro=${l.documento.id}`, { token: carlos });
  assert.ok(doc.data.some((e) => e.tabela === 'documento') && doc.data.some((e) => e.tabela === 'lancamento'));

  assert.deepEqual((await api('GET', `/auditoria/historico?tabela=lancamento&registro=${l.id}`, { token: mariana })).data, [], 'fora da carteira');
  assert.equal((await api('GET', '/auditoria', { token: await login(JOAO, 'CLIENTE') })).status, 403);

  const geral = await api('GET', '/auditoria?tabela=usuario', { token: adm });
  assert.ok(geral.data.some((e) => e.tabela === 'usuario' && e.depois?.senha_hash === '*** (alterada)'), 'troca de senha auditada e mascarada');
  assert.ok((await api('GET', '/auditoria?tabela=usuario', { token: carlos })).data.length === 0, 'contador não vê usuários');
  const daEmpresa = await api('GET', '/auditoria?empresa=1&limite=20', { token: carlos });
  assert.ok(daEmpresa.data.length > 0 && daEmpresa.data.every((e) => e.empresaId === 1));
});

test('limite de tentativas de login (RNF01)', async () => {
  const email = 'beatriz.santos@agilcontabil.com.br';
  for (let i = 0; i < 5; i++) assert.equal((await api('POST', '/auth/login', { body: { email, senha: 'errada' } })).status, 401);
  const bloqueado = await api('POST', '/auth/login', { body: { email, senha: 'senha123' } });
  assert.equal(bloqueado.status, 429);
  assert.ok(Number(bloqueado.headers.get('retry-after')) > 0);
});
