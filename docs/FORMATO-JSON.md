# Formato do JSON contábil

Arquivos `.json` enviados como **JSON contábil** (ou com o tipo *Identificar automaticamente*) são importados sem IA (RN04): cada lançamento vira uma sugestão **Pendente** na fila de revisão do contador, ligada ao documento.

```json
{
  "lancamentos": [
    {
      "data": "2026-11-03",
      "descricao": "Venda no balcão",
      "partidas": [
        { "conta": "1.1.01.001", "tipo": "D", "valor": 1250.00, "historico": "Dinheiro" },
        { "conta": "4.1.01.001", "tipo": "C", "valor": 1250.00 }
      ]
    },
    {
      "data": "2026-11-04",
      "descricao": "Conta de energia",
      "partidas": [
        { "conta": "3.1.01.002", "debito": "310,40" },
        { "conta": "1.1.01.002", "credito": "310,40", "historico": "Débito automático" }
      ]
    }
  ]
}
```

| Campo | Regra |
|---|---|
| `data` | `AAAA-MM-DD` |
| `descricao` | Obrigatória (até 255 caracteres). `historico` no lançamento também é aceito |
| `partidas` (ou `itens`) | Pelo menos duas. Débitos = créditos |
| `conta` | Código de uma conta **analítica e ativa** do plano de contas da empresa |
| `tipo` + `valor` | `D` ou `C` e valor maior que zero — ou use `debito`/`credito` com o valor |
| valores | Número (`1250.5`) ou texto em formato brasileiro (`"1.250,50"`) |

Também são aceitos a lista direto (`[ {…}, {…} ]`) ou um lançamento só (`{ "data", "descricao", "partidas" }`). Limite: 500 lançamentos por arquivo.

**Tudo ou nada:** se algum lançamento tiver erro (data inválida, débito ≠ crédito, conta inexistente…), nenhum é importado e o documento fica com status **Falha na leitura**, com a lista dos problemas. Corrija o arquivo e envie de novo, ou peça ao contador para **processar de novo**.
