import { useEffect, useState } from 'react';
import { Download, ExternalLink, FileText } from 'lucide-react';
import { abrirArquivo, baixarBlob } from '../lib/api.js';
import { Button, Spinner } from './ui.jsx';

const TEXTO_MAX = 200_000;

function formatarTexto(texto, formato) {
  if (formato === 'JSON') {
    try {
      return JSON.stringify(JSON.parse(texto), null, 2);
    } catch {
      return texto;
    }
  }
  // XML: quebra de linha entre as tags, para ler sem rolar para o lado.
  return texto.replace(/>\s*</g, '>\n<');
}

/**
 * Mostra o arquivo original embutido na tela (RF21): PDF em <iframe>,
 * imagem em <img>, XML/JSON como texto formatado. O arquivo é baixado
 * com o token e vira um endereço blob: local (nada fica público).
 */
export default function VisualizadorArquivo({ documento, altura = 'h-[32rem]' }) {
  const [estado, setEstado] = useState({ carregando: true });
  const formato = String(documento.formato || '').toUpperCase();

  useEffect(() => {
    let url;
    let vivo = true;
    setEstado({ carregando: true });
    baixarBlob(`/documentos/${documento.id}/arquivo`)
      .then(async (blob) => {
        if (!vivo) return;
        if (formato === 'XML' || formato === 'JSON') {
          const texto = await blob.text();
          if (vivo) setEstado({ texto: formatarTexto(texto.slice(0, TEXTO_MAX), formato), cortado: texto.length > TEXTO_MAX });
        } else {
          url = URL.createObjectURL(blob);
          setEstado({ url });
        }
      })
      .catch((err) => vivo && setEstado({ erro: err.message }));
    return () => {
      vivo = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [documento.id, formato]);

  const abrir = (baixar) => abrirArquivo(`/documentos/${documento.id}/arquivo${baixar ? '?download=1' : ''}`, { nome: documento.nome, baixar }).catch(() => {});

  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-gray-50">
      <div className="flex items-center justify-between gap-2 border-b border-gray-200 bg-white px-3 py-2">
        <span className="flex min-w-0 items-center gap-2 text-xs text-gray-600"><FileText className="h-4 w-4 shrink-0" /><span className="truncate">{documento.nome}</span></span>
        {!estado.erro && (
          <span className="flex shrink-0 gap-1">
            <Button variante="suave" icon={ExternalLink} onClick={() => abrir(false)} className="!px-2 !py-1" title="Abrir em outra aba" aria-label="Abrir em outra aba" />
            <Button variante="suave" icon={Download} onClick={() => abrir(true)} className="!px-2 !py-1" title="Baixar" aria-label="Baixar arquivo" />
          </span>
        )}
      </div>
      <div className={`${altura} overflow-auto`}>
        {estado.carregando && <div className="flex h-full items-center justify-center gap-2 text-sm text-gray-500"><Spinner /> Abrindo o arquivo...</div>}
        {estado.erro && <div className="flex h-full items-center justify-center p-6 text-center text-sm text-gray-600">{estado.erro}</div>}
        {estado.url && formato === 'PDF' && <iframe src={estado.url} title={`Documento ${documento.nome}`} className="h-full w-full bg-white" />}
        {estado.url && formato !== 'PDF' && <img src={estado.url} alt={`Documento ${documento.nome}`} className="mx-auto max-w-full" />}
        {estado.texto !== undefined && (
          <pre className="whitespace-pre-wrap break-all p-3 font-mono text-[11px] leading-relaxed text-gray-800">
            {estado.texto}
            {estado.cortado && '\n\n… (arquivo grande: baixe para ver tudo)'}
          </pre>
        )}
      </div>
    </div>
  );
}
