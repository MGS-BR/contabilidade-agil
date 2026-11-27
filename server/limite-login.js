/**
 * Limite de tentativas de login (RNF01): protege contra adivinhação de
 * senha. Depois de MAX_FALHAS erros seguidos para o mesmo e-mail a
 * partir do mesmo IP, o login fica bloqueado por JANELA_MS. Um IP que
 * erra muito com e-mails variados também é bloqueado.
 *
 * Fica em memória: basta para uma instância só (plano gratuito). Com
 * várias instâncias, troque por um armazenamento compartilhado (Redis).
 */
const JANELA_MS = Number(process.env.LOGIN_JANELA_MS || 15 * 60 * 1000);
const MAX_FALHAS = Number(process.env.LOGIN_MAX_FALHAS || 5);
const MAX_FALHAS_IP = MAX_FALHAS * 4;

const falhas = new Map(); // chave → { qtd, inicio }

function registro(chave) {
  const r = falhas.get(chave);
  if (r && Date.now() - r.inicio > JANELA_MS) {
    falhas.delete(chave);
    return null;
  }
  return r;
}

/** Segundos que faltam para liberar, ou 0 se pode tentar. */
export function bloqueadoPor(ip, email) {
  const agora = Date.now();
  for (const [chave, max] of [[`${ip}|${email}`, MAX_FALHAS], [ip, MAX_FALHAS_IP]]) {
    const r = registro(chave);
    if (r && r.qtd >= max) return Math.ceil((r.inicio + JANELA_MS - agora) / 1000);
  }
  return 0;
}

export function registrarFalha(ip, email) {
  for (const chave of [`${ip}|${email}`, ip]) {
    const r = registro(chave);
    if (r) r.qtd += 1;
    else falhas.set(chave, { qtd: 1, inicio: Date.now() });
  }
  // Limpeza simples para o mapa não crescer sem limite.
  if (falhas.size > 10_000) {
    for (const chave of falhas.keys()) registro(chave);
  }
}

export function registrarSucesso(ip, email) {
  falhas.delete(`${ip}|${email}`);
}

export function limparLimites() {
  falhas.clear();
}
