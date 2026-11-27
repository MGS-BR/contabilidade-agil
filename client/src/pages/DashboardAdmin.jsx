import { Building2, ClipboardCheck, FileText, TriangleAlert, UserCheck, Users } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { cnpj } from '../lib/format.js';
import { Alert, Button, Loading, PageHeader, StatCard } from '../components/ui.jsx';

/** Painel do administrador: situação dos acessos e da distribuição da carteira. */
export default function DashboardAdmin({ onNavegar }) {
  const resumo = useApi('/admin/resumo');
  const empresas = useApi('/admin/empresas');
  const r = resumo.dados;
  const semResponsavel = (empresas.dados || []).filter((e) => e.status === 'ATIVO' && e.responsaveis.length === 0);

  return (
    <div>
      <PageHeader title="Administração" description="Usuários, acessos e distribuição das empresas entre os contadores"
        action={<Button icon={Users} onClick={() => onNavegar('usuarios')}>Gerenciar usuários</Button>} />
      {resumo.erro && <Alert tipo="erro" className="mb-4">{resumo.erro}</Alert>}
      {!r ? <Loading /> : (
        <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <StatCard title="Contadores ativos" value={r.contadoresAtivos} icon={UserCheck} color="purple" />
          <StatCard title="Logins de clientes ativos" value={r.acessosClientesAtivos} icon={Users} color="green" />
          <StatCard title="Usuários desativados" value={r.usuariosInativos} icon={Users} color="yellow" />
          <StatCard title="Empresas ativas" value={r.empresasAtivas} icon={Building2} helper={`${r.empresasSemResponsavel} sem contador responsável`} />
          <StatCard title="Documentos recebidos no mês" value={r.documentosNoMes} icon={FileText} />
          <StatCard title="Lançamentos aguardando revisão" value={r.lancamentosPendentes} icon={ClipboardCheck} color="yellow" />
        </div>
      )}
      <section className="rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
        <h3 className="mb-1 flex items-center gap-2 font-semibold text-gray-900"><TriangleAlert className="h-5 w-5 text-yellow-600" />Empresas sem contador responsável</h3>
        <p className="mb-4 text-sm text-gray-600">Ninguém revisa os documentos delas. Inclua-as na carteira de um contador em Usuários › Editar.</p>
        {empresas.carregando && !empresas.dados ? <Loading /> : semResponsavel.length === 0 ? (
          <p className="text-sm text-green-700">Todas as empresas ativas têm um contador responsável.</p>
        ) : (
          <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">
            {semResponsavel.map((e) => <li key={e.id} className="flex justify-between gap-3 p-3 text-sm"><span className="font-medium text-gray-900">{e.nome}</span><span className="text-gray-500">{cnpj(e.cnpj)}</span></li>)}
          </ul>
        )}
      </section>
    </div>
  );
}
