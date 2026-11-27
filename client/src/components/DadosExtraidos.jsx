import { TriangleAlert } from 'lucide-react';
import { cnpj, data, moeda } from '../lib/format.js';

const documentoFiscal = (d) => {
  const n = String(d || '').replace(/\D/g, '');
  return n.length === 14 ? cnpj(n) : n.length === 11 ? n.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d || '—';
};

function Linha({ rotulo, children }) {
  if (children === null || children === undefined || children === '') return null;
  return (
    <div className="contents">
      <dt className="font-medium text-gray-600">{rotulo}</dt>
      <dd className="min-w-0 break-words text-gray-900">{children}</dd>
    </div>
  );
}

export function Avisos({ avisos }) {
  if (!avisos?.length) return null;
  return (
    <ul className="space-y-1">
      {avisos.map((a) => (
        <li key={a} className="flex gap-2 rounded-lg border border-yellow-200 bg-yellow-50 p-2 text-xs text-yellow-800">
          <TriangleAlert className="h-4 w-4 shrink-0" />{a}
        </li>
      ))}
    </ul>
  );
}

/** Dados lidos do documento (NF-e, JSON contábil ou leitura por IA). */
export default function DadosExtraidos({ dados }) {
  if (!dados || typeof dados !== 'object') return null;

  if (dados.documento === 'NF-e' || dados.documento === 'NFC-e') {
    return (
      <div className="space-y-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-gray-50 p-3 text-xs">
          <Linha rotulo="Documento">{dados.documento} nº {dados.numero}{dados.serie && ` série ${dados.serie}`}</Linha>
          <Linha rotulo="Operação">{dados.operacao}{dados.regra && ` — ${dados.regra}`}</Linha>
          <Linha rotulo="Emissão">{data(dados.dataEmissao)}</Linha>
          <Linha rotulo="Natureza">{dados.naturezaOperacao}</Linha>
          <Linha rotulo="Emitente">{dados.emitente?.nome} · {documentoFiscal(dados.emitente?.documento)}</Linha>
          {dados.destinatario && <Linha rotulo="Destinatário">{dados.destinatario.nome} · {documentoFiscal(dados.destinatario.documento)}</Linha>}
          <Linha rotulo="Produtos">{moeda(dados.valorProdutos)}</Linha>
          {dados.valorFrete > 0 && <Linha rotulo="Frete">{moeda(dados.valorFrete)}</Linha>}
          {dados.valorDesconto > 0 && <Linha rotulo="Desconto">{moeda(dados.valorDesconto)}</Linha>}
          {dados.valorIcms > 0 && <Linha rotulo="ICMS">{moeda(dados.valorIcms)}</Linha>}
          {dados.valorIpi > 0 && <Linha rotulo="IPI">{moeda(dados.valorIpi)}</Linha>}
          <Linha rotulo="Total da nota"><strong>{moeda(dados.valorTotal)}</strong></Linha>
          {dados.pagamentos?.length > 0 && <Linha rotulo="Pagamento">{dados.pagamentos.map((p) => `${p.forma} ${moeda(p.valor)}`).join(' + ')}{dados.troco > 0 && ` (troco ${moeda(dados.troco)})`}</Linha>}
          {dados.protocolo && <Linha rotulo="SEFAZ">{dados.protocolo.status} — {dados.protocolo.mensagem}</Linha>}
          {dados.chave && <Linha rotulo="Chave"><span className="font-mono">{dados.chave}</span></Linha>}
        </dl>
        {dados.itens?.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-gray-200">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-600"><tr><th className="px-2 py-1.5 text-left font-medium">Item</th><th className="px-2 py-1.5 text-left font-medium">CFOP</th><th className="px-2 py-1.5 text-right font-medium">Valor</th></tr></thead>
              <tbody className="divide-y divide-gray-200">
                {dados.itens.map((i, k) => (
                  <tr key={k}><td className="px-2 py-1.5">{i.descricao} <span className="text-gray-500">({i.quantidade})</span></td><td className="px-2 py-1.5 font-mono">{i.cfop}</td><td className="whitespace-nowrap px-2 py-1.5 text-right">{moeda(i.valor)}</td></tr>
                ))}
              </tbody>
            </table>
            {dados.totalItens > dados.itens.length && <p className="px-2 py-1 text-xs text-gray-500">+ {dados.totalItens - dados.itens.length} item(ns) no XML</p>}
          </div>
        )}
        <Avisos avisos={dados.avisos} />
      </div>
    );
  }

  if (dados.documento === 'JSON contábil') {
    return (
      <div className="space-y-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-gray-50 p-3 text-xs">
          <Linha rotulo="Documento">JSON contábil (importação direta)</Linha>
          <Linha rotulo="Lançamentos">{dados.quantidadeLancamentos}</Linha>
          <Linha rotulo="Valor total">{moeda(dados.valorTotal)}</Linha>
          {dados.periodo && <Linha rotulo="Período">{data(dados.periodo.inicio)} a {data(dados.periodo.fim)}</Linha>}
        </dl>
        <Avisos avisos={dados.avisos} />
      </div>
    );
  }

  // Formato livre (ex.: leitura por OCR + IA da carga de demonstração).
  const pares = Object.entries(dados).filter(([k, v]) => k !== 'avisos' && k !== 'erro' && (v === null || typeof v !== 'object'));
  return (
    <div className="space-y-3">
      {pares.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-gray-50 p-3 text-xs">
          {pares.map(([k, v]) => <Linha key={k} rotulo={k.replaceAll('_', ' ')}>{v === null ? '—' : String(v)}</Linha>)}
        </dl>
      )}
      <Avisos avisos={dados.avisos} />
    </div>
  );
}
