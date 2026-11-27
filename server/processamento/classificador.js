import { pareceJsonContabil } from './json.js';
import { semAcento } from './contas.js';

/**
 * Identificação automática do tipo do documento (RF16), por regras:
 *   XML  → conteúdo (tem o grupo infNFe? é NF-e);
 *   JSON → conteúdo (tem lançamentos com partidas? é JSON contábil);
 *   PDF/imagem → palavras do nome do arquivo.
 * Ler o conteúdo de PDF/imagem depende do OCR + IA (fora desta versão);
 * quando o nome não ajuda, o documento fica como "Outro" e o contador
 * pode conferir.
 */
// Expressões sobre o nome sem acento, com separadores trocados por espaço.
const REGRAS = [
  ['EXTRATO', /\bextratos?\b/],
  ['COMPROVANTE', /\b(comprovantes?|recibos?|boletos?|pagamentos?|pix|transferencias?|ted)\b/],
  ['CONTRATO', /\b(contratos?|aditivos?)\b/],
  ['NOTA_FISCAL', /\b(notas?|nfe|nf|nfse|nfs|danfe|cupom|cupons|faturas?)\b/],
];

export function classificarDocumento(nomeArquivo, ext, buffer) {
  if (ext === 'xml') {
    const inicio = buffer.subarray(0, 512 * 1024).toString('utf8');
    return /<(\w+:)?infNFe[\s>]/.test(inicio) ? 'XML_NFE' : 'OUTRO';
  }
  if (ext === 'json') {
    try {
      return pareceJsonContabil(JSON.parse(buffer.toString('utf8').replace(/^﻿/, ''))) ? 'JSON_CONTABIL' : 'OUTRO';
    } catch {
      return 'JSON_CONTABIL'; // JSON quebrado: o processamento registra a falha e avisa
    }
  }
  const nome = semAcento(nomeArquivo).replace(/\.[a-z0-9]+$/, '').replace(/[_.\-()[\]]+/g, ' ');
  for (const [tipo, regra] of REGRAS) if (regra.test(nome)) return tipo;
  return 'OUTRO';
}
