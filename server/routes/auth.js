import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../db.js';
import { autenticar, carregarUsuario, gerarToken } from '../auth.js';
import { HttpError, badRequest } from '../errors.js';
import { bloqueadoPor, registrarFalha, registrarSucesso } from '../limite-login.js';

const router = Router();

const ROTULO_PERFIL = { ADMIN: 'Admin', CONTADOR: 'Contador', CLIENTE: 'Cliente' }; // nomes das abas da tela de login

router.post('/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const senha = String(req.body?.senha || '');
  const perfilEsperado = req.body?.perfil; // aba escolhida na tela: ADMIN | CONTADOR | CLIENTE
  if (!email || !senha) throw badRequest('Informe e-mail e senha.');

  const ip = req.ip || 'desconhecido';
  const espera = bloqueadoPor(ip, email);
  if (espera > 0) {
    res.setHeader('Retry-After', String(espera));
    throw new HttpError(429, `Muitas tentativas sem sucesso. Tente de novo em ${Math.ceil(espera / 60)} minuto(s).`);
  }

  const { rows } = await query('SELECT id, senha_hash, perfil, ativo FROM usuario WHERE lower(email) = $1', [email]);
  const u = rows[0];
  let ok = false;
  if (u) {
    try {
      ok = await bcrypt.compare(senha, u.senha_hash);
    } catch {
      ok = false; // hash inválido (ex.: conta de serviço) → login negado
    }
  }
  if (!ok) {
    registrarFalha(ip, email);
    throw new HttpError(401, 'E-mail ou senha incorretos.');
  }
  registrarSucesso(ip, email);
  if (!u.ativo) throw new HttpError(403, 'Usuário desativado. Fale com o escritório.');
  if (perfilEsperado && perfilEsperado !== u.perfil) {
    const aba = ROTULO_PERFIL[u.perfil];
    throw new HttpError(403, `Este usuário é do perfil ${aba}. Selecione a aba "${aba}" para entrar.`);
  }

  const usuario = await carregarUsuario(u.id);
  res.json({ token: gerarToken(usuario), usuario });
});

router.get('/me', autenticar, (req, res) => res.json({ usuario: req.usuario }));

export default router;
