import { Router } from 'express';
import { somenteContador } from '../auth.js';
import { HttpError, badRequest } from '../errors.js';
import { cnpjValido, consultarCep, consultarCnpj } from '../consultas.js';

const router = Router();

function responder(res, r, rotulo) {
  if (r.ok) return res.json({ ...r.dados, fonte: r.fonte });
  if (r.motivo === 'nao_encontrado') throw new HttpError(404, `${rotulo} não encontrado nas bases consultadas. Preencha os dados manualmente.`);
  if (r.tentativas) console.warn(`[consulta] ${rotulo} indisponível:`, r.tentativas.join(' | '));
  throw new HttpError(503, `Os serviços de consulta de ${rotulo} não responderam. Tente de novo ou preencha manualmente.`);
}

// Busca de CNPJ para o cadastro de empresas: BrasilAPI → Minha Receita.
router.get('/consultas/cnpj/:cnpj', somenteContador, async (req, res) => {
  const cnpj = String(req.params.cnpj).replace(/\D/g, '');
  if (!cnpjValido(cnpj)) throw badRequest('CNPJ inválido: confira os 14 dígitos.');
  responder(res, await consultarCnpj(cnpj), 'CNPJ');
});

// Busca de CEP: ViaCEP → BrasilAPI.
router.get('/consultas/cep/:cep', somenteContador, async (req, res) => {
  const cep = String(req.params.cep).replace(/\D/g, '');
  if (cep.length !== 8) throw badRequest('CEP deve ter 8 dígitos.');
  responder(res, await consultarCep(cep), 'CEP');
});

export default router;
