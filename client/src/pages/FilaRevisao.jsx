import { useMemo, useState } from 'react';
import { Bot, ClipboardCheck, FileWarning, Funnel, RotateCw, TriangleAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { data, dataHora, moeda } from '../lib/format.js';
import { ORIGEM_LANCAMENTO, STATUS_LANCAMENTO, rotuloTipoDocumento } from '../lib/dominio.js';
import { Alert, Badge, Button, Campo, EmptyState, Loading, PageHeader, inputClass } from '../components/ui.jsx';

const FAIXAS = { ALTA: 'bg-green-100 text-green-700', MEDIA: 'bg-yellow-100 text-yellow-800', BAIXA: 'bg-red-100 text-red-700', 'N/A': 'bg-gray-100 text-gray-600' };

const espera = (h) => (h < 1 ? 'menos de 1 h' : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} dias`);

/**
 * Fila de revisão do contador (RF20): o que está esperando decisão em
 * TODAS as empresas da carteira, com filtros por cliente, status, origem,
 * confiança e período. "Revisar" abre o lançamento já com o documento ao lado.
 */
export default function FilaRevisao({ onNavegar }) {
  const { user, setEmpresaId } = useAuth();
  const [aba, setAba] = useState('lancamentos');
  const [f, setF] = useState({ empresa: '', status: 'PENDENTE,CORRIGIDO', origem: 'all', faixa: 'all', inicio: '', fim: '' });
  const [aviso, setAviso] = useState(null);

  const q = new URLSearchParams({ empresa: 'todas', status: f.status, origem: f.origem, faixa: f.faixa, ordem: 'antigos' });
  if (f.inicio) q.set('inicio', f.inicio);
  if (f.fim) q.set('fim', f.fim);
  const lancs = useApi(aba === 'lancamentos' ? `/lancamentos?${q}` : null);
  const qd = new URLSearchParams({ empresa: 'todas', status: 'FALHA' });
  if (f.inicio) qd.set('inicio', f.inicio);
  if (f.fim) qd.set('fim', f.fim);
  const falhas = useApi(`/documentos?${qd}`);

  const empresaFiltro = Number(f.empresa) || null;
  const lista = useMemo(() => (lancs.dados || []).filter((l) => !empresaFiltro || l.empresaId === empresaFiltro), [lancs.dados, empresaFiltro]);
  const docsFalha = useMemo(() => (falhas.dados || []).filter((d) => !empresaFiltro || d.empresaId === empresaFiltro), [falhas.dados, empresaFiltro]);
  const set = (campo) => (e) => setF((x) => ({ ...x, [campo]: e.target.value }));

  const revisar = (l) => {
    setEmpresaId(l.empresaId);
    onNavegar(`lancamentos/${l.id}`);
  };

  const reprocessar = async (d) => {
    try {
      await api(`/documentos/${d.id}/reprocessar`, { method: 'POST', body: {} });
      setAviso({ tipo: 'info', texto: `${d.nomeArquivo} voltou para a fila de leitura.` });
      falhas.recarregar();
    } catch (err) {
      setAviso({ tipo: 'erro', texto: err.message });
    }
  };

  const abaBotao = (id, rotulo, qtd, Icone) => (
    <button type="button" onClick={() => setAba(id)} aria-pressed={aba === id}
      className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${aba === id ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>
      <Icone className="h-4 w-4" />{rotulo}{qtd !== undefined && <span className="rounded-full bg-gray-100 px-2 text-xs text-gray-700">{qtd}</span>}
    </button>
  );

  return (
    <div>
      <PageHeader title="Fila de revisão" description="Tudo que espera a sua decisão, em todas as empresas da sua carteira, dos mais antigos para os mais novos" />
      {aviso && <Alert tipo={aviso.tipo} className="mb-4" onClose={() => setAviso(null)}>{aviso.texto}</Alert>}

      <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
        <p className="mb-3 flex items-center gap-2 text-sm font-medium text-gray-700"><Funnel className="h-4 w-4" />Filtros</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <Campo label="Empresa" className="lg:col-span-2">
            <select value={f.empresa} onChange={set('empresa')} className={inputClass}>
              <option value="">Todas da carteira</option>
              {user.empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          </Campo>
          {aba === 'lancamentos' && (
            <>
              <Campo label="Status">
                <select value={f.status} onChange={set('status')} className={inputClass}>
                  <option value="PENDENTE,CORRIGIDO">Aguardando decisão</option>
                  <option value="PENDENTE">Pendentes</option>
                  <option value="CORRIGIDO">Corrigidos</option>
                  <option value="APROVADO">Aprovados</option>
                  <option value="REPROVADO">Reprovados</option>
                  <option value="all">Todos</option>
                </select>
              </Campo>
              <Campo label="Origem">
                <select value={f.origem} onChange={set('origem')} className={inputClass}>
                  <option value="all">Todas</option>
                  <option value="IA">IA</option>
                  <option value="IMPORTACAO">XML/JSON</option>
                  <option value="MANUAL">Manual</option>
                </select>
              </Campo>
              <Campo label="Confiança">
                <select value={f.faixa} onChange={set('faixa')} className={inputClass}>
                  <option value="all">Qualquer</option>
                  <option value="BAIXA">Baixa (&lt; 70%)</option>
                  <option value="MEDIA">Média</option>
                  <option value="ALTA">Alta (≥ 90%)</option>
                </select>
              </Campo>
            </>
          )}
          <div className="grid grid-cols-2 gap-3 sm:col-span-2 lg:col-span-6 lg:max-w-md">
            <Campo label={aba === 'lancamentos' ? 'Data do lançamento de' : 'Enviado de'}><input type="date" value={f.inicio} onChange={set('inicio')} className={inputClass} /></Campo>
            <Campo label="até"><input type="date" value={f.fim} onChange={set('fim')} className={inputClass} /></Campo>
          </div>
        </div>
      </div>

      <div className="mb-4 flex gap-2 overflow-x-auto border-b border-gray-200">
        {abaBotao('lancamentos', 'Lançamentos', lancs.dados ? lista.length : undefined, ClipboardCheck)}
        {abaBotao('falhas', 'Documentos com falha', falhas.dados ? docsFalha.length : undefined, FileWarning)}
      </div>

      {aba === 'lancamentos' ? (
        <>
          {lancs.erro && <Alert tipo="erro" className="mb-4">{lancs.erro}</Alert>}
          {lancs.carregando && !lancs.dados ? <Loading /> : lista.length === 0 ? (
            <EmptyState icon={ClipboardCheck} title="Nada na fila">Nenhum lançamento com esses filtros.</EmptyState>
          ) : (
            <ul className="space-y-3">
              {lista.map((l) => (
                <li key={l.id} className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <span className="font-medium text-gray-900">{l.descricao}</span>
                      <Badge className={STATUS_LANCAMENTO[l.status].cor}>{STATUS_LANCAMENTO[l.status].rotulo}</Badge>
                      <Badge className="bg-purple-100 text-purple-700" icon={l.origem === 'IA' ? Bot : undefined}>{ORIGEM_LANCAMENTO[l.origem]}</Badge>
                      {l.documento?.confianca !== null && l.documento?.faixa && (
                        <Badge className={FAIXAS[l.documento.faixa]} icon={l.documento.faixa === 'BAIXA' ? TriangleAlert : undefined}>{Math.round(l.documento.confianca)}%</Badge>
                      )}
                    </div>
                    <p className="flex flex-wrap gap-x-2 text-sm text-gray-600">
                      <span className="font-medium text-gray-800">{l.empresa}</span><span aria-hidden="true">•</span>
                      <span>{data(l.data)}</span><span aria-hidden="true">•</span>
                      <span className="font-medium text-gray-900">{moeda(l.valorTotal)}</span>
                      {l.documento && <><span aria-hidden="true">•</span><span className="break-all">{rotuloTipoDocumento(l.documento.tipo)}: {l.documento.nome}</span></>}
                    </p>
                    {['PENDENTE', 'CORRIGIDO'].includes(l.status) && <p className="mt-1 text-xs text-gray-500">Aguardando há {espera(l.horasAguardando)}</p>}
                  </div>
                  <Button onClick={() => revisar(l)} className="shrink-0">Revisar</Button>
                </li>
              ))}
            </ul>
          )}
          {lancs.dados?.length >= 500 && <p className="mt-3 text-sm text-gray-500">Mostrando os 500 primeiros. Use os filtros para refinar.</p>}
        </>
      ) : (
        <>
          {falhas.erro && <Alert tipo="erro" className="mb-4">{falhas.erro}</Alert>}
          {falhas.carregando && !falhas.dados ? <Loading /> : docsFalha.length === 0 ? (
            <EmptyState icon={FileWarning} title="Nenhuma falha de leitura">Todos os XML e JSON enviados foram lidos.</EmptyState>
          ) : (
            <ul className="space-y-3">
              {docsFalha.map((d) => (
                <li key={d.id} className="flex flex-col gap-3 rounded-lg border border-orange-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <p className="break-all font-medium text-gray-900">{d.nomeArquivo}</p>
                    <p className="text-sm text-gray-600">{d.empresa} · {rotuloTipoDocumento(d.tipo)} · enviado por {d.enviadoPor} em {dataHora(d.dataUpload)}</p>
                    <p className="mt-1 text-sm text-orange-800">{d.motivoFalha}</p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button variante="secundario" icon={RotateCw} onClick={() => reprocessar(d)}>Processar de novo</Button>
                    <Button variante="suave" onClick={() => { setEmpresaId(d.empresaId); onNavegar('documentos'); }}>Abrir em Documentos</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
