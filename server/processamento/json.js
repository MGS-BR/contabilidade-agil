import { ErroLeitura } from './nfe.js';

/**
 * Importação de lançamentos em JSON (RN04): sem IA. Formatos aceitos
 * (exemplo completo em docs/FORMATO-JSON.md):
 *
 *   { "lancamentos": [ { "data": "2026-11-10", "descricao": "...",
 *                        "partidas": [ { "conta": "1.1.01.001", "tipo": "D", "valor": 150.00, "historico": "..." },
 *                                      { "conta": "4.1.01.001", "tipo": "C", "valor": 150.00 } ] } ] }
 *
 * Também aceita a lista direto ([ {...}, {...} ]) ou um lançamento só
 * ({ "data", "descricao", "partidas" }). "itens" vale como "partidas";
 * "debito"/"credito" valem como tipo + valor.
 */
const MAX_LANCAMENTOS = 500;

export function pareceJsonContabil(j) {
  const l = Array.isArray(j) ? j : Array.isArray(j?.lancamentos) ? j.lancamentos : [j];
  return l.length > 0 && l.every((x) => x && typeof x === 'object' && (Array.isArray(x.partidas) || Array.isArray(x.itens)));
}

function lerValor(v) {
  if (typeof v === 'number') return v;
  const t = String(v ?? '').trim();
  if (!t) return NaN;
  // "1.234,56" (BR) ou "1234.56"
  return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
}

export function lerJsonContabil(buffer) {
  let j;
  try {
    j = JSON.parse(buffer.toString('utf8').replace(/^﻿/, ''));
  } catch (err) {
    throw new ErroLeitura(`JSON inválido: ${err.message}`);
  }
  const brutos = Array.isArray(j) ? j : Array.isArray(j?.lancamentos) ? j.lancamentos : [j];
  if (!brutos.length) throw new ErroLeitura('O JSON não tem lançamentos.');
  if (brutos.length > MAX_LANCAMENTOS) throw new ErroLeitura(`O JSON tem ${brutos.length} lançamentos; o limite por arquivo é ${MAX_LANCAMENTOS}.`);

  const erros = [];
  const lancamentos = brutos.map((b, i) => {
    const n = i + 1;
    if (!b || typeof b !== 'object') {
      erros.push(`Lançamento ${n}: formato inválido.`);
      return null;
    }
    const data = String(b.data || '').slice(0, 10);
    const descricao = String(b.descricao || b.historico || '').trim().slice(0, 255);
    const partidasBrutas = Array.isArray(b.partidas) ? b.partidas : Array.isArray(b.itens) ? b.itens : [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(Date.parse(data))) erros.push(`Lançamento ${n}: data inválida (use AAAA-MM-DD).`);
    if (!descricao) erros.push(`Lançamento ${n}: informe a descrição.`);
    if (partidasBrutas.length < 2) erros.push(`Lançamento ${n}: precisa de ao menos duas partidas.`);

    let debitos = 0;
    let creditos = 0;
    const itens = partidasBrutas.map((p, k) => {
      let tipo = String(p?.tipo || '').toUpperCase().slice(0, 1);
      let valor = lerValor(p?.valor);
      if (!tipo && p?.debito !== undefined) [tipo, valor] = ['D', lerValor(p.debito)];
      if (!tipo && p?.credito !== undefined) [tipo, valor] = ['C', lerValor(p.credito)];
      const conta = String(p?.conta || '').trim();
      if (!conta) erros.push(`Lançamento ${n}, partida ${k + 1}: informe a conta.`);
      if (!['D', 'C'].includes(tipo)) erros.push(`Lançamento ${n}, partida ${k + 1}: tipo deve ser D ou C.`);
      if (!(valor > 0)) erros.push(`Lançamento ${n}, partida ${k + 1}: valor deve ser maior que zero.`);
      valor = Math.round(valor * 100) / 100;
      if (tipo === 'D') debitos += valor;
      if (tipo === 'C') creditos += valor;
      return { conta, tipo, valor, historico: p?.historico ? String(p.historico).slice(0, 255) : null };
    });
    if (Math.abs(debitos - creditos) > 0.005) {
      erros.push(`Lançamento ${n}: débitos (${debitos.toFixed(2)}) diferentes de créditos (${creditos.toFixed(2)}).`);
    }
    return { data, descricao, itens, valor: Math.round(debitos * 100) / 100 };
  });

  if (erros.length) {
    const mostrar = erros.slice(0, 8).join(' ');
    throw new ErroLeitura(erros.length > 8 ? `${mostrar} (+${erros.length - 8} erro(s))` : mostrar);
  }
  const total = lancamentos.reduce((s, l) => s + l.valor, 0);
  return {
    dados: {
      documento: 'JSON contábil',
      quantidadeLancamentos: lancamentos.length,
      valorTotal: Math.round(total * 100) / 100,
      periodo: { inicio: lancamentos.map((l) => l.data).sort()[0], fim: lancamentos.map((l) => l.data).sort().at(-1) },
      avisos: [],
    },
    lancamentos: lancamentos.map(({ valor, ...l }) => l),
  };
}
