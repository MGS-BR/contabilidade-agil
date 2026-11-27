import { useState } from 'react';
import { KeyRound, Power, SquarePen, Trash2, UserPlus, Wand2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { dataHora } from '../lib/format.js';
import { SENHA_MIN, gerarSenha } from '../lib/validacao.js';
import { Alert, Badge, Button, Campo, EmptyState, Loading, Modal, inputClass } from './ui.jsx';

/** Campo de senha com botão para gerar uma senha provisória. */
export function CampoSenha({ label, valor, onChange }) {
  return (
    <Campo label={label} dica={`Mínimo de ${SENHA_MIN} caracteres. Repasse ao usuário por um canal seguro.`}>
      <div className="flex gap-2">
        <input type="text" value={valor} onChange={(e) => onChange(e.target.value)} className={`${inputClass} font-mono`} autoComplete="new-password" spellCheck={false} />
        <Button variante="suave" icon={Wand2} onClick={() => onChange(gerarSenha())} title="Gerar senha" aria-label="Gerar senha" />
      </div>
    </Campo>
  );
}

/**
 * Acessos do portal do cliente para uma empresa (RF05, RF06): criar,
 * editar, redefinir senha, ativar/desativar e remover.
 */
export default function AcessosEmpresa({ empresa, aberto, onClose }) {
  const lista = useApi(aberto && empresa ? `/empresas/${empresa.id}/acessos` : null);
  const [form, setForm] = useState(null); // { id?, nome, email, senha }
  const [senha, setSenha] = useState(null); // { acesso, valor }
  const [remover, setRemover] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [salvando, setSalvando] = useState(false);

  const executar = async (fn, sucesso) => {
    setSalvando(true);
    setAviso(null);
    try {
      const r = await fn();
      setAviso({ tipo: 'sucesso', texto: typeof sucesso === 'function' ? sucesso(r) : sucesso });
      lista.recarregar();
      return true;
    } catch (err) {
      setAviso({ tipo: 'erro', texto: err.message });
      return false;
    } finally {
      setSalvando(false);
    }
  };

  const salvarForm = async () => {
    const novo = !form.id;
    const ok = await executar(
      () => api(novo ? `/empresas/${empresa.id}/acessos` : `/empresas/${empresa.id}/acessos/${form.id}`, { method: novo ? 'POST' : 'PUT', body: form }),
      (r) => {
        if (!novo) return 'Acesso atualizado.';
        return r?.vinculadoExistente
          ? 'Usuário já existente vinculado a esta empresa (a senha dele não mudou).'
          : `Acesso criado. Senha provisória: ${form.senha}`;
      },
    );
    if (ok) setForm(null);
  };

  const salvarSenha = async () => {
    const ok = await executar(
      () => api(`/empresas/${empresa.id}/acessos/${senha.acesso.id}/senha`, { method: 'POST', body: { senha: senha.valor } }),
      `Senha de ${senha.acesso.nome} redefinida para: ${senha.valor}`,
    );
    if (ok) setSenha(null);
  };

  const alternar = (a) => executar(
    () => api(`/empresas/${empresa.id}/acessos/${a.id}/status`, { method: 'PATCH', body: { ativo: !a.ativo } }),
    a.ativo ? `${a.nome} não consegue mais entrar no portal.` : `${a.nome} pode entrar de novo.`,
  );

  const confirmarRemocao = async () => {
    await executar(() => api(`/empresas/${empresa.id}/acessos/${remover.id}`, { method: 'DELETE' }), `${remover.nome} não acessa mais esta empresa.`);
    setRemover(null);
  };

  const fechar = () => {
    setForm(null);
    setAviso(null);
    onClose();
  };

  return (
    <>
      <Modal aberto={aberto} titulo={`Acessos do portal — ${empresa?.nome || ''}`} onClose={fechar} largura="max-w-3xl"
        rodape={<><Button variante="secundario" onClick={fechar}>Fechar</Button>{!form && <Button icon={UserPlus} onClick={() => setForm({ nome: '', email: '', senha: gerarSenha() })}>Novo acesso</Button>}</>}>
        <p className="mb-4 text-sm text-gray-600">Usuários que entram no portal em nome da empresa para enviar documentos e ver relatórios.</p>
        {aviso && <Alert tipo={aviso.tipo} className="mb-4" onClose={() => setAviso(null)}>{aviso.texto}</Alert>}

        {form && (
          <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50/40 p-4">
            <h4 className="mb-3 font-medium text-gray-900">{form.id ? 'Editar acesso' : 'Novo acesso'}</h4>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Campo label="Nome"><input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} className={inputClass} /></Campo>
              <Campo label="E-mail de login" dica={form.id ? undefined : 'Se o e-mail já for de um cliente do escritório, ele só ganha acesso a esta empresa.'}>
                <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} autoComplete="off" />
              </Campo>
              {!form.id && <CampoSenha label="Senha provisória" valor={form.senha} onChange={(v) => setForm({ ...form, senha: v })} />}
            </div>
            <div className="mt-3 flex gap-2">
              <Button onClick={salvarForm} carregando={salvando}>{form.id ? 'Salvar' : 'Criar acesso'}</Button>
              <Button variante="secundario" onClick={() => setForm(null)}>Cancelar</Button>
            </div>
          </div>
        )}

        {lista.erro && <Alert tipo="erro">{lista.erro}</Alert>}
        {lista.carregando && !lista.dados ? <Loading /> : lista.dados?.length === 0 ? (
          <EmptyState icon={KeyRound} title="Nenhum acesso">Crie o primeiro login da empresa no botão "Novo acesso".</EmptyState>
        ) : (
          <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">
            {(lista.dados || []).map((a) => (
              <li key={a.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-gray-900">
                    {a.nome}
                    <Badge className={a.ativo ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-700'}>{a.ativo ? 'Ativo' : 'Desativado'}</Badge>
                    {a.totalEmpresas > 1 && <Badge className="bg-indigo-100 text-indigo-700">{a.totalEmpresas} empresas</Badge>}
                  </p>
                  <p className="truncate text-sm text-gray-600">{a.email}</p>
                  <p className="text-xs text-gray-500">Acesso desde {dataHora(a.concedidoEm)}</p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button variante="suave" icon={SquarePen} onClick={() => setForm({ id: a.id, nome: a.nome, email: a.email })} aria-label={`Editar ${a.nome}`} title="Editar" />
                  <Button variante="suaveAzul" icon={KeyRound} onClick={() => setSenha({ acesso: a, valor: gerarSenha() })}>Redefinir senha</Button>
                  <Button variante={a.ativo ? 'suaveVermelho' : 'suaveVerde'} icon={Power} onClick={() => alternar(a)}>{a.ativo ? 'Desativar' : 'Ativar'}</Button>
                  <Button variante="suave" icon={Trash2} onClick={() => setRemover(a)} aria-label={`Remover ${a.nome} da empresa`} title="Remover desta empresa" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Modal>

      <Modal aberto={Boolean(senha)} titulo={`Redefinir senha — ${senha?.acesso.nome || ''}`} onClose={() => setSenha(null)}
        rodape={<><Button variante="secundario" onClick={() => setSenha(null)}>Cancelar</Button><Button onClick={salvarSenha} carregando={salvando} disabled={(senha?.valor || '').length < SENHA_MIN}>Redefinir</Button></>}>
        {senha && <CampoSenha label="Nova senha" valor={senha.valor} onChange={(v) => setSenha({ ...senha, valor: v })} />}
      </Modal>

      <Modal aberto={Boolean(remover)} titulo="Remover acesso" onClose={() => setRemover(null)}
        rodape={<><Button variante="secundario" onClick={() => setRemover(null)}>Cancelar</Button><Button variante="perigo" onClick={confirmarRemocao}>Remover</Button></>}>
        <p className="text-sm text-gray-600">
          <strong>{remover?.nome}</strong> deixa de acessar esta empresa. O cadastro dele continua (o histórico de documentos enviados aponta para ele)
          {remover?.totalEmpresas <= 1 ? ' e, como não terá mais nenhuma empresa, o login é desativado.' : '.'}
        </p>
      </Modal>
    </>
  );
}
