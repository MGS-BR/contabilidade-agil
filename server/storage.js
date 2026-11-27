import { mkdir, writeFile, access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { query } from './db.js';

/**
 * Armazenamento dos arquivos enviados (RN02, RN07, RNF14).
 *
 * STORAGE_DRIVER=banco (padrão): o binário vai para a tabela
 *   arquivo_documento, na MESMA transação do registro do documento —
 *   ou os dois são gravados, ou nenhum. Sobrevive a deploys e
 *   reinícios do Render (o disco de lá é temporário).
 * STORAGE_DRIVER=disco: grava em UPLOAD_DIR (útil em servidor próprio
 *   com disco permanente ou com volume montado).
 *
 * A leitura procura primeiro no banco e depois no disco, então
 * arquivos enviados antes da mudança continuam abrindo.
 */
const DRIVER = (process.env.STORAGE_DRIVER || 'banco').toLowerCase();
const BASE = path.resolve(process.env.UPLOAD_DIR || 'uploads');

const seguro = (rel) => {
  const abs = path.resolve(BASE, rel);
  if (!abs.startsWith(BASE + path.sep)) throw new Error('Caminho inválido');
  return abs;
};

async function existeNoDisco(caminho) {
  if (!caminho) return false;
  try {
    await access(seguro(caminho));
    return true;
  } catch {
    return false;
  }
}

/** Grava o arquivo. `db` é o cliente da transação do documento. */
export async function salvarArquivo(db, { documentoId, caminho, buffer }) {
  if (DRIVER === 'disco') {
    const abs = seguro(caminho);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, buffer);
    return;
  }
  await db.query('INSERT INTO arquivo_documento (documento_id, conteudo) VALUES ($1, $2)', [documentoId, buffer]);
}

/** Bytes do arquivo do documento, ou null se não estiver disponível. */
export async function lerArquivo(documentoId, caminho, db = { query }) {
  const { rows } = await db.query('SELECT conteudo FROM arquivo_documento WHERE documento_id = $1', [documentoId]);
  if (rows[0]) return rows[0].conteudo;
  if (await existeNoDisco(caminho)) return readFile(seguro(caminho));
  return null;
}

/**
 * Marca em cada linha (com id e caminho) se o arquivo existe.
 * Uma consulta só para o banco; o disco é conferido só para o resto.
 */
export async function marcarDisponiveis(linhas) {
  if (!linhas.length) return linhas;
  const { rows } = await query('SELECT documento_id FROM arquivo_documento WHERE documento_id = ANY($1)', [linhas.map((l) => l.id)]);
  const noBanco = new Set(rows.map((r) => r.documento_id));
  for (const l of linhas) {
    l.temArquivo = noBanco.has(l.id) || (await existeNoDisco(l.caminho));
    delete l.caminho;
  }
  return linhas;
}
