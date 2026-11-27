/**
 * Teste de ponta a ponta no navegador (Playwright + Chrome instalado).
 *
 *   BASE_URL=http://localhost:3000 CHROME_PATH=/caminho/do/chrome npm run test:e2e
 *
 * Use um banco recém-criado (npm run db:reset): o teste aprova lançamentos,
 * envia arquivos e gera relatórios.
 *
 * Verifica, em desktop, tablet e celular:
 *   - todas as telas abrem sem erro no console;
 *   - nenhuma tela tem rolagem horizontal (conteúdo "vazando" da largura);
 *   - os fluxos principais funcionam (aprovar, lançar, enviar arquivo,
 *     gerar e liberar relatório, cadastrar conta, validação de CNPJ);
 *   - versão 2: perfil administrador, busca de CNPJ/CEP (respostas da API
 *     simuladas no navegador), acessos do cliente, importação do plano,
 *     XML de NF-e lido em segundo plano → fila de revisão → documento ao
 *     lado → aprovação, e trilha de auditoria.
 * Capturas de tela vão para tests/screenshots/.
 */
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { gerarNFe } from './fixtures/nfe.js';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const OUT = new URL('./screenshots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const TELAS = { desktop: [1440, 900], tablet: [820, 1180], celular: [390, 844] };
const MENUS = {
  CONTADOR: ['Dashboard', 'Fila de revisão', 'Documentos', 'Lançamentos', 'Empresas', 'Plano de Contas', 'Relatórios', 'Auditoria'],
  CLIENTE: ['Meu Painel', 'Enviar Documentos', 'Relatórios'],
  ADMIN: ['Administração', 'Usuários e acessos', 'Auditoria'],
};
const ABAS = { CONTADOR: 'Contador', CLIENTE: 'Cliente', ADMIN: 'Admin' };

const falhas = [];
const ok = [];
const check = (cond, msg) => (cond ? ok.push(msg) : falhas.push(msg));

async function entrar(page, perfil) {
  await page.goto(BASE);
  await page.getByRole('button', { name: ABAS[perfil], exact: true }).click();
  await page.getByRole('button', { name: /Usar conta de demonstração/ }).click();
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.locator('main').waitFor();
}

async function irPara(page, nome, larguraMenuFixo) {
  if (!larguraMenuFixo) await page.getByRole('button', { name: 'Abrir menu' }).click();
  await page.locator('aside nav button', { hasText: nome }).first().click();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(200);
}

async function semVazamento(page, rotulo) {
  const { sw, w } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
  check(sw <= w, `${rotulo}: sem rolagem horizontal (scrollWidth ${sw} / largura ${w})`);
}

// Espera o elemento aparecer (a lista recarrega logo depois do aviso).
const aparece = (loc) => loc.first().waitFor({ timeout: 8000 }).then(() => true, () => false);

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });

for (const [tela, [w, h]] of Object.entries(TELAS)) {
  for (const perfil of ['CONTADOR', 'CLIENTE', 'ADMIN']) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR' });
    const page = await ctx.newPage();
    const erros = [];
    page.on('console', (m) => m.type() === 'error' && !/status of 404/.test(m.text()) && erros.push(m.text()));
    page.on('pageerror', (e) => erros.push(String(e)));

    if (perfil === 'CONTADOR') {
      await page.goto(BASE);
      await page.screenshot({ path: `${OUT}${tela}_login.png`, fullPage: true });
      await semVazamento(page, `${tela} login`);
    }
    await entrar(page, perfil);
    const menuFixo = w >= 1024;

    for (const nome of MENUS[perfil]) {
      await irPara(page, nome, menuFixo);
      const seletor = page.getByLabel('Empresa selecionada');
      if (perfil === 'CONTADOR' && (await seletor.count()) && !(await seletor.inputValue())) {
        await seletor.selectOption('1');
        await page.waitForLoadState('networkidle');
      }
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}${tela}_${perfil.toLowerCase()}_${nome.replace(/\s+/g, '-').toLowerCase()}.png`, fullPage: true });
      await semVazamento(page, `${tela} ${perfil} ${nome}`);
    }
    if (!menuFixo) {
      await page.getByRole('button', { name: 'Abrir menu' }).click();
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${OUT}${tela}_${perfil.toLowerCase()}_menu-aberto.png` });
      check(await aparece(page.locator('aside')), `${tela} ${perfil}: menu abre como gaveta`);
      await page.keyboard.press('Escape');
    }
    check(erros.length === 0, `${tela} ${perfil}: sem erros no console${erros.length ? ` → ${erros.slice(0, 3).join(' | ')}` : ''}`);
    await ctx.close();
  }
}

// ---------------- Fluxos (desktop) ----------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR', acceptDownloads: true });
  const page = await ctx.newPage();
  await entrar(page, 'CONTADOR');

  // Aprovar a sugestão da IA (lançamento da NF 145, ABC)
  await irPara(page, 'Lançamentos', true);
  await page.getByLabel('Empresa selecionada').selectOption('1');
  await page.waitForLoadState('networkidle');
  const card = page.locator('article', { hasText: 'NF 145 Fornecedor Delta' });
  await card.getByRole('button', { name: 'Documento' }).click();
  check(await page.getByRole('complementary', { name: 'Documento para conferência' }).isVisible(), 'Fluxo: painel do documento abre ao lado');
  await page.screenshot({ path: `${OUT}fluxo_painel-documento.png`, fullPage: true });
  await card.getByRole('button', { name: 'Aprovar' }).click();
  await page.getByText(/aprovado\./).waitFor();
  check(await aparece(card.getByText('Aprovado', { exact: true })), 'Fluxo: aprovar sugestão da IA');

  // Novo lançamento manual
  await page.getByRole('button', { name: 'Novo lançamento' }).click();
  await page.getByLabel('Descrição (histórico)').fill('Compra de impressora (teste E2E)');
  await page.getByLabel('Conta da partida 1').fill('1.2.03.003 - Computadores e Periféricos');
  await page.getByLabel('Débito da partida 1').fill('1.250,00');
  await page.getByLabel('Conta da partida 2').fill('1.1.01.002 - Bancos Conta Movimento');
  await page.getByLabel('Crédito da partida 2').fill('1250');
  await page.getByRole('button', { name: 'Salvar lançamento' }).click();
  await page.getByText('Lançamento manual registrado e aprovado.').waitFor();
  check(await aparece(page.locator('article', { hasText: 'Compra de impressora (teste E2E)' })), 'Fluxo: lançamento manual com partidas');

  // Reprovar exige motivo
  const pend = page.locator('article', { hasText: 'Serviço de limpeza' });
  await pend.getByRole('button', { name: 'Reprovar' }).click();
  const botaoReprovar = page.getByRole('dialog').getByRole('button', { name: 'Reprovar' });
  check(await botaoReprovar.isDisabled(), 'Fluxo: reprovar sem motivo fica bloqueado');
  await page.getByRole('dialog').locator('textarea').fill('Valor não confere com a nota enviada.');
  await botaoReprovar.click();
  await page.getByText('Sugestão reprovada').waitFor();
  check(true, 'Fluxo: reprovar com motivo');

  // Upload de documento
  await irPara(page, 'Documentos', true);
  await page.locator('input[type=file]').setInputFiles({ name: 'nota_e2e.pdf', mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4 e2e ${Date.now()}`) });
  await page.getByRole('button', { name: 'Enviar para processamento' }).click();
  await page.getByText(/1 de 1 arquivo/).waitFor();
  check(await page.getByRole('cell', { name: /nota_e2e\.pdf/ }).first().isVisible(), 'Fluxo: upload aparece no histórico');

  // Relatório: gerar, visualizar e liberar
  await irPara(page, 'Relatórios', true);
  await page.getByLabel('Período inicial').fill('2026-10-01');
  await page.getByLabel('Período final').fill('2026-11-30');
  await page.getByRole('button', { name: 'Gerar relatório' }).click();
  await page.getByRole('dialog').getByText('Saldo final').waitFor();
  await page.screenshot({ path: `${OUT}fluxo_relatorio-balancete.png`, fullPage: true });
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: `${OUT}fluxo_relatorio-balancete.pdf`, format: 'A4' });
  await page.emulateMedia({ media: 'screen' });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Enviar ao cliente' }).first().click();
  await page.getByText(/liberado para/).waitFor();
  check(true, 'Fluxo: gerar, visualizar (PDF) e liberar relatório');

  // Empresa com CNPJ inválido
  await irPara(page, 'Empresas', true);
  await page.getByRole('button', { name: 'Nova empresa' }).click();
  await page.getByLabel('Razão social *').fill('Teste CNPJ Ltda');
  await page.getByLabel('CNPJ *').fill('12345678000190');
  await page.getByLabel('E-mail *').fill('teste@teste.com.br');
  await page.getByRole('button', { name: 'Salvar cadastro' }).click();
  const erroCnpj = await page.getByText(/CNPJ inválido/).waitFor({ timeout: 5000 }).then(() => true, () => false);
  check(erroCnpj, 'Fluxo: CNPJ inválido é recusado pelo banco');

  // Nova conta no plano
  await irPara(page, 'Plano de Contas', true);
  await page.getByRole('button', { name: 'Nova conta' }).click();
  await page.getByLabel('Código').fill('3.1.01.007');
  await page.getByLabel('Nome', { exact: true }).fill('Seguros');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await page.getByText('Conta 3.1.01.007 criada.').waitFor();
  check(true, 'Fluxo: nova conta no plano');
  await ctx.close();

  // Cliente vê o relatório liberado
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-BR' });
  const p2 = await ctx2.newPage();
  await entrar(p2, 'CLIENTE');
  await irPara(p2, 'Relatórios', false);
  check(await p2.getByRole('button', { name: 'Visualizar / PDF' }).first().isVisible(), 'Fluxo: cliente vê relatório liberado');
  await ctx2.close();
}

// ---------------- Fluxos da versão 2 (desktop) ----------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'pt-BR', acceptDownloads: true });
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(String(e)));
  await entrar(page, 'CONTADOR');

  // Busca de CNPJ e CEP: as APIs externas não são chamadas no teste; o
  // navegador recebe a resposta que o servidor daria.
  await page.route('**/api/consultas/cnpj/*', (r) => r.fulfill({ json: {
    cnpj: '19131243000197', razaoSocial: 'OPEN KNOWLEDGE BRASIL', nomeFantasia: 'REDE PELO CONHECIMENTO LIVRE', situacao: 'ATIVA', ativa: true,
    cnae: '9430800', regimeTributario: null, email: '', telefone: '(11) 2385-1939', logradouro: 'Avenida Paulista 37', numero: '37',
    complemento: 'ANDAR 4', bairro: 'Bela Vista', cidade: 'Sao Paulo', uf: 'SP', cep: '01311902', fonte: 'BrasilAPI',
  } }));
  await page.route('**/api/consultas/cep/*', (r) => r.fulfill({ json: { cep: '01311902', logradouro: 'Avenida Paulista', complemento: '', bairro: 'Bela Vista', cidade: 'São Paulo', uf: 'SP', fonte: 'ViaCEP' } }));
  await irPara(page, 'Empresas', true);
  await page.getByRole('button', { name: 'Nova empresa' }).click();
  await page.getByLabel('CNPJ *').fill('19131243000197');
  await page.getByText(/Dados preenchidos pela BrasilAPI/).waitFor();
  await page.waitForTimeout(300);
  check(await page.getByLabel('Razão social *').inputValue() === 'OPEN KNOWLEDGE BRASIL', 'v2: CNPJ preenche a razão social');
  check(await page.getByLabel('Cidade').inputValue() === 'São Paulo', 'v2: CEP corrige a cidade com acento');
  check(await page.getByLabel('Número').inputValue() === '37', 'v2: número do endereço vem do CNPJ');
  await page.getByLabel('E-mail *').fill('contato@ok.org.br');
  await page.getByLabel('Começar vazio e importar um CSV').check();
  await page.screenshot({ path: `${OUT}v2_empresa-busca-cnpj.png`, fullPage: true });
  await page.getByRole('button', { name: 'Salvar cadastro' }).click();
  await page.getByText(/OPEN KNOWLEDGE BRASIL cadastrada com o plano de contas vazio/).waitFor();
  check(true, 'v2: empresa salva com dados da consulta');

  // Acessos do cliente (RF05)
  await page.getByRole('button', { name: 'Acessos de OPEN KNOWLEDGE BRASIL' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Novo acesso' }).click();
  await page.getByRole('dialog').getByLabel('Nome').fill('Responsável OKBR');
  await page.getByRole('dialog').getByLabel('E-mail de login').fill('okbr@ok.org.br');
  await page.getByRole('dialog').getByRole('button', { name: 'Criar acesso' }).click();
  await page.getByText(/Acesso criado\. Senha provisória/).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Redefinir senha' }).click();
  await page.getByRole('dialog', { name: /Redefinir senha/ }).getByRole('button', { name: 'Redefinir' }).click();
  await page.getByText(/redefinida para/).waitFor();
  await page.screenshot({ path: `${OUT}v2_acessos-cliente.png` });
  check(true, 'v2: criar acesso e redefinir senha do cliente');
  await page.keyboard.press('Escape');

  // Importação do plano (RF07)
  await irPara(page, 'Plano de Contas', true);
  const okbr = await page.getByLabel('Empresa selecionada').locator('option', { hasText: 'REDE PELO CONHECIMENTO' }).getAttribute('value');
  await page.getByLabel('Empresa selecionada').selectOption(okbr);
  await page.getByText('Plano de contas vazio').waitFor();
  await page.getByRole('button', { name: 'Importar CSV' }).first().click();
  const csv = 'codigo;nome;tipo;natureza;analitica\n1;ATIVO;ATIVO;D;N\n1.1;Ativo Circulante;;;N\n1.1.01;Disponível;;;N\n1.1.01.001;Caixa;;;S\n2;PASSIVO;PASSIVO;C;N\n2.1;Fornecedores;;;S';
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles({ name: 'plano.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByText('Tudo certo. Clique em Importar para gravar.').waitFor();
  await page.screenshot({ path: `${OUT}v2_importar-plano-previa.png` });
  await page.getByRole('dialog').getByRole('button', { name: 'Importar', exact: true }).click();
  await page.getByText(/Plano importado: 6 conta/).waitFor();
  check(true, 'v2: importação do plano com prévia');

  // XML de NF-e → fila de segundo plano → fila de revisão → aprovação
  await irPara(page, 'Documentos', true);
  await page.getByLabel('Empresa selecionada').selectOption('1');
  await page.waitForLoadState('networkidle');
  const xml = gerarNFe({ numero: '6001', itens: [{ descricao: 'Cadeira de escritório', ncm: '94013000', cfop: '5102', quantidade: 4, valor: 1596 }] });
  await page.locator('#upload-documentos input[type=file]').setInputFiles({ name: 'nfe_6001.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await page.getByRole('button', { name: 'Enviar para processamento' }).click();
  await page.getByText(/Na fila de leitura automática/).waitFor();
  const linha = page.locator('tr', { hasText: 'nfe_6001.xml' });
  await linha.getByText('Importado').waitFor({ timeout: 20000 });
  check(true, 'v2: XML lido em segundo plano e status atualizado sozinho');
  await page.screenshot({ path: `${OUT}v2_documentos-xml-importado.png`, fullPage: true });

  await irPara(page, 'Fila de revisão', true);
  const item = page.locator('li', { hasText: 'NF-e nº 6001' });
  await item.waitFor();
  await page.screenshot({ path: `${OUT}v2_fila-revisao.png`, fullPage: true });
  await item.getByRole('button', { name: 'Revisar' }).click();
  const painel = page.getByRole('complementary', { name: 'Documento para conferência' });
  await painel.waitFor();
  await painel.locator('pre').getByText(/infNFe/).first().waitFor();
  check(await painel.getByRole('cell', { name: /Cadeira de escritório/ }).isVisible(), 'v2: XML e dados extraídos ao lado da sugestão (RF21)');
  await page.screenshot({ path: `${OUT}v2_revisao-lado-a-lado.png`, fullPage: true });
  await painel.getByRole('button', { name: 'Aprovar' }).click();
  await page.getByText(/aprovado\./).waitFor();
  check(true, 'v2: aprovação a partir da fila');

  await irPara(page, 'Auditoria', true);
  await page.locator('main ol').getByText('Alteração').first().waitFor();
  await page.screenshot({ path: `${OUT}v2_auditoria-contador.png`, fullPage: true });
  check(await aparece(page.getByText(/Lançamento #\d+/).first()), 'v2: trilha de auditoria lista os eventos');
  check(erros.length === 0, `v2 contador: sem erros de página${erros.length ? ` → ${erros.join(' | ')}` : ''}`);
  await ctx.close();
}
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-BR' });
  const page = await ctx.newPage();
  await entrar(page, 'ADMIN');
  await irPara(page, 'Usuários e acessos', false);
  await page.getByRole('button', { name: 'Novo contador' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Nome completo').fill('Contador Teste E2E');
  await dlg.getByLabel('E-mail de login').fill('contador.e2e@agilcontabil.com.br');
  await dlg.getByLabel('Registro no CRC').fill('SP-999999/O-9');
  await dlg.getByRole('checkbox').first().check();
  await page.screenshot({ path: `${OUT}v2_admin-novo-contador-celular.png` });
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await page.getByText(/Contador Teste E2E cadastrado/).waitFor();
  await semVazamento(page, 'v2 admin celular: usuários');
  check(true, 'v2: administrador cadastra contador com carteira');
  await ctx.close();
}

await browser.close();
const relatorio = [`OK (${ok.length}):`, ...ok.map((m) => `  ✓ ${m}`), `FALHAS (${falhas.length}):`, ...falhas.map((m) => `  ✗ ${m}`)].join('\n');
writeFileSync(`${OUT}resultado.txt`, relatorio);
console.log(relatorio);
process.exit(falhas.length ? 1 : 0);
