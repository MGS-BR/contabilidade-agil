import { semAcento } from './processamento/contas.js';

/**
 * Leitura do plano de contas em CSV para importação (RF07).
 *
 * Cabeçalho obrigatório com pelo menos "codigo" e "nome"; opcionais
 * "tipo", "natureza", "analitica" e "ativa". Separador ; , ou TAB
 * (detectado pelo cabeçalho). Exemplo (o mesmo formato da exportação):
 *
 *   codigo;nome;tipo;natureza;analitica
 *   1;ATIVO;ATIVO;D;N
 *   1.1;Ativo Circulante;;;N
 *   1.1.01.001;Caixa;;;S
 *
 * Subcontas herdam tipo e natureza da conta superior; a coluna analitica
 * vazia é deduzida (é analítica se ninguém do arquivo for subconta dela).
 */
export const CABECALHO_CSV = ['codigo', 'nome', 'tipo', 'natureza', 'analitica', 'ativa'];

const TIPOS = {
  ativo: 'ATIVO', passivo: 'PASSIVO', patrimonio: 'PATRIMONIO', 'patrimonio liquido': 'PATRIMONIO', pl: 'PATRIMONIO',
  receita: 'RECEITA', receitas: 'RECEITA', despesa: 'DESPESA', despesas: 'DESPESA', custo: 'DESPESA', custos: 'DESPESA',
};
const NATUREZAS = { d: 'D', devedora: 'D', debito: 'D', c: 'C', credora: 'C', credito: 'C' };
const SIM = new Set(['s', 'sim', 'a', 'analitica', 'true', '1', 'x']);
const NAO = new Set(['n', 'nao', 'sintetica', 'false', '0']);

function dividirLinha(linha, sep) {
  const campos = [];
  let atual = '';
  let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (aspas) {
      if (ch === '"' && linha[i + 1] === '"') { atual += '"'; i++; }
      else if (ch === '"') aspas = false;
      else atual += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) { campos.push(atual); atual = ''; }
    else atual += ch;
  }
  campos.push(atual);
  return campos.map((c) => c.trim());
}

/** Devolve { contas, erros }. Cada conta: { linha, codigo, nome, tipo, natureza, analitica, ativa }. */
export function lerPlanoCsv(texto) {
  const linhas = String(texto || '').replace(/^﻿/, '').split(/\r?\n/);
  const erros = [];
  const idxCab = linhas.findIndex((l) => l.trim() !== '');
  if (idxCab < 0) return { contas: [], erros: ['O arquivo está vazio.'] };
  const bruto = linhas[idxCab];
  const sep = [';', '\t', ','].map((s) => [s, bruto.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const cab = dividirLinha(bruto, sep).map((c) => semAcento(c).replace(/[^a-z]/g, ''));
  const col = (nomes) => cab.findIndex((c) => nomes.includes(c));
  const ix = {
    codigo: col(['codigo', 'cod', 'conta', 'classificacao']),
    nome: col(['nome', 'descricao', 'nomedaconta']),
    tipo: col(['tipo', 'grupo']),
    natureza: col(['natureza']),
    analitica: col(['analitica', 'analiticasintetica', 'nivel']),
    ativa: col(['ativa', 'situacao']),
  };
  if (ix.codigo < 0 || ix.nome < 0) {
    return { contas: [], erros: ['Cabeçalho inválido: a primeira linha precisa ter as colunas "codigo" e "nome" (veja o modelo).'] };
  }

  const contas = [];
  const vistos = new Set();
  for (let i = idxCab + 1; i < linhas.length; i++) {
    if (!linhas[i].trim()) continue;
    const n = i + 1;
    const c = dividirLinha(linhas[i], sep);
    const v = (k) => (ix[k] >= 0 ? c[ix[k]] || '' : '');
    const codigo = v('codigo').replace(/\s/g, '');
    const nome = v('nome');
    if (!/^[0-9]+(\.[0-9]+)*$/.test(codigo)) { erros.push(`Linha ${n}: código "${codigo}" inválido (use o formato 1.1.01.001).`); continue; }
    if (vistos.has(codigo)) { erros.push(`Linha ${n}: o código ${codigo} aparece mais de uma vez.`); continue; }
    if (!nome) { erros.push(`Linha ${n}: informe o nome da conta ${codigo}.`); continue; }
    if (nome.length > 120) { erros.push(`Linha ${n}: nome da conta ${codigo} passa de 120 caracteres.`); continue; }
    const tipoBruto = semAcento(v('tipo'));
    const tipo = tipoBruto ? TIPOS[tipoBruto] : null;
    if (tipoBruto && !tipo) { erros.push(`Linha ${n}: tipo "${v('tipo')}" inválido (ATIVO, PASSIVO, PATRIMONIO, RECEITA ou DESPESA).`); continue; }
    const natBruta = semAcento(v('natureza'));
    const natureza = natBruta ? NATUREZAS[natBruta] : null;
    if (natBruta && !natureza) { erros.push(`Linha ${n}: natureza "${v('natureza')}" inválida (D ou C).`); continue; }
    const anBruto = semAcento(v('analitica'));
    const analitica = SIM.has(anBruto) ? true : NAO.has(anBruto) ? false : null;
    const atBruto = semAcento(v('ativa'));
    const ativa = NAO.has(atBruto) || atBruto === 'inativa' ? false : true;
    vistos.add(codigo);
    contas.push({ linha: n, codigo, nome, tipo, natureza, analitica, ativa });
  }
  if (!contas.length && !erros.length) erros.push('O arquivo não tem contas abaixo do cabeçalho.');
  // Dedução de "analítica" e ordem de criação (pais antes dos filhos).
  const codigos = new Set(contas.map((c) => c.codigo));
  for (const c of contas) {
    if (c.analitica === null) c.analitica = ![...codigos].some((o) => o.startsWith(`${c.codigo}.`));
  }
  contas.sort((a, b) => a.codigo.split('.').length - b.codigo.split('.').length);
  return { contas, erros };
}

export function planoParaCsv(contas) {
  const esc = (v) => (/[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const linhas = [CABECALHO_CSV.join(';')];
  for (const c of contas) {
    linhas.push([c.codigo, esc(c.nome), c.tipo, c.natureza, c.analitica ? 'S' : 'N', c.ativa ? 'S' : 'N'].join(';'));
  }
  return `﻿${linhas.join('\r\n')}\r\n`;
}
