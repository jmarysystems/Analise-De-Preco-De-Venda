// Testes das 9 regras do NOVO PREÇO e do confronto XML (casos reais
// colorífico 10136 e cesta UC 75754). Extrai as funções puras do
// analise.js publicado, sem importar o módulo (que depende do navegador).
// Rodar: node tests/analise-regras.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const fonte = readFileSync(new URL('../assets/views/analise.js', import.meta.url), 'utf8');
const trecho = (inicio, fim) => {
  const a = fonte.indexOf(inicio);
  const b = fonte.indexOf(fim, a);
  assert.ok(a >= 0 && b > a, `trecho não encontrado: ${inicio}`);
  return fonte.slice(a, b);
};
const codigo = [
  trecho('const moeda =', 'const numero ='),
  trecho('function arredondar99(', 'const dataBR ='),
  trecho('const soDig =', 'const lojaIdDe ='),
  trecho('const tokensDe =', 'async function carregarConfrontoXml()'),
  '({ arredondar99, calcularNovoPreco, confrontarLinhaXml, fatorEmbalagemXml, comparativoErroEntrada })',
].join('\n');
const { arredondar99, calcularNovoPreco, confrontarLinhaXml, fatorEmbalagemXml,
  comparativoErroEntrada } = vm.runInNewContext(codigo);

const linha = (extra = {}) => ({
  cod_fornecedor: '999', preco_online: 0, margem_praticada: 0,
  margem_lucro: 0, ...extra,
});

// Arredondamento em duas faixas: <10 ,49/,59/,99 (exceção não-Curva A
// ,55–,98 → ,99); >=10 somente ,99 mais próximo.
assert.equal(arredondar99(9.20), 9.49);
assert.equal(arredondar99(9.52), 9.59);
assert.equal(arredondar99(9.70), 9.99);
assert.equal(arredondar99(9.57, false), 9.99);
assert.equal(arredondar99(9.57, true), 9.59);
assert.equal(arredondar99(10.00), 9.99);
assert.equal(arredondar99(10.39), 9.99);
assert.equal(arredondar99(10.49), 9.99);
assert.equal(arredondar99(10.50), 10.99);
assert.equal(arredondar99(10.60), 10.99);

// Regra 01 NORSA tabelado, com diagnóstico de custo acima do tabelado
let r = calcularNovoPreco(linha({ cod_fornecedor: '14' }), 0, 12,
  { tabelado: { valor_venda: 15.35, valor_custo: 10 } });
assert.deepEqual([r.regra, r.novo, r.diagnostico], [1, 15.35, 'CUSTO > TABELADO']);
// Regra 02/03 PERFUMARIA Curva A / fora
r = calcularNovoPreco(linha(), 0, 10, { categoria: 'PERFUMARIA', curvaAPerfumaria: true });
assert.deepEqual([r.regra, r.sugestao], [2, 14]);
r = calcularNovoPreco(linha(), 0, 10, { categoria: 'PERFUMARIA', curvaAPerfumaria: false, curvaA: true });
assert.deepEqual([r.regra, r.sugestao], [3, 15]);
// Regra 04 IOG +40%, 05 leite pasteurizado +20%
r = calcularNovoPreco(linha(), 0, 10, { familia: 'IOGURTE' });
assert.deepEqual([r.regra, r.sugestao], [4, 14]);
r = calcularNovoPreco(linha(), 0, 10, { familia: 'LEITE PASTEURIZADO' });
assert.deepEqual([r.regra, r.sugestao], [5, 12]);
// Regras 06/07/08 margem praticada → alvo → 45%
r = calcularNovoPreco(linha({ margem_praticada: 30 }), 0, 10, { categoria: 'HORTIFRUTI' });
assert.deepEqual([r.regra, r.sugestao], [6, 13]);
r = calcularNovoPreco(linha({ margem_lucro: 25 }), 0, 10, { categoria: 'CEREAIS' });
assert.deepEqual([r.regra, r.sugestao], [7, 12.5]);
r = calcularNovoPreco(linha({ cod_fornecedor: '385' }), 0, 10, {});
assert.deepEqual([r.regra, r.sugestao], [8, 14.5]);
// Regra 09 margem alvo → praticada → 45%; igual ao on-line vira 0,00
r = calcularNovoPreco(linha({ margem_lucro: 50, preco_online: 14.99 }), 0, 10, {});
assert.deepEqual([r.regra, r.novo], [9, 0]);
// Sem custo atual: sem regra
r = calcularNovoPreco(linha(), 0, 0, {});
assert.deepEqual([r.regra, r.novo], [null, null]);

// Confronto XML: colorífico 10136 (ICMS ST pago na entrada, +4,41%)
const itemBase = {
  cProd: '000000000012017251', cEAN: '', cEANTrib: '', xProd: 'COLORIFICO DONA CLARA COM SAL 10X10X100G',
  uCom: 'PAC', uTrib: 'UN', qCom: 50, qTrib: 500, fator: 10, cfop: '5102', cst: '000',
  vProd: 468.50, liquido: 468.50, quantidades: [50, 500],
  vDesc: 0, vICMSDeson: 0, vICMSST: 0, vFCPST: 0, vIPI: 0, vIPIDevol: 0,
  vII: 0, vFrete: 0, vSeg: 0, vOutro: 0, vBC: 468.50, vICMS: 93.70, pICMS: 20, pIPI: 0,
  vBCSTRet: 0, vICMSSTRet: 0, vPIS: 0, pPIS: 0, vCOFINS: 0, pCOFINS: 0, infAdProd: '',
};
const nota = (itens, extra = {}) => ({
  nnf: '3742091', serie: '4', emitNome: 'TRES CORACOES', emitCnpj: '63310411000101',
  emitUF: 'CE', destUF: 'CE', itens, totais: null, ...extra,
});
let c = confrontarLinhaXml(
  { sku: '10136', descricao: 'COLORIFICO C/SAL DONA CLARA 100G', numero_nf: '3742091',
    serie_nf: '4', embal_entrada: 'KG', qtd_nf_entrada: 500, valor_compra: 489.15,
    custo_atual: 0.98 },
  nota([itemBase]), null, new Set(), '000000000012017251');
assert.equal(c.texto, 'XML OK');
assert.match(c.analise.quantidade, /^CONFERE/);

// Cesta UC 75754: gross-up 29,25% exato (504,30 ÷ 0,7075 = 712,79)
c = confrontarLinhaXml(
  { sku: '75754', descricao: 'UC CESTA PLAST AMAPA VERM', numero_nf: '4984682',
    serie_nf: '0', embal_entrada: 'UN', qtd_nf_entrada: 15, valor_compra: 712.79,
    custo_atual: 47.52 },
  nota([{ ...itemBase, cProd: '2600452', xProd: 'CESTA PLAST.AMAPA VERM. P/SUP.',
    uCom: 'CD', uTrib: 'CD', qCom: 15, qTrib: 15, fator: 1, cfop: '5405', cst: '060',
    vProd: 504.30, liquido: 504.30, quantidades: [15], vICMS: 0, pICMS: 0,
    vBCSTRet: 430.17, vICMSSTRet: 35.73 }],
    { nnf: '4984682', serie: '0', emitNome: 'MARTINS', emitCnpj: '43214055003637' }),
  null, new Set(), '2600452');
assert.equal(c.texto, 'XML OK');
assert.match(c.analise.quantidade, /^CONFERE/);

// Mesmo acréscimo sem UC e acima de 10%: continua ERRO DE ENTRADA
c = confrontarLinhaXml(
  { sku: '75754', descricao: 'CESTA PLAST AMAPA VERM', numero_nf: '4984682',
    serie_nf: '0', embal_entrada: 'UN', qtd_nf_entrada: 15, valor_compra: 712.79,
    custo_atual: 47.52 },
  nota([{ ...itemBase, cProd: '2600452', xProd: 'CESTA PLAST.AMAPA VERM. P/SUP.',
    uCom: 'CD', uTrib: 'CD', qCom: 15, qTrib: 15, fator: 1, cfop: '5405',
    vProd: 504.30, liquido: 504.30, quantidades: [15] }],
    { nnf: '4984682', serie: '0', emitNome: 'MARTINS', emitCnpj: '43214055003637' }),
  null, new Set(), '2600452');
assert.equal(c.texto, 'ERRO DE ENTRADA');

// Fator de embalagem da descrição do XML (Pole NF 5621702)
assert.deepEqual(Object.values(fatorEmbalagemXml('CX', 'Lanche Gostosinha Cx20kg')).slice(0, 2),
  [20, null]);
assert.deepEqual(Object.values(fatorEmbalagemXml('CX', 'FF Coxinha Asa Temp Resf Cx15kg')).slice(0, 2),
  [15, null]);
assert.deepEqual(Object.values(fatorEmbalagemXml('CX', 'Ling Calabresa 360g Gostosinha 56x360g')).slice(0, 2),
  [56, 20.16]);
// "GR" (não só "G"): 3 CR de 24 un. — sem isso o fator caía no
// fallback "CX 3" e o item 6166 ficava fora da soma do mesmo SKU
assert.deepEqual(Object.values(fatorEmbalagemXml('CR',
  'KINDER JOY LUI T1X24 20GR CX 3X24X20GR QTD. 1.00 CX')).slice(0, 2), [24, 0.48]);
assert.deepEqual(Object.values(fatorEmbalagemXml('CX20', 'PRODUTO')).slice(0, 2), [20, null]);
assert.deepEqual(Object.values(fatorEmbalagemXml('UN', 'PRODUTO 500G')).slice(0, 2), [1, null]);

// Pole NF 5621702/1, SKU 100246: XML 1 CX "Cx20kg" (qTrib 1 KG) =
// entrada 20 KG; líquido R$ 124,00, entrada R$ 126,10 (+1,69%,
// imposto de entrada) — não é erro de quantidade nem de custo
const itemPole = { ...itemBase, cProd: '000000000000300530',
  xProd: 'Lanche Gostosinha Cx20kg', uCom: 'CX', uTrib: 'KG',
  qCom: 1, qTrib: 1, fator: 20, cfop: '5101', cst: '020',
  vProd: 124, liquido: 124, quantidades: [1, 20],
  vBC: 43.40, vICMS: 8.68, pICMS: 20, pIPI: 0,
  vPIS: 2.05, pPIS: 1.65, vCOFINS: 9.42, pCOFINS: 7.60 };
c = confrontarLinhaXml(
  { sku: '100246', descricao: 'LANCHE GOSTOSINHA BOVINO KG', numero_nf: '5621702',
    serie_nf: '1', embal_entrada: 'KG', qtd_nf_entrada: 20, valor_compra: 126.10,
    custo_atual: 6.31 },
  nota([itemPole], { nnf: '5621702', serie: '1', emitNome: 'POLE ALIMENTOS LTDA',
    emitCnpj: '03282301000143' }),
  null, new Set(), '000000000000300530');
assert.equal(c.texto, 'XML OK');
assert.match(c.analise.quantidade, /^CONFERE/);
assert.match(c.analise.quantidade, /1,00 × 20,00 = 20,00/);
// 5 colunas de imposto no cálculo: BC/V./ALÍQ. ICMS, V./ALÍQ. IPI,
// BC × alíquota conferindo e base reduzida de 65% (43,40 de 124,00)
assert.match(c.analise.impostos, /BC ICMS R\$\s43,40, V\. ICMS R\$\s8,68, ALÍQ\. ICMS 20,00%, V\. IPI R\$\s0,00, ALÍQ\. IPI 0,00%/);
assert.match(c.analise.impostos, /BC ICMS × ALÍQ\. ICMS = R\$\s8,68, confere/);
assert.match(c.analise.impostos, /base de ICMS reduzida em 65,00%/);

// UC com ALÍQ. ICMS de 18% no XML: gross-up usa a alíquota do item
// (18 + 1,65 + 7,60 = 27,25%; 1.000,00 ÷ 0,7275 = 1.374,57)
c = confrontarLinhaXml(
  { sku: '1', descricao: 'UC MATERIAL', numero_nf: '1', serie_nf: '1',
    embal_entrada: 'UN', qtd_nf_entrada: 10, valor_compra: 1374.57,
    custo_atual: 137.46 },
  nota([{ ...itemBase, cProd: 'X1', xProd: 'MATERIAL', uCom: 'UN', uTrib: 'UN',
    qCom: 10, qTrib: 10, fator: 1, vProd: 1000, liquido: 1000, quantidades: [10],
    vBC: 1000, vICMS: 180, pICMS: 18, pPIS: 1.65, pCOFINS: 7.60 }]),
  null, new Set(), 'X1');
assert.equal(c.texto, 'XML OK');
assert.match(c.detalhe, /ICMS 18,00%/);

// Mesma nota com quantidade realmente errada: continua ERRO
c = confrontarLinhaXml(
  { sku: '100246', descricao: 'LANCHE GOSTOSINHA BOVINO KG', numero_nf: '5621702',
    serie_nf: '1', embal_entrada: 'KG', qtd_nf_entrada: 25, valor_compra: 126.10,
    custo_atual: 5.04 },
  nota([itemPole], { nnf: '5621702', serie: '1', emitNome: 'POLE ALIMENTOS LTDA',
    emitCnpj: '03282301000143' }),
  null, new Set(), '000000000000300530');
assert.equal(c.texto, 'ERRO DE ENTRADA');

// Comparativo da caixa de erro (exemplo Kinder Joy): unitário do
// cadastro = valor da compra ÷ QTD NF ENTRADA (1.193,81 ÷ 168 = 7,1060)
assert.deepEqual(
  JSON.parse(JSON.stringify(comparativoErroEntrada(
    { embal_entrada: 'UN', qtd_nf_entrada: 168, valor_compra: 1193.81 },
    { uCom: 'UN', qCom: 96, vProd: 718.08, liquido: 718.08,
      quantidades: [96] }))),
  {
    cadastro: { embalagem: 'UN', quantidade: '168',
      valorCompra: '1.193,81', valorUnitario: '7,1060' },
    xml: { unidade: 'UN', quantidade: '96,00',
      valorTotal: '718,08', valorUnitario: '7,4800' },
  });
// Cadastro Versus XML do print (SKU 120539, NF 2230598/0, GD7):
// cadastro CX 40 x 347,29 = 8,6823; XML UN 40,00 x 382,69 = 9,5673
assert.deepEqual(
  JSON.parse(JSON.stringify(comparativoErroEntrada(
    { embal_entrada: 'CX', qtd_nf_entrada: 40, valor_compra: 347.29 },
    { uCom: 'UN', qCom: 40, vProd: 382.69, liquido: 382.69,
      quantidades: [40] }))),
  {
    cadastro: { embalagem: 'CX', quantidade: '40',
      valorCompra: '347,29', valorUnitario: '8,6823' },
    xml: { unidade: 'UN', quantidade: '40,00',
      valorTotal: '382,69', valorUnitario: '9,5673' },
  });
// SEM XML: linha do XML toda em travessão, sem inventar valor
assert.deepEqual(
  JSON.parse(JSON.stringify(comparativoErroEntrada(
    { embal_entrada: 'CX', qtd_nf_entrada: 40, valor_compra: 347.29 }, null).xml)),
  { unidade: '—', quantidade: '—', valorTotal: '—', valorUnitario: '—' });
assert.equal(comparativoErroEntrada(
  { embal_entrada: 'UN', qtd_nf_entrada: 0, valor_compra: 10 }, null)
  .cadastro.valorUnitario, '—');

// ---- Falsos positivos de 18/12/2026 (dados reais) -------------------------
const itemUn = (extra) => ({ ...itemBase, uCom: 'UN', uTrib: 'UN', fator: 1, cfop: '5403',
  cst: '90', vBC: 0, vICMS: 0, pICMS: 0, ...extra });
const linhaEntrada = (extra) => ({ serie_nf: '1', numero_nf: '1', embal_entrada: 'UN', ...extra });

// Isoquímica NF 8064, SKU 104240: IPI R$ 6,92 no XML, o ERP lançou ~90% dele
// (219,30 × 220,00, -0,32%): padrão do ERP em todos os itens da nota, não erro
c = confrontarLinhaXml(
  linhaEntrada({ sku: '104240', descricao: 'LAVA ROUPAS LIMPEZA FELIZ VERDE 3L',
    embal_entrada: 'CX', qtd_nf_entrada: 20, valor_compra: 219.30, custo_atual: 10.96 }),
  nota([itemUn({ cProd: '170809', xProd: 'DET LAVA ROUPAS VERDE 3L FELIZ', qCom: 20, qTrib: 20,
    vProd: 213.08, vIPI: 6.92, pIPI: 3.25, liquido: 220.00, quantidades: [20] })]),
  null, new Set(), '170809');
assert.equal(c.texto, 'XML OK');
assert.equal(c.analise.parcialImpostos, true);
assert.equal(c.analise.observacao, true);
assert.match(c.motivos[0], /parte dos tributos/);
// Lustra Móveis (IPI 6,5%): 84,67 × 85,20
c = confrontarLinhaXml(
  linhaEntrada({ sku: '76387', descricao: 'LUSTRA MOVEIS BLEACH 500ML', qtd_nf_entrada: 12,
    valor_compra: 84.67, custo_atual: 7.06 }),
  nota([itemUn({ cProd: '170366', xProd: 'LUSTRA MOVEIS 500ML BLEACH', qCom: 12, qTrib: 12,
    vProd: 80, vIPI: 5.20, pIPI: 6.5, liquido: 85.20, quantidades: [12] })]),
  null, new Set(), '170366');
assert.equal(c.texto, 'XML OK');
// Mesmo item com o CUSTO digitado errado (não bate com valor ÷ qtd): continua ERRO
c = confrontarLinhaXml(
  linhaEntrada({ sku: '104240', descricao: 'LAVA ROUPAS LIMPEZA FELIZ VERDE 3L',
    embal_entrada: 'CX', qtd_nf_entrada: 20, valor_compra: 219.30, custo_atual: 9.96 }),
  nota([itemUn({ cProd: '170809', xProd: 'DET LAVA ROUPAS VERDE 3L FELIZ', qCom: 20, qTrib: 20,
    vProd: 213.08, vIPI: 6.92, pIPI: 3.25, liquido: 220.00, quantidades: [20] })]),
  null, new Set(), '170809');
assert.equal(c.texto, 'ERRO DE ENTRADA');
// ICMS ST lançado a 75% (Nestlé NF 3270211, leite em pó): 268,91 × 272,71
c = confrontarLinhaXml(
  linhaEntrada({ sku: '90749', descricao: 'LEITE EM PO NESTLE NINHO', qtd_nf_entrada: 6,
    valor_compra: 268.91, custo_atual: 44.82 }),
  nota([itemUn({ cProd: '12628280', xProd: 'NINHO FASES 1+ 800G', uCom: 'CX', qCom: 1, qTrib: 6,
    vProd: 257.56, vICMSST: 15.15, liquido: 272.71, quantidades: [1, 6] })]),
  null, new Set(), '12628280');
assert.equal(c.texto, 'XML OK');
// ERP sem o ICMS desonerado (Comercial Ibiapina): custo = valor bruto do item
c = confrontarLinhaXml(
  linhaEntrada({ sku: '35179', descricao: 'PROT.DIARIO LADY', qtd_nf_entrada: 12,
    valor_compra: 39.72, custo_atual: 3.31 }),
  nota([itemUn({ cProd: 'P1', xProd: 'PROT DIARIO', qCom: 12, qTrib: 12, vProd: 39.72,
    vICMSDeson: 7.94, liquido: 31.78, quantidades: [12] })]),
  null, new Set(), 'P1');
assert.equal(c.texto, 'XML OK');
assert.equal(c.analise.semAbatimento, true);
assert.match(c.motivos[0], /sem o desconto\/ICMS desonerado|desconto\/ICMS desonerado/);
// Desconto do item ignorado (EBD biscoito): era rotulado "imposto de entrada"
c = confrontarLinhaXml(
  linhaEntrada({ sku: '102928', descricao: 'BISC AMANTEIGADO MARILAN', qtd_nf_entrada: 12,
    valor_compra: 73.92, custo_atual: 6.16 }),
  nota([itemUn({ cProd: '12582', xProd: 'BISC AMANTEIGADO', qCom: 12, qTrib: 12, vProd: 73.92,
    vDesc: 3.39, liquido: 70.53, quantidades: [12] })]),
  null, new Set(), '12582');
assert.equal(c.texto, 'XML OK');
assert.equal(c.analise.semAbatimento, true);
assert.equal(c.analise.impostoEntrada, false);

// Mesmo produto em 2 linhas do XML (Kinder Joy 96 + 72 = 168; Donizete 3 + 12 = 15)
const kinderA = itemUn({ cProd: 'K1', cEAN: '7898000000011', xProd: 'CHOC KINDER JOY', qCom: 96,
  qTrib: 96, vProd: 718.08, vDesc: 35.90, liquido: 682.18, quantidades: [96] });
const kinderB = itemUn({ cProd: 'K1', cEAN: '7898000000011', xProd: 'CHOC KINDER JOY', qCom: 72,
  qTrib: 72, vProd: 539.04, vDesc: 26.95, liquido: 512.09, quantidades: [72], nItem: '2' });
c = confrontarLinhaXml(
  linhaEntrada({ sku: '17962', descricao: 'CHOC KINDER JOY', qtd_nf_entrada: 168,
    valor_compra: 1193.82, custo_atual: 7.11 }),
  nota([kinderA, kinderB]), null, new Set(['7898000000011']), '');
assert.equal(c.texto, 'XML OK');
assert.equal(c.item.itensAgrupados.length, 2);
c = confrontarLinhaXml(
  linhaEntrada({ sku: '116899', descricao: 'ADOCANTE LINEA LIQ', qtd_nf_entrada: 15,
    valor_compra: 75, custo_atual: 5 }),
  nota([itemUn({ cProd: 'D1', cEAN: '7898000000028', xProd: 'ADOCANTE LINEA', qCom: 3, qTrib: 3,
      vProd: 15, liquido: 15, quantidades: [3] }),
    itemUn({ cProd: 'D1', cEAN: '7898000000028', xProd: 'ADOCANTE LINEA', qCom: 12, qTrib: 12,
      vProd: 60, liquido: 60, quantidades: [12], nItem: '2' })]),
  null, new Set(['7898000000028']), '');
assert.equal(c.texto, 'XML OK');
// A soma NÃO esconde quantidade realmente errada (20 digitado; XML soma 15)
c = confrontarLinhaXml(
  linhaEntrada({ sku: '116899', descricao: 'ADOCANTE LINEA LIQ', qtd_nf_entrada: 20,
    valor_compra: 100, custo_atual: 5 }),
  nota([itemUn({ cProd: 'D1', cEAN: '7898000000028', xProd: 'ADOCANTE LINEA', qCom: 3, qTrib: 3,
      vProd: 15, liquido: 15, quantidades: [3] }),
    itemUn({ cProd: 'D1', cEAN: '7898000000028', xProd: 'ADOCANTE LINEA', qCom: 12, qTrib: 12,
      vProd: 60, liquido: 60, quantidades: [12], nItem: '2' })]),
  null, new Set(['7898000000028']), '');
assert.equal(c.texto, 'ERRO DE ENTRADA');
// Diferença sem componente de imposto/desconto no XML (Horizonte NF 10450,
// 117,30 × 120,00): continua ERRO
c = confrontarLinhaXml(
  linhaEntrada({ sku: '119611', descricao: 'CEBOLA ALHO SALSA', qtd_nf_entrada: 40,
    valor_compra: 117.30, custo_atual: 2.93 }),
  nota([itemUn({ cProd: 'H1', xProd: 'CEBOLA ALHO SALSA', qCom: 40, qTrib: 40, vProd: 120,
    liquido: 120, quantidades: [40] })]),
  null, new Set(), 'H1');
assert.equal(c.texto, 'ERRO DE ENTRADA');

// Sem nota: SEM XML
c = confrontarLinhaXml({ sku: '1', numero_nf: '9', serie_nf: '1' }, null, null, new Set(), '');
assert.equal(c.texto, 'SEM XML');

// Kinder Joy NF 2524417/1 Loja 02, SKU 17962: entrada 168 UN /
// R$ 1.193,82 junta dois itens do XML do mesmo SKU — 13340 (96 UN,
// líquido R$ 682,18) + 6166 (3 CR = 72 UN, líquido R$ 511,63).
// Só o 13340 tem vínculo no PPF; o 6166 entra pelo custo unitário
// (511,63 ÷ 72 = 7,106 = custo da entrada) e descrição.
const itemKinder13340 = { ...itemBase, nItem: '2', cProd: '13340',
  xProd: 'KINDER JOY LUI T1X8 20GR CX 96X20GR QTD. 1.00 CX',
  uCom: 'UN', uTrib: 'UN', qCom: 96, qTrib: 96, fator: 96, cfop: '5405',
  cst: '090', vProd: 718.08, vDesc: 35.90, liquido: 682.18,
  quantidades: [96, 9216, 1.92], vBC: 682.18, vICMS: 136.44, pICMS: 20,
  vPIS: 9.00, pPIS: 1.65, vCOFINS: 41.48, pCOFINS: 7.60 };
const itemKinder6166 = { ...itemKinder13340, nItem: '4', cProd: '6166',
  xProd: 'KINDER JOY LUI T1X24 20GR CX 3X24X20GR',
  uCom: 'CR', qCom: 3, qTrib: 3, fator: 24,
  vProd: 538.56, vDesc: 26.93, liquido: 511.63,
  quantidades: [3, 72, 1.44], vBC: 511.63, vICMS: 102.33,
  vPIS: 6.75, vCOFINS: 31.11 };
const linhaKinder = { sku: '17962', descricao: 'CHOC KINDER JOY AZUL C/SURPRESA 20G',
  numero_nf: '2524417', serie_nf: '1', embal_entrada: 'UN',
  qtd_nf_entrada: 168, valor_compra: 1193.82, custo_atual: 7.11 };
const notaKinder = nota([itemKinder13340, itemKinder6166],
  { nnf: '2524417', serie: '1',
    emitNome: 'EMPRESA BRASILEIRA DE DISTRIBUICAO LTDA',
    emitCnpj: '05402904001210' });
c = confrontarLinhaXml(linhaKinder, notaKinder, null, new Set(), '13340');
assert.equal(c.texto, 'XML OK');
assert.equal(c.item.itensAgrupados.length, 2);
assert.deepEqual(c.item.nItens, ['2', '4']);
assert.match(c.analise.quantidade, /^CONFERE/);
assert.match(c.analise.quantidade, /soma dos itens 13340 \(96,00 UN\) \+ 6166 \(72,00 UN\)/);
assert.match(c.analise.custo, /^CONFERE/);
// NF 2524422/1 Loja 03: mesma entrada 168 UN, mas a nota também tem
// o 13341 (LEI, outro SKU, 96 UN) — a soma certa é 13340 + 6166,
// não 13340 + 13341 (192 UN). Quantidades derivadas do fator real.
const qtdsDe = (it) => [it.qCom, it.qTrib,
  it.qCom * fatorEmbalagemXml(it.uCom, it.xProd).fator];
const itemKinder13341 = { ...itemKinder13340, nItem: '3', cProd: '13341',
  xProd: 'KINDER JOY LEI T1X8 20GR CX 96X20GR QTD. 1.00 CX' };
c = confrontarLinhaXml({ ...linhaKinder, numero_nf: '2524422',
    valor_compra: 1193.81 },
  nota([{ ...itemKinder6166, nItem: '1', quantidades: qtdsDe(itemKinder6166) },
        { ...itemKinder13340, quantidades: qtdsDe(itemKinder13340) },
        { ...itemKinder13341, quantidades: qtdsDe(itemKinder13341) }],
    { nnf: '2524422', serie: '1',
      emitNome: 'EMPRESA BRASILEIRA DE DISTRIBUICAO LTDA',
      emitCnpj: '05402904001210' }), null, new Set(), '13340');
assert.equal(c.texto, 'XML OK');
assert.equal(c.item.cProd, '6166 + 13340');
assert.match(c.analise.quantidade, /^CONFERE/);
// Entrada só do item 13340 (Loja 01): não soma o 6166
c = confrontarLinhaXml({ ...linhaKinder, qtd_nf_entrada: 96,
    valor_compra: 682.18 }, notaKinder, null, new Set(), '13340');
assert.equal(c.texto, 'XML OK');
assert.equal(c.item.cProd, '13340');
assert.equal(c.item.itensAgrupados, undefined);
// Quantidade realmente errada com os dois itens: continua ERRO
c = confrontarLinhaXml({ ...linhaKinder, qtd_nf_entrada: 200,
    custo_atual: 5.97 }, notaKinder, null, new Set(), '13340');
assert.equal(c.texto, 'ERRO DE ENTRADA');
// Venda + bonificação do mesmo SKU, entrada só da venda: item único
const itemBonif = { ...itemKinder13340, nItem: '5', cfop: '5910',
  qCom: 8, qTrib: 8, quantidades: [8], vProd: 59.84, vDesc: 0,
  liquido: 59.84, vBC: 59.84, vICMS: 11.97 };
c = confrontarLinhaXml({ ...linhaKinder, qtd_nf_entrada: 96,
    valor_compra: 682.18 },
  nota([itemKinder13340, itemBonif], { nnf: '2524417', serie: '1',
    emitCnpj: '05402904001210' }), null, new Set(), '13340');
assert.equal(c.texto, 'XML OK');
assert.equal(c.item.cProd, '13340');

// Isqueiro BIC NF 9246410/3 Loja 03, SKU 112353: dois displays
// C/50 sem vínculo (código do fornecedor vazio, EAN do display ≠
// EAN da unidade) somam 100 UN / R$ 396,32; a entrada gravou
// 50 UN / R$ 396,32, custo R$ 7,93 (dobrado; XML R$ 3,96).
// Erro REAL de quantidade — o confronto identifica os itens em
// vez de "item não encontrado", sem marcar XML OK.
assert.deepEqual(Object.values(fatorEmbalagemXml('DI',
  'ISQUEIRO BIC MAXI DECOR C/50 T')).slice(0, 2), [50, null]);
assert.deepEqual(Object.values(fatorEmbalagemXml('CT',
  'AB BIC 3 12X2 ACQUA')).slice(0, 2), [24, null]);
assert.deepEqual(Object.values(fatorEmbalagemXml('UN',
  'OVO BCO C/20UN')).slice(0, 2), [1, null]);
const itemBic = (extra) => itemUn({ uCom: 'DI', uTrib: 'DI', qCom: 1,
  qTrib: 1, fator: 50, cfop: '5403', vProd: 198.16, liquido: 198.16,
  quantidades: [1, 1, 50], vBC: 198.16, vICMS: 39.64, pICMS: 20, ...extra });
const notaBic = nota([
  itemBic({ nItem: '40', cProd: '2145101', cEAN: '070330662483',
    xProd: 'ISQUEIRO BIC MAXI DECOR C/50 T' }),
  itemBic({ nItem: '41', cProd: '2145105', cEAN: '7501843510600',
    xProd: 'ISQUEIRO BIC MAXI DECOR C/50 B' }),
], { nnf: '9246410', serie: '3',
  emitNome: 'J. SLEIMAN S.A. COMERCIO DE PRODUTOS DE HIGIENE E ALIMENTOS',
  emitCnpj: '07216054000219' });
const linhaBic = { sku: '112353', descricao: 'ISQUEIRO MAXI DECORADO C/1UN BIC',
  numero_nf: '9246410', serie_nf: '3', embal_entrada: 'UN',
  qtd_nf_entrada: 50, valor_compra: 396.32, custo_atual: 7.93 };
c = confrontarLinhaXml(linhaBic, notaBic, null, new Set(['70330662582']), '');
assert.equal(c.texto, 'ERRO DE ENTRADA');
assert.equal(c.item.cProd, '2145101 + 2145105');
assert.equal(c.item.qCom, 100);
assert.equal(c.item.uCom, 'UN');
assert.equal(c.analise.tipo, 'QUANTIDADE');
assert.match(c.analise.quantidade, /^NÃO CONFERE/);
assert.match(c.analise.quantidade, /2145101 \(50,00 UN\) \+ 2145105 \(50,00 UN\)/);
assert.match(c.analise.custo, /^NÃO CONFERE/);
assert.match(c.analise.custo, /custo atual R\$\s7,93 × custo pelo XML R\$\s3,96/);
// Mesma nota com a entrada certa (100 UN): XML OK pela soma
c = confrontarLinhaXml({ ...linhaBic, qtd_nf_entrada: 100,
  custo_atual: 3.96 }, notaBic, null, new Set(['70330662582']), '');
assert.equal(c.texto, 'XML OK');
assert.equal(c.item.itensAgrupados.length, 2);
// Entrada de um display só (50 UN / R$ 198,16): item único, XML OK
c = confrontarLinhaXml({ ...linhaBic, valor_compra: 198.16,
  custo_atual: 3.96 }, notaBic, null, new Set(['70330662582']), '');
assert.equal(c.texto, 'XML OK');
assert.equal(c.item.itensAgrupados, undefined);
// Controle: soma fecha o valor, mas descrição de outro produto
// não entra — continua erro de identificação, sem item
c = confrontarLinhaXml({ ...linhaBic, sku: '999', descricao: 'ARROZ BRANCO 1KG' },
  notaBic, null, new Set(), '');
assert.equal(c.texto, 'ERRO DE ENTRADA');
assert.equal(c.item, null);
// AB BIC 3 12X2 (mesma nota, SKU 46519): 6 CT × 24 = 144 aparelhos
c = confrontarLinhaXml(
  { sku: '46519', descricao: 'APARELHO BARBEAR BIC AZUL ACQUA 3',
    numero_nf: '9246410', serie_nf: '3', embal_entrada: 'CR',
    qtd_nf_entrada: 144, valor_compra: 264.00, custo_atual: 1.83 },
  nota([itemUn({ nItem: '82', cProd: '9056701', cEAN: '070330729872',
    xProd: 'AB BIC 3 12X2 ACQUA', uCom: 'CT', uTrib: 'CT', qCom: 6,
    qTrib: 6, fator: 24, cfop: '5403', vProd: 264, liquido: 264,
    quantidades: [6, 6, 144] })],
    { nnf: '9246410', serie: '3', emitCnpj: '07216054000219' }),
  null, new Set(), '');
assert.equal(c.texto, 'XML OK');
assert.match(c.analise.quantidade, /^CONFERE/);
assert.match(c.analise.quantidade, /6,00 × 24,00 = 144,00/);

console.log('OK: 9 regras, arredondamento e confronto XML (10136/75754/100246/17962/112353).');
