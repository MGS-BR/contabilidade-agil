/**
 * Escolha das contas da sugestão de lançamento no plano de contas da
 * empresa. Primeiro tenta o código do plano padrão; se a empresa usa
 * outro plano (importado), procura uma conta analítica ativa do mesmo
 * tipo pelo nome. Achar pelo nome reduz a confiança da sugestão.
 */
export const CONTAS = {
  CAIXA: { codigo: '1.1.01.001', tipo: 'ATIVO', nomes: ['caixa'] },
  BANCOS: { codigo: '1.1.01.002', tipo: 'ATIVO', nomes: ['bancos conta movimento', 'banco'] },
  CLIENTES: { codigo: '1.1.02.001', tipo: 'ATIVO', nomes: ['clientes', 'duplicatas a receber', 'contas a receber'] },
  ESTOQUE: { codigo: '1.1.03.001', tipo: 'ATIVO', nomes: ['estoque de mercadorias', 'mercadorias', 'estoque'] },
  IMOBILIZADO: { codigo: '1.2.03.001', tipo: 'ATIVO', nomes: ['imobilizado', 'moveis e utensilios', 'maquinas'] },
  FORNECEDORES: { codigo: '2.1.02.001', tipo: 'PASSIVO', nomes: ['fornecedores', 'contas a pagar'] },
  USO_CONSUMO: { codigo: '3.1.01.003', tipo: 'DESPESA', nomes: ['material de uso e consumo', 'material de consumo', 'material de escritorio'] },
  VENDA_PRODUTOS: { codigo: '4.1.01.001', tipo: 'RECEITA', nomes: ['venda de produtos', 'venda de mercadorias', 'receita de vendas', 'vendas'] },
};

export const semAcento = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Carrega as contas analíticas ativas da empresa (uma consulta só). */
export async function carregarPlano(db, clienteId) {
  const { rows } = await db.query(
    'SELECT codigo, nome, tipo FROM conta_contabil WHERE cliente_id = $1 AND analitica AND ativa ORDER BY string_to_array(codigo, \'.\')::int[]',
    [clienteId],
  );
  return rows;
}

/** { codigo, nome, porNome } ou null. */
export function resolverConta(plano, chave) {
  const ref = CONTAS[chave];
  const exata = plano.find((c) => c.codigo === ref.codigo && c.tipo === ref.tipo);
  if (exata) return { codigo: exata.codigo, nome: exata.nome, porNome: false };
  for (const nome of ref.nomes) {
    const achada = plano.find((c) => c.tipo === ref.tipo && semAcento(c.nome).includes(nome));
    if (achada) return { codigo: achada.codigo, nome: achada.nome, porNome: true };
  }
  return null;
}
