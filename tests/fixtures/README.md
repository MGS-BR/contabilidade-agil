# Dados de teste

- `nfe.js` — gera XMLs de NF-e 4.00 com valores fictícios.
- `cnpj-brasilapi.json`, `cep-viacep.json`, `cep-brasilapi.json` — respostas reais
  das APIs (capturadas em 26/11/2026; quadro societário removido). Os testes usam
  essas respostas no lugar da internet para conferir a conversão dos campos e o
  fallback entre as APIs. A Minha Receita devolve o mesmo formato da BrasilAPI.
