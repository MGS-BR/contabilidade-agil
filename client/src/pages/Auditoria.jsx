import { useState } from 'react';
import { Funnel, History } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useApi } from '../lib/hooks.js';
import { Alert, Button, Campo, EmptyState, Loading, PageHeader, inputClass } from '../components/ui.jsx';
import { ListaEventos, OPERACOES, TABELAS_AUDITORIA } from '../components/HistoricoAuditoria.jsx';

/**
 * Trilha de auditoria (RF28, RF29, RNF15). Contador: eventos das empresas
 * da carteira. Administrador: tudo do escritório, inclusive usuários.
 */
export default function Auditoria() {
  const { user } = useAuth();
  const admin = user.tipo === 'ADMIN';
  const [f, setF] = useState({ empresa: '', tabela: 'all', operacao: 'all', inicio: '', fim: '' });
  const [limite, setLimite] = useState(100);
  const set = (campo) => (e) => { setF((x) => ({ ...x, [campo]: e.target.value })); setLimite(100); };

  const q = new URLSearchParams({ tabela: f.tabela, operacao: f.operacao, limite: String(limite) });
  for (const k of ['empresa', 'inicio', 'fim']) if (f[k]) q.set(k, f[k]);
  const { dados, erro, carregando } = useApi(`/auditoria?${q}`);
  const tabelas = Object.entries(TABELAS_AUDITORIA).filter(([t]) => admin || t !== 'usuario');

  return (
    <div>
      <PageHeader
        title="Auditoria"
        description={admin ? 'Todas as alterações registradas no escritório: quem fez, quando e o que mudou' : 'Alterações registradas nas empresas da sua carteira: quem fez, quando e o que mudou'}
      />
      <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
        <p className="mb-3 flex items-center gap-2 text-sm font-medium text-gray-700"><Funnel className="h-4 w-4" />Filtros</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {!admin && (
            <Campo label="Empresa">
              <select value={f.empresa} onChange={set('empresa')} className={inputClass}>
                <option value="">Todas da carteira</option>
                {user.empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            </Campo>
          )}
          <Campo label="Registro">
            <select value={f.tabela} onChange={set('tabela')} className={inputClass}>
              <option value="all">Todos</option>
              {tabelas.map(([t, r]) => <option key={t} value={t}>{r}</option>)}
            </select>
          </Campo>
          <Campo label="Operação">
            <select value={f.operacao} onChange={set('operacao')} className={inputClass}>
              <option value="all">Todas</option>
              {Object.entries(OPERACOES).map(([o, v]) => <option key={o} value={o}>{v.rotulo}</option>)}
            </select>
          </Campo>
          <Campo label="De"><input type="date" value={f.inicio} onChange={set('inicio')} className={inputClass} /></Campo>
          <Campo label="Até"><input type="date" value={f.fim} onChange={set('fim')} className={inputClass} /></Campo>
        </div>
      </div>

      {erro && <Alert tipo="erro" className="mb-4">{erro}</Alert>}
      {carregando && !dados ? <Loading /> : dados?.length === 0 ? (
        <EmptyState icon={History} title="Nenhum evento encontrado">Ajuste os filtros. Os dados da carga de demonstração foram inseridos antes de a auditoria ser ligada.</EmptyState>
      ) : dados && (
        <div className="rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
          <ListaEventos eventos={dados} mostrarEmpresa />
          {dados.length >= limite && limite < 500 && (
            <div className="mt-6 text-center"><Button variante="secundario" onClick={() => setLimite((l) => Math.min(l + 100, 500))} carregando={carregando}>Carregar mais</Button></div>
          )}
        </div>
      )}
    </div>
  );
}
