/**
 * Teste de digitação em TODOS os campos de texto das telas e janelas
 * (modais) dos três perfis: clica no campo, digita uma sequência
 * caractere por caractere e confere que (1) o foco continua no campo e
 * (2) todos os caracteres entraram. Pega o defeito "o campo perde o foco
 * a cada tecla".
 *
 * Uso: BASE_URL=http://localhost:5173 node tests/foco.mjs
 * (servidor rodando com um banco de demonstração recém-zerado)
 */
import { chromium } from 'playwright-core';

const BASE = process.env.BASE_URL || 'http://localhost:5173';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const CONTAS = {
  ADMIN: ['fernanda.rocha@agilcontabil.com.br', 'Admin'],
  CONTADOR: ['carlos.silva@agilcontabil.com.br', 'Contador'],
  CLIENTE: ['joao@abccomercio.com.br', 'Cliente'],
};

const falhas = [];
let testados = 0;

async function entrar(page, perfil) {
  const [email, aba] = CONTAS[perfil];
  await page.goto(BASE);
  await page.getByRole('button', { name: aba, exact: true }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill('senha123');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.locator('aside').first().waitFor();
}

async function irPara(page, item) {
  const menu = page.getByRole('button', { name: 'Abrir menu' });
  if (await menu.isVisible()) await menu.click();
  await page.locator('aside').getByRole('button', { name: item, exact: true }).click();
  await page.waitForLoadState('networkidle');
}

const NAO_TEXTO = new Set(['checkbox', 'radio', 'file', 'date', 'hidden', 'submit', 'button', 'range', 'color']);

/** Digita em cada campo de texto do escopo e confere foco e conteúdo. */
async function testarCampos(page, escopo, tela) {
  const campos = escopo.locator('input, textarea');
  const n = await campos.count();
  let nesta = 0;
  for (let i = 0; i < n; i++) {
    const el = campos.nth(i);
    if (!(await el.isVisible()) || !(await el.isEditable())) continue;
    const info = await el.evaluate((e) => ({
      tipo: (e.getAttribute('type') || 'text').toLowerCase(),
      numerico: e.inputMode === 'numeric' || e.type === 'number' || e.inputMode === 'tel',
      nome: e.getAttribute('aria-label') || e.closest('label')?.innerText?.split('\n')[0] || e.placeholder || e.name || `campo ${e.tagName}`,
    }));
    if (NAO_TEXTO.has(info.tipo)) continue;
    const original = await el.inputValue();
    await el.click();
    await el.press('End');
    const antes = (await el.inputValue()).replace(/\D/g, info.numerico ? '' : '$&').length;
    const texto = info.numerico ? '4321' : 'abcde';
    await page.keyboard.type(texto, { delay: 25 });
    const focado = await el.evaluate((e) => e === document.activeElement).catch(() => false);
    const valor = await el.inputValue().catch(() => '');
    const depois = info.numerico ? valor.replace(/\D/g, '').length : valor.length;
    const entrou = info.numerico ? depois >= Math.min(antes + 4, 4) : valor.includes(texto);
    // Devolve o valor original (buscas e filtros não podem ficar com o texto do teste).
    if (focado) await el.fill(original).catch(() => {});
    testados++;
    nesta++;
    if (!focado || !entrou) falhas.push(`${tela} › "${info.nome.trim()}": ${!focado ? 'perdeu o foco' : ''}${!focado && !entrou ? ' e ' : ''}${!entrou ? `texto incompleto ("${valor}")` : ''}`);
  }
  console.log(`  ${tela}: ${nesta} campo(s)`);
}

const dialogo = (page) => page.getByRole('dialog').last();
async function fecharDialogos(page) {
  for (let i = 0; i < 3 && (await page.getByRole('dialog').count()); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
  }
}

/** Abre algo pelo clique e testa os campos do modal (ou da página). */
async function abrirETestar(page, tela, abrir, { modal = true } = {}) {
  try {
    await abrir();
    await page.waitForTimeout(300);
    await testarCampos(page, modal ? dialogo(page) : page.locator('main'), tela);
  } catch (err) {
    falhas.push(`${tela}: não foi possível abrir (${String(err.message).split('\n')[0]})`);
  }
  await fecharDialogos(page);
}

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });

for (const largura of [1440, 390]) {
  console.log(`\n=== Largura ${largura}px`);
  const ctx = await browser.newContext({ viewport: { width: largura, height: largura > 500 ? 900 : 844 }, locale: 'pt-BR' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);

  // Login
  await page.goto(BASE);
  await testarCampos(page, page.locator('form'), 'Login');

  // ---------- ADMIN
  await entrar(page, 'ADMIN');
  await irPara(page, 'Usuários e acessos');
  await testarCampos(page, page.locator('main'), 'Admin › Usuários (busca)');
  await page.getByRole('searchbox', { name: 'Buscar usuários' }).fill('');
  await abrirETestar(page, 'Admin › Novo contador', () => page.getByRole('button', { name: 'Novo contador' }).click());
  await abrirETestar(page, 'Admin › Novo administrador', () => page.getByRole('button', { name: 'Novo administrador' }).click());
  await abrirETestar(page, 'Admin › Editar contador', () => page.getByRole('button', { name: 'Editar' }).nth(1).click());
  await abrirETestar(page, 'Admin › Redefinir senha', () => page.getByRole('button', { name: 'Redefinir senha' }).first().click());
  await irPara(page, 'Auditoria');
  await testarCampos(page, page.locator('main'), 'Admin › Auditoria');
  await page.getByRole('button', { name: /Sair/ }).last().click().catch(() => {});
  await ctx.clearCookies();
  await page.evaluate(() => localStorage.clear());

  // ---------- CONTADOR
  await entrar(page, 'CONTADOR');
  await irPara(page, 'Empresas');
  await testarCampos(page, page.locator('main'), 'Contador › Empresas (busca)');
  await abrirETestar(page, 'Contador › Nova empresa', () => page.getByRole('button', { name: 'Nova empresa' }).click(), { modal: false });
  await page.getByRole('button', { name: 'Cancelar' }).click().catch(() => {});
  await abrirETestar(page, 'Contador › Editar empresa', () => page.getByRole('button', { name: /^Editar / }).first().click(), { modal: false });
  await page.getByRole('button', { name: 'Cancelar' }).click().catch(() => {});
  await abrirETestar(page, 'Contador › Acessos (novo acesso)', async () => {
    await page.getByRole('button', { name: /^Acessos de / }).first().click();
    await dialogo(page).getByRole('button', { name: 'Novo acesso' }).click();
  });
  await abrirETestar(page, 'Contador › Acessos (editar)', async () => {
    await page.getByRole('button', { name: /^Acessos de / }).first().click();
    await dialogo(page).getByRole('button', { name: /^Editar / }).first().click();
  });
  await abrirETestar(page, 'Contador › Acessos (redefinir senha)', async () => {
    await page.getByRole('button', { name: /^Acessos de / }).first().click();
    await dialogo(page).getByRole('button', { name: 'Redefinir senha' }).first().click();
  });

  await irPara(page, 'Plano de Contas');
  await page.getByLabel('Empresa selecionada').selectOption('1');
  await page.waitForLoadState('networkidle');
  await testarCampos(page, page.locator('main'), 'Contador › Plano (busca)');
  await abrirETestar(page, 'Contador › Nova conta', () => page.getByRole('button', { name: 'Nova conta' }).click(), { modal: false });
  await page.getByRole('button', { name: 'Cancelar' }).first().click().catch(() => {});
  await abrirETestar(page, 'Contador › Editar conta', async () => {
    await page.getByRole('button', { name: /^Editar \d/ }).first().click();
  });

  await irPara(page, 'Lançamentos');
  await testarCampos(page, page.locator('main'), 'Contador › Lançamentos (filtros)');
  await abrirETestar(page, 'Contador › Novo lançamento', () => page.getByRole('button', { name: 'Novo lançamento' }).click(), { modal: false });
  await page.getByRole('button', { name: 'Cancelar' }).first().click().catch(() => {});
  await abrirETestar(page, 'Contador › Corrigir lançamento', () => page.getByRole('button', { name: 'Corrigir' }).first().click(), { modal: false });
  await page.getByRole('button', { name: 'Cancelar' }).first().click().catch(() => {});
  await abrirETestar(page, 'Contador › Reprovar (justificativa)', () => page.getByRole('button', { name: 'Reprovar' }).first().click());
  await abrirETestar(page, 'Contador › Exportar CSV', () => page.getByRole('button', { name: 'Exportar CSV' }).click());

  await irPara(page, 'Documentos');
  await testarCampos(page, page.locator('main'), 'Contador › Documentos (busca)');
  await abrirETestar(page, 'Contador › Rejeitar documento', () => page.getByRole('button', { name: /^Rejeitar / }).first().click());

  await irPara(page, 'Relatórios');
  await testarCampos(page, page.locator('main'), 'Contador › Relatórios');
  await irPara(page, 'Fila de revisão');
  await testarCampos(page, page.locator('main'), 'Contador › Fila de revisão');
  await irPara(page, 'Auditoria');
  await testarCampos(page, page.locator('main'), 'Contador › Auditoria');
  await page.evaluate(() => localStorage.clear());

  // ---------- CLIENTE
  await entrar(page, 'CLIENTE');
  await testarCampos(page, page.locator('main'), 'Cliente › Meu Painel');
  await irPara(page, 'Enviar Documentos');
  await testarCampos(page, page.locator('main'), 'Cliente › Enviar Documentos');
  await irPara(page, 'Relatórios');
  await testarCampos(page, page.locator('main'), 'Cliente › Relatórios');
  await page.evaluate(() => localStorage.clear());
  await ctx.close();
}
await browser.close();

console.log(`\n${testados} campos testados, ${falhas.length} com problema`);
for (const f of falhas) console.log(`  ✗ ${f}`);
process.exit(falhas.length ? 1 : 0);
