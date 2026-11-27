import { useState } from 'react';
import { FileUp, Upload } from 'lucide-react';
import { api } from '../lib/api.js';
import { Alert, Button, Modal } from './ui.jsx';

const MODELO = [
  'codigo;nome;tipo;natureza;analitica',
  '1;ATIVO;ATIVO;D;N',
  '1.1;Ativo Circulante;;;N',
  '1.1.01;Disponibilidades;;;N',
  '1.1.01.001;Caixa;;;S',
  '2;PASSIVO;PASSIVO;C;N',
  '2.1;Passivo Circulante;;;N',
  '2.1.01;Fornecedores;;;S',
].join('\n');

/**
 * Importação do plano de contas em CSV (RF07): escolhe o arquivo, vê a
 * prévia (o servidor simula a importação com as regras do banco) e só
 * então confirma. Tudo ou nada.
 */
export default function ImportarPlano({ empresa, aberto, onClose, onImportado }) {
  const [csv, setCsv] = useState('');
  const [nome, setNome] = useState('');
  const [previa, setPrevia] = useState(null);
  const [erro, setErro] = useState('');
  const [trabalhando, setTrabalhando] = useState(false);

  const fechar = () => {
    setCsv('');
    setNome('');
    setPrevia(null);
    setErro('');
    onClose();
  };

  const enviar = async (texto, simular) => {
    setTrabalhando(true);
    setErro('');
    try {
      const r = await api(`/empresas/${empresa.id}/contas/importar`, { method: 'POST', body: { csv: texto, simular } });
      if (simular) setPrevia(r);
      else if (r.aplicado) {
        onImportado(r);
        fechar();
      } else setPrevia(r);
    } catch (err) {
      setErro(err.message);
    } finally {
      setTrabalhando(false);
    }
  };

  const escolher = async (arquivo) => {
    if (!arquivo) return;
    if (arquivo.size > 2 * 1024 * 1024) return setErro('Arquivo maior que 2 MB.');
    const buffer = await arquivo.arrayBuffer();
    // Planilhas salvas pelo Excel em português costumam vir em Windows-1252.
    let texto = new TextDecoder('utf-8').decode(buffer);
    if (texto.includes('�')) texto = new TextDecoder('windows-1252').decode(buffer);
    setNome(arquivo.name);
    setCsv(texto);
    enviar(texto, true);
  };

  const baixarModelo = () => {
    const url = URL.createObjectURL(new Blob([`﻿${MODELO}\r\n`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modelo_plano_de_contas.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const podeConfirmar = previa && !previa.erros.length && (previa.criadas > 0 || previa.atualizadas > 0);

  return (
    <Modal aberto={aberto} titulo={`Importar plano de contas — ${empresa?.nome || ''}`} onClose={fechar} largura="max-w-2xl"
      rodape={<>
        <Button variante="secundario" onClick={fechar}>Cancelar</Button>
        <Button icon={Upload} onClick={() => enviar(csv, false)} carregando={trabalhando && Boolean(previa)} disabled={!podeConfirmar}>Importar</Button>
      </>}>
      <div className="space-y-4 text-sm text-gray-700">
        <p>
          Arquivo CSV com cabeçalho <code className="rounded bg-gray-100 px-1">codigo;nome;tipo;natureza;analitica</code>. Contas de primeiro nível
          precisam de tipo (ATIVO, PASSIVO, PATRIMONIO, RECEITA ou DESPESA) e natureza (D ou C); as subcontas herdam da conta superior. Contas que já
          existem só têm o nome atualizado. Se alguma linha tiver erro, nada é gravado.
        </p>
        <div className="flex flex-wrap gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700">
            <FileUp className="h-4 w-4" /> Escolher arquivo CSV
            <input type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={(e) => { escolher(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <Button variante="secundario" onClick={baixarModelo}>Baixar modelo</Button>
        </div>
        {nome && <p className="text-xs text-gray-500">Arquivo: <strong>{nome}</strong></p>}
        <Alert tipo="erro">{erro}</Alert>
        {trabalhando && !previa && <p className="text-gray-500">Conferindo o arquivo...</p>}
        {previa && (
          <div className="rounded-lg border border-gray-200 p-4">
            <h4 className="mb-2 font-medium text-gray-900">Prévia</h4>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[['Linhas', previa.total], ['Novas', previa.criadas], ['Nome atualizado', previa.atualizadas], ['Sem mudança', previa.iguais]].map(([k, v]) => (
                <div key={k} className="rounded-lg bg-gray-50 p-2 text-center"><dt className="text-xs text-gray-500">{k}</dt><dd className="text-lg font-semibold text-gray-900">{v}</dd></div>
              ))}
            </dl>
            {previa.erros.length > 0 ? (
              <div className="mt-3">
                <p className="mb-1 font-medium text-red-700">{previa.erros.length} problema(s) — corrija o arquivo e escolha de novo:</p>
                <ul className="max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5 text-red-700">{previa.erros.map((e) => <li key={e}>{e}</li>)}</ul>
              </div>
            ) : podeConfirmar ? (
              <p className="mt-3 text-green-700">Tudo certo. Clique em Importar para gravar.</p>
            ) : (
              <p className="mt-3 text-gray-600">Nada a importar: o plano já está igual ao arquivo.</p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
