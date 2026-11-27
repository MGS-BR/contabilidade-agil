/**
 * Gera XMLs de NF-e (layout 4.00, com protocolo de autorização) para os
 * testes. Estrutura igual à de uma nota real; os valores são fictícios.
 */
export function gerarNFe({
  emitente = { cnpj: '11222333000181', nome: 'Distribuidora Modelo Ltda' },
  destinatario = { cnpj: '12345678000195', nome: 'Empresa ABC Ltda' },
  numero = '1001', serie = '1', data = '2026-11-10', tpNF = '1', mod = '55',
  itens = [{ descricao: 'Caneta azul', ncm: '96081000', cfop: '5102', quantidade: 10, valor: 25.5 }],
  pagamentos = [{ tPag: '15', valor: null }], troco = 0, cStat = '100', comProtocolo = true,
  chave = `3526111122233300018155001${String(numero).padStart(9, '0')}1000000010`.slice(0, 44),
} = {}) {
  const total = itens.reduce((s, i) => s + i.valor, 0);
  const det = itens.map((i, k) => `
      <det nItem="${k + 1}">
        <prod><cProd>${k + 1}</cProd><cEAN>SEM GTIN</cEAN><xProd>${i.descricao}</xProd><NCM>${i.ncm}</NCM>
          <CFOP>${i.cfop}</CFOP><uCom>UN</uCom><qCom>${i.quantidade.toFixed(4)}</qCom>
          <vUnCom>${(i.valor / i.quantidade).toFixed(10)}</vUnCom><vProd>${i.valor.toFixed(2)}</vProd><indTot>1</indTot></prod>
        <imposto><ICMS><ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102></ICMS></imposto>
      </det>`).join('');
  const pag = pagamentos.map((p) => `<detPag><tPag>${p.tPag}</tPag><vPag>${(p.valor ?? total).toFixed(2)}</vPag></detPag>`).join('');
  const prot = comProtocolo
    ? `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><dhRecbto>${data}T10:05:00-03:00</dhRecbto>
       <nProt>135260000000001</nProt><cStat>${cStat}</cStat><xMotivo>${cStat === '100' ? 'Autorizado o uso da NF-e' : 'Uso Denegado'}</xMotivo></infProt></protNFe>`
    : '';
  const nfe = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${chave}" versao="4.00">
    <ide><cUF>35</cUF><cNF>00000001</cNF><natOp>${tpNF === '1' ? 'Venda de mercadoria' : 'Entrada'}</natOp><mod>${mod}</mod>
      <serie>${serie}</serie><nNF>${numero}</nNF><dhEmi>${data}T10:00:00-03:00</dhEmi><tpNF>${tpNF}</tpNF><idDest>1</idDest></ide>
    <emit><CNPJ>${emitente.cnpj}</CNPJ><xNome>${emitente.nome}</xNome><CRT>1</CRT></emit>
    ${destinatario ? `<dest><CNPJ>${destinatario.cnpj}</CNPJ><xNome>${destinatario.nome}</xNome></dest>` : ''}
    ${det}
    <total><ICMSTot><vBC>0.00</vBC><vICMS>0.00</vICMS><vProd>${total.toFixed(2)}</vProd><vFrete>0.00</vFrete>
      <vDesc>0.00</vDesc><vIPI>0.00</vIPI><vNF>${total.toFixed(2)}</vNF></ICMSTot></total>
    <pag>${pag}${troco ? `<vTroco>${troco.toFixed(2)}</vTroco>` : ''}</pag>
  </infNFe></NFe>`;
  return `<?xml version="1.0" encoding="UTF-8"?>${comProtocolo ? `<nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe">${nfe}${prot}</nfeProc>` : nfe}`;
}
