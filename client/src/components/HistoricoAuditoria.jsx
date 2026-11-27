import { History } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { dataHora } from '../lib/format.js';
import { Alert, Badge, EmptyState, Loading, Modal } from './ui.jsx';

export const TABELAS_AUDITORIA = {
  documento: 'Documento',
  lancamento: 'Lançamento',
  item_lancamento: 'Partida',
  conta_contabil: 'Conta contábil',
  cliente: 'Empresa',
  usuario: 'Usuário',
};
export const OPERACOES = {
  I: { rotulo: 'Criação', cor: 'bg-green-100 text-green-700' },
  U: { rotulo: 'Alteração', cor: 'bg-blue-100 text-blue-700' },
  D: { rotulo: 'Exclusão', cor: 'bg-red-100 text-red-700' },
};

// Colunas técnicas que não ajudam a ler o histórico.
const OCULTAS = new Set(['id', 'atualizado_em', 'criado_em', 'hash_sha256', 'caminho_arquivo', 'escritorio_id']);

const valor = (v) => {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

/** O que mudou num evento: campos alterados (U) ou os dados gravados/apagados (I/D). */
export function DetalheEvento({ evento }) {
  const campos = evento.operacao === 'U'
    ? (evento.camposAlterados || []).filter((c) => !OCULTAS.has(c))
    : Object.keys(evento.depois || evento.antes || {}).filter((c) => !OCULTAS.has(c));
  if (!campos.length) return <p className="text-xs text-gray-500">Sem alteração de dados visíveis.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="text-gray-500">
          <tr><th className="py-1 pr-3 text-left font-medium">Campo</th>{evento.operacao !== 'I' && <th className="py-1 pr-3 text-left font-medium">Antes</th>}{evento.operacao !== 'D' && <th className="py-1 text-left font-medium">Depois</th>}</tr>
        </thead>
        <tbody>
          {campos.map((c) => (
            <tr key={c} className="align-top">
              <td className="py-0.5 pr-3 font-mono text-gray-600">{c}</td>
              {evento.operacao !== 'I' && <td className={`break-all py-0.5 pr-3 ${evento.operacao === 'U' ? 'text-red-700 line-through decoration-red-300' : 'text-gray-800'}`}>{valor(evento.antes?.[c])}</td>}
              {evento.operacao !== 'D' && <td className={`break-all py-0.5 ${evento.operacao === 'U' ? 'font-medium text-green-700' : 'text-gray-800'}`}>{valor(evento.depois?.[c])}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ListaEventos({ eventos, mostrarEmpresa = false }) {
  return (
    <ol className="relative space-y-4 border-l border-gray-200 pl-5">
      {eventos.map((e) => (
        <li key={e.id} className="relative">
          <span className="absolute -left-[1.6rem] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-blue-500 ring-1 ring-blue-200" aria-hidden="true" />
          <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
            <Badge className={OPERACOES[e.operacao].cor}>{OPERACOES[e.operacao].rotulo}</Badge>
            <span className="font-medium text-gray-900">{TABELAS_AUDITORIA[e.tabela] || e.tabela} #{e.registroId}</span>
            {mostrarEmpresa && e.empresa && <span className="text-gray-500">· {e.empresa}</span>}
          </div>
          <p className="mb-2 text-xs text-gray-500">{dataHora(e.ocorridoEm)} · {e.usuario || 'sistema / banco de dados'}</p>
          <div className="rounded-lg bg-gray-50 p-2"><DetalheEvento evento={e} /></div>
        </li>
      ))}
    </ol>
  );
}

/** Histórico de auditoria de um documento ou lançamento (RF29). */
export default function HistoricoAuditoria({ alvo, onClose }) {
  const { dados, erro, carregando } = useApi(alvo ? `/auditoria/historico?tabela=${alvo.tabela}&registro=${alvo.id}` : null);
  return (
    <Modal aberto={Boolean(alvo)} titulo={`Histórico de auditoria — ${alvo?.titulo || ''}`} onClose={onClose} largura="max-w-3xl">
      <p className="mb-4 text-sm text-gray-600">Quem fez, quando e o que mudou, gravado pelo banco de dados a cada alteração (os registros não podem ser editados pela aplicação).</p>
      {erro && <Alert tipo="erro">{erro}</Alert>}
      {carregando && !dados ? <Loading /> : dados?.length === 0 ? (
        <EmptyState icon={History} title="Sem eventos registrados">Registros da carga de demonstração foram inseridos antes de a auditoria ser ligada.</EmptyState>
      ) : dados && <ListaEventos eventos={dados} />}
    </Modal>
  );
}
