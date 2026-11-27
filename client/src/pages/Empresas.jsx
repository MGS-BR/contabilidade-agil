import { useEffect, useMemo, useRef, useState } from 'react';
import { BadgeCheck, Building2, Eye, FileText, KeyRound, Mail, MapPin, Phone, Plus, Power, Save, Search, SquarePen, TrendingUp, User, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { cep, cnae, cnpj, dataHora } from '../lib/format.js';
import { REGIMES, UFS, rotuloRegime } from '../lib/dominio.js';
import { cnpjValido, gerarSenha } from '../lib/validacao.js';
import { Alert, Badge, Button, Campo, EmptyState, Loading, Modal, PageHeader, Spinner, inputClass } from '../components/ui.jsx';
import AcessosEmpresa, { CampoSenha } from '../components/AcessosEmpresa.jsx';

const VAZIO = {
  id: null, razaoSocial: '', nomeFantasia: '', cnpj: '', inscricaoEstadual: '', inscricaoMunicipal: '',
  regimeTributario: 'SIMPLES_NACIONAL', cnae: '', email: '', telefone: '', responsavel: '',
  logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: 'SP', cep: '',
  acessoNome: '', acessoEmail: '', acessoSenha: '', planoInicial: 'PADRAO',
};

export const enderecoCompleto = (e) => [
  [e.logradouro, e.numero].filter(Boolean).join(', '), e.complemento, e.bairro,
  [e.cidade, e.uf].filter(Boolean).join('/'), e.cep && cep(e.cep),
].filter(Boolean).join(' - ');

/** Botão de busca que fica dentro do campo. */
function BotaoBusca({ onClick, buscando, rotulo }) {
  return (
    <button type="button" onClick={onClick} disabled={buscando} aria-label={rotulo} title={rotulo}
      className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-60">
      {buscando ? <Spinner className="h-4 w-4" /> : <Search className="h-4 w-4" />}<span className="hidden sm:inline">Buscar</span>
    </button>
  );
}

function FormEmpresa({ inicial, onSalvo, onCancelar }) {
  const [f, setF] = useState(inicial);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [consulta, setConsulta] = useState(null); // { tipo, texto }
  const [buscando, setBuscando] = useState(null); // 'cnpj' | 'cep'
  const numeroRef = useRef(null);
  const ultimaBusca = useRef({ cnpj: inicial.cnpj, cep: inicial.cep });
  const set = (campo) => (e) => setF((x) => ({ ...x, [campo]: e.target.value }));

  // Busca de CEP: ViaCEP → BrasilAPI (pelo servidor). Preenche rua, bairro, cidade e UF.
  const buscarCep = async (valor = f.cep, { silencioso = false } = {}) => {
    const d = String(valor || '').replace(/\D/g, '');
    if (d.length !== 8) {
      if (!silencioso) setConsulta({ tipo: 'aviso', texto: 'Digite os 8 números do CEP.' });
      return null;
    }
    ultimaBusca.current.cep = d;
    setBuscando('cep');
    try {
      const r = await api(`/consultas/cep/${d}`);
      setF((x) => ({ ...x, cep: r.cep, logradouro: r.logradouro || x.logradouro, bairro: r.bairro || x.bairro, cidade: r.cidade || x.cidade, uf: r.uf || x.uf }));
      if (!silencioso) {
        setConsulta({ tipo: 'sucesso', texto: `Endereço encontrado (${r.fonte}). Complete o número.` });
        setTimeout(() => numeroRef.current?.focus(), 50);
      }
      return r;
    } catch (err) {
      if (!silencioso) setConsulta({ tipo: err.status === 404 ? 'aviso' : 'erro', texto: err.message });
      return null;
    } finally {
      setBuscando(null);
    }
  };

  // Busca de CNPJ: BrasilAPI → Minha Receita (pelo servidor).
  const buscarCnpj = async (valor = f.cnpj) => {
    const d = String(valor || '').replace(/\D/g, '');
    if (!cnpjValido(d)) {
      setConsulta({ tipo: 'aviso', texto: 'CNPJ inválido: confira os 14 dígitos.' });
      return;
    }
    ultimaBusca.current.cnpj = d;
    setBuscando('cnpj');
    setConsulta(null);
    try {
      const r = await api(`/consultas/cnpj/${d}`);
      setF((x) => ({
        ...x,
        razaoSocial: r.razaoSocial || x.razaoSocial,
        nomeFantasia: r.nomeFantasia || x.nomeFantasia,
        cnae: r.cnae || x.cnae,
        regimeTributario: r.regimeTributario || x.regimeTributario,
        email: x.email || r.email,
        telefone: x.telefone || r.telefone,
        logradouro: r.logradouro || x.logradouro,
        numero: r.numero || x.numero,
        complemento: r.complemento || x.complemento,
        bairro: r.bairro || x.bairro,
        cidade: r.cidade || x.cidade,
        uf: r.uf || x.uf,
        cep: r.cep || x.cep,
      }));
      const partes = [`Dados preenchidos pela ${r.fonte}. Confira antes de salvar.`];
      if (!r.ativa && r.situacao) partes.push(`Atenção: a situação cadastral na Receita é ${r.situacao}.`);
      if (!r.regimeTributario) partes.push('O regime tributário não veio da consulta: escolha abaixo.');
      setConsulta({ tipo: r.ativa ? 'sucesso' : 'aviso', texto: partes.join(' ') });
      // O CEP traz a rua e a cidade com acentos (a base da Receita não tem).
      if (r.cep) buscarCep(r.cep, { silencioso: true });
    } catch (err) {
      setConsulta({ tipo: err.status === 404 ? 'aviso' : 'erro', texto: err.message });
    } finally {
      setBuscando(null);
    }
  };

  // Busca automática ao completar o CNPJ (só em cadastro novo) e o CEP.
  useEffect(() => {
    if (!f.id && f.cnpj.length === 14 && f.cnpj !== ultimaBusca.current.cnpj && cnpjValido(f.cnpj)) buscarCnpj(f.cnpj);
  }, [f.cnpj]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (f.cep?.length === 8 && f.cep !== ultimaBusca.current.cep) buscarCep(f.cep);
  }, [f.cep]); // eslint-disable-line react-hooks/exhaustive-deps

  const salvar = async () => {
    setErro('');
    if (f.cnpj && !cnpjValido(f.cnpj)) return setErro('CNPJ inválido: confira os dígitos verificadores.');
    setSalvando(true);
    try {
      const r = await api(f.id ? `/empresas/${f.id}` : '/empresas', { method: f.id ? 'PUT' : 'POST', body: f });
      onSalvo(r, Boolean(f.id), f);
    } catch (err) {
      setErro(err.message);
    } finally {
      setSalvando(false);
    }
  };

  const cnpjErrado = f.cnpj.length === 14 && !cnpjValido(f.cnpj);

  return (
    <section className="mb-6 rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h3 className="font-semibold text-gray-900">{f.id ? `Editar ${f.nomeFantasia || f.razaoSocial}` : 'Cadastrar cliente/empresa'}</h3>
          <p className="mt-1 text-sm text-gray-600">
            {f.id ? 'Dados fiscais, contato e endereço.' : 'Digite o CNPJ: os dados da Receita Federal e o endereço são preenchidos automaticamente.'} Campos com * são obrigatórios.
          </p>
        </div>
        <button type="button" onClick={onCancelar} className="rounded-lg p-2 text-gray-500 hover:bg-gray-100" aria-label="Fechar formulário"><X className="h-5 w-5" /></button>
      </div>
      {consulta && <Alert tipo={consulta.tipo} className="mb-4" onClose={() => setConsulta(null)}>{consulta.texto}</Alert>}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Campo label="CNPJ *" dica={cnpjErrado ? <span className="text-red-600">Dígitos verificadores não conferem.</span> : 'Busca na BrasilAPI (reserva: Minha Receita).'}>
          <div className="relative">
            <input value={cnpj(f.cnpj)} onChange={(e) => setF((x) => ({ ...x, cnpj: e.target.value.replace(/\D/g, '').slice(0, 14) }))}
              onKeyDown={(e) => e.key === 'Enter' && buscarCnpj()} inputMode="numeric" placeholder="00.000.000/0000-00" className={`${inputClass} pr-24 ${cnpjErrado ? 'border-red-400' : ''}`} />
            <BotaoBusca onClick={() => buscarCnpj()} buscando={buscando === 'cnpj'} rotulo="Buscar dados do CNPJ" />
          </div>
        </Campo>
        <Campo label="Razão social *" className="xl:col-span-2"><input value={f.razaoSocial} onChange={set('razaoSocial')} placeholder="Ex.: Empresa ABC Ltda" className={inputClass} /></Campo>
        <Campo label="Nome fantasia"><input value={f.nomeFantasia} onChange={set('nomeFantasia')} placeholder="Ex.: ABC Comércio" className={inputClass} /></Campo>
        <Campo label="Inscrição estadual"><input value={f.inscricaoEstadual} onChange={set('inscricaoEstadual')} placeholder="Número ou Isento" className={inputClass} /></Campo>
        <Campo label="Inscrição municipal"><input value={f.inscricaoMunicipal} onChange={set('inscricaoMunicipal')} className={inputClass} /></Campo>
        <Campo label="Regime tributário *">
          <select value={f.regimeTributario} onChange={set('regimeTributario')} className={inputClass}>
            {REGIMES.map((r) => <option key={r.valor} value={r.valor}>{r.rotulo}</option>)}
          </select>
        </Campo>
        <Campo label="CNAE principal"><input value={cnae(f.cnae)} onChange={(e) => setF((x) => ({ ...x, cnae: e.target.value.replace(/\D/g, '') }))} inputMode="numeric" placeholder="00.00-0-00" className={inputClass} /></Campo>
        <Campo label="Responsável"><input value={f.responsavel} onChange={set('responsavel')} className={inputClass} /></Campo>
        <Campo label="E-mail *"><input type="email" value={f.email} onChange={set('email')} placeholder="empresa@email.com.br" className={inputClass} /></Campo>
        <Campo label="Telefone"><input value={f.telefone} onChange={set('telefone')} inputMode="tel" placeholder="(15) 00000-0000" className={inputClass} /></Campo>
      </div>

      <h4 className="mb-3 mt-6 flex items-center gap-2 text-sm font-semibold text-gray-900"><MapPin className="h-4 w-4 text-gray-500" />Endereço</h4>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-6">
        <Campo label="CEP" className="md:col-span-2" dica="Busca no ViaCEP (reserva: BrasilAPI).">
          <div className="relative">
            <input value={cep(f.cep)} onChange={(e) => setF((x) => ({ ...x, cep: e.target.value.replace(/\D/g, '').slice(0, 8) }))}
              onKeyDown={(e) => e.key === 'Enter' && buscarCep()} inputMode="numeric" placeholder="00000-000" className={`${inputClass} pr-24`} />
            <BotaoBusca onClick={() => buscarCep()} buscando={buscando === 'cep'} rotulo="Buscar endereço pelo CEP" />
          </div>
        </Campo>
        <Campo label="Logradouro" className="md:col-span-4"><input value={f.logradouro} onChange={set('logradouro')} placeholder="Rua, avenida..." className={inputClass} /></Campo>
        <Campo label="Número" className="md:col-span-1"><input ref={numeroRef} value={f.numero} onChange={set('numero')} className={inputClass} /></Campo>
        <Campo label="Complemento" className="md:col-span-2"><input value={f.complemento} onChange={set('complemento')} placeholder="Sala, andar..." className={inputClass} /></Campo>
        <Campo label="Bairro" className="md:col-span-3"><input value={f.bairro} onChange={set('bairro')} className={inputClass} /></Campo>
        <Campo label="Cidade" className="md:col-span-4"><input value={f.cidade} onChange={set('cidade')} className={inputClass} /></Campo>
        <Campo label="UF *" className="md:col-span-2">
          <select value={f.uf} onChange={set('uf')} className={inputClass}>{UFS.map((u) => <option key={u}>{u}</option>)}</select>
        </Campo>
      </div>

      {!f.id && (
        <>
          <fieldset className="mt-6 rounded-lg border border-dashed border-gray-300 p-4">
            <legend className="px-2 text-sm font-medium text-gray-700">Plano de contas inicial</legend>
            <div className="flex flex-col gap-2 text-sm sm:flex-row sm:gap-6">
              <label className="flex items-center gap-2"><input type="radio" name="plano" checked={f.planoInicial === 'PADRAO'} onChange={() => setF((x) => ({ ...x, planoInicial: 'PADRAO' }))} />Copiar o plano padrão do escritório</label>
              <label className="flex items-center gap-2"><input type="radio" name="plano" checked={f.planoInicial === 'VAZIO'} onChange={() => setF((x) => ({ ...x, planoInicial: 'VAZIO' }))} />Começar vazio e importar um CSV</label>
            </div>
          </fieldset>
          <fieldset className="mt-4 rounded-lg border border-dashed border-gray-300 p-4">
            <legend className="flex items-center gap-2 px-2 text-sm font-medium text-gray-700"><KeyRound className="h-4 w-4" /> Acesso do cliente (opcional)</legend>
            <p className="mb-3 text-xs text-gray-500">Cria o login que a empresa usa para enviar documentos e ver relatórios. Outros acessos podem ser criados depois, no botão "Acessos".</p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <Campo label="Nome"><input value={f.acessoNome} onChange={set('acessoNome')} className={inputClass} /></Campo>
              <Campo label="E-mail de login">
                <input type="email" value={f.acessoEmail} onChange={(e) => setF((x) => ({ ...x, acessoEmail: e.target.value, acessoSenha: x.acessoSenha || gerarSenha() }))} className={inputClass} autoComplete="off" />
              </Campo>
              <CampoSenha label="Senha provisória" valor={f.acessoSenha} onChange={(v) => setF((x) => ({ ...x, acessoSenha: v }))} />
            </div>
          </fieldset>
        </>
      )}

      <Alert tipo="erro" className="mt-4">{erro}</Alert>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <Button icon={Save} onClick={salvar} carregando={salvando}>Salvar cadastro</Button>
        <Button variante="secundario" onClick={onCancelar}>Cancelar</Button>
      </div>
    </section>
  );
}

export default function Empresas({ onNavegar }) {
  const { atualizarUsuario, setEmpresaId } = useAuth();
  const { dados, erro, carregando, recarregar } = useApi('/empresas');
  const [busca, setBusca] = useState('');
  const [form, setForm] = useState(null);
  const [detalhe, setDetalhe] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [acessos, setAcessos] = useState(null);

  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const digitos = q.replace(/\D/g, '');
    return (dados || []).filter((e) => !q ||
      e.razaoSocial.toLowerCase().includes(q) || (e.nomeFantasia || '').toLowerCase().includes(q) ||
      (e.responsavel || '').toLowerCase().includes(q) || (digitos && e.cnpj.includes(digitos)));
  }, [dados, busca]);

  const salvo = async (empresa, edicao, enviado) => {
    setForm(null);
    const partes = [edicao ? 'Cadastro atualizado.' : `${empresa.razaoSocial} cadastrada ${enviado.planoInicial === 'VAZIO' ? 'com o plano de contas vazio (importe o CSV em Plano de Contas)' : 'com o plano de contas padrão'}.`];
    if (!edicao && enviado.acessoEmail) partes.push(`Acesso do cliente: ${enviado.acessoEmail} / senha provisória ${enviado.acessoSenha}`);
    setAviso({ tipo: 'sucesso', texto: partes.join(' ') });
    await Promise.all([recarregar(), atualizarUsuario()]);
  };

  const alternarStatus = async (e) => {
    const status = e.status === 'ATIVO' ? 'INATIVO' : 'ATIVO';
    try {
      await api(`/empresas/${e.id}/status`, { method: 'PATCH', body: { status } });
      setAviso({ tipo: 'sucesso', texto: `${e.nomeFantasia || e.razaoSocial} ${status === 'ATIVO' ? 'reativada' : 'inativada. O histórico continua guardado'}.` });
      setDetalhe(null);
      await Promise.all([recarregar(), atualizarUsuario()]);
    } catch (err) {
      setAviso({ tipo: 'erro', texto: err.message });
    }
  };

  const abrirEm = (e, pagina) => {
    setEmpresaId(e.id);
    onNavegar(pagina);
  };

  const editar = (e) => {
    setForm({ ...VAZIO, ...Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v ?? ''])) });
    setDetalhe(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div>
      <PageHeader
        title="Clientes / Empresas"
        description="Cadastro e gerenciamento das empresas atendidas pelo escritório"
        action={<Button icon={Plus} onClick={() => setForm({ ...VAZIO })}>Nova empresa</Button>}
      />
      {aviso && <Alert tipo={aviso.tipo} className="mb-4" onClose={() => setAviso(null)}>{aviso.texto}</Alert>}
      {form && <FormEmpresa key={form.id || 'nova'} inicial={form} onSalvo={salvo} onCancelar={() => setForm(null)} />}

      <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4 sm:p-6">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
          <input type="search" placeholder="Buscar por razão social, nome fantasia, responsável ou CNPJ..." value={busca} onChange={(e) => setBusca(e.target.value)} className={`${inputClass} pl-10`} aria-label="Buscar empresas" />
        </div>
      </div>

      {erro && <Alert tipo="erro" className="mb-4">{erro}</Alert>}
      {carregando && !dados ? (
        <Loading />
      ) : filtradas.length === 0 ? (
        <EmptyState icon={Building2} title="Nenhuma empresa encontrada">Ajuste a busca ou cadastre uma nova empresa.</EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {filtradas.map((e) => (
            <article key={e.id} className={`rounded-lg border bg-white p-4 transition-shadow hover:shadow-lg sm:p-6 ${e.status === 'INATIVO' ? 'border-gray-200 opacity-75' : 'border-gray-200'}`}>
              <div className="mb-4 flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-blue-100"><Building2 className="h-6 w-6 text-blue-600" /></div>
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold text-gray-900">{e.nomeFantasia || e.razaoSocial}</h3>
                    <p className="truncate text-sm text-gray-600">{e.razaoSocial}</p>
                    <p className="mt-1 text-xs text-gray-500">CNPJ: {cnpj(e.cnpj)}</p>
                  </div>
                </div>
                <Badge className={e.status === 'ATIVO' ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-700'}>{e.status === 'ATIVO' ? 'Ativa' : 'Inativa'}</Badge>
              </div>
              <div className="mb-4 grid grid-cols-3 gap-3 rounded-lg bg-gray-50 p-3 sm:p-4">
                <div>
                  <p className="mb-1 flex items-center gap-1.5 text-xs text-gray-600"><FileText className="h-4 w-4" />Docs</p>
                  <p className="text-lg font-semibold text-gray-900">{e.documentos}</p>
                </div>
                <div>
                  <p className="mb-1 flex items-center gap-1.5 text-xs text-gray-600"><TrendingUp className="h-4 w-4" />Lançam.</p>
                  <p className="text-lg font-semibold text-gray-900">{e.lancamentos}{e.lancamentosPendentes > 0 && <span className="ml-1 text-xs font-normal text-yellow-700">({e.lancamentosPendentes} a revisar)</span>}</p>
                </div>
                <div className="min-w-0">
                  <p className="mb-1 flex items-center gap-1.5 text-xs text-gray-600"><BadgeCheck className="h-4 w-4" />Regime</p>
                  <p className="text-sm font-medium text-gray-700">{rotuloRegime(e.regimeTributario)}</p>
                </div>
              </div>
              <div className="mb-4 space-y-2 text-sm text-gray-600">
                {e.responsavel && <p className="flex items-center gap-2"><User className="h-4 w-4 shrink-0 text-gray-400" /><span className="truncate">{e.responsavel}</span></p>}
                <p className="flex items-center gap-2"><Mail className="h-4 w-4 shrink-0 text-gray-400" /><span className="truncate">{e.email}</span></p>
                {e.telefone && <p className="flex items-center gap-2"><Phone className="h-4 w-4 shrink-0 text-gray-400" />{e.telefone}</p>}
                {(e.logradouro || e.cidade) && <p className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" /><span>{enderecoCompleto({ ...e, cep: null })}</span></p>}
              </div>
              <div className="flex items-center gap-2">
                <Button variante="suaveAzul" icon={Eye} onClick={() => setDetalhe(e)} className="flex-1">Visualizar</Button>
                <button type="button" onClick={() => setAcessos({ id: e.id, nome: e.nomeFantasia || e.razaoSocial })} className="rounded-lg p-2 text-gray-600 hover:bg-blue-50 hover:text-blue-600" title="Acessos do portal" aria-label={`Acessos de ${e.razaoSocial}`}><KeyRound className="h-4 w-4" /></button>
                <button type="button" onClick={() => editar(e)} className="rounded-lg p-2 text-gray-600 hover:bg-blue-50 hover:text-blue-600" title="Editar" aria-label={`Editar ${e.razaoSocial}`}><SquarePen className="h-4 w-4" /></button>
                <button type="button" onClick={() => alternarStatus(e)} className={`rounded-lg p-2 ${e.status === 'ATIVO' ? 'text-gray-600 hover:bg-red-50 hover:text-red-600' : 'text-green-700 hover:bg-green-50'}`}
                  title={e.status === 'ATIVO' ? 'Inativar' : 'Reativar'} aria-label={`${e.status === 'ATIVO' ? 'Inativar' : 'Reativar'} ${e.razaoSocial}`}>
                  <Power className="h-4 w-4" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      {dados && filtradas.length > 0 && <p className="mt-6 text-sm text-gray-600">Mostrando {filtradas.length} de {dados.length} empresa(s)</p>}

      <Modal aberto={Boolean(detalhe)} titulo={detalhe?.nomeFantasia || detalhe?.razaoSocial || ''} onClose={() => setDetalhe(null)} largura="max-w-2xl"
        rodape={detalhe && <>
          <Button variante="secundario" onClick={() => abrirEm(detalhe, 'documentos')}>Documentos</Button>
          <Button variante="secundario" onClick={() => abrirEm(detalhe, 'lancamentos')}>Lançamentos</Button>
          <Button variante="secundario" onClick={() => abrirEm(detalhe, 'plano-de-contas')}>Plano de contas</Button>
          <Button variante="secundario" icon={KeyRound} onClick={() => { setAcessos({ id: detalhe.id, nome: detalhe.nomeFantasia || detalhe.razaoSocial }); setDetalhe(null); }}>Acessos</Button>
          <Button icon={SquarePen} onClick={() => editar(detalhe)}>Editar</Button>
        </>}>
        {detalhe && (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            {[
              ['Razão social', detalhe.razaoSocial], ['CNPJ', cnpj(detalhe.cnpj)],
              ['Inscrição estadual', detalhe.inscricaoEstadual || 'Isento'], ['Inscrição municipal', detalhe.inscricaoMunicipal],
              ['Regime tributário', rotuloRegime(detalhe.regimeTributario)], ['CNAE', detalhe.cnae && cnae(detalhe.cnae)],
              ['Responsável', detalhe.responsavel], ['E-mail', detalhe.email], ['Telefone', detalhe.telefone],
              ['Endereço', enderecoCompleto(detalhe)],
              ['Contadores responsáveis', detalhe.contadores], ['Situação', detalhe.status === 'ATIVO' ? 'Ativa' : 'Inativa'],
              ['Cliente desde', dataHora(detalhe.criadoEm)], ['Última movimentação', dataHora(detalhe.ultimaAtualizacao)],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">{k}</dt>
                <dd className="break-words text-gray-900">{v || '—'}</dd>
              </div>
            ))}
          </dl>
        )}
      </Modal>
      <AcessosEmpresa empresa={acessos} aberto={Boolean(acessos)} onClose={() => setAcessos(null)} />
    </div>
  );
}
