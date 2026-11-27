import { useMemo, useState } from 'react';
import { KeyRound, Power, Search, ShieldCheck, SquarePen, UserPlus, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { cnpj, dataHora } from '../lib/format.js';
import { SENHA_MIN, gerarSenha } from '../lib/validacao.js';
import { CampoSenha } from '../components/AcessosEmpresa.jsx';
import { Alert, Badge, Button, Campo, EmptyState, Loading, Modal, PageHeader, inputClass } from '../components/ui.jsx';

export const PERFIS = {
  ADMIN: { rotulo: 'Administrador', cor: 'bg-orange-100 text-orange-700' },
  CONTADOR: { rotulo: 'Contador', cor: 'bg-purple-100 text-purple-700' },
  CLIENTE: { rotulo: 'Cliente', cor: 'bg-green-100 text-green-700' },
};

/** Escolha das empresas da carteira do contador. */
function Carteira({ empresas, selecionadas, onChange }) {
  const [busca, setBusca] = useState('');
  const q = busca.trim().toLowerCase();
  const visiveis = empresas.filter((e) => !q || e.nome.toLowerCase().includes(q) || e.cnpj.includes(q.replace(/\D/g, '') || '§'));
  const marcar = (id) => onChange(selecionadas.includes(id) ? selecionadas.filter((x) => x !== id) : [...selecionadas, id]);
  return (
    <fieldset className="rounded-lg border border-gray-200 p-3">
      <legend className="px-1 text-sm font-medium text-gray-700">Empresas sob responsabilidade ({selecionadas.length})</legend>
      <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar empresa..." className={`${inputClass} mb-2`} aria-label="Buscar empresa da carteira" />
      <ul className="max-h-56 space-y-1 overflow-y-auto">
        {visiveis.map((e) => (
          <li key={e.id}>
            <label className="flex cursor-pointer items-start gap-2 rounded p-1.5 text-sm hover:bg-gray-50">
              <input type="checkbox" checked={selecionadas.includes(e.id)} onChange={() => marcar(e.id)} className="mt-0.5" />
              <span className="min-w-0">
                <span className="block truncate text-gray-900">{e.nome}{e.status === 'INATIVO' && <span className="text-gray-500"> (inativa)</span>}</span>
                <span className="block text-xs text-gray-500">{cnpj(e.cnpj)} · {e.responsaveis.length ? e.responsaveis.map((r) => r.nome).join(', ') : 'sem responsável'}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/**
 * Gestão de usuários do escritório (RF03): contadores e administradores
 * (criar, editar, carteira, senha, ativar/desativar) e visão de todos os
 * acessos de clientes (ativar/desativar, senha).
 */
export default function Usuarios() {
  const { user } = useAuth();
  const usuarios = useApi('/admin/usuarios');
  const empresas = useApi('/admin/empresas');
  const [perfil, setPerfil] = useState('all');
  const [busca, setBusca] = useState('');
  const [form, setForm] = useState(null);
  const [senha, setSenha] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [erroForm, setErroForm] = useState('');
  const [salvando, setSalvando] = useState(false);

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (usuarios.dados || []).filter((u) => (perfil === 'all' || u.perfil === perfil) &&
      (!q || u.nome.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.empresas.some((e) => e.nome.toLowerCase().includes(q))));
  }, [usuarios.dados, perfil, busca]);

  const recarregar = () => Promise.all([usuarios.recarregar(), empresas.recarregar()]);

  const salvar = async () => {
    setErroForm('');
    setSalvando(true);
    try {
      const corpo = { ...form, empresas: form.empresas };
      if (form.id) await api(`/admin/usuarios/${form.id}`, { method: 'PUT', body: corpo });
      else await api('/admin/usuarios', { method: 'POST', body: corpo });
      setAviso({ tipo: 'sucesso', texto: form.id ? `${form.nome} atualizado.` : `${form.nome} cadastrado. Senha provisória: ${form.senha}` });
      setForm(null);
      recarregar();
    } catch (err) {
      setErroForm(err.message);
    } finally {
      setSalvando(false);
    }
  };

  const redefinir = async () => {
    setSalvando(true);
    try {
      await api(`/admin/usuarios/${senha.usuario.id}/senha`, { method: 'POST', body: { senha: senha.valor } });
      setAviso({ tipo: 'sucesso', texto: `Senha de ${senha.usuario.nome} redefinida para: ${senha.valor}` });
      setSenha(null);
    } catch (err) {
      setAviso({ tipo: 'erro', texto: err.message });
      setSenha(null);
    } finally {
      setSalvando(false);
    }
  };

  const alternar = async (u) => {
    try {
      await api(`/admin/usuarios/${u.id}/status`, { method: 'PATCH', body: { ativo: !u.ativo } });
      setAviso({ tipo: 'sucesso', texto: u.ativo ? `${u.nome} desativado: não consegue mais entrar.` : `${u.nome} reativado.` });
      recarregar();
    } catch (err) {
      setAviso({ tipo: 'erro', texto: err.message });
    }
  };

  const novo = (p) => { setErroForm(''); setForm({ perfil: p, nome: '', email: '', crc: '', senha: gerarSenha(), empresas: [] }); };
  const editar = (u) => {
    setErroForm('');
    setForm({ id: u.id, perfil: u.perfil, nome: u.nome, email: u.email, crc: u.crc || '', empresas: u.empresas.filter((e) => e.papel === 'RESPONSAVEL').map((e) => e.id) });
  };

  return (
    <div>
      <PageHeader
        title="Usuários e acessos"
        description="Contadores, administradores e logins dos clientes do escritório"
        action={<><Button variante="secundario" icon={ShieldCheck} onClick={() => novo('ADMIN')}>Novo administrador</Button><Button icon={UserPlus} onClick={() => novo('CONTADOR')}>Novo contador</Button></>}
      />
      {aviso && <Alert tipo={aviso.tipo} className="mb-4" onClose={() => setAviso(null)}>{aviso.texto}</Alert>}

      <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
        <div className="flex flex-col gap-3 md:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
            <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome, e-mail ou empresa..." className={`${inputClass} pl-10`} aria-label="Buscar usuários" />
          </div>
          <select value={perfil} onChange={(e) => setPerfil(e.target.value)} className={`${inputClass} md:w-56`} aria-label="Filtrar por perfil">
            <option value="all">Todos os perfis</option>
            {Object.entries(PERFIS).map(([p, v]) => <option key={p} value={p}>{v.rotulo}</option>)}
          </select>
        </div>
      </div>

      {usuarios.erro && <Alert tipo="erro" className="mb-4">{usuarios.erro}</Alert>}
      {usuarios.carregando && !usuarios.dados ? <Loading /> : lista.length === 0 ? (
        <EmptyState icon={Users} title="Nenhum usuário encontrado">Ajuste a busca ou o filtro.</EmptyState>
      ) : (
        <ul className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {lista.map((u) => (
            <li key={u.id} className={`rounded-lg border border-gray-200 bg-white p-4 ${u.ativo ? '' : 'opacity-70'}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-gray-900">
                    {u.nome}
                    <Badge className={PERFIS[u.perfil].cor}>{PERFIS[u.perfil].rotulo}</Badge>
                    {!u.ativo && <Badge className="bg-gray-200 text-gray-700">Desativado</Badge>}
                    {u.servico && <Badge>Conta de serviço</Badge>}
                    {u.id === user.id && <Badge className="bg-blue-100 text-blue-700">Você</Badge>}
                  </p>
                  <p className="truncate text-sm text-gray-600">{u.email}{u.crc && ` · CRC ${u.crc}`}</p>
                  <p className="text-xs text-gray-500">Desde {dataHora(u.criadoEm)}</p>
                </div>
              </div>
              {u.empresas.length > 0 && (
                <p className="mt-2 text-sm text-gray-600">
                  <span className="font-medium text-gray-700">{u.perfil === 'CLIENTE' ? 'Acessa: ' : 'Responsável por: '}</span>
                  {u.empresas.slice(0, 6).map((e) => e.nome).join(', ')}{u.empresas.length > 6 && ` e mais ${u.empresas.length - 6}`}
                </p>
              )}
              {u.perfil === 'CONTADOR' && u.empresas.length === 0 && <p className="mt-2 text-sm text-yellow-700">Sem empresas na carteira.</p>}
              {!u.servico && (
                <div className="mt-3 flex flex-wrap gap-1">
                  {u.perfil !== 'CLIENTE' && <Button variante="suave" icon={SquarePen} onClick={() => editar(u)}>Editar</Button>}
                  <Button variante="suaveAzul" icon={KeyRound} onClick={() => setSenha({ usuario: u, valor: gerarSenha() })}>Redefinir senha</Button>
                  {u.id !== user.id && <Button variante={u.ativo ? 'suaveVermelho' : 'suaveVerde'} icon={Power} onClick={() => alternar(u)}>{u.ativo ? 'Desativar' : 'Ativar'}</Button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {usuarios.dados && <p className="mt-4 text-sm text-gray-600">Mostrando {lista.length} de {usuarios.dados.length} usuário(s). Logins de clientes são criados pelo contador, em Empresas › Acessos.</p>}

      <Modal aberto={Boolean(form)} titulo={form?.id ? `Editar ${form.nome}` : `Novo ${form?.perfil === 'ADMIN' ? 'administrador' : 'contador'}`} onClose={() => setForm(null)} largura="max-w-2xl"
        rodape={<><Button variante="secundario" onClick={() => setForm(null)}>Cancelar</Button><Button onClick={salvar} carregando={salvando}>Salvar</Button></>}>
        {form && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Campo label="Nome completo"><input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} className={inputClass} /></Campo>
              <Campo label="E-mail de login"><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} autoComplete="off" /></Campo>
              {form.perfil === 'CONTADOR' && <Campo label="Registro no CRC"><input value={form.crc} onChange={(e) => setForm({ ...form, crc: e.target.value })} placeholder="SP-000000/O-0" className={inputClass} /></Campo>}
              {!form.id && <CampoSenha label="Senha provisória" valor={form.senha} onChange={(v) => setForm({ ...form, senha: v })} />}
            </div>
            {form.perfil === 'CONTADOR' && empresas.dados && <Carteira empresas={empresas.dados} selecionadas={form.empresas} onChange={(ids) => setForm({ ...form, empresas: ids })} />}
            <Alert tipo="erro">{erroForm}</Alert>
          </div>
        )}
      </Modal>

      <Modal aberto={Boolean(senha)} titulo={`Redefinir senha — ${senha?.usuario.nome || ''}`} onClose={() => setSenha(null)}
        rodape={<><Button variante="secundario" onClick={() => setSenha(null)}>Cancelar</Button><Button onClick={redefinir} carregando={salvando} disabled={(senha?.valor || '').length < SENHA_MIN}>Redefinir</Button></>}>
        {senha && <CampoSenha label="Nova senha" valor={senha.valor} onChange={(v) => setSenha({ ...senha, valor: v })} />}
      </Modal>
    </div>
  );
}
