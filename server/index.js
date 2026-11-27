import './env.js';
import { createApp } from './app.js';
import { setupDatabase } from './setup-db.js';
import { retomarPendentes } from './processamento/fila.js';

const PORT = Number(process.env.PORT || 3000);

async function iniciar() {
  // Na primeira subida em um banco vazio, cria tabelas e carga inicial;
  // num banco já existente, aplica as atualizações (db/05_atualizacao_v2.sql).
  // Desligue com DB_AUTO_SETUP=false se preferir rodar "npm run db:setup" à mão.
  if (process.env.DB_AUTO_SETUP !== 'false') {
    try {
      await setupDatabase();
    } catch (err) {
      console.error('[db] Não foi possível preparar o banco:', err.message);
      console.error('[db] Confira a variável DATABASE_URL. O servidor sobe mesmo assim; /api/health mostra o estado.');
    }
  }
  createApp().listen(PORT, () => console.log(`[api] Contabilidade Ágil rodando na porta ${PORT}`));
  // Documentos que ficaram na fila quando o servidor parou (RF19).
  retomarPendentes()
    .then((n) => n && console.log(`[fila] ${n} documento(s) retomado(s) para processamento.`))
    .catch((err) => console.error('[fila] Não foi possível retomar a fila:', err.message));
}

iniciar();
