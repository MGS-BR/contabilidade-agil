# Contabilidade Ágil — aplicação

Sistema de gestão contábil para escritórios de contabilidade: o cliente envia documentos fiscais, o sistema sugere o lançamento contábil e o contador aprova, corrige ou reprova. Trabalho de Graduação — Fatec Sorocaba.

A documentação do produto (requisitos, casos de uso, DER e documento de banco de dados) fica no repositório de documentação do projeto.

## Arquitetura

```
client/   React 19 + Vite + Tailwind CSS 4  →  telas (compiladas em client/dist)
server/   Node.js + Express 5               →  API REST em /api e serve as telas
db/       Scripts PostgreSQL da disciplina de Laboratório de Banco de Dados
tests/    Testes da API (node:test) e de ponta a ponta no navegador (Playwright)
```

Um único processo Node atende tudo, então a hospedagem precisa de **um** serviço web + **um** PostgreSQL. Regras de negócio críticas (partidas dobradas, imutabilidade do lançamento aprovado, auditoria, CNPJ válido, duplicidade de documentos) ficam no banco — a API chama as procedures `sp_registrar_lancamento`, `sp_aprovar_lancamento`, `sp_reprovar_documento` e `sp_exportar_lancamentos` e usa as views e functions dos scripts `db/`.

## Perfis e funcionalidades

| Perfil | O que faz |
|---|---|
| **Administrador** | Cadastra, edita e desativa contadores e outros administradores; distribui as empresas entre os contadores (carteira); redefine senhas e ativa/desativa qualquer acesso do escritório; consulta a trilha de auditoria completa |
| **Contador** | Cadastra empresas (CNPJ e CEP preenchem os dados sozinhos), cria e gerencia os logins dos clientes, importa/exporta o plano de contas em CSV, revisa a fila de todas as empresas, confere o documento original ao lado da sugestão, aprova/corrige/reprova, exporta CSV, gera relatórios e consulta a auditoria |
| **Cliente** | Envia documentos (o tipo é identificado automaticamente), acompanha o status de leitura em tempo real, vê o motivo de falhas e rejeições, consulta painel e relatórios liberados |

**Leitura automática sem IA** (RN04): XML de NF-e/NFC-e e JSON contábil entram numa fila no servidor e são lidos em segundo plano. Do XML saem emitente, destinatário, itens, totais e pagamento; a sugestão de lançamento é montada por regras contábeis (venda → Clientes/Caixa/Bancos × Venda de Produtos; compra → Estoque × Fornecedores/Caixa/Bancos, conforme a forma de pagamento). Na compra o XML não diz o destino da mercadoria (o CFOP é o do emitente), então a sugestão presume revenda com confiança de 90% e o contador corrige quando for consumo ou imobilizado; XML sem protocolo da SEFAZ e nota de entrada emitida pela própria empresa reduzem a confiança e geram avisos. Arquivos com problema ficam com status **Falha na leitura** e o motivo, e podem ser processados de novo. Formato do JSON: [`docs/FORMATO-JSON.md`](docs/FORMATO-JSON.md).

**Consultas externas** (pelo servidor, com tempo limite de 6 s e cache de 24 h): CNPJ na [BrasilAPI](https://brasilapi.com.br/docs#tag/CNPJ) com reserva na [Minha Receita](https://docs.minhareceita.org/como-usar/); CEP no [ViaCEP](https://viacep.com.br/) com reserva na [BrasilAPI](https://brasilapi.com.br/docs#tag/CEP).

## Rodar no seu computador

Pré-requisitos: **Node.js 22.12+** e **PostgreSQL 14+**.

```bash
npm install
cp .env.example .env            # ajuste DATABASE_URL e JWT_SECRET
createdb contabilidade_agil      # ou crie pelo pgAdmin
npm run db:setup                 # cria tabelas, carga inicial, views, functions, procedures e triggers
npm run dev                      # API em :3000 e telas em http://localhost:5173
```

Para testar como em produção (telas servidas pelo Express):

```bash
npm run build
npm start                        # http://localhost:3000
```

### Contas de demonstração (senha `senha123`)

| Perfil | E-mail |
|---|---|
| Administrador | `fernanda.rocha@agilcontabil.com.br` |
| Contador — empresas 1 a 5 | `carlos.silva@agilcontabil.com.br` |
| Contador — empresas 6 a 10 | `mariana.costa@agilcontabil.com.br` |
| Contador — empresas 11 a 15 | `rafael.oliveira@agilcontabil.com.br` |
| Cliente — Empresa ABC e Comércio Silva | `joao@abccomercio.com.br` |

## Scripts

| Comando | O que faz |
|---|---|
| `npm run dev` | API com recarga automática + Vite com hot reload |
| `npm run build` | Compila as telas para `client/dist` |
| `npm start` | Sobe o servidor (cria o banco na 1ª vez se `DB_AUTO_SETUP=true`) |
| `npm run db:setup` | Cria a estrutura se o schema `contabil` não existir; se existir, aplica as atualizações (`db/05_atualizacao_v2.sql`) |
| `npm run db:reset` | **Apaga** o schema `contabil` e recria com a carga inicial |
| `npm test` | 26 testes de integração da API (**apaga e recria o banco do `DATABASE_URL`** — use um banco de teste) |
| `npm run test:e2e` | Testa todas as telas em desktop, tablet e celular (precisa do servidor rodando e do Chrome; veja o cabeçalho de `tests/e2e.mjs`) |

## Publicar

Hospedagem gratuita com **Render** (aplicação) + **Neon** (banco): passo a passo em [`docs/DEPLOY.md`](docs/DEPLOY.md). O `render.yaml` na raiz já configura o serviço.

## API

Todas as rotas exceto `/api/health` e `/api/auth/login` exigem `Authorization: Bearer <token>`.

| Método e rota | Perfil | Descrição |
|---|---|---|
| `POST /api/auth/login` | — | E-mail, senha e aba (ADMIN/CONTADOR/CLIENTE) → token. 5 erros seguidos bloqueiam por 15 min |
| `GET /api/auth/me` | todos | Usuário e empresas que ele acessa |
| `GET /api/dashboard/contador` | contador | Indicadores da carteira e pendências por empresa |
| `GET /api/dashboard/cliente?empresa&inicio&fim` | todos | Receita, despesa, lucro, índices e documentos |
| `GET/POST /api/empresas`, `PUT /api/empresas/:id`, `PATCH /api/empresas/:id/status` | contador | Cadastro de empresas (cria plano de contas e acesso do cliente) |
| `GET/POST/PUT/DELETE /api/empresas/:id/acessos[/:usuarioId]`, `POST …/senha`, `PATCH …/status` | contador | Logins do portal do cliente |
| `GET /api/consultas/cnpj/:cnpj`, `GET /api/consultas/cep/:cep` | contador | Dados da Receita e endereço, com fallback |
| `GET/POST /api/empresas/:id/contas`, `PUT/DELETE /api/contas/:id` | contador | Plano de contas |
| `GET /api/empresas/:id/contas/csv`, `POST /api/empresas/:id/contas/importar` | contador | Exporta / importa o plano em CSV (com `simular: true` para prévia) |
| `GET /api/documentos?empresa=ID\|todas&status&inicio&fim`, `POST /api/empresas/:id/documentos` | todos | Lista e upload (multipart: `arquivos` e `tipo`, que pode ser `AUTO`) |
| `GET /api/documentos/status?ids=1,2` | todos | Status atual (acompanhamento da fila) |
| `GET /api/documentos/:id/arquivo` | todos | Abre/baixa o arquivo |
| `POST /api/documentos/:id/reprocessar` | contador | Nova tentativa de leitura |
| `POST /api/documentos/:id/rejeitar` | contador | Rejeição com justificativa |
| `GET /api/lancamentos?empresa=ID\|todas&status&origem&faixa&inicio&fim&ordem` | contador | Lançamentos e fila de revisão |
| `POST /api/lancamentos`, `PUT/DELETE /api/lancamentos/:id` | contador | Novo, correção, exclusão de pendentes |
| `POST /api/lancamentos/:id/aprovar` · `/reprovar` | contador | Revisão das sugestões |
| `POST /api/empresas/:id/exportacoes`, `GET /api/exportacoes/:id/csv` | contador | Exportação CSV sem duplicidade |
| `GET/POST /api/relatorios`, `GET /api/relatorios/:id`, `POST /api/relatorios/:id/enviar` | todos / contador | Balanço, balancete, DRE, razão e diário |
| `GET /api/auditoria/historico?tabela=documento\|lancamento&registro=ID` | contador, admin | Histórico de um documento/lançamento e registros ligados |
| `GET /api/auditoria?empresa&tabela&operacao&inicio&fim&limite` | contador, admin | Pesquisa na trilha de auditoria |
| `GET /api/admin/resumo`, `GET /api/admin/empresas`, `GET/POST /api/admin/usuarios`, `PUT …/:id`, `PATCH …/:id/status`, `POST …/:id/senha` | admin | Usuários, carteiras e acessos |

## O que fica para a próxima versão

- **OCR + IA** (RF14–RF17 para PDF e imagem): PDFs e imagens são guardados e classificados pelo nome do arquivo, mas ficam "Aguardando análise". As sugestões de IA da carga inicial mostram como a revisão funciona. XML e JSON já são lidos de verdade.
- **E-mail** (RF02 recuperação de senha, RF31 notificações): não há envio de e-mail. Enquanto isso, o administrador/contador redefine senhas pelas telas, e falhas/rejeições aparecem para o cliente na própria lista de documentos.
- **Arquivos**: guardados no PostgreSQL (tabela `arquivo_documento`), então sobrevivem a deploys no Render. Para volumes grandes, troque `server/storage.js` por um armazenamento de objetos (S3, Cloudflare R2).
