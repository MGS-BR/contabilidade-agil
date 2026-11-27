import { XMLParser } from 'fast-xml-parser';
import { resolverConta } from './contas.js';

/**
 * Leitura direta do XML da NF-e / NFC-e (RF13, RN04): sem OCR e sem IA.
 * Extrai os dados da nota e monta a sugestão de lançamento por regras
 * contábeis fixas, conferidas depois pelo contador (RN01).
 *
 *   Venda (empresa = emitente, saída):  D Clientes/Caixa/Bancos  C Venda de Produtos
 *   Compra (empresa = destinatário):    D Estoque/Uso e consumo/Imobilizado  C Fornecedores/Caixa/Bancos
 */

export class ErroLeitura extends Error {}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false, // mantém zeros à esquerda (CNPJ, chave, CFOP)
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true, // &amp; etc. (DOCTYPE é recusado antes, ver lerNFe)
  isArray: (nome) => ['det', 'detPag'].includes(nome),
});

const lista = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const txt = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? String(v['#text'] ?? '') : String(v)).trim();
const num = (v) => {
  const n = Number(txt(v));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};
const doc = (o) => txt(o?.CNPJ) || txt(o?.CPF);

const FORMAS_PAGAMENTO = {
  '01': 'Dinheiro', '02': 'Cheque', '03': 'Cartão de crédito', '04': 'Cartão de débito', '05': 'Crédito loja',
  10: 'Vale alimentação', 11: 'Vale refeição', 12: 'Vale presente', 13: 'Vale combustível', 15: 'Boleto',
  16: 'Depósito bancário', 17: 'PIX', 18: 'Transferência', 19: 'Programa de fidelidade', 90: 'Sem pagamento', 99: 'Outros',
};
// Forma de pagamento → conta da contrapartida (à vista). O resto fica a prazo.
const CONTA_PAGAMENTO = { '01': 'CAIXA', 16: 'BANCOS', 17: 'BANCOS', 18: 'BANCOS' };

// CFOPs de entrada que não são mercadoria para revenda.
const CFOP_USO_CONSUMO = new Set(['1407', '2407', '1556', '2556', '3556']);
const CFOP_IMOBILIZADO = new Set(['1406', '2406', '1551', '2551', '3551']);

/** Lê o XML e devolve os dados da nota (lança ErroLeitura se não der). */
export function lerNFe(buffer) {
  const xml = buffer.toString('utf8').replace(/^﻿/, '');
  if (!xml.trim().startsWith('<')) throw new ErroLeitura('O arquivo não é um XML.');
  // NF-e nunca tem DOCTYPE; recusar evita ataques de entidades (XXE, "billion laughs").
  if (/<!DOCTYPE/i.test(xml)) throw new ErroLeitura('XML com DOCTYPE não é aceito.');
  let raiz;
  try {
    raiz = parser.parse(xml, true);
  } catch (err) {
    throw new ErroLeitura('XML malformado ou incompleto: o arquivo pode estar corrompido. Baixe o XML de novo no portal da SEFAZ ou do emissor.');
  }
  const nfe = raiz?.nfeProc?.NFe || raiz?.NFe;
  const inf = nfe?.infNFe;
  if (!inf) throw new ErroLeitura('O XML não é de uma NF-e (não tem o grupo infNFe).');

  const ide = inf.ide || {};
  const tot = inf.total?.ICMSTot || {};
  const prot = raiz?.nfeProc?.protNFe?.infProt;
  const chave = txt(prot?.chNFe) || txt(inf['@Id']).replace(/^NFe/, '');
  const dataEmissao = (txt(ide.dhEmi) || txt(ide.dEmi)).slice(0, 10);
  const valorTotal = num(tot.vNF);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataEmissao)) throw new ErroLeitura('A NF-e não tem data de emissão legível.');
  if (!(valorTotal > 0)) throw new ErroLeitura('A NF-e não tem valor total (vNF) maior que zero.');
  if (!doc(inf.emit)) throw new ErroLeitura('A NF-e não identifica o emitente.');

  const itens = lista(inf.det).map((d) => ({
    descricao: txt(d.prod?.xProd),
    ncm: txt(d.prod?.NCM),
    cfop: txt(d.prod?.CFOP),
    quantidade: Number(txt(d.prod?.qCom)) || 0,
    valor: num(d.prod?.vProd),
  }));
  const troco = num(inf.pag?.vTroco);
  const pagamentos = lista(inf.pag?.detPag).map((p) => {
    const codigo = txt(p.tPag).padStart(2, '0');
    return { codigo, forma: FORMAS_PAGAMENTO[codigo] || FORMAS_PAGAMENTO[Number(codigo)] || `Código ${codigo}`, valor: num(p.vPag) };
  });

  return {
    documento: txt(ide.mod) === '65' ? 'NFC-e' : 'NF-e',
    modelo: txt(ide.mod),
    numero: txt(ide.nNF),
    serie: txt(ide.serie),
    chave: /^\d{44}$/.test(chave) ? chave : null,
    dataEmissao,
    naturezaOperacao: txt(ide.natOp),
    tipoNota: txt(ide.tpNF) === '0' ? 'Entrada' : 'Saída',
    emitente: { documento: doc(inf.emit), nome: txt(inf.emit?.xNome) },
    destinatario: inf.dest ? { documento: doc(inf.dest), nome: txt(inf.dest?.xNome) } : null,
    valorProdutos: num(tot.vProd),
    valorFrete: num(tot.vFrete),
    valorDesconto: num(tot.vDesc),
    valorIcms: num(tot.vICMS),
    valorIpi: num(tot.vIPI),
    valorTotal,
    pagamentos,
    troco,
    itens,
    protocolo: prot ? { status: txt(prot.cStat), mensagem: txt(prot.xMotivo), numero: txt(prot.nProt) } : null,
  };
}

/** Agrupa os pagamentos à vista por conta; o restante fica a prazo. */
function contrapartidas(nota) {
  const porConta = new Map();
  let vista = 0;
  for (const p of nota.pagamentos) {
    const conta = CONTA_PAGAMENTO[p.codigo] || CONTA_PAGAMENTO[Number(p.codigo)];
    if (!conta) continue;
    porConta.set(conta, (porConta.get(conta) || 0) + p.valor);
    vista += p.valor;
  }
  if (nota.troco > 0 && porConta.has('CAIXA')) {
    porConta.set('CAIXA', porConta.get('CAIXA') - nota.troco);
    vista -= nota.troco;
  }
  const arred = (v) => Math.round(v * 100) / 100;
  vista = arred(vista);
  // Pagamento incoerente com o total: trata tudo como a prazo.
  if (vista < 0 || vista > nota.valorTotal + 0.009) return [['PRAZO', nota.valorTotal]];
  const partes = [...porConta.entries()].map(([c, v]) => [c, arred(v)]).filter(([, v]) => v > 0);
  const prazo = arred(nota.valorTotal - vista);
  if (prazo > 0) partes.push(['PRAZO', prazo]);
  return partes;
}

/**
 * Monta a sugestão de lançamento para a empresa. Devolve
 * { dados, lancamentos, confianca } — dados é o que vai para
 * analise_documento.dados_extraidos.
 */
export function sugerirLancamentoNFe(nota, { cnpjEmpresa, plano }) {
  const avisos = [];
  let confianca = 100;
  const daEmpresa = (d) => d && d.replace(/\D/g, '') === cnpjEmpresa;
  const emitida = daEmpresa(nota.emitente.documento);
  const recebida = daEmpresa(nota.destinatario?.documento);
  if (!emitida && !recebida) {
    throw new ErroLeitura(
      `A NF-e não é desta empresa: emitente ${nota.emitente.documento || '—'}, destinatário ${nota.destinatario?.documento || '—'}.`,
    );
  }
  if (nota.protocolo && !['100', '150'].includes(nota.protocolo.status)) {
    throw new ErroLeitura(`A NF-e não está autorizada pela SEFAZ (${nota.protocolo.status} — ${nota.protocolo.mensagem || 'sem descrição'}).`);
  }
  if (!nota.protocolo) {
    avisos.push('XML sem protocolo de autorização da SEFAZ: confira se a nota foi autorizada.');
    confianca -= 15;
  }

  const venda = emitida && nota.tipoNota === 'Saída';
  if (emitida && !venda) {
    avisos.push('Nota de entrada emitida pela própria empresa (ex.: devolução ou importação): confira as contas.');
    confianca -= 30;
  }

  // Lado "do produto"
  let ladoProduto;
  let regra;
  if (venda) {
    ladoProduto = 'VENDA_PRODUTOS';
    regra = 'Venda de mercadorias';
  } else {
    const cfops = new Set(nota.itens.map((i) => i.cfop));
    const todos = (conj) => cfops.size > 0 && [...cfops].every((c) => conj.has(c));
    if (todos(CFOP_USO_CONSUMO)) {
      ladoProduto = 'USO_CONSUMO';
      regra = 'Compra para uso e consumo (CFOP)';
      confianca -= 10;
    } else if (todos(CFOP_IMOBILIZADO)) {
      ladoProduto = 'IMOBILIZADO';
      regra = 'Compra para o ativo imobilizado (CFOP)';
      confianca -= 10;
    } else {
      ladoProduto = 'ESTOQUE';
      regra = 'Compra de mercadorias para revenda';
      if ([...cfops].some((c) => CFOP_USO_CONSUMO.has(c) || CFOP_IMOBILIZADO.has(c))) {
        avisos.push('A nota mistura mercadorias para revenda com itens de consumo/imobilizado: confira a classificação.');
        confianca -= 20;
      }
    }
  }

  const resolvidas = new Map();
  const conta = (chave) => {
    if (!resolvidas.has(chave)) resolvidas.set(chave, resolverConta(plano, chave));
    return resolvidas.get(chave);
  };
  const ladoPrazo = venda ? 'CLIENTES' : 'FORNECEDORES';
  const historico = `${nota.documento} nº ${nota.numero}${nota.serie ? ` série ${nota.serie}` : ''}`;
  const parceiro = venda ? nota.destinatario?.nome || 'consumidor final' : nota.emitente.nome;

  const partidas = [];
  const faltando = [];
  const produto = conta(ladoProduto);
  if (!produto) faltando.push(ladoProduto);
  for (const [chave, valor] of contrapartidas(nota)) {
    const c = conta(chave === 'PRAZO' ? ladoPrazo : chave);
    if (!c) {
      faltando.push(chave === 'PRAZO' ? ladoPrazo : chave);
      continue;
    }
    partidas.push({ conta: c.codigo, tipo: venda ? 'D' : 'C', valor, historico });
  }
  if (produto) partidas.push({ conta: produto.codigo, tipo: venda ? 'C' : 'D', valor: nota.valorTotal, historico });

  const porNome = [...resolvidas.values()].filter((c) => c?.porNome);
  if (porNome.length) {
    confianca -= 15;
    avisos.push(`Conta(s) escolhida(s) pelo nome, porque o plano da empresa não usa o código padrão: ${porNome.map((c) => `${c.codigo} ${c.nome}`).join(', ')}.`);
  }

  const dados = {
    ...nota,
    itens: nota.itens.slice(0, 50),
    totalItens: nota.itens.length,
    operacao: venda ? 'Venda' : 'Compra',
    regra,
    avisos,
  };

  if (faltando.length) {
    const nomes = { CAIXA: 'Caixa', BANCOS: 'Bancos', CLIENTES: 'Clientes', FORNECEDORES: 'Fornecedores', ESTOQUE: 'Estoque', USO_CONSUMO: 'Material de uso e consumo', IMOBILIZADO: 'Imobilizado', VENDA_PRODUTOS: 'Venda de produtos' };
    dados.avisos = [...avisos, `Sem sugestão de lançamento: o plano de contas não tem conta para ${[...new Set(faltando)].map((f) => nomes[f]).join(', ')}. Faça o lançamento manual.`];
    return { dados, lancamentos: [], confianca: null };
  }

  return {
    dados,
    confianca: Math.max(confianca, 0),
    lancamentos: [{
      data: nota.dataEmissao,
      descricao: `${historico} — ${venda ? 'venda para' : 'compra de'} ${parceiro}`.slice(0, 255),
      itens: [...partidas.filter((p) => p.tipo === 'D'), ...partidas.filter((p) => p.tipo === 'C')],
    }],
  };
}
