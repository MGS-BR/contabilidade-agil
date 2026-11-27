/**
 * Consulta de CNPJ e CEP em APIs públicas, com fallback.
 *
 *   CNPJ: BrasilAPI  → Minha Receita
 *   CEP:  ViaCEP     → BrasilAPI
 *
 * A consulta é feita pelo servidor (e não direto pelo navegador) para
 * concentrar aqui o fallback, o tempo limite, o cache e a tradução dos
 * campos de cada API para o formato do cadastro de empresas.
 *
 * Resultado:
 *   { ok: true, dados, fonte }                 encontrado
 *   { ok: false, motivo: 'nao_encontrado' }    nenhuma API encontrou
 *   { ok: false, motivo: 'indisponivel' }      nenhuma API respondeu
 */

const TIMEOUT_MS = Number(process.env.CONSULTA_TIMEOUT_MS || 6000);
const CACHE_MS = 24 * 60 * 60 * 1000; // dados cadastrais mudam pouco
const CACHE_MAX = 500;

// fetch substituível nos testes (as APIs reais não são chamadas lá).
let fetchImpl = (...args) => globalThis.fetch(...args);
export function definirFetch(fn) {
  fetchImpl = fn || ((...args) => globalThis.fetch(...args));
  cache.clear();
}

const cache = new Map();
function lerCache(chave) {
  const item = cache.get(chave);
  if (!item) return null;
  if (Date.now() - item.em > CACHE_MS) {
    cache.delete(chave);
    return null;
  }
  return item.valor;
}
function gravarCache(chave, valor) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(chave, { valor, em: Date.now() });
}

/** GET com tempo limite. Devolve { status, corpo } ou lança erro de rede. */
async function buscarJson(url) {
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'ContabilidadeAgil/2.0 (projeto academico Fatec Sorocaba)' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let corpo = null;
  try {
    corpo = await res.json();
  } catch {
    corpo = null;
  }
  return { status: res.status, corpo };
}

/**
 * Tenta cada provedor em ordem. Um provedor "não encontrou" (404/400 ou
 * resposta vazia) ou "falhou" (rede, tempo, 5xx, 429). Só diz que não
 * existe se algum provedor respondeu que não encontrou.
 */
async function consultarComFallback(chave, provedores) {
  const emCache = lerCache(chave);
  if (emCache) return emCache;

  let algumNaoEncontrou = false;
  const tentativas = [];
  for (const p of provedores) {
    try {
      const { status, corpo } = await buscarJson(p.url);
      if (status === 200 && corpo) {
        const dados = p.converter(corpo);
        if (dados) {
          const resultado = { ok: true, dados, fonte: p.nome };
          gravarCache(chave, resultado);
          return resultado;
        }
        algumNaoEncontrou = true;
        tentativas.push(`${p.nome}: não encontrado`);
      } else if (status === 404 || status === 400) {
        algumNaoEncontrou = true;
        tentativas.push(`${p.nome}: ${status}`);
      } else {
        tentativas.push(`${p.nome}: HTTP ${status}`);
      }
    } catch (err) {
      tentativas.push(`${p.nome}: ${err.name === 'TimeoutError' ? 'tempo esgotado' : err.message}`);
    }
  }
  const resultado = { ok: false, motivo: algumNaoEncontrou ? 'nao_encontrado' : 'indisponivel', tentativas };
  if (algumNaoEncontrou) gravarCache(chave, resultado);
  return resultado;
}

/* ---------------------------------------------------------------------
   Conversões
   --------------------------------------------------------------------- */

const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
const digitos = (v) => texto(v).replace(/\D/g, '');

/** "1123851939" → "(11) 2385-1939" */
export function formatarTelefone(v) {
  const d = digitos(v);
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  return d || '';
}

// Nomes de cidade vêm em maiúsculas e sem acento nas bases da Receita;
// deixa só a primeira letra de cada palavra maiúscula.
const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
export function capitalizar(v) {
  return texto(v)
    .toLowerCase()
    .split(/\s+/)
    .map((p, i) => (i > 0 && MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

/**
 * Sugere o regime tributário a partir das opções do Simples/MEI e do
 * histórico de tributação do IRPJ (lista "regime_tributario", ano a ano).
 * Devolve null quando não dá para saber (o contador escolhe).
 */
export function sugerirRegime(c) {
  if (c.opcao_pelo_mei === true) return 'MEI';
  if (c.opcao_pelo_simples === true) return 'SIMPLES_NACIONAL';
  const historico = Array.isArray(c.regime_tributario) ? [...c.regime_tributario] : [];
  historico.sort((a, b) => (b?.ano || 0) - (a?.ano || 0));
  const forma = texto(historico[0]?.forma_de_tributacao).toUpperCase();
  if (forma.includes('REAL')) return 'LUCRO_REAL';
  if (forma.includes('PRESUMIDO')) return 'LUCRO_PRESUMIDO';
  return null;
}

/** BrasilAPI e Minha Receita usam o mesmo formato (dados abertos da Receita). */
export function converterCnpj(c) {
  if (!c || !digitos(c.cnpj) || !texto(c.razao_social)) return null;
  const tipoLogradouro = texto(c.descricao_tipo_de_logradouro);
  const logradouro = texto(c.logradouro);
  const cnae = digitos(c.cnae_fiscal);
  return {
    cnpj: digitos(c.cnpj).padStart(14, '0'),
    razaoSocial: texto(c.razao_social),
    nomeFantasia: texto(c.nome_fantasia),
    situacao: texto(c.descricao_situacao_cadastral) || null,
    ativa: texto(c.descricao_situacao_cadastral).toUpperCase() === 'ATIVA',
    cnae: cnae ? cnae.padStart(7, '0') : '',
    cnaeDescricao: texto(c.cnae_fiscal_descricao),
    regimeTributario: sugerirRegime(c),
    email: texto(c.email).toLowerCase(),
    telefone: formatarTelefone(c.ddd_telefone_1),
    logradouro: capitalizar(
      tipoLogradouro && !logradouro.toUpperCase().startsWith(tipoLogradouro.toUpperCase())
        ? `${tipoLogradouro} ${logradouro}`
        : logradouro,
    ),
    numero: texto(c.numero),
    complemento: texto(c.complemento),
    bairro: capitalizar(c.bairro),
    cidade: capitalizar(c.municipio),
    uf: texto(c.uf).toUpperCase(),
    cep: digitos(c.cep),
  };
}

export function converterViaCep(c) {
  if (!c || c.erro === true || c.erro === 'true' || !digitos(c.cep)) return null;
  return {
    cep: digitos(c.cep),
    logradouro: texto(c.logradouro),
    complemento: texto(c.complemento),
    bairro: texto(c.bairro),
    cidade: texto(c.localidade),
    uf: texto(c.uf).toUpperCase(),
  };
}

export function converterBrasilApiCep(c) {
  if (!c || !digitos(c.cep) || !texto(c.city)) return null;
  return {
    cep: digitos(c.cep),
    logradouro: texto(c.street),
    complemento: '',
    bairro: texto(c.neighborhood),
    cidade: texto(c.city),
    uf: texto(c.state).toUpperCase(),
  };
}

/* ---------------------------------------------------------------------
   Consultas
   --------------------------------------------------------------------- */

export function consultarCnpj(cnpj) {
  const d = digitos(cnpj);
  return consultarComFallback(`cnpj:${d}`, [
    { nome: 'BrasilAPI', url: `https://brasilapi.com.br/api/cnpj/v1/${d}`, converter: converterCnpj },
    { nome: 'Minha Receita', url: `https://minhareceita.org/${d}`, converter: converterCnpj },
  ]);
}

export function consultarCep(cep) {
  const d = digitos(cep);
  return consultarComFallback(`cep:${d}`, [
    { nome: 'ViaCEP', url: `https://viacep.com.br/ws/${d}/json/`, converter: converterViaCep },
    { nome: 'BrasilAPI', url: `https://brasilapi.com.br/api/cep/v1/${d}`, converter: converterBrasilApiCep },
  ]);
}

/** Mesma regra de fn_validar_cnpj (banco): 14 dígitos, não repetidos, DVs corretos. */
export function cnpjValido(v) {
  const d = digitos(v);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (base) => {
    const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = [...base].reduce((s, n, i) => s + Number(n) * pesos[i], 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(d.slice(0, 12)) === Number(d[12]) && dv(d.slice(0, 13)) === Number(d[13]);
}
