// Análise de Alteração de Preço de Venda.
import { sb, listar, criar, atualizar, excluir } from '../api.js?v=20261213c';
import * as ui from '../ui.js?v=20261205i';
import { montarDanfeHtml } from './danfe.js?v=20261221a';

const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', {
  style: 'currency', currency: 'BRL',
});

// Comparativo Cadastro Versus XML (aba do formulário e caixa de
// erro/observação do DANFE, mesmo cálculo nos dois): o cadastro não tem
// valor unitário próprio — é valor da compra ÷ QTD NF ENTRADA; o XML usa
// o valor líquido do item (composição do total da nota) ÷ quantidade
// convertida para a embalagem da entrada, somando itens do mesmo SKU
// quando o confronto agrupou. Ex.: SKU 120539, cadastro CX 40 ×
// R$ 347,29 = 8,6823; XML UN 40,00 × R$ 382,69 = 9,5673.
function quantidadeConvertidaXml(linha, item) {
  if (!item) return null;
  if (item.itensAgrupados?.length) return Number(item.qCom) || null;
  const alternativas = (item.quantidades || []).map(Number).filter((q) => q > 0);
  const qtdCadastro = Number(linha?.qtd_nf_entrada) || null;
  if (qtdCadastro && alternativas.some(
    (q) => Math.abs(qtdCadastro - q) <= Math.max(0.01, Math.abs(q) * 0.001))) {
    return qtdCadastro;
  }
  return alternativas.length ? Math.max(...alternativas)
    : (Number(item.qCom) || null);
}
function comparativoErroEntrada(linha, item) {
  const numeroOuNull = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const fmt = (v, minimo = 2, maximo = 2) => {
    const n = numeroOuNull(v);
    return n === null ? '—' : n.toLocaleString('pt-BR', {
      minimumFractionDigits: minimo, maximumFractionDigits: maximo,
    });
  };
  const qtdCadastro = numeroOuNull(linha?.qtd_nf_entrada);
  const valorCompra = numeroOuNull(linha?.valor_compra);
  const unitarioCadastro = qtdCadastro && valorCompra !== null
    ? valorCompra / qtdCadastro : null;
  const qtdXml = quantidadeConvertidaXml(linha, item);
  const liquidoXml = numeroOuNull(item?.liquido ?? item?.vProd);
  const unitarioXml = qtdXml && liquidoXml !== null ? liquidoXml / qtdXml : null;
  const converteu = item && qtdXml !== null
    && Math.abs(qtdXml - (Number(item.qCom) || 0)) > 0.0001;
  return {
    cadastro: {
      embalagem: linha?.embal_entrada || '—',
      quantidade: fmt(qtdCadastro, 0, 3),
      valorCompra: fmt(valorCompra),
      valorUnitario: fmt(unitarioCadastro, 4, 4),
    },
    xml: {
      unidade: item ? (converteu && linha?.embal_entrada
        ? linha.embal_entrada : (item.uCom || '—')) : '—',
      quantidade: fmt(qtdXml, 2, 4),
      valorTotal: fmt(liquidoXml),
      valorUnitario: fmt(unitarioXml, 4, 4),
    },
  };
}

const numero = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  // "1.234,56" (pt-BR) ou "1234.56" (ponto decimal): só tira o ponto como
  // milhar quando há vírgula (ou quando é um milhar pt-BR sem centavos).
  const bruto = s.includes(',') ? s.replace(/\./g, '').replace(',', '.')
    : (/^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s);
  const n = Number(bruto);
  return Number.isFinite(n) ? n : null;
};

const pct = (v) => (v === null || v === undefined || v === ''
  ? '—'
  : `${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);

/** Sigla da loja: "LOJA 04 - ARACAPÉ" -> "L4" (L1..L4). */
const siglaLoja = (loja) => {
  const n = String(loja || '').match(/LOJA\s*(\d+)/i)?.[1];
  return n ? `L${Number(n)}` : (loja || '—');
};

/** P. ON-LINE - CUST. ANT: preço on-line menos custo anterior, só quando
 * ambos são > 0; caso contrário null (a célula mostra "—"). */
const difOnAnt = (linha) => {
  const on = Number(linha.preco_online) || 0;
  const ant = Number(linha.custo_anterior) || 0;
  return on > 0 && ant > 0 ? on - ant : null;
};

/** Arredondamento do VALOR_TEMPORARIO em duas faixas (26/12/2026):
 * temporário < 10,00: termina em ,49/,59/,99
 *   (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99).
 *   Exceção: produto que NÃO é Curva A da Holding Geral com centavos
 *   ,55 a ,98 → ,99 (ou seja, ,55–,59 vira ,99 em vez de ,59).
 * temporário >= 10,00: somente termina em ,99, no valor ,99 mais próximo
 *   (centavos ,00 a ,49 → ,99 do inteiro anterior; ,50 a ,99 → ,99 do
 *   inteiro atual; ex.: 10,39 → 9,99 e 10,60 → 10,99).
 * Curva A (arredondamento): tabela curva_a_holding_geral (80% do valor
 * de venda da holding, últimos 3 meses fechados) — ver buscarCurvasA(). */
function arredondar99(valor, curvaA = false) {
  const v = Number(valor) || 0;
  if (v <= 0) return 0;
  const base = Math.floor(v);
  const centavos = Math.round((v - base) * 100);
  if (v >= 10) return centavos <= 49 ? base - 0.01 : base + 0.99;
  if (!curvaA && centavos >= 55 && centavos <= 98) return base + 0.99;
  if (centavos <= 49) return base + 0.49;
  if (centavos <= 59) return base + 0.59;
  return base + 0.99;
}

/** Arredonda para cima: menor valor terminado em ,99 que seja >= valor. */
function arredondar99Cima(valor) {
  const v = Number(valor) || 0;
  if (v <= 0) return 0;

  const base = Math.floor(v);
  return base + 0.99 >= v - 1e-9 ? base + 0.99 : base + 1.99;
}

/** NOVO PREÇO + SUGESTÃO DIFERENÇA — regras 10/12/2026 (substituem as antigas).
 * Margens no sistema estão em percentual (ex.: 10,92 = 10,92%), por isso
 * as fórmulas dividem a margem por 100. Regras avaliadas na ordem 01→09;
 * vale a primeira que se aplicar. `anterior` não é mais usado no cálculo
 * (mantido na assinatura por compatibilidade com as chamadas existentes).
 * Retorna:
 *   sugestao: SUGESTÃO DIFERENÇA (valor bruto, sem arredondar)
 *   novo: NOVO PREÇO (arredondado em duas faixas; 0 quando igual ao on-line)
 *   cor/texto: cores das duas colunas (verde quando novo é 0, bege no resto)
 *   diagnostico: 'CUSTO > TABELADO' quando a regra 01 detecta custo atual
 *     acima do custo tabelado (ou null, e vale o diagnóstico normal).
 *   regra: número da regra aplicada (1–9; null sem custo atual). A tabela
 *     mostra esse número no botão da primeira coluna (no lugar do "+").
 * ctx: { categoria, familia, tabelado, curvaA, curvaAPerfumaria } —
 * curvaA = curva_a_holding_geral (arredondamento); curvaAPerfumaria =
 * curva_a_holding_perfumaria (regras 02/03). Ver contextoRegra().
 * Sem custo atual não há como calcular: sugestao e novo voltam null ("—"). */
function calcularNovoPreco(linha, anterior, atual, ctx = {}) {
  const online = Number(linha.preco_online) || 0;
  const praticada = Number(linha.margem_praticada) || 0; // em %
  const alvo = Number(linha.margem_lucro) || 0; // em %
  const codigo = String(linha.cod_fornecedor || '').trim();

  if (!atual || atual <= 0) {
    return { sugestao: null, novo: null, cor: null, texto: null, diagnostico: null, regra: null };
  }

  const precoPorMargem = (m) => ((m / 100) * atual) + atual;

  const categoria = String(ctx.categoria || '').trim().toUpperCase();
  const familia = String(ctx.familia || '').trim().toUpperCase();

  let sugestao = null;
  let temporario = null;
  let diagnostico = null;
  let regra = null;

  // Regra 01 — NORSA (14) com preço tabelado: preço de venda da tabela.
  // Sem preço tabelado, cai para a próxima regra.
  if (temporario === null && codigo === '14' && ctx.tabelado) {
    const vendaTabela = Number(ctx.tabelado.valor_venda) || 0;
    const custoTabela = Number(ctx.tabelado.valor_custo) || 0;
    if (vendaTabela > 0) {
      sugestao = vendaTabela;
      temporario = vendaTabela; // preço tabelado usado como está, sem arredondar
      regra = 1;
      if (custoTabela > 0 && atual > custoTabela) diagnostico = 'CUSTO > TABELADO';
    }
  }

  // Regra 02 — PERFUMARIA na Curva A da Holding Perfumaria: custo + 40%.
  if (temporario === null && categoria === 'PERFUMARIA' && ctx.curvaAPerfumaria) {
    sugestao = precoPorMargem(40);
    temporario = arredondar99(sugestao, ctx.curvaA);
    regra = 2;
  }

  // Regra 03 — PERFUMARIA fora da Curva A da Holding Perfumaria: +50%.
  if (temporario === null && categoria === 'PERFUMARIA') {
    sugestao = precoPorMargem(50);
    temporario = arredondar99(sugestao, ctx.curvaA);
    regra = 3;
  }

  // Regra 04 — família começa com IOG (cobre IOGURTE e IOG): custo + 40%.
  if (temporario === null && familia.startsWith('IOG')) {
    sugestao = precoPorMargem(40);
    temporario = arredondar99(sugestao, ctx.curvaA);
    regra = 4;
  }

  // Regra 05 — família começa com LEITE PASTEURIZAD (singular/plural): +20%.
  if (temporario === null && familia.startsWith('LEITE PASTEURIZAD')) {
    sugestao = precoPorMargem(20);
    temporario = arredondar99(sugestao, ctx.curvaA);
    regra = 5;
  }

  // Regra 06 — HORTIFRUTI: margem praticada, senão alvo, senão 45%.
  if (temporario === null && categoria === 'HORTIFRUTI') {
    const m = praticada > 0 ? praticada : (alvo > 0 ? alvo : 45);
    sugestao = precoPorMargem(m);
    temporario = arredondar99(sugestao, ctx.curvaA);
    regra = 6;
  }

  // Regra 07 — CEREAIS: margem praticada, senão alvo, senão 45%.
  if (temporario === null && categoria === 'CEREAIS') {
    const m = praticada > 0 ? praticada : (alvo > 0 ? alvo : 45);
    sugestao = precoPorMargem(m);
    temporario = arredondar99(sugestao, ctx.curvaA);
    regra = 7;
  }

  // Regra 08 — PEPSICO (385): igual às regras 06/07.
  if (temporario === null && codigo === '385') {
    const m = praticada > 0 ? praticada : (alvo > 0 ? alvo : 45);
    sugestao = precoPorMargem(m);
    temporario = arredondar99(sugestao, ctx.curvaA);
    regra = 8;
  }

  // Regra 09 — demais: margem alvo, senão praticada, senão 45%.
  if (temporario === null) {
    const m = alvo > 0 ? alvo : (praticada > 0 ? praticada : 45);
    sugestao = precoPorMargem(m);
    temporario = arredondar99(sugestao, ctx.curvaA);
    regra = 9;
  }

  // NOVO PREÇO = 0,00 (verde) quando igual ao preço on-line.
  const igualOnline = online > 0
    && Number(temporario.toFixed(2)) === Number(online.toFixed(2));
  return {
    sugestao,
    novo: igualOnline ? 0 : temporario,
    cor: igualOnline ? '#90EE90' : '#F5F5DC',
    texto: '#0f172a',
    diagnostico,
    regra,
  };
}

const dataBR = (v) => {
  if (!v) return '—';
  const [a, m, d] = String(v).slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
};

/** Margem praticada: (preço - custo atual) / preço */
function calcularMargem(custo, preco) {
  const c = Number(custo) || 0;
  const p = Number(preco) || 0;
  if (!p) return null;
  return ((p - c) / p) * 100;
}

/** Sugestão de preço: custo / (1 - margem%) */
function calcularSugestao(custo, margem) {
  const c = Number(custo) || 0;
  const m = Number(margem);
  if (!c || !Number.isFinite(m) || m >= 100) return null;
  return c / (1 - m / 100);
}

const CAMPOS_TEXTO = ['loja', 'cod_fornecedor', 'fornecedor', 'numero_nf',
  'serie_nf', 'sku', 'descricao', 'embal_entrada'];

const CAMPOS_NUMERO = ['custo_anterior', 'margem_lucro', 'custo_atual',
  'custo_gerencial', 'preco_online', 'preco_offline', 'qtd_nf_entrada',
  'valor_compra'];

// Aba Regras: texto das regras 01 a 09 do NOVO PREÇO / SUGESTÃO DIFERENÇA
// (documento de regras revisado em 15/12/2026).
const REGRAS = [
  {
    numero: '01',
    titulo: 'Regra 01 — Produto do Produtos por Fornecedor 14 - NORSA REFRIGERANTES S.A',
    corpo: `
      <p><b>SUGESTÃO DIFERENÇA</b> = preço tabelado de venda (VENDA TABELA).</p>
      <p><b>VALOR_TEMPORARIO</b> = preço tabelado de venda (VENDA TABELA), sem arredondamento.</p>
      <ul>
        <li>Se o PREÇO ON-LINE = VALOR_TEMPORARIO → <b>NOVO PREÇO = 0,00</b> (fundo verde claro, texto preto).</li>
        <li>Senão → <b>NOVO PREÇO = VALOR_TEMPORARIO</b> (fundo bege, texto preto).</li>
        <li>Se o CUSTO ATUAL for maior que o CUSTO UNIT. do preço tabelado → na coluna
          DIAGNÓSTICO, fundo vermelho e texto branco: <b>CUSTO &gt; TABELADO</b>
          (o NOVO PREÇO continua sendo o preço tabelado).</li>
        <li>Se o produto não tiver preço tabelado → aplicar a próxima regra que se aplicar ao produto.</li>
      </ul>`,
  },
  {
    numero: '02',
    titulo: 'Regra 02 — Categoria PERFUMARIA, produtos da Curva A da Holding Perfumaria',
    corpo: `
      <p>Curva A da Holding Perfumaria (tabela <b>curva_a_holding_perfumaria</b>):
        produtos que concentram 80% do valor de venda da categoria PERFUMARIA
        nas 4 lojas nos últimos 3 meses fechados.</p>
      <p><b>SUGESTÃO DIFERENÇA</b> = ((40/100) × Custo Atual) + Custo Atual.</p>
      <p><b>VALOR_TEMPORARIO</b> = ((40/100) × Custo Atual) + Custo Atual,
        com arredondamento em duas faixas: <b>VALOR_TEMPORARIO &lt; 10,00</b>
        termina em ,49/,59/,99 (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99),
        e produto que <b>não é Curva A da Holding Geral</b> (tabela
        <b>curva_a_holding_geral</b> = 80% do valor de venda da holding nos
        últimos 3 meses fechados) com centavos de ,55 a ,98 → ,99;
        <b>VALOR_TEMPORARIO &gt;= 10,00</b> termina somente em ,99, no valor ,99
        mais próximo (ex.: 10,39 → 9,99; 10,60 → 10,99).</p>
      <ul>
        <li>Se o PREÇO ON-LINE = VALOR_TEMPORARIO → <b>NOVO PREÇO = 0,00</b> (fundo verde claro, texto preto).</li>
        <li>Senão → <b>NOVO PREÇO = VALOR_TEMPORARIO</b> (fundo bege, texto preto).</li>
      </ul>`,
  },
  {
    numero: '03',
    titulo: 'Regra 03 — Categoria PERFUMARIA, produtos que não fazem parte da Curva A da Holding Perfumaria',
    corpo: `
      <p><b>SUGESTÃO DIFERENÇA</b> = ((50/100) × Custo Atual) + Custo Atual.</p>
      <p><b>VALOR_TEMPORARIO</b> = ((50/100) × Custo Atual) + Custo Atual,
        com arredondamento em duas faixas: <b>VALOR_TEMPORARIO &lt; 10,00</b>
        termina em ,49/,59/,99 (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99),
        e produto que <b>não é Curva A da Holding Geral</b> (tabela
        <b>curva_a_holding_geral</b> = 80% do valor de venda da holding nos
        últimos 3 meses fechados) com centavos de ,55 a ,98 → ,99;
        <b>VALOR_TEMPORARIO &gt;= 10,00</b> termina somente em ,99, no valor ,99
        mais próximo (ex.: 10,39 → 9,99; 10,60 → 10,99).</p>
      <ul>
        <li>Se o PREÇO ON-LINE = VALOR_TEMPORARIO → <b>NOVO PREÇO = 0,00</b> (fundo verde claro, texto preto).</li>
        <li>Senão → <b>NOVO PREÇO = VALOR_TEMPORARIO</b> (fundo bege, texto preto).</li>
      </ul>`,
  },
  {
    numero: '04',
    titulo: 'Regra 04 — Produto de família que comece com IOG',
    corpo: `
      <p><b>SUGESTÃO DIFERENÇA</b> = ((40/100) × Custo Atual) + Custo Atual.</p>
      <p><b>VALOR_TEMPORARIO</b> = ((40/100) × Custo Atual) + Custo Atual,
        com arredondamento em duas faixas: <b>VALOR_TEMPORARIO &lt; 10,00</b>
        termina em ,49/,59/,99 (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99),
        e produto que <b>não é Curva A da Holding Geral</b> (tabela
        <b>curva_a_holding_geral</b> = 80% do valor de venda da holding nos
        últimos 3 meses fechados) com centavos de ,55 a ,98 → ,99;
        <b>VALOR_TEMPORARIO &gt;= 10,00</b> termina somente em ,99, no valor ,99
        mais próximo (ex.: 10,39 → 9,99; 10,60 → 10,99).</p>
      <ul>
        <li>Se o PREÇO ON-LINE = VALOR_TEMPORARIO → <b>NOVO PREÇO = 0,00</b> (fundo verde claro, texto preto).</li>
        <li>Senão → <b>NOVO PREÇO = VALOR_TEMPORARIO</b> (fundo bege, texto preto).</li>
      </ul>`,
  },
  {
    numero: '05',
    titulo: 'Regra 05 — Produto da família que comece com LEITE PASTEURIZAD',
    corpo: `
      <p><b>SUGESTÃO DIFERENÇA</b> = ((20/100) × Custo Atual) + Custo Atual.</p>
      <p><b>VALOR_TEMPORARIO</b> = ((20/100) × Custo Atual) + Custo Atual,
        com arredondamento em duas faixas: <b>VALOR_TEMPORARIO &lt; 10,00</b>
        termina em ,49/,59/,99 (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99),
        e produto que <b>não é Curva A da Holding Geral</b> (tabela
        <b>curva_a_holding_geral</b> = 80% do valor de venda da holding nos
        últimos 3 meses fechados) com centavos de ,55 a ,98 → ,99;
        <b>VALOR_TEMPORARIO &gt;= 10,00</b> termina somente em ,99, no valor ,99
        mais próximo (ex.: 10,39 → 9,99; 10,60 → 10,99).</p>
      <ul>
        <li>Se o PREÇO ON-LINE = VALOR_TEMPORARIO → <b>NOVO PREÇO = 0,00</b> (fundo verde claro, texto preto).</li>
        <li>Senão → <b>NOVO PREÇO = VALOR_TEMPORARIO</b> (fundo bege, texto preto).</li>
      </ul>`,
  },
  {
    numero: '06',
    titulo: 'Regra 06 — Produto da categoria HORTIFRUTI',
    corpo: `
      <p><b>SUGESTÃO DIFERENÇA</b>:</p>
      <ul>
        <li>Se MARGEM PRATICADA &gt; 0 → ((MARGEM PRATICADA / 100) × Custo Atual) + Custo Atual;</li>
        <li>Senão, se MARGEM ALVO &gt; 0 → ((MARGEM ALVO / 100) × Custo Atual) + Custo Atual;</li>
        <li>Senão → ((45/100) × Custo Atual) + Custo Atual.</li>
      </ul>
      <p><b>VALOR_TEMPORARIO</b> = mesmo cálculo da SUGESTÃO DIFERENÇA,
        com arredondamento em duas faixas: <b>VALOR_TEMPORARIO &lt; 10,00</b>
        termina em ,49/,59/,99 (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99),
        e produto que <b>não é Curva A da Holding Geral</b> (tabela
        <b>curva_a_holding_geral</b> = 80% do valor de venda da holding nos
        últimos 3 meses fechados) com centavos de ,55 a ,98 → ,99;
        <b>VALOR_TEMPORARIO &gt;= 10,00</b> termina somente em ,99, no valor ,99
        mais próximo (ex.: 10,39 → 9,99; 10,60 → 10,99).</p>
      <ul>
        <li>Se o PREÇO ON-LINE = VALOR_TEMPORARIO → <b>NOVO PREÇO = 0,00</b> (fundo verde claro, texto preto).</li>
        <li>Senão → <b>NOVO PREÇO = VALOR_TEMPORARIO</b> (fundo bege, texto preto).</li>
      </ul>`,
  },
  {
    numero: '07',
    titulo: 'Regra 07 — Produto da categoria CEREAIS',
    corpo: `
      <p><b>SUGESTÃO DIFERENÇA</b>:</p>
      <ul>
        <li>Se MARGEM PRATICADA &gt; 0 → ((MARGEM PRATICADA / 100) × Custo Atual) + Custo Atual;</li>
        <li>Senão, se MARGEM ALVO &gt; 0 → ((MARGEM ALVO / 100) × Custo Atual) + Custo Atual;</li>
        <li>Senão → ((45/100) × Custo Atual) + Custo Atual.</li>
      </ul>
      <p><b>VALOR_TEMPORARIO</b> = mesmo cálculo da SUGESTÃO DIFERENÇA,
        com arredondamento em duas faixas: <b>VALOR_TEMPORARIO &lt; 10,00</b>
        termina em ,49/,59/,99 (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99),
        e produto que <b>não é Curva A da Holding Geral</b> (tabela
        <b>curva_a_holding_geral</b> = 80% do valor de venda da holding nos
        últimos 3 meses fechados) com centavos de ,55 a ,98 → ,99;
        <b>VALOR_TEMPORARIO &gt;= 10,00</b> termina somente em ,99, no valor ,99
        mais próximo (ex.: 10,39 → 9,99; 10,60 → 10,99).</p>
      <ul>
        <li>Se o PREÇO ON-LINE = VALOR_TEMPORARIO → <b>NOVO PREÇO = 0,00</b> (fundo verde claro, texto preto).</li>
        <li>Senão → <b>NOVO PREÇO = VALOR_TEMPORARIO</b> (fundo bege, texto preto).</li>
      </ul>`,
  },
  {
    numero: '08',
    titulo: 'Regra 08 — Produto do fornecedor 385 - PEPSICO DO BRASIL LTDA',
    corpo: `
      <p><b>SUGESTÃO DIFERENÇA</b>:</p>
      <ul>
        <li>Se MARGEM PRATICADA &gt; 0 → ((MARGEM PRATICADA / 100) × Custo Atual) + Custo Atual;</li>
        <li>Senão, se MARGEM ALVO &gt; 0 → ((MARGEM ALVO / 100) × Custo Atual) + Custo Atual;</li>
        <li>Senão → ((45/100) × Custo Atual) + Custo Atual.</li>
      </ul>
      <p><b>VALOR_TEMPORARIO</b> = mesmo cálculo da SUGESTÃO DIFERENÇA,
        com arredondamento em duas faixas: <b>VALOR_TEMPORARIO &lt; 10,00</b>
        termina em ,49/,59/,99 (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99),
        e produto que <b>não é Curva A da Holding Geral</b> (tabela
        <b>curva_a_holding_geral</b> = 80% do valor de venda da holding nos
        últimos 3 meses fechados) com centavos de ,55 a ,98 → ,99;
        <b>VALOR_TEMPORARIO &gt;= 10,00</b> termina somente em ,99, no valor ,99
        mais próximo (ex.: 10,39 → 9,99; 10,60 → 10,99).</p>
      <ul>
        <li>Se o PREÇO ON-LINE = VALOR_TEMPORARIO → <b>NOVO PREÇO = 0,00</b> (fundo verde claro, texto preto).</li>
        <li>Senão → <b>NOVO PREÇO = VALOR_TEMPORARIO</b> (fundo bege, texto preto).</li>
      </ul>`,
  },
  {
    numero: '09',
    titulo: 'Regra 09 — Demais produtos (nenhuma regra anterior aplicada)',
    corpo: `
      <p><b>SUGESTÃO DIFERENÇA</b>:</p>
      <ul>
        <li>Se MARGEM ALVO &gt; 0 → ((MARGEM ALVO / 100) × Custo Atual) + Custo Atual;</li>
        <li>Senão, se MARGEM PRATICADA &gt; 0 → ((MARGEM PRATICADA / 100) × Custo Atual) + Custo Atual;</li>
        <li>Senão → ((45/100) × Custo Atual) + Custo Atual.</li>
      </ul>
      <p><b>VALOR_TEMPORARIO</b> = mesmo cálculo da SUGESTÃO DIFERENÇA,
        com arredondamento em duas faixas: <b>VALOR_TEMPORARIO &lt; 10,00</b>
        termina em ,49/,59/,99 (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99),
        e produto que <b>não é Curva A da Holding Geral</b> (tabela
        <b>curva_a_holding_geral</b> = 80% do valor de venda da holding nos
        últimos 3 meses fechados) com centavos de ,55 a ,98 → ,99;
        <b>VALOR_TEMPORARIO &gt;= 10,00</b> termina somente em ,99, no valor ,99
        mais próximo (ex.: 10,39 → 9,99; 10,60 → 10,99).</p>
      <ul>
        <li>Se o PREÇO ON-LINE = VALOR_TEMPORARIO → <b>NOVO PREÇO = 0,00</b> (fundo verde claro, texto preto).</li>
        <li>Senão → <b>NOVO PREÇO = VALOR_TEMPORARIO</b> (fundo bege, texto preto).</li>
      </ul>`,
  },
];

const REGRAS_OBSERVACOES = `
  <ul>
    <li>As regras são avaliadas na ordem <b>01 → 09</b> e vale a <b>primeira regra
      que se aplicar</b> ao produto. A primeira coluna da tabela (LOJA/REGRA) mostra a loja (L1 a L4) em cima e o
      número da regra aplicada na linha.</li>
    <li><b>MARGEM PRATICADA e MARGEM ALVO estão em percentual</b> (ex.: 10,92 = 10,92%).
      Por isso, nas fórmulas, a margem é dividida por 100: (MARGEM / 100).</li>
    <li><b>Arredondamento em duas faixas</b> no VALOR_TEMPORARIO das regras 02 a 09:
      se o temporário for <b>menor que 10,00</b>, termina em ,49/,59/,99
      (,00 a ,48 → ,49; ,50 a ,58 → ,59; ,60 a ,98 → ,99), com a exceção do
      produto que não é Curva A da Holding Geral: centavos de ,55 a ,98 → ,99.
      Se o temporário for <b>10,00 ou mais</b>, termina somente em ,99, no valor
      ,99 mais próximo (ex.: 10,39 → 9,99; 10,60 → 10,99).
      Na regra 01 o preço tabelado é usado como está, sem arredondar.</li>
    <li><b>NOVO PREÇO = 0,00</b> significa "manter o preço on-line atual" (sem alteração),
      fundo verde claro. Nos demais casos, fundo bege. A SUGESTÃO DIFERENÇA usa as
      mesmas cores.</li>
    <li>Se o <b>CUSTO ATUAL for zero ou vazio</b>, NOVO PREÇO e SUGESTÃO DIFERENÇA
      mostram "—" (não é possível calcular) e nenhuma regra é aplicada.</li>
    <li><b>Alerta de custo (fundo preto, letra branca)</b> nas células NOVO PREÇO,
      SUGESTÃO DIFERENÇA e CUSTO ATUAL: acontece quando o CUSTO ATUAL da linha está
      <b>20% ou mais acima da média dos 4 últimos VALOR CUSTO anteriores</b> do mesmo
      SKU na mesma loja (Histórico de Custos, dias anteriores ao da linha, só valores
      maiores que zero). Sem 4 custos anteriores, não há alerta. Passe o mouse na
      célula preta para ver os 4 valores e a média.</li>
  </ul>`;

/**
 * HTML autônomo e profissional da aba "Dados Gerais": análise de alteração
 * de preço da linha clicada + resumo do produto (KPIs, estoque por loja,
 * oportunidades, compra x venda por mês, últimas notas de entrada).
 */
function montarHtmlDadosGerais(d) {
  const e = ui.esc;
  const num = (v) => Number(v) || 0;
  const nu = (v, c = 0) => num(v).toLocaleString('pt-BR',
    { minimumFractionDigits: c, maximumFractionDigits: c });
  const m = (v) => (v === null || v === undefined || v === '' ? '—' : moeda(v));
  const p = (v) => (v === null || v === undefined || v === '' ? '—' : `${nu(v, 2)}%`);
  const cob = (c) => (c == null ? 'sem giro' : c > 999 ? '>999 d' : `${nu(c)} d`);
  const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const L = d.linha;
  const CORES = ['#2563eb', '#7c3aed', '#0891b2', '#d97706'];

  const campo = (rotulo, valor, extra = '') => `<div class="campo ${extra}">
    <span>${rotulo}</span><b>${valor}</b></div>`;
  const kpi = (rotulo, valor, sub, hl) => `<div class="kpi ${hl ? 'hl' : ''}">
    <div class="kpi-r">${rotulo}</div><div class="kpi-v">${valor}</div>
    <div class="kpi-s">${sub}</div></div>`;

  // rosca
  let off = 0;
  const segs = d.porLoja.map((l, i) => {
    const pc = d.totalValor > 0 ? l.valorEstoque / d.totalValor * 100 : 0;
    const s = pc > 0 ? `<circle cx="21" cy="21" r="15.915" fill="none" stroke="${CORES[i % 4]}"
      stroke-width="6" stroke-dasharray="${Math.max(pc - 0.4, 0.1)} ${100 - pc + 0.4}"
      stroke-dashoffset="${25 - off}"><title>${e(l.nome)}: ${nu(pc, 1)}%</title></circle>` : '';
    off += pc;
    return s;
  }).join('');

  // gráfico de barras (qtd compra x venda, cronológico)
  const cron = [...d.janela].reverse();
  const qC = cron.map((j) => d.compraQtd.get(`${j.ano}-${j.mes}`) || 0);
  const qV = cron.map((j) => d.vendaQtd.get(`${j.ano}-${j.mes}`) || 0);
  const mx = Math.max(1, ...qC, ...qV);
  const W = 960; const H = 230; const base = 190; const alt = 160; const larg = W / cron.length;
  const barras = cron.map((j, i) => {
    const hc = qC[i] / mx * alt; const hv = qV[i] / mx * alt; const x = i * larg;
    return `<rect x="${x + larg * 0.14}" y="${base - hc}" width="${larg * 0.34}" height="${hc}" rx="3" fill="#2563eb"><title>Compra ${MESES[j.mes - 1]}/${j.ano}: ${nu(qC[i], 3)}</title></rect>
      <rect x="${x + larg * 0.52}" y="${base - hv}" width="${larg * 0.34}" height="${hv}" rx="3" fill="#7c3aed"><title>Venda ${MESES[j.mes - 1]}/${j.ano}: ${nu(qV[i], 3)}</title></rect>
      <text x="${x + larg / 2}" y="${base + 18}" text-anchor="middle" font-size="12" fill="#64748b">${MESES[j.mes - 1]}/${String(j.ano).slice(2)}</text>`;
  }).join('');

  const linhaSerie = (rotulo, mapa, fmt) => {
    const v = d.janela.map((j) => mapa.get(`${j.ano}-${j.mes}`) || 0);
    const t = v.reduce((s, x) => s + x, 0);
    return `<tr><td class="rot">${rotulo}</td>${v.map((x) => `<td class="n ${x ? '' : 'z'}">${fmt(x)}</td>`).join('')}
      <td class="n"><b>${fmt(t)}</b></td><td class="n"><b>${fmt(t / v.length)}</b></td></tr>`;
  };
  const fq = (v) => nu(v, 3); const fv = (v) => nu(v, 2);

  const diagCls = d.diag.nivel;
  const dif = L.custo_anterior == null || L.custo_atual == null ? null
    : num(L.custo_atual) - num(L.custo_anterior);

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dados Gerais — ${e(d.produto.sku)} ${e(d.produto.descricao)}</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f1f5f9;color:#0f172a;font:14px/1.45 'Segoe UI',system-ui,-apple-system,Arial,sans-serif}
.pag{max-width:1280px;margin:0 auto;padding:24px}
.topo{background:linear-gradient(135deg,#0f2447,#1d4ed8 60%,#7c3aed);color:#fff;border-radius:18px;padding:24px 28px;margin-bottom:18px}
.topo small{opacity:.75;letter-spacing:.08em;text-transform:uppercase;font-size:11px}
.topo h1{margin:6px 0 10px;font-size:24px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{background:rgba(255,255,255,.16);border-radius:999px;padding:4px 12px;font-size:12px}
.cartao{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:18px 20px;margin-bottom:16px;box-shadow:0 1px 2px rgba(15,23,42,.04)}
.cartao h2{margin:0 0 14px;font-size:16px;display:flex;align-items:center;gap:8px}
.cartao h2:before{content:"";width:4px;height:16px;border-radius:2px;background:linear-gradient(#2563eb,#7c3aed)}
.grade{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}
.campo{background:#f8fafc;border:1px solid #e8edf5;border-radius:12px;padding:10px 12px}
.campo span{display:block;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#64748b}
.campo b{font-size:16px}
.campo.larga{grid-column:span 2}
.campo.dest{background:#ecfdf3;border-color:#bbf7d0}
.badge{display:inline-block;border-radius:999px;padding:3px 12px;font-size:13px;font-weight:700}
.badge.ok{background:#dcfce7;color:#166534}.badge.alerta{background:#fef3c7;color:#92400e}.badge.ruim{background:#dc2626;color:#fff}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:16px}
.kpi{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:14px 16px}
.kpi.hl{background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;border:0}
.kpi-r{font-size:11px;text-transform:uppercase;letter-spacing:.04em;opacity:.75}
.kpi-v{font-size:24px;font-weight:800;margin:4px 0}.kpi-s{font-size:12px;opacity:.75}
.dois{display:grid;grid-template-columns:minmax(280px,1fr) 2.2fr;gap:16px}
.dois>*{min-width:0}
.leg{display:grid;gap:8px;font-size:13px;flex:1;min-width:160px}
.leg div{display:flex;gap:8px;align-items:center}.leg i{width:12px;height:12px;border-radius:3px;display:inline-block}.leg b{margin-left:auto}
.rolagem{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:13px}
th{background:#0f2447;color:#fff;text-align:left;padding:8px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.03em;white-space:nowrap}
td{padding:8px 10px;border-bottom:1px solid #e8edf5;white-space:nowrap}
.n{text-align:right;font-variant-numeric:tabular-nums}th.n{text-align:right}
td.z{color:#cbd5e1}td.rot{font-weight:600}
tfoot td{background:#e8edf5;font-weight:700}
tbody tr:nth-child(even) td{background:#f8fafc}
.sel{color:#2563eb;font-weight:600}
ul.op{margin:0;padding-left:20px;line-height:1.8}
.nota{font-size:12px;color:#64748b;margin-top:8px}
.rodape{text-align:center;color:#94a3b8;font-size:12px;margin:18px 0 4px}
@media(max-width:760px){.dois{grid-template-columns:1fr}.campo.larga{grid-column:span 1}}
@media print{body{background:#fff}.pag{padding:0}.cartao,.kpi{box-shadow:none;break-inside:avoid}
.topo,.kpi.hl,th,.campo.dest{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="pag">

<div class="topo"><small>Análise de Preço de Venda · Dados Gerais</small>
  <h1>${e(d.produto.sku)} — ${e(d.produto.descricao)}</h1>
  <div class="chips">
    ${d.produto.unidade ? `<span class="chip">${e(d.produto.unidade)}</span>` : ''}
    ${d.produto.ean ? `<span class="chip">EAN ${e(d.produto.ean)}</span>` : ''}
    ${d.produto.categoria ? `<span class="chip">${e(d.produto.categoria)}${d.produto.subcategoria ? ` › ${e(d.produto.subcategoria)}` : ''}${d.produto.familia ? ` › ${e(d.produto.familia)}` : ''}</span>` : ''}
    ${d.produto.marca ? `<span class="chip">Marca ${e(d.produto.marca)}</span>` : ''}
    <span class="chip">${e(L.loja || '—')}</span>
  </div></div>

<div class="cartao"><h2>Análise de alteração de preço</h2>
  <div class="grade">
    ${campo('Regra', d.np.regra == null ? '—' : String(d.np.regra).padStart(2, '0'))}
    ${campo('Loja', e(L.loja || '—'))}
    ${campo('Embal. entrada', e(L.embal_entrada || '—'))}
    ${campo('Qtd NF entrada', L.qtd_nf_entrada == null ? '—' : nu(L.qtd_nf_entrada, 3))}
    ${campo('Novo preço', m(d.np.novo), 'dest')}
    ${campo('Sugestão diferença', m(d.np.sugestao), 'dest')}
    ${campo('Custo gerencial', m(L.custo_gerencial))}
    ${campo('Custo anterior', m(L.custo_anterior))}
    ${campo('Custo atual', m(L.custo_atual))}
    ${campo('Diferença at-ant.', dif == null ? '—' : `${dif > 0 ? '+' : dif < 0 ? '−' : ''}${moeda(Math.abs(dif))}`)}
    ${campo('Variação (%)', d.variacaoPct == null ? '—' : `${d.variacaoPct > 0 ? '+' : ''}${nu(d.variacaoPct, 2)}%`)}
    ${campo('Margem alvo', p(L.margem_lucro))}
    ${campo('Margem praticada', p(L.margem_praticada))}
    ${campo('Sugestão de preço', m(L.sugestao_preco))}
    ${campo('Preço on-line', m(L.preco_online))}
    ${campo('P. on-line − cust. ant.', d.difOnAnt == null ? '—' : moeda(d.difOnAnt))}
    ${campo('Diagnóstico', `<span class="badge ${diagCls}">${e(d.diag.texto)}</span>`)}
    ${campo('Nº NF / Série', `${e(L.numero_nf || '—')} / ${e(L.serie_nf || '—')}`)}
    ${campo('Cód. fornecedor', e(L.cod_fornecedor || '—'))}
    ${campo('Fornecedor', e(L.fornecedor || '—'), 'larga')}
  </div></div>

<div class="kpis">
  ${kpi('Estoque total', `${nu(d.totalEstoque, 3)} un`, 'somando as 4 lojas', false)}
  ${kpi('Valor em estoque (custo)', moeda(d.totalValor), 'estoque x custo por loja', true)}
  ${kpi('Preço de venda', moeda(d.clicada?.preco), e(d.clicada?.nome || ''), false)}
  ${kpi('Custo', moeda(d.clicada?.custo), d.clicada?.margem != null ? `margem ${nu(d.clicada.margem, 2)}%` : 'sem margem', false)}
  ${kpi('Cobertura', cob(d.clicada?.cobertura), e(d.clicada?.nome || ''), false)}
  ${kpi('Venda média/dia', nu(d.mediaTotal, 3), `${d.giroRotulo}, 4 lojas`, false)}
</div>

<div class="dois">
  <div class="cartao"><h2>Estoque a custo por loja</h2>
    <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
      <svg width="180" height="180" viewBox="0 0 42 42" role="img">
        <circle cx="21" cy="21" r="15.915" fill="none" stroke="#e8edf5" stroke-width="6"/>${segs}
        <text x="21" y="20.5" text-anchor="middle" font-size="3.2" font-weight="700" fill="#0f172a">${moeda(d.totalValor)}</text>
        <text x="21" y="25" text-anchor="middle" font-size="2.2" fill="#64748b">estoque a custo</text></svg>
      <div class="leg">${d.porLoja.map((l, i) => `<div><i style="background:${CORES[i % 4]}"></i>${e(l.nome)}
        <b>${d.totalValor > 0 ? nu(l.valorEstoque / d.totalValor * 100, 1) : '0,0'}%</b></div>`).join('')}</div>
    </div></div>
  <div class="cartao"><h2>Produto por estabelecimento</h2><div class="rolagem">
    <table><thead><tr><th>Loja</th><th class="n">Estoque</th><th class="n">Estoque a custo</th>
      <th class="n">Custo</th><th class="n">Preço venda</th><th class="n">Margem</th>
      <th class="n">Venda média/dia</th><th class="n">Cobertura</th><th>Situação</th></tr></thead>
    <tbody>${d.porLoja.map((l) => `<tr>
      <td>${e(l.nome)}${l.id === d.lojaClicada ? ' <span class="sel">(selecionada)</span>' : ''}</td>
      <td class="n" ${l.estoque < 0 ? 'style="color:#dc2626;font-weight:700"' : ''}>${nu(l.estoque, 3)}</td>
      <td class="n">${moeda(l.valorEstoque)}</td><td class="n">${moeda(l.custo)}</td>
      <td class="n">${moeda(l.preco)}</td><td class="n">${l.margem == null ? '—' : `${nu(l.margem, 2)}%`}</td>
      <td class="n">${nu(l.media, 3)}</td><td class="n">${cob(l.cobertura)}</td>
      <td style="color:${l.cor};font-weight:700">${l.situacao}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>Total</td><td class="n">${nu(d.totalEstoque, 3)}</td><td class="n">${moeda(d.totalValor)}</td>
      <td colspan="4"></td><td class="n">${nu(d.mediaTotal, 3)}</td><td colspan="2"></td></tr></tfoot>
    </table></div></div>
</div>

<div class="cartao"><h2>Oportunidades</h2>
  <ul class="op">${d.oportunidades.map((o) => `<li>${e(o)}</li>`).join('')}</ul></div>

<div class="cartao"><h2>Compra x Venda por mês (4 lojas)</h2>
  <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Quantidade de compra e venda por mês">
    <line x1="0" y1="${base}" x2="${W}" y2="${base}" stroke="#e2e8f0"/>${barras}
    <rect x="${W - 190}" y="6" width="12" height="12" rx="3" fill="#2563eb"/><text x="${W - 172}" y="17" font-size="12" fill="#334155">Qtd compra</text>
    <rect x="${W - 90}" y="6" width="12" height="12" rx="3" fill="#7c3aed"/><text x="${W - 72}" y="17" font-size="12" fill="#334155">Qtd venda</text>
  </svg>
  <div class="rolagem"><table><thead><tr><th></th>
    ${d.janela.map((j) => `<th class="n">${MESES[j.mes - 1]}/${j.ano}</th>`).join('')}
    <th class="n">Total<br>período</th><th class="n">Média<br>período</th></tr></thead>
  <tbody>
    ${linhaSerie('Quantidade de Compra', d.compraQtd, fq)}
    ${linhaSerie('Quantidade de Venda', d.vendaQtd, fq)}
    ${linhaSerie('Valor de Compra', d.compraValor, fv)}
    ${linhaSerie('Valor de Venda', d.vendaValor, fv)}
  </tbody></table></div>
  <div class="nota">Compra das notas de entrada (quantidade e valor por nota); venda mensal do produto.
    Giro/cobertura: venda ${d.giroRotulo} ÷ ${d.giroDias} dias; excesso acima de 45 dias, ruptura abaixo de 5 dias.</div></div>

${d.notas.length ? `<div class="cartao"><h2>Últimas notas de entrada</h2><div class="rolagem">
  <table><thead><tr><th>Data</th><th>Loja</th><th>Nº NF</th><th>Fornecedor</th>
    <th class="n">Qtd</th><th class="n">Custo anterior</th><th class="n">Custo atual</th><th class="n">Valor da compra</th></tr></thead>
  <tbody>${d.notas.map((n) => `<tr><td>${e(String(n.data || '').split('-').reverse().join('/'))}</td>
    <td>${e(siglaLoja(n.loja))}</td><td>${e(n.numero_nf || '—')}</td><td>${e(n.fornecedor || '—')}</td>
    <td class="n">${nu(n.qtd_nf_entrada, 3)}</td><td class="n">${m(n.custo_anterior)}</td>
    <td class="n">${m(n.custo_atual)}</td><td class="n">${m(n.valor_compra)}</td></tr>`).join('')}</tbody></table>
  </div></div>` : ''}

<div class="rodape">Gerado em ${e(d.geradoEm)} · Análise de Preço de Venda · JMarySystems</div>
</div></body></html>`;
}

export async function render(raiz, ctx) {
  ctx.setTitulo('Análise de Alteração de Preço');

  const podeEditar = ctx.pode('preco', 'editar') || ctx.pode('preco', 'cadastrar');
  const podeExcluir = ctx.pode('preco', 'excluir') || ctx.pode('preco', 'editar');

  const lojas = await listar('arm_lojas', { ordem: 'nome' });

  let linhas = [];
  let skuFiltro = '';
  let descricaoFiltro = '';
  let fornecedorFiltro = '';
  let categoriaFiltro = '';
  let subcategoriaFiltro = '';
  let familiaFiltro = '';
  let lojaFiltro = '';
  let periodo = 'todos';   // todos | 30 | 90 | mes
  let dataFiltro = '';     // aaaa-mm-dd
  let variacao = '';       // '' | custo_maior | custo_menor | margem_*
  let xmlFiltro = '';      // '' | XML OK | ERRO DE ENTRADA | SEM XML | XML…
  let diagnosticoFiltro = ''; // '' | adequada | abaixo | prejuizo | custo_tabelado
  let regraFiltro = '';    // '' | 1..9 | sem_regra
  let cfopFiltro = '';     // código CFOP (parcial ou completo)
  let ordenar = 'data';    // data | sku | margem
  let ocupado = false;
  // Paginação só da exibição: desenha 100 linhas por vez ("Carregar
  // mais"), sem mudar busca/filtros — o dia inteiro continua vindo do
  // servidor e impressão/exportação usam a lista filtrada completa.
  const PAGINA = 100;
  let exibidas = PAGINA;
  let linhaClicadaId = null; // Editar/Excluir do topo só com linha clicada
  const linhasOcultas = new Set(); // botão x: some só da tela, nunca do banco
  // Alerta de custo: histórico (VALOR CUSTO = custo_atual) por loja+SKU,
  // carregado em segundo plano; a tabela abre já e redesenha quando chega.
  let historicoCustoPorLojaSku = new Map();
  let historicoCustoAtePorSku = new Map(); // sku -> buscado com data < este valor
  let historicoCustoPendentes = new Set();
  let historicoCustoFalhaAvisada = false;

  raiz.innerHTML = `
    <style>
      #resumo-dia{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 12px}
      #resumo-dia .rotulo{font-size:12px;font-weight:700;color:#334155;margin-right:2px}
      #resumo-dia button{border:1px solid #cbd5e1;background:#f8fafc;color:#334155;
        border-radius:999px;padding:5px 11px;font:inherit;font-size:12px;cursor:pointer}
      #resumo-dia button:hover{border-color:#2563eb;color:#1d4ed8}
      #resumo-dia button.ativo{background:#1d4ed8;border-color:#1d4ed8;color:#fff;font-weight:700}
      #resumo-dia button.erro{border-color:#fecaca;background:#fef2f2;color:#b91c1c}
      #resumo-dia button.erro.ativo{background:#dc2626;border-color:#dc2626;color:#fff}
      #resumo-dia button.ok{border-color:#bbf7d0;background:#f0fdf4;color:#15803d}
      #resumo-dia button.ok.ativo{background:#15803d;border-color:#15803d;color:#fff}
      #tabela .tabela-relatorio th.col-fixa,#tabela .tabela-relatorio td.col-fixa,
      #tabela-bonificacoes .tabela-relatorio th.col-fixa,#tabela-erros-entradas .tabela-relatorio th.col-fixa,
      #tabela-bonificacoes .tabela-relatorio td.col-fixa,#tabela-erros-entradas .tabela-relatorio td.col-fixa{position:sticky}
      #tabela .tabela-relatorio td.col-fixa,
      #tabela-bonificacoes .tabela-relatorio td.col-fixa,#tabela-erros-entradas .tabela-relatorio td.col-fixa{z-index:3;background:#fff}
      #tabela .tabela-relatorio thead th.col-fixa,
      #tabela-bonificacoes .tabela-relatorio thead th.col-fixa,#tabela-erros-entradas .tabela-relatorio thead th.col-fixa{z-index:6}
      #tabela .tabela-relatorio tbody tr:hover td.col-fixa,
      #tabela-bonificacoes .tabela-relatorio tbody tr:hover td.col-fixa,#tabela-erros-entradas .tabela-relatorio tbody tr:hover td.col-fixa{background:#fdf3c4}
      #tabela .tabela-relatorio tbody tr.linha-marcada td.col-fixa,
      #tabela-bonificacoes .tabela-relatorio tbody tr.linha-marcada td.col-fixa,#tabela-erros-entradas .tabela-relatorio tbody tr.linha-marcada td.col-fixa{background:#b9e6f7}
      #tabela .col-fixa-1,#tabela-bonificacoes .col-fixa-1,#tabela-erros-entradas .col-fixa-1{left:0;width:46px;min-width:46px;max-width:46px;text-align:center}
      #tabela .col-fixa-2,#tabela-bonificacoes .col-fixa-2,#tabela-erros-entradas .col-fixa-2{left:46px;width:96px;min-width:96px;max-width:96px}
      #tabela .col-fixa-3,#tabela-bonificacoes .col-fixa-3,#tabela-erros-entradas .col-fixa-3{left:142px;width:220px;min-width:180px;max-width:240px;
        box-shadow:4px 0 5px -4px rgba(15,23,42,.45)}
      #tabela tbody tr:focus,#tabela-bonificacoes tbody tr:focus,#tabela-erros-entradas tbody tr:focus{outline:2px solid #2563eb;outline-offset:-2px}
      #tabela .sub-linha,#tabela-bonificacoes .sub-linha,#tabela-erros-entradas .sub-linha{display:block;color:#64748b;font-size:11px;line-height:1.35;margin-top:2px;overflow-wrap:anywhere}
      #tabela .col-fornecedor,#tabela-bonificacoes .col-fornecedor,#tabela-erros-entradas .col-fornecedor{min-width:170px;max-width:220px}
      #tabela td.alerta-custo,#tabela-bonificacoes td.alerta-custo,#tabela-erros-entradas td.alerta-custo{background:#000 !important;color:#fff !important}
      #tabela td.alerta-custo button,#tabela-bonificacoes td.alerta-custo button,#tabela-erros-entradas td.alerta-custo button{background:transparent !important;color:#fff !important;border-color:#fff !important}
    </style>
    <div class="abas-filtro" role="tablist" style="margin-bottom:16px">
      <button type="button" class="aba-filtro ativa" data-aba-principal="analise"
        role="tab" aria-selected="true">Análise de Preço</button>
      <button type="button" class="aba-filtro" data-aba-principal="regras"
        role="tab" aria-selected="false">Regras</button>
      <button type="button" class="aba-filtro" data-aba-principal="nfe"
        role="tab" aria-selected="false">Nfe</button>
      <button type="button" class="aba-filtro" data-aba-principal="bonificacoes"
        role="tab" aria-selected="false">Bonificações</button>
      <button type="button" class="aba-filtro" data-aba-principal="erros-entradas"
        role="tab" aria-selected="false">Erros de Entradas</button>
      <button type="button" class="aba-filtro" data-aba-principal="categorias"
        role="tab" aria-selected="false">Categorias</button>
      <button type="button" class="aba-filtro" data-aba-principal="vendas"
        role="tab" aria-selected="false">Resumo</button>
      <button type="button" class="aba-filtro" data-aba-principal="cadastro"
        role="tab" aria-selected="false">Cadastro</button>
      <button type="button" class="aba-filtro" data-aba-principal="historico"
        role="tab" aria-selected="false">Histórico de Custos</button>
      <button type="button" class="aba-filtro" data-aba-principal="compra-venda"
        role="tab" aria-selected="false">Dados Gerais</button>
      <button type="button" class="aba-filtro" data-aba-principal="web"
        role="tab" aria-selected="false">Web</button>
      <button type="button" class="aba-filtro" data-aba-principal="calculadora"
        role="tab" aria-selected="false">Calculadora</button>
      <button type="button" id="alternar-filtros" title="Ocultar filtros"
        style="margin-left:auto;border:none;background:none;cursor:pointer;
          font-size:18px;line-height:1;padding:4px 10px;color:#334155">▲</button>
    </div>

    <div id="painel-analise">
    <div class="cartao" id="cartao-filtros" style="margin-bottom:16px">
      <div class="abas-filtro" role="tablist">
        <button type="button" class="aba-filtro ativa" data-aba="basicos"
          role="tab" aria-selected="true">Dados Básicos</button>
        <button type="button" class="aba-filtro" data-aba="complementos"
          role="tab" aria-selected="false">Complementos</button>
      </div>

      <div class="grade grade-3 painel-filtro" id="aba-basicos" style="max-width:1200px">
        <label class="campo"><span>SKU</span>
          <input type="search" id="filtro-sku" placeholder="Ex.: 4943"></label>
        <label class="campo"><span>Descrição do produto</span>
          <input type="search" id="filtro-descricao" placeholder="Ex.: ARROZ"></label>
        <label class="campo"><span>Variação</span>
          <select id="filtro-variacao">
            <option value="" selected>Todas</option>
            <option value="custo_maior">Custo atual maior que o anterior</option>
            <option value="custo_menor">Custo atual menor que o anterior</option>
            <option value="custo_divergente">Custo atual != Na mesma Data</option>
            <option value="prejuizo">Itens em Prejuízo Direto</option>
            <option value="margem_menor">Margem praticada menor que a cadastrada</option>
            <option value="margem_maior">Margem praticada maior que a cadastrada</option>
            <option value="margem_abaixo_10">Margem praticada abaixo de 10%</option>
            <option value="margem_10_20">Margem praticada abaixo de 20% &gt; 10%</option>
            <option value="margem_20_30">Margem praticada abaixo de 30% &gt; 20%</option>
            <option value="margem_abaixo_30">Margem praticada abaixo de 30%</option>
            <option value="margem_50_70">Margem praticada acima de 50% &lt; 70%</option>
            <option value="margem_70_90">Margem praticada acima de 70% &lt; 90%</option>
            <option value="margem_acima_90">Margem praticada acima de 90%</option>
            <option value="margem_acima_50">Margem praticada acima de 50%</option>
          </select></label>
        <label class="campo"><span>Data</span>
          <input type="date" id="filtro-data"></label>
<label class="campo"><span>Ordenar por</span>
          <select id="ordenar">
            <option value="data" selected>Data (mais recente)</option>
            <option value="diferenca">Difere. At-Ant. (maior)</option>
            <option value="variacao">Variação (%) maior</option>
            <option value="ordem_margem_menor">Margem Praticada (Menor)</option>
            <option value="ordem_margem_maior">Margem Praticada (Maior)</option>
            <option value="gerencial_dif">Custo Gerencial != Custo Atual</option>
            <option value="sku">SKU</option>
          </select></label>
        <div class="campo"><span>&nbsp;</span>
          <button type="button" class="botao-pequeno" id="retirar-preco-novo-zero"
            title="Retira da tabela (só da tela, sem apagar do banco) os produtos com NOVO PREÇO = R$ 0,00">Retirar Produtos Preço Novo = 0</button></div>
      </div>

      <div class="grade grade-3 painel-filtro oculto" id="aba-complementos"
        style="max-width:1200px">
        <label class="campo"><span>Fornecedor</span>
          <input type="search" id="filtro-fornecedor" list="lista-fornecedores"
                 placeholder="Código ou nome">
          <datalist id="lista-fornecedores"></datalist></label>
        <label class="campo"><span>Loja</span>
          <select id="filtro-loja">
            <option value="">Todas</option>
            ${lojas.map((l) => `<option value="${ui.esc(l.nome)}">${ui.esc(l.nome)}</option>`).join('')}
          </select></label>
        <label class="campo"><span>Período</span>
          <select id="filtro-periodo">
            <option value="todos" selected>Todo o período</option>
            <option value="30">Últimos 30 dias</option>
            <option value="90">Últimos 90 dias</option>
            <option value="mes">Mês atual</option>
          </select></label>
        <label class="campo"><span>Categoria</span>
          <select id="filtro-categoria"><option value="">Todas</option></select></label>
        <label class="campo"><span>Subcategoria</span>
          <select id="filtro-subcategoria"><option value="">Todas</option></select></label>
        <label class="campo"><span>Família</span>
          <select id="filtro-familia"><option value="">Todas</option></select></label>
        <label class="campo"><span>Status XML</span>
          <select id="filtro-xml">
            <option value="">Todos</option>
            <option value="XML OK">XML OK</option>
            <option value="ERRO DE ENTRADA">ERRO DE ENTRADA</option>
            <option value="SEM XML">SEM XML</option>
            <option value="XML…">Confrontando (XML…)</option>
          </select></label>
        <label class="campo"><span>Diagnóstico</span>
          <select id="filtro-diagnostico">
            <option value="">Todos</option>
            <option value="abaixo">Abaixo da margem alvo</option>
            <option value="prejuizo">Prejuízo Direto</option>
            <option value="custo_tabelado">CUSTO &gt; TABELADO</option>
            <option value="adequada">Margem adequada</option>
          </select></label>
        <label class="campo"><span>Regra do NOVO PREÇO</span>
          <select id="filtro-regra">
            <option value="">Todas</option>
            ${[1,2,3,4,5,6,7,8,9].map((n) => `<option value="${n}">Regra ${String(n).padStart(2, '0')}</option>`).join('')}
            <option value="sem_regra">Sem regra (sem custo atual)</option>
          </select></label>
        <label class="campo"><span>CFOP</span>
          <input type="search" id="filtro-cfop" inputmode="numeric"
                 placeholder="Ex.: 5910"></label>
      </div>
    </div>

    <div class="cartao">
      <div class="cartao-topo">
        <h2>Análise de alteração de preço</h2>
        <div class="linha-acoes">
          ${podeEditar ? '<button type="button" class="botao-pequeno" id="editar-selecionada" data-acao-selecionada="editar" hidden>Editar</button>' : ''}
          ${podeEditar && podeExcluir ? '<button type="button" class="botao-pequeno botao-perigo" id="excluir-selecionada" data-acao-selecionada="excluir" hidden>Excluir</button>' : ''}
          <span class="sub" id="resumo"></span>
          ${podeEditar ? '<button type="button" class="botao-pequeno" id="adicionar">Adicionar linha</button>' : ''}
          ${podeEditar ? '<button type="button" class="botao-pequeno" id="importar">Importar lista</button>' : ''}
          <button type="button" class="botao-pequeno" id="analise-completa">Análise Completa</button>
          <button type="button" class="botao-pequeno" id="imprimir">Imprimir</button>
          <button type="button" class="botao-pequeno" id="exportar">Exportar Excel</button>
          <button type="button" class="botao-pequeno" id="copiar-filtradas"
            title="Copia todas as linhas filtradas no formato do CP, uma por linha">CP filtradas</button>
          <button type="button" class="botao-pequeno" id="nova-sugestao" title="Gera a sugestão de novo preço de venda do dia selecionado e abre o relatório">Nova Sugestão</button>
        </div>
      </div>

      <input type="file" id="arquivo" accept=".xlsx,.xls,.csv,.tsv,.txt" hidden>
      <div id="resumo-dia" aria-label="Resumo do dia"></div>
      <div id="tabela"></div>
      <div id="historico-custos-rodape" style="margin-top:10px;background:#e5e7eb;
           border:1px solid #d1d5db;border-radius:4px;padding:6px 10px;
           display:flex;align-items:stretch;gap:14px;overflow-x:auto">
        <div style="flex:0 0 auto;font-size:10px;font-weight:700;color:#6b7280;
             letter-spacing:.04em;line-height:1.5;padding-top:2px">VALOR<br>CUSTO</div>
        <div id="historico-custos-conteudo" class="sub" style="align-self:center">
          Clique em uma linha da tabela para ver os últimos custos do produto,
          do mais recente para o mais antigo.</div>
      </div>
    </div>
    </div>

    <div id="painel-regras" class="oculto">
      <div class="cartao">
        <div class="cartao-topo">
          <h2>Regras do NOVO PREÇO e da SUGESTÃO DIFERENÇA</h2>
        </div>
        <div class="linha-acoes" style="flex-wrap:wrap;margin-bottom:14px">
          <button type="button" class="botao-pequeno" data-regra="geral">Observações gerais</button>
          ${REGRAS.map((r) => `<button type="button" class="botao-pequeno"
            data-regra="${r.numero}">Regra ${r.numero}</button>`).join('')}
        </div>
        <div id="regra-conteudo"></div>
      </div>
    </div>

    <div id="painel-nfe" class="oculto">
      <div class="cartao">
        <div class="cartao-topo"><h2>Nfe</h2>
          <div id="nfe-acoes" style="display:flex;gap:8px"></div></div>
        <div id="nfe-conteudo" class="sub">Clique em uma linha da tabela "Análise de alteração de preço" para localizar o XML da nota fiscal e gerar o DANFE aqui.</div>
      </div>
    </div>

    <div id="painel-bonificacoes" class="oculto">
      <div class="cartao">
        <div class="cartao-topo">
          <h2 id="bonificacoes-titulo">Análise de bonificações do dia</h2>
          <div class="linha-acoes">
            ${podeEditar ? '<button type="button" class="botao-pequeno" data-acao-selecionada="editar" hidden>Editar</button>' : ''}
            ${podeEditar && podeExcluir ? '<button type="button" class="botao-pequeno botao-perigo" data-acao-selecionada="excluir" hidden>Excluir</button>' : ''}
            <span class="sub" id="bonificacoes-resumo"></span>
            <button type="button" class="botao-pequeno" id="copiar-bonificacoes"
              title="Copia as bonificações exibidas no formato do CP, uma por linha">CP filtradas</button>
          </div>
        </div>
        <div id="tabela-bonificacoes"></div>
      </div>
    </div>

    <div id="painel-erros-entradas" class="oculto">
      <div class="cartao">
        <div class="cartao-topo">
          <h2 id="erros-entradas-titulo">Análise de erros de entradas do dia</h2>
          <div class="linha-acoes">
            ${podeEditar ? '<button type="button" class="botao-pequeno" data-acao-selecionada="editar" hidden>Editar</button>' : ''}
            ${podeEditar && podeExcluir ? '<button type="button" class="botao-pequeno botao-perigo" data-acao-selecionada="excluir" hidden>Excluir</button>' : ''}
            <span class="sub" id="erros-entradas-resumo"></span>
            <button type="button" class="botao-pequeno" id="copiar-erros-entradas"
              title="Copia os erros de entradas exibidos no formato do CP, uma por linha">CP filtradas</button>
          </div>
        </div>
        <div id="tabela-erros-entradas"></div>
      </div>
    </div>

    <div id="painel-categorias" class="oculto">
      <div class="cartao" style="margin-bottom:16px">
        <div class="grade grade-3" style="max-width:1200px">
          <label class="campo"><span>Categoria</span>
            <select id="cat-filtro-categoria"><option value="">Todas</option></select></label>
          <label class="campo"><span>Subcategoria</span>
            <select id="cat-filtro-subcategoria"><option value="">Todas</option></select></label>
          <label class="campo"><span>Família</span>
            <input type="search" id="cat-filtro-familia" list="lista-familias"
                   placeholder="digite ou escolha">
            <datalist id="lista-familias"></datalist></label>
        </div>
        <p class="sub" style="margin:8px 2px 0">Estes filtros valem para a tabela da aba Análise de Preço.</p>
      </div>
      <div class="cartao">
        <div class="cartao-topo"><h2>Categorias</h2></div>
        <div id="categoria-info" class="sub" style="padding:6px 2px">
          Clique em uma linha da tabela Análise de alteração de preço para ver
          a categoria, a subcategoria e a família do produto.
        </div>
      </div>
    </div>

    <div id="painel-vendas" class="oculto">
      <div class="cartao">
        <div class="cartao-topo"><h2>Resumo</h2></div>
        <div id="vendas-info" class="sub" style="padding:6px 2px">
          Clique em uma linha da tabela Análise de alteração de preço para ver
          o estoque atual e as vendas mês a mês do produto.
        </div>
      </div>
    </div>

    <div id="painel-cadastro" class="oculto">
      <div class="cartao">
        <div class="cartao-topo">
          <h2>Cadastro</h2>
          <span class="sub" id="cadastro-resumo"></span>
        </div>
        <div id="cadastro-conteudo" class="sub" style="padding:6px 2px">
          Clique em uma linha da tabela Análise de alteração de preço para ver
          o cadastro do produto por loja.
        </div>
      </div>
    </div>

    <div id="painel-compra-venda" class="oculto">
      <div class="cartao" style="margin-bottom:16px">
        <div class="cartao-topo"><h2>Dados Gerais</h2>
          <div id="dg-acoes" style="display:flex;gap:8px"></div></div>
        <div id="dg-conteudo" class="sub">Clique em uma linha da tabela "Análise de alteração de preço" e depois nesta aba para gerar os dados gerais do produto.</div>
      </div>
    </div>

    <div id="painel-web" class="oculto">
      <div class="cartao">
        <div class="cartao-topo">
          <h2>Web — pesquisa do produto</h2>
          <span class="sub" id="web-resumo"></span>
        </div>
        <div class="grade grade-3" style="max-width:1000px;margin-bottom:12px">
          <label class="campo"><span>EAN</span>
            <input type="search" id="web-ean" placeholder="Ex.: 7896041154016"></label>
          <label class="campo"><span>Descrição</span>
            <input type="search" id="web-descricao" placeholder="Ex.: ERVILHA ODERICH 200G"></label>
          <div style="display:flex;align-items:flex-end;gap:8px">
            <button type="button" class="botao-primario" id="web-pesquisar">Pesquisar na Web</button>
            <button type="button" class="botao-pequeno" id="web-atualizar"
              title="Ignora o cache de 12h e pesquisa de novo">Atualizar</button>
          </div>
        </div>
        <div id="web-conteudo" class="sub" style="padding:6px 2px">
          Clique em uma linha da tabela Análise de alteração de preço e volte
          nesta aba: a pesquisa é feita pelo EAN do cadastro (ou pela
          descrição, quando não há EAN), com imagem, melhor preço, preço
          médio de mercado e informações do produto.
        </div>
      </div>
    </div>

    <div id="painel-calculadora" class="oculto">
      <div class="cartao">
        <div class="cartao-topo">
          <h2>Calculadora</h2>
          <span class="sub" id="calc-resumo"></span>
        </div>
        <p class="sub" style="margin:0 0 14px">Clique em uma linha da tabela Análise de alteração de preço: o <b>Preço de custo</b> vem da coluna <b>Custo Atual</b> e o <b>% Marckup Cadastro</b> vem da coluna <b>Margem Alvo</b> da linha selecionada.</p>
        <div style="display:grid;grid-template-columns:1.15fr .85fr;gap:16px;align-items:start" class="calc-grade">
          <div>
            <p style="font-weight:600;margin:0 0 8px">Custos</p>
            <div class="grade grade-2">
              <label class="campo" style="margin-bottom:4px"><span>Preço de custo</span>
            <span style="display:flex;align-items:center;gap:6px;border:1px solid #cbd5e1;border-radius:10px;padding:0 10px;background:#fff">
              <span class="sub">R$</span>
              <input id="calc-custo" type="number" step="0.01" min="0" value="0" style="border:0;outline:0;width:100%;padding:10px 0;background:transparent">
              
            </span><span class="sub" style="font-weight:400">Quanto você paga pelo produto. (Custo Atual da linha)</span></label>
              <label class="campo" style="margin-bottom:4px"><span>Despesas fixas</span>
            <span style="display:flex;align-items:center;gap:6px;border:1px solid #cbd5e1;border-radius:10px;padding:0 10px;background:#fff">
              <span class="sub">R$</span>
              <input id="calc-despesas" type="number" step="0.01" min="0" value="0" style="border:0;outline:0;width:100%;padding:10px 0;background:transparent">
              
            </span><span class="sub" style="font-weight:400">Opcional. Embalagem, energia e outros custos.</span></label>
            </div>
            <p style="font-weight:600;margin:14px 0 8px">Percentuais</p>
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px">
              <label class="campo" style="margin-bottom:4px"><span>Taxa do meio de pagamento</span>
            <span style="display:flex;align-items:center;gap:6px;border:1px solid #cbd5e1;border-radius:10px;padding:0 10px;background:#fff">
              
              <input id="calc-taxa" type="number" step="0.01" min="0" value="0" style="border:0;outline:0;width:100%;padding:10px 0;background:transparent">
              <span class="sub">%</span>
            </span><span class="sub" style="font-weight:400">Opcional. Sobre o preço de venda.</span></label>
              <label class="campo" style="margin-bottom:4px"><span>% Marckup Cadastro</span>
            <span style="display:flex;align-items:center;gap:6px;border:1px solid #cbd5e1;border-radius:10px;padding:0 10px;background:#fff">
              
              <input id="calc-markup" type="number" step="0.01" min="0" value="0" style="border:0;outline:0;width:100%;padding:10px 0;background:transparent">
              <span class="sub">%</span>
            </span><span class="sub" style="font-weight:400">Lucro sobre o preço de custo. (Margem Alvo da linha)</span></label>
              <label class="campo" style="margin-bottom:4px"><span>Investimento em marketing</span>
            <span style="display:flex;align-items:center;gap:6px;border:1px solid #cbd5e1;border-radius:10px;padding:0 10px;background:#fff">
              
              <input id="calc-marketing" type="number" step="0.01" min="0" value="0" style="border:0;outline:0;width:100%;padding:10px 0;background:transparent">
              <span class="sub">%</span>
            </span><span class="sub" style="font-weight:400">Opcional. Sobre o preço de venda.</span></label>
            </div>
            <div style="display:flex;align-items:center;gap:16px;margin-top:16px">
              <button type="button" id="calc-calcular" style="background:#d90429;color:#fff;border:0;border-radius:999px;padding:10px 12px 10px 20px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:12px">Calcular preço
                <span style="background:#111;border-radius:50%;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center">→</span></button>
              <button type="button" id="calc-limpar" style="background:none;border:0;cursor:pointer;color:#475569">Limpar campos</button>
            </div>
            <p class="sub" id="calc-erro" style="color:#b91c1c;margin-top:10px"></p>
          </div>
          <div style="background:linear-gradient(160deg,#3a0d0d,#120404);color:#fff;border-radius:16px;padding:20px">
            <p style="margin:0;font-size:12px;letter-spacing:.08em;font-weight:700"><span style="color:#ff3b30">●</span> PREÇO SUGERIDO DE VENDA</p>
            <p id="calc-preco" style="font-size:44px;font-weight:800;margin:10px 0 16px">R$ 0,00</p>
            <div style="display:flex;height:8px;border-radius:999px;overflow:hidden;background:rgba(255,255,255,.15);margin-bottom:14px">
              <div id="calc-bar-custo" style="background:#fff;width:0%"></div>
              <div id="calc-bar-despesas" style="background:#a855f7;width:0%"></div>
              <div id="calc-bar-taxa" style="background:#f97316;width:0%"></div>
              <div id="calc-bar-marketing" style="background:#3b82f6;width:0%"></div>
              <div id="calc-bar-lucro" style="background:#22c55e;width:0%"></div>
            </div>
            <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.08)"><span><span style="color:#fff">●</span> Custo do produto</span><strong id="calc-val-custo">R$ 0,00</strong></div>
            <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.08)"><span><span style="color:#a855f7">●</span> Despesas fixas</span><strong id="calc-val-despesas">R$ 0,00</strong></div>
            <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.08)"><span><span style="color:#f97316">●</span> Taxa do meio de pagamento <span id="calc-rot-taxa">(0,00%)</span></span><strong id="calc-val-taxa">R$ 0,00</strong></div>
            <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.08)"><span><span style="color:#3b82f6">●</span> Investimento em marketing <span id="calc-rot-marketing">(0,00%)</span></span><strong id="calc-val-marketing">R$ 0,00</strong></div>
            <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.08)"><span><span style="color:#22c55e">●</span> Lucro <span id="calc-rot-markup">(0,00%)</span></span><strong id="calc-val-lucro">R$ 0,00</strong></div>
            <p style="color:rgba(255,255,255,.65);font-size:12px;margin:14px 0 0">Sugestão pelo % Marckup Cadastro sobre o custo, sem tributos.</p>
          </div>
        </div>
        <style>@media (max-width:760px){.calc-grade{grid-template-columns:1fr !important}}</style>
      </div>
    </div>

    <div id="painel-historico" class="oculto">
      <div class="cartao">
        <div class="cartao-topo">
          <h2>Histórico de custos</h2>
          <span class="sub" id="historico-resumo"></span>
        </div>
        <div id="historico-conteudo" class="sub" style="padding:6px 2px">
          Clique em uma linha da tabela Análise de alteração de preço para ver
          o histórico de custo do produto.
        </div>
      </div>
    </div>`;

  const alvo = raiz.querySelector('#tabela');
  const resumo = raiz.querySelector('#resumo');
  const alvoBonificacoes = raiz.querySelector('#tabela-bonificacoes');
  const tituloBonificacoes = raiz.querySelector('#bonificacoes-titulo');
  const resumoBonificacoes = raiz.querySelector('#bonificacoes-resumo');
  const alvoErrosEntradas = raiz.querySelector('#tabela-erros-entradas');
  const tituloErrosEntradas = raiz.querySelector('#erros-entradas-titulo');
  const resumoErrosEntradas = raiz.querySelector('#erros-entradas-resumo');
  function atualizarBotoesSelecionada() {
    const mostrar = !!linhaClicadaId && linhas.some((x) => x.id === linhaClicadaId);
    for (const b of raiz.querySelectorAll('[data-acao-selecionada]')) {
      b.hidden = !mostrar;
    }
  }
  for (const b of raiz.querySelectorAll('[data-acao-selecionada="editar"]')) {
    b.addEventListener('click', () => {
      const l = linhas.find((x) => x.id === linhaClicadaId);
      if (l) abrirFormulario(l);
    });
  }
  for (const b of raiz.querySelectorAll('[data-acao-selecionada="excluir"]')) {
    b.addEventListener('click', async () => {
      if (!linhaClicadaId || !window.confirm('Excluir esta linha?')) return;
      try {
        await excluir('preco_analises', linhaClicadaId);
        linhaClicadaId = null;
        atualizarBotoesSelecionada();
        ui.toast('Linha excluída.');
        await carregar();
      } catch (erro) { ui.toast(erro.message, 'erro'); }
    });
  }
  const campoSku = raiz.querySelector('#filtro-sku');
  const campoDescricao = raiz.querySelector('#filtro-descricao');
  const campoFornecedor = raiz.querySelector('#filtro-fornecedor');
  const listaFornecedores = raiz.querySelector('#lista-fornecedores');
  const selLoja = raiz.querySelector('#filtro-loja');
  const selPeriodo = raiz.querySelector('#filtro-periodo');
  const campoData = raiz.querySelector('#filtro-data');
  const selVariacao = raiz.querySelector('#filtro-variacao');
  const selCategoria = raiz.querySelector('#filtro-categoria');
  const selSubcategoria = raiz.querySelector('#filtro-subcategoria');
  const selFamilia = raiz.querySelector('#filtro-familia');
  const selXml = raiz.querySelector('#filtro-xml');
  const selDiagnostico = raiz.querySelector('#filtro-diagnostico');
  const selRegra = raiz.querySelector('#filtro-regra');
  const campoCfop = raiz.querySelector('#filtro-cfop');
  const resumoDia = raiz.querySelector('#resumo-dia');
  const catSelCategoria = raiz.querySelector('#cat-filtro-categoria');
  const catSelSubcategoria = raiz.querySelector('#cat-filtro-subcategoria');
  const catCampoFamilia = raiz.querySelector('#cat-filtro-familia');
  const listaFamilias = raiz.querySelector('#lista-familias');
  const selOrdenar = raiz.querySelector('#ordenar');
  const btnRetirarPrecoNovoZero = raiz.querySelector('#retirar-preco-novo-zero');

  // ---------------------------------------------------------- abas principais
  const painelAnalise = raiz.querySelector('#painel-analise');
  const painelRegras = raiz.querySelector('#painel-regras');
  const painelNfe = raiz.querySelector('#painel-nfe');
  const painelBonificacoes = raiz.querySelector('#painel-bonificacoes');
  const painelErrosEntradas = raiz.querySelector('#painel-erros-entradas');
  const painelCategorias = raiz.querySelector('#painel-categorias');
  const painelVendas = raiz.querySelector('#painel-vendas');
  const painelHistorico = raiz.querySelector('#painel-historico');
  const painelCadastro = raiz.querySelector('#painel-cadastro');
  const painelCompraVenda = raiz.querySelector('#painel-compra-venda');
  const painelWeb = raiz.querySelector('#painel-web');
  const painelCalculadora = raiz.querySelector('#painel-calculadora');
  const regraConteudo = raiz.querySelector('#regra-conteudo');

  function mostrarRegra(chave) {
    for (const b of raiz.querySelectorAll('[data-regra]')) {
      const ativa = b.dataset.regra === chave;
      b.classList.toggle('botao-primario', ativa);
      b.classList.toggle('botao-pequeno', !ativa);
    }
    if (chave === 'geral') {
      regraConteudo.innerHTML = `<h3>Observações gerais</h3>${REGRAS_OBSERVACOES}`;
      return;
    }
    const regra = REGRAS.find((r) => r.numero === chave);
    regraConteudo.innerHTML = regra ? `<h3>${ui.esc(regra.titulo)}</h3>${regra.corpo}` : '';
  }

  for (const b of raiz.querySelectorAll('[data-regra]')) {
    b.addEventListener('click', () => mostrarRegra(b.dataset.regra));
  }
  mostrarRegra('geral');

  function ativarAba(aba) {
    for (const b of raiz.querySelectorAll('[data-aba-principal]')) {
      const ativa = b.dataset.abaPrincipal === aba;
      b.classList.toggle('ativa', ativa);
      b.setAttribute('aria-selected', String(ativa));
    }
    painelAnalise.classList.toggle('oculto', aba !== 'analise');
    painelRegras.classList.toggle('oculto', aba !== 'regras');
    painelNfe.classList.toggle('oculto', aba !== 'nfe');
    painelBonificacoes.classList.toggle('oculto', aba !== 'bonificacoes');
    painelErrosEntradas.classList.toggle('oculto', aba !== 'erros-entradas');
    painelCategorias.classList.toggle('oculto', aba !== 'categorias');
    painelVendas.classList.toggle('oculto', aba !== 'vendas');
    painelHistorico.classList.toggle('oculto', aba !== 'historico');
    painelCadastro.classList.toggle('oculto', aba !== 'cadastro');
    painelCompraVenda.classList.toggle('oculto', aba !== 'compra-venda');
    painelWeb.classList.toggle('oculto', aba !== 'web');
    painelCalculadora.classList.toggle('oculto', aba !== 'calculadora');
    if (aba === 'compra-venda') gerarDadosGeraisSePendente();
    if (aba === 'nfe') aplicarZoomNfe(raiz.querySelector('#nfe-frame'));
    if (aba === 'bonificacoes') desenharBonificacoes();
    if (aba === 'erros-entradas') desenharErrosEntradas();
    if (aba === 'web') carregarWebSePendente();
    // A seta só faz sentido na aba Análise de Preço (onde ficam os filtros).
    btnAlternarFiltros.style.display = aba === 'analise' ? '' : 'none';
  }

  for (const b of raiz.querySelectorAll('[data-aba-principal]')) {
    b.addEventListener('click', () => ativarAba(b.dataset.abaPrincipal));
  }

  const cartaoFiltros = raiz.querySelector('#cartao-filtros');
  const btnAlternarFiltros = raiz.querySelector('#alternar-filtros');
  btnAlternarFiltros.addEventListener('click', () => {
    const oculto = cartaoFiltros.classList.toggle('oculto');
    btnAlternarFiltros.textContent = oculto ? '▼' : '▲';
    btnAlternarFiltros.title = oculto ? 'Mostrar filtros' : 'Ocultar filtros';
  });


  // ------------------------------------------- aba Web
  // Pesquisa do produto clicado em fontes públicas sem chave:
  // imagem/informações no Open Food Facts (e irmãos Beauty/Products/
  // Pet Food Facts) pelo EAN; preços nas ofertas do Mercado Livre
  // (API pública de busca) e nos preços observados do Open Prices.
  // Cosmos/Google Shopping/Buscapé/Zoom entram como links (exigem
  // chave ou não têm API pública). A pesquisa pesada só roda ao abrir
  // a aba Web (ou no botão Pesquisar): clicar na linha só guarda o
  // produto, sem travar a tabela. Resultado em cache local por 12h.
  const webConteudo = raiz.querySelector('#web-conteudo');
  const webResumo = raiz.querySelector('#web-resumo');
  const webCampoEan = raiz.querySelector('#web-ean');
  const webCampoDescricao = raiz.querySelector('#web-descricao');
  let webProduto = null;   // {sku, produtoId, descricao, custoAtual, precoOnline, novoPreco}
  let webPendente = false; // linha clicada ainda não pesquisada
  let webPedido = 0;

  function mostrarWebProduto(tr) {
    webProduto = {
      sku: tr.dataset.sku || '',
      produtoId: tr.dataset.produto || '',
      descricao: tr.dataset.descricao || '',
      custoAtual: tr.dataset.custoAtual === '' ? null : Number(tr.dataset.custoAtual),
      precoOnline: tr.dataset.precoOnline === '' ? null : Number(tr.dataset.precoOnline),
      novoPreco: tr.dataset.novoPreco === '' ? null : Number(tr.dataset.novoPreco),
    };
    webPendente = true;
    webResumo.textContent = `${webProduto.sku} — ${webProduto.descricao}`;
    webCampoDescricao.value = webProduto.descricao;
    webCampoEan.value = '';
    if (!painelWeb.classList.contains('oculto')) carregarWebSePendente();
  }

  function carregarWebSePendente() {
    if (!webPendente || !webProduto) return;
    webPendente = false;
    pesquisarWeb({ ean: '', descricao: webProduto.descricao, doCadastro: true });
  }

  raiz.querySelector('#web-pesquisar').addEventListener('click', () => {
    webPendente = false;
    pesquisarWeb({
      ean: webCampoEan.value.replace(/\D/g, ''),
      descricao: webCampoDescricao.value.trim(),
      doCadastro: false,
    });
  });
  raiz.querySelector('#web-atualizar').addEventListener('click', () => {
    webPendente = false;
    pesquisarWeb({
      ean: webCampoEan.value.replace(/\D/g, ''),
      descricao: webCampoDescricao.value.trim(),
      doCadastro: !webCampoEan.value.trim(),
      forcar: true,
    });
  });
  for (const campo of [webCampoEan, webCampoDescricao]) {
    campo.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') raiz.querySelector('#web-pesquisar').click();
    });
  }

  async function webFetchJson(url, ms = 12000) {
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), ms);
    try {
      const resp = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: controle.signal,
      });
      let dados = null;
      try { dados = await resp.json(); } catch { /* corpo não-JSON */ }
      return { ok: resp.ok, status: resp.status, dados };
    } finally {
      clearTimeout(relogio);
    }
  }

  const webUrlSegura = (u) => {
    const s = String(u || '').replace(/^http:/i, 'https:');
    return /^https:\/\//i.test(s) ? s : '';
  };

  const WEB_BASES = [
    { nome: 'Open Food Facts', host: 'world.openfoodfacts.org', pagina: 'https://br.openfoodfacts.org/produto/' },
    { nome: 'Open Beauty Facts', host: 'world.openbeautyfacts.org', pagina: 'https://world.openbeautyfacts.org/product/' },
    { nome: 'Open Products Facts', host: 'world.openproductsfacts.org', pagina: 'https://world.openproductsfacts.org/product/' },
    { nome: 'Open Pet Food Facts', host: 'world.openpetfoodfacts.org', pagina: 'https://world.openpetfoodfacts.org/product/' },
  ];
  const WEB_CAMPOS = 'code,product_name,product_name_pt,generic_name,brands,quantity,'
    + 'image_front_url,image_url,categories,labels,ingredients_text_pt,ingredients_text,'
    + 'allergens,nutriscore_grade,nova_group,ecoscore_grade,countries,'
    + 'manufacturing_places,emb_codes,packaging,serving_size,nutriments,'
    + 'completeness,last_modified_t,link';

  async function webBuscarNasBases(ean) {
    for (const base of WEB_BASES) {
      try {
        const { dados } = await webFetchJson(
          `https://${base.host}/api/v2/product/${encodeURIComponent(ean)}.json?fields=${WEB_CAMPOS}`,
          9000);
        if (dados && Number(dados.status) === 1 && dados.product) {
          return { base, produto: dados.product };
        }
      } catch { /* base fora do ar: tenta a próxima */ }
    }
    return null;
  }

  async function webBuscarCandidatos(descricao) {
    try {
      const { dados } = await webFetchJson(
        'https://world.openfoodfacts.org/cgi/search.pl?search_simple=1&action=process&json=1'
        + `&page_size=8&fields=code,product_name,brands,quantity,image_front_small_url`
        + `&search_terms=${encodeURIComponent(descricao)}`, 12000);
      return (dados?.products || []).filter((p) => p.code);
    } catch {
      return [];
    }
  }

  async function webPrecosMercadoLivre(termo) {
    const { ok, status, dados } = await webFetchJson(
      `https://api.mercadolibre.com/sites/MLB/search?limit=30&q=${encodeURIComponent(termo)}`,
      12000);
    if (!ok) throw new Error(`Mercado Livre respondeu ${status}`);
    const vistos = new Set();
    const ofertas = [];
    for (const r of dados?.results || []) {
      const preco = Number(r.price) || 0;
      if (preco <= 0 || (r.currency_id && r.currency_id !== 'BRL')) continue;
      const chave = `${(r.title || '').toLowerCase()}|${preco}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      ofertas.push({
        titulo: r.title || '',
        preco,
        precoOriginal: Number(r.original_price) || null,
        link: webUrlSegura(r.permalink),
        imagem: webUrlSegura(r.thumbnail),
        vendedor: r.seller?.nickname || '',
        freteGratis: !!r.shipping?.free_shipping,
        vendidos: Number(r.sold_quantity) || 0,
        condicao: r.condition === 'used' ? 'usado' : 'novo',
      });
    }
    ofertas.sort((a, b) => a.preco - b.preco);
    return ofertas;
  }

  async function webPrecosOpenPrices(ean) {
    const { ok, status, dados } = await webFetchJson(
      `https://prices.openfoodfacts.org/api/v1/prices?size=50&product_code=${encodeURIComponent(ean)}`,
      12000);
    if (!ok) throw new Error(`Open Prices respondeu ${status}`);
    return (dados?.items || [])
      .filter((p) => Number(p.price) > 0 && (!p.currency || p.currency === 'BRL'))
      .map((p) => ({
        preco: Number(p.price),
        data: p.date || '',
        local: p.location?.osm_name || p.location?.osm_display_name || '',
        cidade: p.location?.osm_address_city || '',
      }))
      .sort((a, b) => a.preco - b.preco);
  }

  // Melhor/médio/mediana de uma lista de preços; o médio ignora
  // extremos (kit/caixa fechada e anúncio errado) fora de
  // 0,4×–2,5× a mediana, para não distorcer o preço de mercado.
  function webEstatisticas(precos) {
    const lista = [...precos].filter((p) => p > 0).sort((a, b) => a - b);
    if (!lista.length) return null;
    const meio = Math.floor(lista.length / 2);
    const mediana = lista.length % 2
      ? lista[meio] : (lista[meio - 1] + lista[meio]) / 2;
    const centrais = lista.filter((p) => p >= mediana * 0.4 && p <= mediana * 2.5);
    const base = centrais.length ? centrais : lista;
    return {
      quantidade: lista.length,
      melhor: lista[0],
      maior: lista[lista.length - 1],
      mediana,
      medio: base.reduce((s, p) => s + p, 0) / base.length,
      medioQuantidade: base.length,
    };
  }

  function webCacheLer(chave) {
    try {
      const tudo = JSON.parse(localStorage.getItem('web-cache-v1') || '{}');
      const item = tudo[chave];
      if (item && Date.now() - item.t < 12 * 3600 * 1000) return item.dados;
    } catch { /* cache ilegível: pesquisa de novo */ }
    return null;
  }

  function webCacheGravar(chave, dados) {
    try {
      const tudo = JSON.parse(localStorage.getItem('web-cache-v1') || '{}');
      tudo[chave] = { t: Date.now(), dados };
      const chaves = Object.keys(tudo);
      if (chaves.length > 60) {
        chaves.sort((a, b) => tudo[a].t - tudo[b].t)
          .slice(0, chaves.length - 60).forEach((c) => delete tudo[c]);
      }
      localStorage.setItem('web-cache-v1', JSON.stringify(tudo));
    } catch { /* sem espaço/permissão: segue sem cache */ }
  }

  async function pesquisarWeb({ ean, descricao, doCadastro, forcar = false }) {
    const pedido = ++webPedido;
    const titulo = webProduto && doCadastro
      ? `${webProduto.sku} — ${webProduto.descricao}`
      : (descricao || ean || '');
    if (!ean && !descricao && !doCadastro) {
      webConteudo.innerHTML = 'Informe o EAN ou a descrição para pesquisar.';
      return;
    }
    webConteudo.classList.add('sub');
    webConteudo.innerHTML = `Pesquisando na Web: <b>${ui.esc(titulo)}</b>…`;

    try {
      // Cadastro do produto clicado: EAN principal + secundários,
      // marca, NCM/CEST e imagem própria, quando existirem.
      let cadastro = null;
      let eans = ean ? [ean] : [];
      if (doCadastro && webProduto) {
        let q = sb.from('produtos').select(
          'id, sku, descricao, ean, unidade, marca_fabricante, ncm_codigo, '
          + 'cest_codigo, quantidade_por_embalagem, tabela_nutricional');
        q = webProduto.produtoId
          ? q.eq('id', webProduto.produtoId) : q.eq('sku', webProduto.sku);
        const { data: produto } = await q.maybeSingle();
        cadastro = produto || null;
        if (cadastro?.id) {
          const [{ data: secundarios }, { data: imagens }] = await Promise.all([
            sb.from('produto_eans').select('ean, principal')
              .eq('produto_id', cadastro.id)
              .order('principal', { ascending: false }).order('ean'),
            sb.from('produto_imagens').select('url').eq('produto_id', cadastro.id).limit(4),
          ]);
          cadastro.imagens = (imagens || []).map((i) => webUrlSegura(i.url)).filter(Boolean);
          const lista = [];
          const principal = String(cadastro.ean || '').replace(/\D/g, '');
          if (principal) lista.push(principal);
          for (const s of secundarios || []) {
            const digitos = String(s.ean || '').replace(/\D/g, '');
            if (digitos && !lista.includes(digitos)) lista.push(digitos);
          }
          eans = lista;
        } else if (cadastro?.ean) {
          eans = [String(cadastro.ean).replace(/\D/g, '')].filter(Boolean);
        }
      }
      const eanPrincipal = eans[0] || '';
      if (eanPrincipal && !webCampoEan.value) webCampoEan.value = eanPrincipal;
      const termoPreco = eanPrincipal || descricao;
      const chaveCache = eanPrincipal || `desc:${descricao.toLowerCase()}`;

      let resultado = forcar ? null : webCacheLer(chaveCache);
      const doCache = !!resultado;
      if (!resultado) {
        const [achado, ofertas, observados] = await Promise.all([
          eanPrincipal ? webBuscarNasBases(eanPrincipal) : Promise.resolve(null),
          webPrecosMercadoLivre(termoPreco)
            .then((o) => ({ ofertas: o, erro: '' }))
            .catch((e) => ({ ofertas: [], erro: e.message || String(e) })),
          eanPrincipal
            ? webPrecosOpenPrices(eanPrincipal)
              .then((o) => ({ observados: o, erro: '' }))
              .catch((e) => ({ observados: [], erro: e.message || String(e) }))
            : Promise.resolve({ observados: [], erro: '' }),
        ]);
        let candidatos = [];
        if (!achado && descricao) candidatos = await webBuscarCandidatos(descricao);
        resultado = {
          achado, candidatos,
          ofertas: ofertas.ofertas, erroOfertas: ofertas.erro,
          observados: observados.observados, erroObservados: observados.erro,
          consultadoEm: new Date().toISOString(),
        };
        webCacheGravar(chaveCache, resultado);
      }
      if (pedido !== webPedido) return;
      desenharWeb({ cadastro, eans, eanPrincipal, descricao, resultado, doCache });
    } catch (erro) {
      if (pedido !== webPedido) return;
      webConteudo.innerHTML =
        `<span style="color:#b3261e">Pesquisa Web: ${ui.esc(erro.message || erro)}</span>`;
    }
  }

  function desenharWeb({ cadastro, eans, eanPrincipal, descricao, resultado, doCache }) {
    const { achado, candidatos, ofertas, observados } = resultado;
    const produtoWeb = achado?.produto || null;
    const nomeWeb = produtoWeb?.product_name_pt || produtoWeb?.product_name
      || cadastro?.descricao || descricao || '';
    const statsOfertas = webEstatisticas(ofertas.map((o) => o.preco));
    const statsObservados = webEstatisticas(observados.map((o) => o.preco));
    const melhorGeral = [statsOfertas?.melhor, statsObservados?.melhor]
      .filter((v) => v > 0).sort((a, b) => a - b)[0] || null;
    const medioMercado = statsOfertas?.medio || statsObservados?.medio || null;

    const imagens = [];
    const imgWeb = webUrlSegura(produtoWeb?.image_front_url || produtoWeb?.image_url);
    if (imgWeb) imagens.push({ url: imgWeb, fonte: achado.base.nome });
    for (const url of cadastro?.imagens || []) {
      if (!imagens.some((i) => i.url === url)) imagens.push({ url, fonte: 'Cadastro' });
    }
    const imgOferta = ofertas.find((o) => o.imagem)?.imagem;
    if (!imagens.length && imgOferta) {
      imagens.push({ url: imgOferta, fonte: 'Mercado Livre' });
    }

    const card = (rotulo, valor, fundo = '#f1f5f9') => `
      <div style="flex:1;min-width:150px;background:${fundo};border-radius:6px;
                  padding:10px 12px">
        <div class="sub" style="font-size:11px;font-weight:700;letter-spacing:.03em">${rotulo}</div>
        <div style="font-size:19px;font-weight:800;color:#111827">${valor}</div>
      </div>`;
    const nosso = webProduto || {};
    const difOnline = nosso.precoOnline > 0 && medioMercado
      ? ((nosso.precoOnline - medioMercado) / medioMercado) * 100 : null;
    const margemMedio = nosso.custoAtual > 0 && medioMercado
      ? ((medioMercado - nosso.custoAtual) / medioMercado) * 100 : null;

    const info = (rotulo, valor) => (valor
      ? `<div><div class="sub">${rotulo}</div><b>${ui.esc(valor)}</b></div>` : '');
    const nutr = produtoWeb?.nutriments || {};
    const nutriLinhas = [
      ['Energia (kcal/100g)', nutr['energy-kcal_100g']],
      ['Proteínas (g/100g)', nutr.proteins_100g],
      ['Carboidratos (g/100g)', nutr.carbohydrates_100g],
      ['Açúcares (g/100g)', nutr.sugars_100g],
      ['Gorduras (g/100g)', nutr.fat_100g],
      ['Gorduras saturadas (g/100g)', nutr['saturated-fat_100g']],
      ['Fibras (g/100g)', nutr.fiber_100g],
      ['Sal (g/100g)', nutr.salt_100g],
    ].filter(([, v]) => v !== undefined && v !== null && v !== '');

    const termoLink = eanPrincipal || descricao;
    const q = encodeURIComponent(termoLink);
    const links = [
      eanPrincipal && achado
        ? [`${achado.base.nome}`, `${achado.base.pagina}${encodeURIComponent(eanPrincipal)}`] : null,
      eanPrincipal
        ? ['Cosmos (NCM/CEST)', `https://cosmos.bluesoft.com.br/produtos/${encodeURIComponent(eanPrincipal)}`] : null,
      ['Google Shopping', `https://www.google.com/search?tbm=shop&q=${q}`],
      ['Google Imagens', `https://www.google.com/search?tbm=isch&q=${q}`],
      ['Mercado Livre', `https://lista.mercadolivre.com.br/${encodeURIComponent(termoLink.replace(/\s+/g, '-'))}`],
      ['Buscapé', `https://www.buscape.com.br/search?q=${q}`],
      ['Zoom', `https://www.zoom.com.br/search?q=${q}`],
    ].filter(Boolean);

    webConteudo.classList.remove('sub');
    webConteudo.innerHTML = `
      <div style="display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start">
        <div style="flex:0 0 240px;text-align:center">
          ${imagens.length
            ? `<img id="web-imagem" src="${ui.esc(imagens[0].url)}" alt="${ui.esc(nomeWeb)}"
                 style="max-width:240px;max-height:240px;object-fit:contain;
                        border:1px solid #e5e7eb;border-radius:8px;background:#fff"
                 onerror="this.style.display='none'">
               <div class="sub" id="web-imagem-fonte">Imagem: ${ui.esc(imagens[0].fonte)}</div>
               ${imagens.length > 1 ? `<div style="display:flex;gap:6px;justify-content:center;margin-top:6px">
                 ${imagens.map((i) => `<img src="${ui.esc(i.url)}" data-web-thumb="${ui.esc(i.url)}"
                    data-web-fonte="${ui.esc(i.fonte)}" title="${ui.esc(i.fonte)}"
                    style="width:48px;height:48px;object-fit:contain;cursor:pointer;
                           border:1px solid #e5e7eb;border-radius:6px;background:#fff"
                    onerror="this.style.display='none'">`).join('')}</div>` : ''}`
            : `<div class="sub" style="border:1px dashed #d1d5db;border-radius:8px;
                    padding:36px 10px">Sem imagem nas fontes consultadas</div>`}
        </div>
        <div style="flex:1;min-width:300px">
          <div style="font-size:18px;font-weight:800;color:#111827">
            ${nosso.sku ? `${ui.esc(nosso.sku)} — ` : ''}${ui.esc(nomeWeb || 'Produto')}</div>
          <div class="sub" style="margin:4px 0 10px">
            ${cadastro?.descricao && cadastro.descricao !== nomeWeb
              ? `Cadastro: ${ui.esc(cadastro.descricao)} · ` : ''}
            ${eanPrincipal ? `EAN ${ui.esc(eanPrincipal)}` : 'Sem EAN no cadastro — pesquisa pela descrição'}
            ${eans.length > 1 ? ` · outros EANs: ${eans.slice(1).map((e) =>
              `<button type="button" class="botao-pequeno" data-web-ean="${ui.esc(e)}">${ui.esc(e)}</button>`).join(' ')}` : ''}
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px">
            ${nosso.custoAtual > 0 ? card('NOSSO CUSTO ATUAL', moeda(nosso.custoAtual)) : ''}
            ${nosso.precoOnline > 0 ? card('NOSSO PREÇO ON-LINE', moeda(nosso.precoOnline)) : ''}
            ${nosso.novoPreco > 0 ? card('NOVO PREÇO SUGERIDO', moeda(nosso.novoPreco), '#fef3c7') : ''}
            ${melhorGeral ? card('MELHOR PREÇO NA WEB', moeda(melhorGeral), '#dcfce7') : ''}
            ${medioMercado ? card('PREÇO MÉDIO DE MERCADO', moeda(medioMercado), '#dbeafe') : ''}
            ${statsOfertas ? card('MEDIANA (MERCADO LIVRE)', moeda(statsOfertas.mediana)) : ''}
          </div>
          ${difOnline !== null || margemMedio !== null ? `<p class="sub" style="margin:0 0 10px">
            ${difOnline !== null ? `Nosso preço on-line está <b>${Math.abs(difOnline).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% ${difOnline >= 0 ? 'acima' : 'abaixo'}</b> do preço médio de mercado.` : ''}
            ${margemMedio !== null ? ` Vendendo pelo preço médio, a margem sobre o custo atual seria <b>${margemMedio.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</b>.` : ''}
          </p>` : ''}
          <div style="display:flex;flex-wrap:wrap;gap:18px">
            ${info('Marca (Web)', produtoWeb?.brands)}
            ${info('Marca (cadastro)', cadastro?.marca_fabricante)}
            ${info('Quantidade', produtoWeb?.quantity)}
            ${info('Unidade (cadastro)', cadastro?.unidade)}
            ${info('Qtd. por embalagem', cadastro?.quantidade_por_embalagem)}
            ${info('Categorias', produtoWeb?.categories)}
            ${info('NCM (cadastro)', cadastro?.ncm_codigo)}
            ${info('CEST (cadastro)', cadastro?.cest_codigo)}
            ${info('Nutri-Score', produtoWeb?.nutriscore_grade
              ? String(produtoWeb.nutriscore_grade).toUpperCase() : '')}
            ${info('NOVA', produtoWeb?.nova_group)}
            ${info('Eco-Score', produtoWeb?.ecoscore_grade
              ? String(produtoWeb.ecoscore_grade).toUpperCase() : '')}
            ${info('Embalagem', produtoWeb?.packaging)}
            ${info('Países de venda', produtoWeb?.countries)}
            ${info('Fabricação', produtoWeb?.manufacturing_places)}
            ${info('Cód. embalador', produtoWeb?.emb_codes)}
          </div>
          ${produtoWeb?.ingredients_text_pt || produtoWeb?.ingredients_text
            ? `<p style="margin:12px 0 0"><span class="sub">Ingredientes:</span>
               ${ui.esc(produtoWeb.ingredients_text_pt || produtoWeb.ingredients_text)}</p>` : ''}
          ${produtoWeb?.allergens
            ? `<p style="margin:6px 0 0"><span class="sub">Alérgenos:</span>
               ${ui.esc(String(produtoWeb.allergens).replace(/en:/g, ''))}</p>` : ''}
          ${nutriLinhas.length ? `<div class="tabela-rolagem" style="margin-top:12px">
            <table class="tabela"><thead><tr><th>Informação nutricional</th>
            <th class="num">Por 100g</th></tr></thead><tbody>
            ${nutriLinhas.map(([rotulo, v]) => `<tr><td>${ui.esc(rotulo)}</td>
              <td class="num">${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}</td></tr>`).join('')}
            </tbody></table></div>` : ''}
          ${!produtoWeb ? `<p class="sub" style="margin:12px 0 0">
            ${eanPrincipal
              ? 'EAN não encontrado no Open Food Facts / Beauty / Products / Pet Food Facts.'
              : 'Sem EAN, a imagem e as informações vêm dos candidatos abaixo, quando houver.'}
            Veja também nos links ao final.</p>` : ''}
        </div>
      </div>

      ${candidatos.length ? `<h3 style="margin:20px 0 8px">Produtos parecidos no Open Food Facts</h3>
        <div style="display:flex;gap:12px;flex-wrap:wrap">
          ${candidatos.map((c) => `<button type="button" data-web-ean="${ui.esc(c.code)}"
              style="width:170px;text-align:left;background:#fff;border:1px solid #e5e7eb;
                     border-radius:8px;padding:10px;cursor:pointer">
            ${webUrlSegura(c.image_front_small_url)
              ? `<img src="${ui.esc(webUrlSegura(c.image_front_small_url))}" alt=""
                   style="width:100%;height:90px;object-fit:contain" onerror="this.style.display='none'">` : ''}
            <div style="font-weight:700;font-size:13px;color:#111827">${ui.esc(c.product_name || c.code)}</div>
            <div class="sub">${ui.esc([c.brands, c.quantity].filter(Boolean).join(' · '))}<br>EAN ${ui.esc(c.code)}</div>
          </button>`).join('')}
        </div>` : ''}

      <h3 style="margin:20px 0 8px">Preços na Web</h3>
      ${statsOfertas ? `<p class="sub" style="margin:0 0 8px">
        Mercado Livre: <b>${statsOfertas.quantidade} oferta(s)</b> · melhor
        <b>${moeda(statsOfertas.melhor)}</b> · médio <b>${moeda(statsOfertas.medio)}</b>
        (${statsOfertas.medioQuantidade} oferta(s), sem extremos) · mediana
        ${moeda(statsOfertas.mediana)} · maior ${moeda(statsOfertas.maior)}.
        Confira embalagem/quantidade e frete em cada anúncio.</p>
        <div class="tabela-rolagem"><table class="tabela">
          <thead><tr><th class="num">Preço</th><th>Anúncio</th><th>Vendedor</th>
          <th>Frete</th><th class="num">Vendidos</th></tr></thead>
          <tbody>${ofertas.slice(0, 10).map((o) => `<tr>
            <td class="num forte">${moeda(o.preco)}${o.precoOriginal > o.preco
              ? `<br><span class="sub" style="text-decoration:line-through">${moeda(o.precoOriginal)}</span>` : ''}</td>
            <td>${o.link ? `<a href="${ui.esc(o.link)}" target="_blank" rel="noopener">${ui.esc(o.titulo)}</a>`
              : ui.esc(o.titulo)}${o.condicao === 'usado' ? ' <span class="sub">(usado)</span>' : ''}</td>
            <td>${ui.esc(o.vendedor || '—')}</td>
            <td>${o.freteGratis ? 'Grátis' : '—'}</td>
            <td class="num">${o.vendidos || '—'}</td></tr>`).join('')}
          </tbody></table></div>`
        : `<p class="sub" style="margin:0 0 8px">Nenhuma oferta do Mercado Livre
           para “${ui.esc(termoLink)}”.${resultado.erroOfertas
             ? ` (${ui.esc(resultado.erroOfertas)})` : ''}</p>`}
      ${statsObservados ? `<p class="sub" style="margin:12px 0 8px">
        Open Prices (preços observados em lojas): <b>${statsObservados.quantidade} registro(s)</b>
        · melhor <b>${moeda(statsObservados.melhor)}</b> · médio
        <b>${moeda(statsObservados.medio)}</b> · mediana ${moeda(statsObservados.mediana)}.</p>
        <div class="tabela-rolagem"><table class="tabela">
          <thead><tr><th class="num">Preço</th><th>Data</th><th>Local</th></tr></thead>
          <tbody>${observados.slice(0, 10).map((o) => `<tr>
            <td class="num forte">${moeda(o.preco)}</td>
            <td>${o.data ? dataBR(o.data) : '—'}</td>
            <td>${ui.esc([o.local, o.cidade].filter(Boolean).join(' · ') || '—')}</td></tr>`).join('')}
          </tbody></table></div>` : ''}
      ${!statsOfertas && !statsObservados ? `<p class="sub">
        Sem preço nas fontes automáticas — use os links abaixo para comparar
        no Google Shopping, Buscapé e Zoom.</p>` : ''}

      <h3 style="margin:20px 0 8px">Pesquisar também em</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${links.map(([rotulo, url]) => `<a class="botao-pequeno" style="text-decoration:none"
          href="${ui.esc(url)}" target="_blank" rel="noopener">${ui.esc(rotulo)}</a>`).join('')}
      </div>
      <p class="sub" style="margin-top:14px">Fontes públicas sem chave: Open Food
        Facts e irmãos (imagem/informações), Mercado Livre e Open Prices
        (preços). Consultado em ${new Date(resultado.consultadoEm).toLocaleString('pt-BR')}${doCache ? ' (cache de até 12h — botão Atualizar refaz)' : ''}.
        Preço de mercado é referência de anúncio/loja: confirme embalagem,
        quantidade e frete antes de precificar.</p>`;

    for (const b of webConteudo.querySelectorAll('[data-web-ean]')) {
      b.addEventListener('click', () => {
        webCampoEan.value = b.dataset.webEan;
        pesquisarWeb({ ean: b.dataset.webEan, descricao, doCadastro: false });
      });
    }
    for (const img of webConteudo.querySelectorAll('[data-web-thumb]')) {
      img.addEventListener('click', () => {
        const principal = webConteudo.querySelector('#web-imagem');
        const fonte = webConteudo.querySelector('#web-imagem-fonte');
        if (principal) { principal.src = img.dataset.webThumb; principal.style.display = ''; }
        if (fonte) fonte.textContent = `Imagem: ${img.dataset.webFonte}`;
      });
    }
  }

  // ------------------------------------------- aba Histórico de Custos
  const historicoConteudo = raiz.querySelector('#historico-conteudo');
  const historicoResumo = raiz.querySelector('#historico-resumo');
  const nomeLoja = new Map(lojas.map((l) => [l.id, l.nome]));
  let historicoSku = '';
  let historicoProduto = null;
  let historicoLinhas = [];
  let historicoTemMais = false;

  function desenharHistorico() {
    historicoResumo.textContent =
      `${ui.num(historicoLinhas.length, 0)} entrada(s) carregada(s)${historicoTemMais ? ' — há mais' : ''}`;
    const ean = historicoProduto?.ean || '—';
    const unidade = (historicoProduto?.unidade || '—').toUpperCase();
    historicoConteudo.classList.remove('sub');
    historicoConteudo.innerHTML = `
      <div class="tabela-rolagem"><table class="tabela">
        <thead><tr>
          <th>SKU</th><th>EAN</th><th>Descrição</th><th>Un.</th><th>Loja</th>
          <th class="num">Valor Custo</th><th>Data Entrada</th><th>Nº NF</th>
          <th>Série NF</th><th>Cód. Fornec.</th><th>Descrição Fornecedor</th>
          <th>Embal. Entrada</th><th class="num">Qtd NF Entrada</th>
        </tr></thead>
        <tbody>
          ${historicoLinhas.map((l) => `<tr>
            <td>${ui.esc(l.sku)}</td>
            <td>${ui.esc(ean)}</td>
            <td>${ui.esc(l.descricao || '—')}</td>
            <td>${ui.esc(unidade)}</td>
            <td>${ui.esc((nomeLoja.get(l.loja_id) || l.loja || '').replace(/^LOJA\s*/i, '') || '—')}</td>
            <td class="num">${ui.num(l.custo_atual, 2)}</td>
            <td>${ui.dataBR(l.data)}</td>
            <td>${ui.esc(l.numero_nf || '—')}</td>
            <td>${ui.esc(l.serie_nf || '—')}</td>
            <td>${ui.esc(l.cod_fornecedor || '—')}</td>
            <td>${ui.esc(l.fornecedor || '—')}</td>
            <td>${ui.esc(l.embal_entrada || '—')}</td>
            <td class="num">${l.qtd_nf_entrada == null ? '—' : ui.num(l.qtd_nf_entrada, 3)}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
      ${historicoTemMais ? `<div style="margin-top:12px">
        <button type="button" class="botao-pequeno" id="historico-mais">
          Carregar mais (${ui.num(historicoLinhas.length, 0)} carregadas)</button></div>` : ''}`;
    historicoConteudo.querySelector('#historico-mais')
      ?.addEventListener('click', () => carregarHistorico(false));
  }

  async function carregarHistorico(reiniciar) {
    if (reiniciar) historicoLinhas = [];
    const TAMANHO = 100;
    const { data, error } = await sb.from('preco_analises')
      .select('id, data, loja, loja_id, sku, descricao, custo_atual, numero_nf, '
        + 'serie_nf, cod_fornecedor, fornecedor, embal_entrada, qtd_nf_entrada')
      .eq('sku', historicoSku)
      .order('data', { ascending: false })
      .order('id', { ascending: false })
      .range(historicoLinhas.length, historicoLinhas.length + TAMANHO);
    if (error) throw error;
    historicoTemMais = (data || []).length > TAMANHO;
    historicoLinhas = historicoLinhas.concat((data || []).slice(0, TAMANHO));
    desenharHistorico();
  }

  // ------------------------------------------- aba Cadastro
  // Mesmos dados da aba Cadastro de Produtos por Estabelecimento: uma linha
  // por loja (Loja | Preço de Custo = custo_atual mais recente | Preço On-Line
  // | % Marckup Cadastro | % Margem Praticada),
  // valores da análise mais recente do produto em cada loja; só a loja da
  // linha clicada fica editável.
  const cadastroConteudo = raiz.querySelector('#cadastro-conteudo');
  const cadastroResumo = raiz.querySelector('#cadastro-resumo');


  // ------------------------------------------- aba Calculadora
  // Mesma calculadora da aba Precificação de Produtos por
  // Estabelecimento: Lucro = custo x % Marckup Cadastro; taxa e
  // marketing são percentuais sobre o preço de venda:
  // Preço = (custo + despesas + lucro) / (1 - taxa - marketing),
  // sem tributos. Ao clicar numa linha da Análise, o Preço de custo
  // vem da coluna Custo Atual e o % Marckup Cadastro vem da coluna
  // Margem Alvo (margem_lucro) da linha selecionada.
  const calcResumo = raiz.querySelector('#calc-resumo');
  const calcIds = ['calc-custo', 'calc-despesas', 'calc-taxa',
                   'calc-markup', 'calc-marketing'];
  const calcCampo = (id) => raiz.querySelector(`#${id}`);
  const calcNumero = (id) =>
    Number(String(calcCampo(id)?.value ?? '').replace(',', '.')) || 0;

  function calcularPrecoCalculadora() {
    const custo = calcNumero('calc-custo');
    const despesas = calcNumero('calc-despesas');
    const taxa = calcNumero('calc-taxa');
    const markup = calcNumero('calc-markup');
    const marketing = calcNumero('calc-marketing');
    const somaPctVenda = taxa + marketing;
    const lucro = custo * markup / 100;
    const erro = calcCampo('calc-erro');
    let preco = 0;
    if (custo <= 0) {
      erro.textContent = 'Informe o preço de custo para calcular.';
    } else if (somaPctVenda >= 100) {
      erro.textContent = 'Taxa + marketing somam 100% ou mais do preço de venda: reduza os percentuais.';
    } else {
      erro.textContent = '';
      preco = (custo + despesas + lucro) / (1 - somaPctVenda / 100);
    }
    const brl = (v) => v.toLocaleString('pt-BR',
      { style: 'currency', currency: 'BRL' });
    const pct = (v) => `(${v.toFixed(2).replace('.', ',')}%)`;
    const partes = {
      custo, despesas,
      taxa: preco * taxa / 100,
      marketing: preco * marketing / 100,
      lucro: preco > 0 ? lucro : 0,
    };
    calcCampo('calc-preco').textContent = brl(preco);
    for (const [nome, valor] of Object.entries(partes)) {
      calcCampo(`calc-val-${nome}`).textContent = brl(valor);
      calcCampo(`calc-bar-${nome}`).style.width =
        preco > 0 ? `${(valor / preco) * 100}%` : '0%';
    }
    calcCampo('calc-rot-taxa').textContent = pct(taxa);
    calcCampo('calc-rot-marketing').textContent = pct(marketing);
    calcCampo('calc-rot-markup').textContent = pct(markup);
  }

  for (const id of calcIds) {
    calcCampo(id)?.addEventListener('input', calcularPrecoCalculadora);
  }
  calcCampo('calc-calcular')?.addEventListener('click',
    calcularPrecoCalculadora);
  calcCampo('calc-limpar')?.addEventListener('click', () => {
    for (const id of calcIds) calcCampo(id).value = '0';
    calcularPrecoCalculadora();
  });
  calcularPrecoCalculadora();

  function mostrarCalculadora(tr) {
    const linha = linhaPorId(tr.dataset.id);
    const custo = linha?.custo_atual ?? tr.dataset.custoAtual;
    const markup = linha?.margem_lucro;
    calcResumo.textContent =
      `${tr.dataset.sku || ''} — ${tr.dataset.descricao || ''}`;
    if (custo != null && custo !== '' && Number.isFinite(Number(custo))) {
      calcCampo('calc-custo').value = Number(custo).toFixed(2);
    }
    if (markup != null && markup !== '' && Number.isFinite(Number(markup))) {
      calcCampo('calc-markup').value = Number(markup).toFixed(2);
    }
    calcularPrecoCalculadora();
  }

  async function mostrarCadastro(tr) {
    const sku = tr.dataset.sku;
    const produtoId = tr.dataset.produto;
    const lojaClicada = tr.dataset.loja;
    const descricao = tr.dataset.descricao || '';
    if (!sku) return;

    cadastroResumo.textContent = `${sku} — ${descricao}`;
    cadastroConteudo.classList.add('sub');
    cadastroConteudo.innerHTML =
      `Consultando cadastro de <b>${ui.esc(sku)} — ${ui.esc(descricao)}</b>…`;

    try {
      let pid = produtoId;
      if (!pid) {
        const { data: produto } = await sb.from('produtos')
          .select('id').eq('sku', sku).maybeSingle();
        pid = produto?.id;
      }
      const { data: vinculos } = pid
        ? await sb.from('produto_por_estabelecimento')
          .select('id, loja_id, preco_online, estoque').eq('produto_id', pid)
        : { data: [] };
      const vinculoPorLoja = new Map((vinculos || []).map((v) => [v.loja_id, v]));

      const linhasCadastro = await Promise.all(lojas.map(async (loja) => {
        const { data } = await sb.from('preco_analises')
          .select('id, custo_atual, margem_lucro, margem_praticada, data, criado_em')
          .eq('loja_id', loja.id)
          .eq('sku', sku)
          .order('data', { ascending: false })
          .order('criado_em', { ascending: false })
          .limit(1)
          .maybeSingle();
        return { loja, linha: data || null, vinculo: vinculoPorLoja.get(loja.id) };
      }));

      const fmt = (v) => (v == null ? '—' : Number(v).toFixed(2).replace('.', ','));
      cadastroConteudo.classList.remove('sub');
      cadastroConteudo.innerHTML = `
        <div style="display:grid;grid-template-columns:1.2fr 1fr 1fr 1fr 1fr 1fr;gap:12px;
                    font-weight:600;margin-bottom:6px">
          <span>Loja</span><span>Estoque</span><span>Preço de Custo (R$)</span>
          <span>Preço On-Line (R$)</span>
          <span>% Marckup Cadastro</span><span>% Margem Praticada</span>
        </div>
        ${linhasCadastro.map(({ loja, linha, vinculo }) => {
          const selecionada = loja.id === lojaClicada;
          const estilo = 'background:#f1f5f9;font-weight:600';
          const estiloPreco = estilo;
          return `<div style="display:grid;grid-template-columns:1.2fr 1fr 1fr 1fr 1fr 1fr;
                      gap:12px;align-items:center;margin-bottom:8px">
            <span>${ui.esc(loja.nome)}${selecionada ? ' (selecionada)' : ''}</span>
            <input type="text" readonly
                   value="${vinculo?.estoque == null ? '—' : Number(vinculo.estoque).toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })}" style="${estilo}">
            <input type="text" readonly
                   value="${fmt(linha?.custo_atual)}" style="${estilo}">
            <input type="text" readonly
                   value="${fmt(vinculo?.preco_online)}" style="${estiloPreco}">
            <input type="text" readonly
                   value="${fmt(linha?.margem_lucro)}" style="${estilo}">
            <input type="text" readonly
                   value="${fmt(linha?.margem_praticada)}" style="${estilo}">
          </div>`;
        }).join('')}
        <p class="sub" style="margin-top:10px">Valores da linha mais recente da
          Análise de Preço de Venda para este produto em cada loja.</p>`;

    } catch (erro) {
      cadastroConteudo.innerHTML =
        `<span style="color:#b3261e">${ui.esc(erro.message)}</span>`;
    }
  }

  // Rodapé cinza abaixo da tabela (modelo do Cleilson, 19/12/2026):
  // últimos custos do produto clicado, do mais recente para o mais
  // antigo — data em cima, valor embaixo, loja pequena embaixo do valor.
  // Mesma fonte da aba Histórico de Custos: preco_analises por SKU,
  // todas as lojas.
  const rodapeCustos = raiz.querySelector('#historico-custos-conteudo');
  let rodapeCustosPedido = 0;

  async function mostrarHistoricoRodape(tr) {
    const sku = tr.dataset.sku;
    const descricao = tr.dataset.descricao || '';
    if (!sku || !rodapeCustos) return;
    const pedido = ++rodapeCustosPedido;
    rodapeCustos.classList.add('sub');
    rodapeCustos.innerHTML =
      `Consultando últimos custos de <b>${ui.esc(sku)} — ${ui.esc(descricao)}</b>…`;
    try {
      const { data, error } = await sb.from('preco_analises')
        .select('data, loja, custo_atual, numero_nf, cod_fornecedor, fornecedor')
        .eq('sku', sku)
        .order('data', { ascending: false })
        .order('id', { ascending: false })
        .limit(30);
      if (error) throw error;
      if (pedido !== rodapeCustosPedido) return;
      const linhas = data || [];
      rodapeCustos.classList.remove('sub');
      if (!linhas.length) {
        rodapeCustos.innerHTML =
          `<b>${ui.esc(sku)} — ${ui.esc(descricao)}</b> · nenhum custo encontrado.`;
        return;
      }
      rodapeCustos.innerHTML = `
        <div style="display:flex;gap:18px;align-items:flex-start">
          <div style="flex:0 0 auto;max-width:220px;font-size:11px;color:#374151">
            <b>${ui.esc(sku)}</b><br>${ui.esc(descricao)}</div>
          ${linhas.map((l) => `
            <div style="flex:0 0 auto;text-align:center"
                 title="${ui.esc(siglaLoja(l.loja))} · NF ${ui.esc(l.numero_nf || '—')} · ${
                   ui.esc(l.cod_fornecedor || '')} ${ui.esc(l.fornecedor || '')}">
              <div style="font-size:11px;color:#374151;white-space:nowrap">${dataBR(l.data)}</div>
              <div style="font-size:12px;font-weight:600;color:#111827;white-space:nowrap">${
                l.custo_atual == null ? '—'
                  : Number(l.custo_atual).toLocaleString('pt-BR',
                      { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
              <div style="font-size:10px;color:#6b7280">${ui.esc(siglaLoja(l.loja))}</div>
            </div>`).join('')}
        </div>`;
    } catch (erro) {
      if (pedido !== rodapeCustosPedido) return;
      rodapeCustos.innerHTML =
        `<span style="color:#b3261e">Últimos custos: ${ui.esc(erro.message)}</span>`;
    }
  }

  async function mostrarHistorico(tr) {
    const sku = tr.dataset.sku;
    const produtoId = tr.dataset.produto;
    const descricao = tr.dataset.descricao || '';
    if (!sku) return;

    historicoSku = sku;
    historicoProduto = null;
    historicoResumo.textContent = '';
    historicoConteudo.classList.add('sub');
    historicoConteudo.innerHTML =
      `Consultando histórico de custo de <b>${ui.esc(sku)} — ${ui.esc(descricao)}</b>…`;

    try {
      let q = sb.from('produtos').select('id, sku, descricao, ean, unidade');
      q = produtoId ? q.eq('id', produtoId) : q.eq('sku', sku);
      const { data: produto } = await q.maybeSingle();
      historicoProduto = produto;

      await carregarHistorico(true);
      if (!historicoLinhas.length) {
        historicoConteudo.classList.add('sub');
        historicoConteudo.innerHTML =
          `<b>${ui.esc(sku)} — ${ui.esc(descricao)}</b><br>Nenhuma entrada encontrada.`;
        historicoResumo.textContent = '0 entrada(s)';
      }
    } catch (erro) {
      historicoConteudo.innerHTML =
        `<span style="color:#b3261e">${ui.esc(erro.message)}</span>`;
    }
  }

  // ---------------------------------------------------------------- dados
  // O PostgREST devolve no máximo 1000 linhas por requisição: um
  // .limit(5000) sozinho só traz as 1000 mais recentes (um dia cheio) e o
  // filtro Data dos dias anteriores ficava vazio. Paginar com range().
  async function buscarAnalises(aplicar, maximo = Infinity) {
    const todas = [];
    for (let inicio = 0; todas.length < maximo; inicio += 1000) {
      const fim = Math.min(inicio + 999, maximo - 1);
      let q = sb.from('preco_analises').select('*')
        .order('data', { ascending: false })
        .order('id', { ascending: false })
        .range(inicio, fim);
      if (aplicar) q = aplicar(q);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      todas.push(...(data || []));
      if (!data || data.length < fim - inicio + 1) break;
    }
    return todas;
  }

  // Último dia com dados em preco_analises (uma linha só, barato).
  async function ultimoDiaComDados() {
    const { data, error } = await sb.from('preco_analises')
      .select('data')
      .order('data', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data?.data ? String(data.data).slice(0, 10) : '';
  }

  // A lista é sempre de um dia: o selecionado no filtro Data ou, ao
  // iniciar / sem dia selecionado, o último dia com dados (que também
  // preenche o campo, para ficar visível qual dia está listado).
  // Carrega TODOS os produtos do dia (buscarAnalises pagina de 1000
  // em 1000, sem teto); a exibição segue de 100 em 100.
  async function carregar() {
    if (!dataFiltro) {
      dataFiltro = await ultimoDiaComDados();
      campoData.value = dataFiltro;
    }
    linhas = dataFiltro
      ? await buscarAnalises((q) => q.eq('data', dataFiltro))
      : [];
    mapaDivergentes = null;
    await carregarReferencias();
    preencherFornecedores();
    preencherClassificacoes();
    desenhar();
  }

  // Troca de dia: buscar TODOS os produtos do dia no servidor e juntar
  // às linhas já carregadas (sem duplicar); dia já carregado só redesenha.
  async function carregarDia(dataAlvo) {
    const doDia = await buscarAnalises((q) => q.eq('data', dataAlvo));
    const ids = new Set(linhas.map((l) => l.id));
    const novas = doDia.filter((l) => !ids.has(l.id));
    if (novas.length) {
      linhas = [...linhas, ...novas];
      mapaDivergentes = null;
      await carregarReferencias();
      preencherFornecedores();
      preencherClassificacoes();
    }
    desenhar();
  }

  // ------------------------------------------- alerta de custo (histórico)
  // Média dos 4 últimos VALOR CUSTO anteriores (dias anteriores ao da
  // linha, mesmo SKU e mesma loja, só valores > 0). Custo atual 20%
  // ou mais acima dessa média pinta NOVO PREÇO, SUGESTÃO DIFERENÇA e CUSTO
  // ATUAL de preto com letra branca. Sem 4 anteriores, sem alerta.
  const chaveLojaSku = (l) => `${l.loja_id || l.loja || ''}|${String(l.sku || '').trim()}`;

  function alertaCustoDe(l) {
    const atual = Number(l.custo_atual) || 0;
    const sku = String(l.sku || '').trim();
    const dataLinha = String(l.data || '').slice(0, 10);
    if (!(atual > 0) || !sku || !dataLinha
      || (historicoCustoAtePorSku.get(sku) || '') < dataLinha) return null;
    const anteriores = (historicoCustoPorLojaSku.get(chaveLojaSku(l)) || [])
      .filter((h) => h.data < dataLinha && h.custo > 0)
      .slice(0, 4);
    if (anteriores.length < 4) return null;
    const media = anteriores.reduce((soma, h) => soma + h.custo, 0) / 4;
    if (!(media > 0) || !(atual + 1e-9 >= media * 1.20)) return null;
    return { anteriores, media, pct: ((atual / media) - 1) * 100 };
  }

  const tituloAlertaCusto = (alerta) => (alerta
    ? `Custo atual ${alerta.pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% `
      + `acima da média dos 4 últimos custos anteriores `
      + `(${alerta.anteriores.map((h) => moeda(h.custo)).join(' · ')}; `
      + `média ${moeda(alerta.media)}; limite +20% = ${moeda(alerta.media * 1.20)})`
    : '');

  // Busca incremental: só os SKUs das linhas exibidas (100 por vez, ou
  // os do filtro), em segundo plano; ao chegar, redesenha e pinta.
  function agendarHistoricoCusto(linhasAlvo) {
    const pedidos = new Map(); // sku -> maior data da linha exibida
    for (const l of linhasAlvo || []) {
      const sku = String(l.sku || '').trim();
      const dataLinha = String(l.data || '').slice(0, 10);
      if (!sku || !dataLinha || historicoCustoPendentes.has(sku)) continue;
      if ((historicoCustoAtePorSku.get(sku) || '') >= dataLinha) continue;
      if (dataLinha > (pedidos.get(sku) || '')) pedidos.set(sku, dataLinha);
    }
    if (!pedidos.size) return;
    for (const sku of pedidos.keys()) historicoCustoPendentes.add(sku);

    void (async () => {
      const skus = [...pedidos.keys()];
      const lotes = [];
      for (let i = 0; i < skus.length; i += 25) lotes.push(skus.slice(i, i + 25));
      try {
        await emParalelo(lotes, 4, async (lote) => {
          const dataMaxima = lote.map((sku) => pedidos.get(sku)).sort().pop();
          const registros = [];
          for (let de = 0; ; de += 1000) {
            const { data, error } = await sb.from('preco_analises')
              .select('sku, loja, loja_id, data, custo_atual')
              .in('sku', lote)
              .lt('data', dataMaxima)
              .gt('custo_atual', 0)
              .order('data', { ascending: false })
              .order('id', { ascending: false })
              .range(de, de + 999);
            if (error) throw new Error(error.message);
            registros.push(...(data || []));
            if (!data || data.length < 1000) break;
          }
          // Substitui o histórico destes SKUs pelo recém-buscado.
          for (const chave of [...historicoCustoPorLojaSku.keys()]) {
            if (lote.includes(chave.slice(chave.lastIndexOf('|') + 1))) {
              historicoCustoPorLojaSku.delete(chave);
            }
          }
          for (const r of registros) {
            const chave = chaveLojaSku(r);
            if (!historicoCustoPorLojaSku.has(chave)) {
              historicoCustoPorLojaSku.set(chave, []);
            }
            historicoCustoPorLojaSku.get(chave).push({
              data: String(r.data || '').slice(0, 10),
              custo: Number(r.custo_atual) || 0,
            });
          }
          for (const sku of lote) historicoCustoAtePorSku.set(sku, dataMaxima);
        });
        for (const lista of historicoCustoPorLojaSku.values()) {
          lista.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0));
        }
      } catch (erro) {
        // Marca como tentado para não repetir a cada redesenho; recarregar
        // a página tenta de novo.
        for (const [sku, dataLinha] of pedidos) {
          if ((historicoCustoAtePorSku.get(sku) || '') < dataLinha) {
            historicoCustoAtePorSku.set(sku, dataLinha);
          }
        }
        if (!historicoCustoFalhaAvisada) {
          historicoCustoFalhaAvisada = true;
          ui.toast(`Aviso: histórico de custos do alerta não carregou (${erro.message}). `
            + 'As células pretas de custo acima da média não foram aplicadas.', 'erro');
        }
      } finally {
        for (const sku of pedidos.keys()) historicoCustoPendentes.delete(sku);
        desenhar(true);
      }
    })();
  }

  // ------------------------------------------- dados de apoio (regras 01–09)
  // categoria/família por SKU e preço tabelado da NORSA — carregados a
  // cada carga da tela. A Curva A vem das tabelas curva_a_holding_geral
  // e curva_a_holding_perfumaria (24/12/2026), em segundo plano (a tabela
  // abre já e redesenha quando as curvas chegam), uma vez por sessão e
  // com cache no navegador.
  let referencias = null;
  let curvaAPromise = null;
  // Último mês fechado com valor de venda — vem do banco, não é cravado no
  // código: a janela do giro acompanha a virada do mês sozinha.
  let mesReferenciaCache;
  async function mesReferenciaVendas() {
    if (mesReferenciaCache !== undefined) return mesReferenciaCache;
    const { data, error } = await sb.from('produto_vendas_mensais')
      .select('ano, mes')
      .not('valor_venda', 'is', null)
      .gt('valor_venda', 0)
      .order('ano', { ascending: false })
      .order('mes', { ascending: false })
      .limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    mesReferenciaCache = data ? { ano: Number(data.ano), mes: Number(data.mes) } : null;
    return mesReferenciaCache;
  }
  const chaveCurvaA = (tabela) => `analise-${tabela}-v1`;
  function janelaGiroDe(ref) {
    const janela = [];
    if (!ref) return janela;
    for (let i = 2; i >= 0; i--) {
      const d = new Date(ref.ano, ref.mes - 1 - i, 1);
      janela.push({ ano: d.getFullYear(), mes: d.getMonth() + 1 });
    }
    return janela;
  }
  const ROTULO_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun',
    'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  function rotuloGiro(janela) {
    if (!janela.length) return '';
    const a = janela[0];
    const b = janela[janela.length - 1];
    return `${ROTULO_MES[a.mes - 1]}–${ROTULO_MES[b.mes - 1]}/${b.ano}`;
  }
  const diasDaJanela = (janela) => janela.reduce(
    (s, j) => s + new Date(j.ano, j.mes, 0).getDate(), 0);

  async function emParalelo(itens, limite, fn) {
    const resultados = new Array(itens.length);
    let proximo = 0;
    async function trabalhador() {
      while (proximo < itens.length) {
        const i = proximo;
        proximo += 1;
        resultados[i] = await fn(itens[i], i);
      }
    }
    await Promise.all(Array.from(
      { length: Math.min(limite, itens.length) }, trabalhador));
    return resultados;
  }

  function lerCacheCurvaA(tabela) {
    try {
      const salvo = JSON.parse(localStorage.getItem(chaveCurvaA(tabela)) || '[]');
      return Array.isArray(salvo) && salvo.length ? new Set(salvo.map(String)) : null;
    } catch {
      return null;
    }
  }

  // Curva A vem das tabelas da Holding (24/12/2026): geral p/ a exceção
  // do arredondamento, perfumaria p/ as regras 02/03. Paginado (cap 1000).
  async function buscarTabelaCurvaA(tabela) {
    const skus = new Set();
    for (let de = 0; ; de += 1000) {
      const { data, error } = await sb.from(tabela)
        .select('sku').order('posicao').range(de, de + 999);
      if (error) throw new Error(error.message);
      for (const r of data || []) if (r.sku) skus.add(String(r.sku));
      if (!data || data.length < 1000) break;
    }
    if (skus.size) {
      try { localStorage.setItem(chaveCurvaA(tabela), JSON.stringify([...skus])); }
      catch { /* cache é só aceleração */ }
    }
    return skus;
  }

  async function buscarCurvasA() {
    const [geral, perfumaria] = await Promise.all([
      buscarTabelaCurvaA('curva_a_holding_geral'),
      buscarTabelaCurvaA('curva_a_holding_perfumaria'),
    ]);
    return { geral, perfumaria };
  }

  // Uma tentativa + uma repetição; falha não derruba a tabela, só avisa
  // que a Curva A ficou de fora (regras 02/03 e arredondamento).
  function carregarCurvaA() {
    if (!curvaAPromise) {
      curvaAPromise = buscarCurvasA()
        .catch(async () => {
          await new Promise((ok) => { setTimeout(ok, 1000); });
          return buscarCurvasA();
        })
        .catch((erro) => {
          curvaAPromise = null;
          ui.toast(`Aviso: Curva A da Holding não carregou (${erro.message}). `
            + 'Recarregue a página para tentar de novo.', 'erro');
          return { geral: new Set(), perfumaria: new Set() };
        });
    }
    return curvaAPromise;
  }

  // Imprimir/exportar/CP esperam a Curva A para não sair com regra errada.
  async function aguardarCurvaA() {
    const curvas = await carregarCurvaA();
    if (curvas.geral.size && referencias) {
      referencias.curvaA = curvas.geral;
      referencias.curvaAPerfumaria = curvas.perfumaria;
    }
  }

  async function carregarReferencias() {
    const refs = {
      porSku: new Map(), tabeladoPorProduto: new Map(), tabeladoPorSku: new Map(),
      curvaA: referencias?.curvaA?.size ? referencias.curvaA
        : (lerCacheCurvaA('curva_a_holding_geral') || new Set()),
      curvaAPerfumaria: referencias?.curvaAPerfumaria?.size
        ? referencias.curvaAPerfumaria
        : (lerCacheCurvaA('curva_a_holding_perfumaria') || new Set()),
    };
    try {
      // 1) produtos dos SKUs da tela -> categoria_id / familia_id
      const skus = [...new Set(linhas
        .map((l) => String(l.sku || '').trim()).filter(Boolean))];
      const nomes = { categoria: new Map(), subcategoria: new Map(), familia: new Map() };
      const catIds = new Set();
      const famIds = new Set();
      const subIds = new Set();
      const lotesSku = [];
      for (let i = 0; i < skus.length; i += 200) lotesSku.push(skus.slice(i, i + 200));
      const porLoteSku = await emParalelo(lotesSku, 4, async (lote) => {
        const { data, error } = await sb.from('produtos')
          .select('id, sku, ean, categoria_id, subcategoria_id, familia_id')
          .in('sku', lote);
        if (error) throw new Error(error.message);
        return data || [];
      });
      for (const p of porLoteSku.flat()) {
        refs.porSku.set(String(p.sku),
          { produto_id: p.id, ean: p.ean, categoria_id: p.categoria_id,
            subcategoria_id: p.subcategoria_id, familia_id: p.familia_id });
        if (p.categoria_id) catIds.add(p.categoria_id);
        if (p.familia_id) famIds.add(p.familia_id);
        if (p.subcategoria_id) subIds.add(p.subcategoria_id);
      }
      for (const [tabela, ids, mapa] of [
        ['arm_categorias', [...catIds], nomes.categoria],
        ['arm_subcategorias', [...subIds], nomes.subcategoria],
        ['arm_familias', [...famIds], nomes.familia],
      ]) {
        for (let i = 0; i < ids.length; i += 200) {
          const { data, error } = await sb.from(tabela)
            .select('id, descricao')
            .in('id', ids.slice(i, i + 200));
          if (error) throw new Error(error.message);
          for (const r of data || []) mapa.set(r.id, r.descricao || '');
        }
      }
      for (const [sku, ids] of refs.porSku) {
        refs.porSku.set(sku, {
          produto_id: ids.produto_id, ean: ids.ean,
          categoria: nomes.categoria.get(ids.categoria_id) || '',
          subcategoria: nomes.subcategoria.get(ids.subcategoria_id) || '',
          familia: nomes.familia.get(ids.familia_id) || '',
        });
      }

      // 2) preço tabelado da NORSA (fornecedor código 14)
      const { data: forn } = await sb.from('fornecedores')
        .select('id')
        .eq('codigo_fornecedor', '14')
        .maybeSingle();
      let norsaId = forn?.id || null;
      if (!norsaId) {
        const { data: fornNome } = await sb.from('fornecedores')
          .select('id')
          .ilike('razao_social', '%NORSA%')
          .limit(1)
          .maybeSingle();
        norsaId = fornNome?.id || null;
      }
      if (norsaId) {
        const { data, error } = await sb.from('preco_tabelado')
          .select('produto_id, codigo_claeck, valor_custo, valor_venda')
          .eq('fornecedor_id', norsaId);
        if (error) throw new Error(error.message);
        for (const t of data || []) {
          const item = { valor_custo: t.valor_custo, valor_venda: t.valor_venda };
          if (t.produto_id) refs.tabeladoPorProduto.set(t.produto_id, item);
          if (t.codigo_claeck) refs.tabeladoPorSku.set(String(t.codigo_claeck), item);
        }
      }
    } catch (erro) {
      // sem os dados de apoio as regras degradam; a tabela continua.
      ui.toast(`Aviso: dados de apoio não carregaram (${erro.message}).`, 'erro');
    }
    referencias = refs;
    carregarConfrontoXml();

    // 3) Curva A em segundo plano: quando chegar, redesenha mantendo a
    // quantidade exibida. Com cache ela já veio preenchida acima.
    if (!refs.curvaA.size || !refs.curvaAPerfumaria.size) {
      carregarCurvaA().then((curvas) => {
        if (curvas.geral.size && referencias === refs) {
          referencias.curvaA = curvas.geral;
          referencias.curvaAPerfumaria = curvas.perfumaria;
          desenhar(true);
        }
      });
    }
  }


  // --------------------------------- coluna XML (confronto com a entrada)
  // Ao lado do DIAGNÓSTICO (que não muda): XML OK / ERRO DE ENTRADA /
  // SEM XML. A nota é localizada em xml_baixados (Radar XML) por loja +
  // série + número (a chave da NF-e carrega série/número; o emitente é
  // conferido pelo CNPJ do fornecedor, pela raiz do CNPJ — filial — ou
  // pelo nome, pois há fornecedor sem CNPJ no cadastro, ex.: Rede 1038).
  // O item é identificado por código do fornecedor (produto_por_
  // fornecedor), EAN do cadastro ou cProd = SKU; item SEM GTIN (FLV,
  // frios) é confrontado pelo valor líquido do item e pela quantidade
  // convertida pela embalagem do XML (uCom CX20/SC25..., "(CX-20)",
  // "Cx20kg" ou "56x360g" na descrição; ex.: NF 5621702/1 Pole,
  // SKU 100246 "Lanche Gostosinha Cx20kg": XML 1 CX = entrada 20 KG,
  // embora qTrib venha 1 KG no XML). Valor líquido do item =
  // vProd - vDesc - vICMSDeson
  // + vICMSST + vFCPST + vIPI + vIPIDevol + vII + vFrete + vSeg + vOutro
  // (mesma composição do vNF, regra W16-10/rejeição 610: a soma dos
  // itens líquidos fecha com o valor total da nota). O valor_compra do
  // relatório 649 (Total Custo Nota Fiscal do CISSPoder) pode ficar
  // ACIMA desse líquido quando há imposto recolhido na entrada
  // (ICMS ST/antecipação pago pelo destinatário, ex.: NF 3742091/4
  // Três Corações, infCpl "ICMS ST pago na entrada"): o CISSPoder soma
  // esse imposto ao custo e ele não está no XML/vNF. Nesse caso, com
  // item identificado, quantidade conferindo, custo = valor/qtd e
  // acréscimo de até 10% sobre o líquido, não é erro de entrada.
  // Item UC (uso e consumo): o custo do CISSPoder vem com gross-up dos
  // impostos não creditáveis sobre o líquido do XML — líquido/(1-9,25%)
  // (PIS 1,65% + COFINS 7,60%, +10,19%) ou líquido/(1-29,25%) (ICMS
  // 20% CE + PIS/COFINS, +41,34%), ex.: NF 4984682/0 Martins Loja 04,
  // SKU 75754: 504,30/(1-0,2925) = 712,79, quantidade UN @ 15 = CD @ 15
  // conferindo; na Loja 01 (NF 4984712) o mesmo item entrou só com
  // PIS/COFINS: 336,20/(1-0,0925) = 370,47. A operação é interna
  // (CE->CE, CFOP 5405, CST 60, ICMS ST já recolhido na origem,
  // vICMSSTRet no XML), sem DIFAL/antecipação de entrada (só há em
  // operação interestadual) e PIS/COFINS já estão embutidos no preço:
  // o acréscimo é composição de custo do CISSPoder, não imposto
  // recolhido na entrada nem erro de digitação. Batendo a fórmula
  // exatamente, com item identificado, quantidade e custo conferindo,
  // é XML OK com observação explicada na caixa do DANFE.
  // SKU derivado/partido que compartilha o item da nota (cortada, polpa,
  // frango inteiro/partido) confere pelo custo unitário. Sem nenhum
  // item identificado, dois ou mais itens do mesmo produto somam se o
  // líquido fechar exato com o valor da compra, com descrição muito
  // parecida e mesmo custo unitário convertido ("C/50" do display BIC,
  // NF 9246410/3: 50 + 50 = 100 UN × entrada 50 UN — erro real de
  // quantidade, custo dobrado). Transferência
  // entre lojas confere item+quantidade (o custo é o de reposição, não
  // o valor do XML de transferência). Conferido em 19/12/2026 sobre as
  // 279 linhas do dia: 271 XML OK, 8 SEM XML, 0 ERRO DE ENTRADA.
  let mapaXml = new Map();
  let xmlCargaChave = '';
  let xmlConfrontoEstado = 'aguardando'; // aguardando | carregando | pronto | erro
  // Bonificações que só existem no XML (nota só de bonificação não entra
  // na Análise): linhas montadas do XML + cadastro p/ a aba Bonificações.
  const bonifSinteticas = new Map();
  const bonifConfronto = new Map();
  let bonifCacheData = '';
  let bonifEstado = 'aguardando'; // aguardando | carregando | pronto | erro
  let bonifListaSintetica = [];
  let bonifErro = '';
  let ultimaListaBonificacoes = [];
  let ultimaListaErrosEntradas = [];
  const confrontoDe = (l) => mapaXml.get(l.id) || bonifConfronto.get(l.id);
  const linhaPorId = (id) => linhas.find((x) => x.id === id) || bonifSinteticas.get(id);

  const soDig = (v) => String(v ?? '').replace(/\D/g, '');
  const inteiroDe = (v) => {
    const d = soDig(v);
    return d ? String(parseInt(d, 10)) : '';
  };
  const lojaIdDe = (l) => l.loja_id
    || lojas.find((x) => x.nome === l.loja)?.id || '';
  const chaveNotaDe = (l) => {
    const nnf = inteiroDe(l.numero_nf);
    if (!nnf || !lojaIdDe(l)) return '';
    return `${lojaIdDe(l)}|${inteiroDe(l.serie_nf) || '0'}|${nnf}`;
  };

  function analisarXmlNota(row) {
    const doc = new DOMParser().parseFromString(row.xml || '', 'text/xml');
    const tags = (el, nome) => [...el.getElementsByTagNameNS('*', nome)];
    const texto = (el, nome) => (el ? (tags(el, nome)[0]?.textContent || '').trim() : '');
    const num = (el, nome) => Number(texto(el, nome)) || 0;
    const ide = tags(doc, 'ide')[0];
    const emit = tags(doc, 'emit')[0];
    const dest = tags(doc, 'dest')[0];
    const chave = soDig(row.chave);
    const itens = tags(doc, 'det').map((det, indice) => {
      const prod = tags(det, 'prod')[0] || det;
      const imp = tags(det, 'imposto')[0];
      const icmsEl = tags(imp, 'ICMS')[0]?.firstElementChild || null;
      const ipiEl = tags(imp, 'IPI')[0]?.firstElementChild || null;
      const pisEl = tags(imp, 'PIS')[0]?.firstElementChild || null;
      const cofinsEl = tags(imp, 'COFINS')[0]?.firstElementChild || null;
      const vProd = num(prod, 'vProd');
      const comp = {
        vDesc: num(prod, 'vDesc'), vICMSDeson: num(imp, 'vICMSDeson'),
        vICMSST: num(imp, 'vICMSST'), vFCPST: num(imp, 'vFCPST'),
        vIPI: num(ipiEl, 'vIPI') || num(imp, 'vIPI'),
        pIPI: num(ipiEl, 'pIPI'), vIPIDevol: num(imp, 'vIPIDevol'),
        vII: num(imp, 'vII'), vFrete: num(prod, 'vFrete'),
        vSeg: num(prod, 'vSeg'), vOutro: num(prod, 'vOutro'),
        vBC: num(icmsEl, 'vBC'),
        vICMS: num(icmsEl, 'vICMS') || num(imp, 'vICMS'),
        pICMS: num(icmsEl, 'pICMS') || num(imp, 'pICMS'),
        cst: texto(icmsEl, 'CST') || texto(icmsEl, 'CSOSN'),
        vBCSTRet: num(icmsEl, 'vBCSTRet'),
        vICMSSTRet: num(icmsEl, 'vICMSSTRet'),
        vPIS: num(pisEl, 'vPIS'), pPIS: num(pisEl, 'pPIS'),
        vCOFINS: num(cofinsEl, 'vCOFINS'), pCOFINS: num(cofinsEl, 'pCOFINS'),
        infAdProd: texto(det, 'infAdProd'),
      };
      const liquido = vProd - comp.vDesc - comp.vICMSDeson
        + comp.vICMSST + comp.vFCPST + comp.vIPI + comp.vIPIDevol
        + comp.vII + comp.vFrete + comp.vSeg + comp.vOutro;
      const uCom = texto(prod, 'uCom');
      const xProd = texto(prod, 'xProd');
      const { fator, pesoEmbalagem, pesoUnitario } = fatorEmbalagemXml(uCom, xProd);
      const qCom = num(prod, 'qCom');
      const qTrib = num(prod, 'qTrib');
      return {
        nItem: det.getAttribute('nItem') || String(indice + 1),
        cProd: texto(prod, 'cProd'), cEAN: soDig(texto(prod, 'cEAN')),
        cEANTrib: soDig(texto(prod, 'cEANTrib')), xProd, uCom,
        ncm: texto(prod, 'NCM'), cfop: texto(prod, 'CFOP'),
        vUnCom: num(prod, 'vUnCom'), vProd, ...comp, fator, pesoEmbalagem,
        qCom, qTrib, uTrib: texto(prod, 'uTrib'), liquido,
        // qTrib já pode vir convertida (ex.: PAC 50, qTrib 500 UN):
        // só a qCom é multiplicada pelo fator/peso da embalagem.
        quantidades: [qCom, qTrib, qCom * fator,
          ...(pesoEmbalagem ? [qCom * pesoEmbalagem] : []),
          ...(pesoUnitario ? [qCom / pesoUnitario] : [])]
          .filter((q) => q > 0),
      };
    });
    const tot = tags(doc, 'ICMSTot')[0];
    const infAdic = tags(doc, 'infAdic')[0];
    return {
      id: row.id, loja_id: row.loja_id, itens, chave,
      totais: tot ? {
        vBC: num(tot, 'vBC'), vICMS: num(tot, 'vICMS'),
        vICMSDeson: num(tot, 'vICMSDeson'), vBCST: num(tot, 'vBCST'),
        vST: num(tot, 'vST'), vFCPST: num(tot, 'vFCPST'),
        vProd: num(tot, 'vProd'), vFrete: num(tot, 'vFrete'),
        vSeg: num(tot, 'vSeg'), vDesc: num(tot, 'vDesc'),
        vII: num(tot, 'vII'), vIPI: num(tot, 'vIPI'),
        vIPIDevol: num(tot, 'vIPIDevol'), vOutro: num(tot, 'vOutro'),
        vNF: num(tot, 'vNF'),
      } : null,
      infCpl: texto(infAdic, 'infCpl'),
      natOp: texto(ide, 'natOp'),
      emitCnpj: soDig(texto(emit, 'CNPJ') || texto(emit, 'CPF'))
        || chave.slice(6, 20),
      emitNome: texto(emit, 'xNome'),
      emitUF: texto(emit, 'UF'), destUF: texto(dest, 'UF'),
      idDest: texto(ide, 'idDest'),
      serie: inteiroDe(texto(ide, 'serie')) || inteiroDe(chave.slice(22, 25)),
      nnf: inteiroDe(texto(ide, 'nNF')) || inteiroDe(chave.slice(25, 34)),
    };
  }

  const tokensDe = (v) => new Set(String(v || '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .split(/[^A-Z0-9]+/).filter(Boolean));

  // Fator de conversão da embalagem do XML p/ a unidade da entrada:
  // uCom CX20/SC25, "(CX-20)", "Cx20kg"/"Cx15kg" (kg por caixa),
  // "56x360g"/"24x20GR"/"20x500g"/"12x1kg" (unidades por caixa; pesoEmbalagem é
  // o peso total da caixa em kg, p/ SKU lançado em KG), "C/50" em
  // display/cartela (DI/CT: ISQUEIRO BIC MAXI DECOR C/50, NF 9246410/3
  // J. Sleiman, 1 DI = 50 UN) e "12X2" sem unidade em embalagem
  // (AB BIC 3 12X2, mesma nota: 1 CT = 12 cartelas × 2 = 24 aparelhos).
  // Sem padrão reconhecido, fator 1 (só qCom/qTrib confrontam).
  function fatorEmbalagemXml(uCom, xProd) {
    const numBR = (v) => Number(String(v || '').replace(',', '.')) || 0;
    const u = String(uCom || '').toUpperCase();
    const x = String(xProd || '').toUpperCase();
    let fator = numBR(u.match(/^[A-Z]+(\d+(?:[.,]\d+)?)$/)?.[1]
      || x.match(/\((?:CX|SC|FD|PCT)-(\d+(?:[.,]\d+)?)\)/)?.[1]);
    let pesoEmbalagem = null;
    if (!fator) {
      const multi = x.match(/(\d+(?:[.,]\d+)?)\s*X\s*(\d+(?:[.,]\d+)?)\s*(KG|GR|G|ML|L|UN)\b/);
      if (multi) {
        fator = numBR(multi[1]);
        const q = numBR(multi[2]);
        if (multi[3] === 'G' || multi[3] === 'GR' || multi[3] === 'ML') pesoEmbalagem = fator * q / 1000;
        else if (multi[3] === 'KG' || multi[3] === 'L') pesoEmbalagem = fator * q;
      } else {
        fator = numBR(x.match(/\b(?:CX|SC|FD|PCT|CAIXA)\s*[-/ ]?\s*(\d+(?:[.,]\d+)?)\s*KG\b/)?.[1]
          || x.match(/\b(?:CX|SC|FD|PCT)\s*[-/ ]\s*(\d+(?:[.,]\d+)?)\b/)?.[1]);
      }
    }
    // Embalagem com a quantidade só na descrição: "C/50" (display de
    // isqueiro) ou "12X2" (cartelas × aparelhos). Só em uCom de
    // embalagem — em UN/KG a quantidade do XML já é a da entrada e
    // "C/20UN" da descrição é o conteúdo da unidade vendida.
    if (!fator && /^(DI|CT|CX|FD|PCT|DP|CR|SC|BDJ)$/.test(u)) {
      fator = numBR(x.match(/\bC\s*\/\s*(\d+(?:[.,]\d+)?)\s*(?:UN|UND|UNID)?(?!\s*(?:KG|GR|G|ML|L)\b)(?=\s|$|\)|,)/)?.[1]);
      if (!fator) {
        const semUnidade = x.match(/\b(\d+)\s*X\s*(\d+)(?=\s|$|\)|,)/);
        if (semUnidade) {
          const produto = numBR(semUnidade[1]) * numBR(semUnidade[2]);
          if (produto >= 2 && produto <= 1000) fator = produto;
        }
      }
    }
    // Peso unitario solto na descricao (ex.: "MANTEIGA DE 200G" = 0,2 kg/un):
    // permite converter a quantidade em KG do XML para a unidade de entrada
    // (UN): 12 KG / 0,2 kg = 60 UN. So vale quando a uCom e de peso.
    const pesoUnitario = (() => {
      if (!/^(KG|QUILO|QUILOS)$/.test(u)) return null;
      const m = x.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*(KG|GR|G)(?=\s|$|\))/);
      if (!m) return null;
      const q = numBR(m[1]);
      return m[2] === 'KG' ? q : q / 1000;
    })();
    return { fator: fator || 1, pesoEmbalagem, pesoUnitario };
  }

  function confrontarLinhaXml(l, nota, fornecedor, eans, codigoFornecedor) {
    if (!nota) {
      return { texto: 'SEM XML', classe: 'sem', nota: null, item: null,
        detalhe: `NF ${l.numero_nf || '—'}/${l.serie_nf || '—'} não encontrada no Radar XML` };
    }
    const qtd = l.qtd_nf_entrada === null || l.qtd_nf_entrada === undefined
      ? null : Number(l.qtd_nf_entrada);
    const valor = l.valor_compra === null || l.valor_compra === undefined
      ? null : Number(l.valor_compra);
    const custo = Number(l.custo_atual) || 0;
    const tokens = tokensDe(l.descricao);
    const codigosFornecedor = new Set((Array.isArray(codigoFornecedor)
      ? codigoFornecedor : [codigoFornecedor]).filter(Boolean)
      .map((c) => String(c).trim()));
    const avaliados = nota.itens.map((it) => {
      const ident = codigosFornecedor.has(it.cProd.trim())
        || (it.cEAN && eans.has(it.cEAN)) || (it.cEANTrib && eans.has(it.cEANTrib))
        || it.cProd.trim() === String(l.sku || '');
      const vok = valor !== null
        && Math.abs(valor - it.liquido) <= Math.max(0.06, Math.abs(it.liquido) * 0.003);
      const qok = qtd !== null && it.quantidades.some(
        (q) => Math.abs(qtd - q) <= Math.max(0.01, Math.abs(q) * 0.001));
      const qMax = Math.max(...it.quantidades, 0);
      const cokEntrada = !!(custo && qtd
        && Math.abs(custo - it.liquido / qtd) <= 0.011);
      const cokUnitario = !!(custo && qMax
        && Math.abs(custo - it.liquido / qMax) <= 0.011);
      const tokensXml = tokensDe(it.xProd);
      const comuns = [...tokens].filter((t) => tokensXml.has(t)).length;
      const sim = comuns / Math.max(1, Math.min(tokens.size, tokensXml.size));
      return { it, ident, vok, qok, cokEntrada, cokUnitario, sim, comuns, qMax };
    });
    // Entrada que junta dois ou mais itens do XML do mesmo SKU numa
    // linha só (ex.: Kinder Joy NF 2524417: 96 UN cód. 13340 + 3 CR =
    // 72 UN cód. 6166 = entrada 168 UN): soma quantidade convertida e
    // líquido dos itens antes de confrontar. Âncora é um item
    // identificado (código do fornecedor/EAN/SKU); os demais entram se
    // identificados ou se o custo unitário do item bate com o custo da
    // entrada e a descrição compartilha ao menos 2 termos (o 6166 não
    // tem vínculo em Produto por Fornecedor — a tabela só aceita um
    // código por produto+fornecedor). Subconjuntos disputam pelo mesmo
    // placar do item único, então venda+bonificação do mesmo SKU com
    // entrada só da venda continua conferindo pelo item único.
    const candidatos = [...avaliados];
    const soma = (itens, campo) => itens.reduce((t, it) => t + (Number(it[campo]) || 0), 0);
    const unico = (itens, campo) => [...new Set(itens.map((it) => it[campo]).filter(Boolean))];
    const agregar = (grupo, qtds, ident = true) => {
      const itens = grupo.map((a) => a.it);
      const qAgg = qtds.reduce((t, q) => t + q, 0);
      const vProd = soma(itens, 'vProd');
      const liquido = soma(itens, 'liquido');
      const vBC = soma(itens, 'vBC');
      const vICMS = soma(itens, 'vICMS');
      const vIPI = soma(itens, 'vIPI');
      const basePis = vProd - soma(itens, 'vDesc');
      const it = {
        nItem: itens[0].nItem, nItens: itens.map((x) => x.nItem),
        cProd: itens.map((x) => x.cProd).join(' + '),
        cEAN: '', cEANTrib: '',
        xProd: itens.map((x) => x.xProd).join(' + '),
        uCom: l.embal_entrada || unico(itens, 'uCom').join('/'),
        uTrib: l.embal_entrada || unico(itens, 'uTrib').join('/'),
        qCom: qAgg, qTrib: qAgg, fator: 1, pesoEmbalagem: null,
        quantidades: [qAgg],
        ncm: unico(itens, 'ncm').join(' + '),
        cfop: unico(itens, 'cfop').join(' + '),
        cst: unico(itens, 'cst').join(' + '),
        vUnCom: qAgg ? vProd / qAgg : 0, vProd, liquido,
        vDesc: soma(itens, 'vDesc'), vICMSDeson: soma(itens, 'vICMSDeson'),
        vICMSST: soma(itens, 'vICMSST'), vFCPST: soma(itens, 'vFCPST'),
        vIPI, pIPI: basePis > 0 ? vIPI / basePis * 100 : 0,
        vIPIDevol: soma(itens, 'vIPIDevol'), vII: soma(itens, 'vII'),
        vFrete: soma(itens, 'vFrete'), vSeg: soma(itens, 'vSeg'),
        vOutro: soma(itens, 'vOutro'), vBC, vICMS,
        pICMS: vBC > 0 ? vICMS / vBC * 100 : 0,
        vBCSTRet: soma(itens, 'vBCSTRet'),
        vICMSSTRet: soma(itens, 'vICMSSTRet'),
        vPIS: soma(itens, 'vPIS'),
        pPIS: basePis > 0 ? soma(itens, 'vPIS') / basePis * 100 : 0,
        vCOFINS: soma(itens, 'vCOFINS'),
        pCOFINS: basePis > 0 ? soma(itens, 'vCOFINS') / basePis * 100 : 0,
        infAdProd: unico(itens, 'infAdProd').join(' | '),
        itensAgrupados: itens.map((x, i) => ({ cProd: x.cProd,
          xProd: x.xProd, qtdConvertida: qtds[i], uCom: x.uCom,
          qCom: x.qCom, liquido: x.liquido })),
      };
      return { it, ident,
        vok: valor !== null
          && Math.abs(valor - liquido) <= Math.max(0.06, Math.abs(liquido) * 0.003),
        qok: qtd !== null
          && Math.abs(qtd - qAgg) <= Math.max(0.01, Math.abs(qAgg) * 0.001),
        cokEntrada: !!(custo && qtd && Math.abs(custo - liquido / qtd) <= 0.011),
        cokUnitario: !!(custo && qAgg && Math.abs(custo - liquido / qAgg) <= 0.011),
        sim: Math.max(...grupo.map((a) => a.sim)),
        comuns: Math.max(...grupo.map((a) => a.comuns)), qMax: qAgg };
    };
    const pool = avaliados.filter((a) => a.ident
      || (a.comuns >= 2 && custo > 0 && a.it.quantidades.some((q) =>
        q > 0 && (qtd === null || q <= qtd + 0.01)
        && Math.abs(custo - a.it.liquido / q) <= 0.011)));
    if (pool.some((a) => a.ident) && pool.length >= 2) {
      const poolLimitado = pool.length <= 8 ? pool
        : [...pool.filter((a) => a.ident),
           ...pool.filter((a) => !a.ident)
             .sort((a, b) => b.sim - a.sim)].slice(0, 8);
      for (let mascara = 1; mascara < (1 << poolLimitado.length); mascara++) {
        const grupo = poolLimitado.filter((_, i) => mascara & (1 << i));
        if (grupo.length < 2 || !grupo.some((a) => a.ident)) continue;
        // combinação de quantidades convertidas que melhor fecha com a
        // entrada (cada item pode ter qCom/qTrib/fator/peso)
        let combos = [[]];
        for (const a of grupo) {
          const alternativas = [...new Set(a.it.quantidades
            .map((q) => Math.round(q * 10000) / 10000))];
          combos = combos.flatMap((c) => alternativas.map((q) => [...c, q]))
            .slice(0, 256);
        }
        const melhor = combos.map((qtds) => agregar(grupo, qtds))
          .sort((a, b) => ((b.vok + b.qok + b.cokEntrada)
              - (a.vok + a.qok + a.cokEntrada))
            || Math.abs((qtd ?? a.qMax) - a.qMax)
              - Math.abs((qtd ?? b.qMax) - b.qMax))[0];
        if (melhor) candidatos.push(melhor);
      }
    }
    // Sem nenhum item identificado (código do fornecedor vazio no
    // vínculo e EAN do display diferente do EAN da unidade): a soma
    // só entra se fechar EXATA com o valor da compra, com descrição
    // muito parecida e o mesmo custo unitário convertido em todos os
    // itens. Ex.: isqueiro BIC NF 9246410/3 — 2145101 (1 DI C/50,
    // R$ 198,16) + 2145105 (1 DI C/50, R$ 198,16) = 100 UN /
    // R$ 396,32, entrada 50 UN / R$ 396,32: o valor confere, a
    // quantidade gravada é metade e o custo dobrou (R$ 7,93 ×
    // R$ 3,96) — ERRO DE ENTRADA de quantidade, com o item do XML
    // identificado em vez de "XML ENTRADA —". Item de bonificação
    // (CFOP 5910/6910) nunca entra nessa soma.
    if (!avaliados.some((a) => a.ident) && valor !== null) {
      const semVinculo = avaliados.filter((a) => a.comuns >= 3
        && a.sim >= 0.5 && !/^(5910|6910)$/.test(a.it.cfop || ''))
        .sort((a, b) => b.sim - a.sim).slice(0, 8);
      const qtdConvertidaDe = (a) => (a.it.pesoEmbalagem
        && /^KG$/i.test(l.embal_entrada || '')
        ? a.it.qCom * a.it.pesoEmbalagem
        : a.it.qCom * (a.it.fator || 1));
      for (let mascara = 1; mascara < (1 << semVinculo.length); mascara++) {
        const grupo = semVinculo.filter((_, i) => mascara & (1 << i));
        if (grupo.length < 2) continue;
        const liquido = soma(grupo.map((a) => a.it), 'liquido');
        if (Math.abs(valor - liquido) > Math.max(0.06, Math.abs(liquido) * 0.003)) continue;
        const qtds = grupo.map(qtdConvertidaDe);
        if (qtds.some((q) => !(q > 0))) continue;
        const unitarios = grupo.map((a, i) => a.it.liquido / qtds[i]);
        if (Math.max(...unitarios) - Math.min(...unitarios) > 0.011) continue;
        const candidato = agregar(grupo, qtds, false);
        candidato.agregadoSemVinculo = true;
        candidatos.push(candidato);
      }
    }
    const placar = (a) => a.vok + a.qok + a.cokEntrada;
    const escolhido = candidatos.filter((a) => a.ident)
        .sort((a, b) => (placar(b) - placar(a))
          || Math.abs((valor ?? a.it.liquido) - a.it.liquido)
            - Math.abs((valor ?? b.it.liquido) - b.it.liquido)
          || Math.abs((qtd ?? a.qMax) - a.qMax)
            - Math.abs((qtd ?? b.qMax) - b.qMax)
          || (a.it.itensAgrupados?.length || 1) - (b.it.itensAgrupados?.length || 1)
          || (b.sim - a.sim))[0]
      || candidatos.filter((a) => a.agregadoSemVinculo)
        .sort((a, b) => (placar(b) - placar(a)) || (b.sim - a.sim))[0]
      || avaliados.filter((a) => a.vok && (a.qok || a.cokEntrada))
        .sort((a, b) => b.sim - a.sim)[0]
      || avaliados.filter((a) => a.sim >= 0.34 && a.comuns >= 2
          && (a.vok || a.qok || a.cokUnitario))
        .sort((a, b) => b.sim - a.sim)[0]
      || null;
    const base = `NF ${nota.nnf}/${nota.serie} · ${nota.emitNome}`;
    if (!escolhido) {
      const motivo = `Item do SKU ${l.sku} (${l.descricao || 'sem descrição'}) `
        + `não foi identificado entre os ${nota.itens.length} item(ns) do XML `
        + 'por código do fornecedor, EAN, valor, quantidade ou descrição.';
      return { texto: 'ERRO DE ENTRADA', classe: 'erro', nota, item: null,
        motivos: [motivo],
        analise: {
          tipo: 'IDENTIFICAÇÃO',
          quantidade: `NÃO CONFERE — entrada ${qtd === null ? '—' : qtd} `
            + `${l.embal_entrada || ''}, mas o item não foi identificado no XML `
            + 'para confrontar a quantidade.',
          custo: `NÃO CONFERE — valor da compra ${valor === null ? '—' : moeda(valor)}, `
            + `custo atual ${moeda(custo)}, sem item do XML para confrontar.`,
          impostos: nota.totais
            ? `Cálculo de impostos da nota: produtos ${moeda(nota.totais.vProd)}, `
              + `desconto ${moeda(nota.totais.vDesc)}, ICMS ST ${moeda(nota.totais.vST)}, `
              + `IPI ${moeda(nota.totais.vIPI)}, total ${moeda(nota.totais.vNF)}.`
            : '',
        },
        detalhe: `${base} · item do SKU ${l.sku} não encontrado no XML `
          + `(${nota.itens.length} item(ns) na nota)` };
    }
    const { it } = escolhido;
    const transferencia = nota.emitCnpj.slice(0, 8) === '08207869'
      || soDig(fornecedor?.cnpj_cpf).slice(0, 8) === '08207869';
    const fmtQtd = (v) => Number(v).toLocaleString('pt-BR',
      { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    const tolValor = Math.max(0.06, Math.abs(it.liquido) * 0.003);
    const acrescimo = valor === null ? 0 : valor - it.liquido;
    const custoConfereValor = !!(custo && qtd && valor !== null
      && Math.abs(custo - valor / qtd) <= 0.011);
    // Imposto recolhido na entrada (ICMS ST/antecipação do destinatário)
    // entra no custo do CISSPoder, mas não no XML/vNF: acréscimo sobre o
    // líquido com quantidade e custo internamente conferindo não é erro.
    // O CISSPoder calcula parte dos tributos por conta própria (IPI, ICMS ST) e
    // pode lançar o valor sem o desconto/ICMS desonerado: o custo da entrada
    // fica ENTRE o preço sem impostos e o líquido do XML (ou até o valor bruto
    // do item). Divergência dentro dessa faixa, com item identificado,
    // quantidade e custo da entrada conferindo, vem desses componentes do XML
    // (igual em todos os itens da nota, ex.: NF 8064 Isoquímica, IPI lançado a
    // ~90%: -0,32%), não de digitação. Fora da faixa continua sendo erro.
    const impostosXml = (it.vICMSST || 0) + (it.vFCPST || 0) + (it.vIPI || 0)
      + (it.vIPIDevol || 0) + (it.vII || 0);
    const abatimentoXml = (it.vDesc || 0) + (it.vICMSDeson || 0);
    const baseComponentes = !!(escolhido.ident && escolhido.qok && custoConfereValor
      && valor !== null);
    const parcialImpostos = baseComponentes && impostosXml > 0
      && Math.abs(acrescimo) > tolValor
      && valor >= it.liquido - impostosXml - tolValor && valor < it.liquido;
    const semAbatimento = baseComponentes && abatimentoXml > 0
      && acrescimo > tolValor && acrescimo <= abatimentoXml + tolValor;
    const impostoEntrada = !!(escolhido.ident && escolhido.qok && !semAbatimento
      && acrescimo > tolValor && acrescimo <= Math.abs(it.liquido) * 0.10
      && custoConfereValor);
    // UC: acréscimo que bate exatamente com o gross-up de impostos não
    // creditáveis (PIS/COFINS 9,25% ou ICMS 20% + PIS/COFINS 29,25%)
    // sobre o líquido é composição de custo do CISSPoder, não erro.
    const uc = /^UC\b/i.test(String(l.descricao || '').trim());
    // Alíquotas do próprio XML (BC/V./ALÍQ. ICMS e IPI da aba Dados do
    // XML): PIS+COFINS do item e ICMS pela ALÍQ. ICMS destacada; sem
    // destaque (CST 60) usa o padrão CE 20% + 9,25% já conferido.
    const aliqPisCofins = ((it.pPIS || 0) + (it.pCOFINS || 0)) / 100 || 0.0925;
    const aliqIcms = (it.pICMS || 0) / 100 || 0.20;
    const fmtAliq = (a) => (a * 100).toLocaleString('pt-BR',
      { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const rotuloPisCofins = `PIS ${fmtAliq((it.pPIS || 1.65) / 100)}%`
      + ` + COFINS ${fmtAliq((it.pCOFINS || 7.60) / 100)}%`;
    const grossUpUc = (uc && escolhido.ident && escolhido.qok
      && custoConfereValor && valor !== null && it.liquido > 0)
      ? [{ aliq: aliqPisCofins, rotulo: rotuloPisCofins },
         { aliq: aliqIcms + aliqPisCofins,
           rotulo: `ICMS ${fmtAliq(aliqIcms)}% + ${rotuloPisCofins}` }]
        .filter((g, i, arr) =>
          arr.findIndex((x) => Math.abs(x.aliq - g.aliq) < 1e-9) === i)
        .find((g) => Math.abs(valor - it.liquido / (1 - g.aliq)) <= tolValor) || null
      : null;
    let ok;
    if (transferencia && escolhido.ident && escolhido.qok) ok = true;
    else if (impostoEntrada || grossUpUc || parcialImpostos || semAbatimento) ok = true;
    else if (valor !== null && qtd !== null) {
      ok = (escolhido.vok && escolhido.qok)
        || (escolhido.vok && escolhido.cokEntrada)
        || (escolhido.cokEntrada && qtd <= escolhido.qMax + 0.01);
      // Soma sem vínculo já vem com a quantidade convertida da
      // embalagem (100 UN do BIC): valor integral entrando com
      // quantidade menor é erro de quantidade, mesmo com o custo
      // conferindo com valor ÷ quantidade gravada.
      if (escolhido.agregadoSemVinculo && !escolhido.qok) ok = false;
    } else ok = true; // sem 649 ainda: item identificado na nota
    const detalhe = `${base} · item ${it.cProd} ${it.xProd} · XML: `
      + `${it.qCom} ${it.uCom}, ${moeda(it.liquido)} · entrada: `
      + `${qtd === null ? '—' : qtd} ${l.embal_entrada || ''}, `
      + `${valor === null ? '—' : moeda(valor)}, custo ${moeda(custo)}`
      + (it.itensAgrupados
        ? ` · soma de ${it.itensAgrupados.length} itens do XML do mesmo SKU (`
          + it.itensAgrupados.map((x) => `${x.cProd}: ${x.qtdConvertida} ${l.embal_entrada || ''}`).join(' + ')
          + ') juntados numa linha de entrada'
        : '')
      + (transferencia ? ' · transferência entre lojas (custo de reposição)' : '')
      + (grossUpUc
        ? ` · item UC: valor da compra = líquido do XML ÷ (1 − ${(grossUpUc.aliq * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%) `
          + `(${grossUpUc.rotulo}), gross-up de impostos não creditáveis somado ao custo `
          + 'pelo CISSPoder — quantidade confere, não é erro de entrada'
        : parcialImpostos
          ? ` · valor da compra ${moeda(valor)} entre o preço sem impostos e o líquido do XML: `
            + 'o CISSPoder somou só parte dos tributos do XML (cálculo do ERP)'
          : semAbatimento
            ? ` · valor da compra ${moeda(valor)} sem o desconto/ICMS desonerado de ${moeda(abatimentoXml)} do XML`
            : impostoEntrada
          ? ` · acréscimo de ${moeda(acrescimo)} sobre o líquido do XML `
            + `(${((acrescimo / it.liquido) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%), `
            + 'compatível com imposto recolhido na entrada somado ao custo'
          : '');
    // Análises separadas de quantidade e de custo (caixa do DANFE): fica
    // claro se o erro é de quantidade, de custo ou dos dois.
    const qtdConvertida = it.qCom * (it.fator || 1);
    const qtdPeso = it.pesoEmbalagem ? it.qCom * it.pesoEmbalagem : 0;
    const batePeso = !!(qtd !== null && qtdPeso
      && Math.abs(qtd - qtdPeso) <= Math.max(0.01, Math.abs(qtdPeso) * 0.001)
      && Math.abs(qtd - qtdConvertida) > Math.max(0.01, Math.abs(qtdConvertida) * 0.001));
    const analiseQuantidade = (escolhido.qok ? 'CONFERE — ' : 'NÃO CONFERE — ')
      + `entrada ${qtd === null ? '—' : fmtQtd(qtd)} ${l.embal_entrada || ''} × XML `
      + `${fmtQtd(it.qCom)} ${it.uCom}`
      + (batePeso
        ? ` (${fmtQtd(it.qCom)} × ${fmtQtd(it.pesoEmbalagem)} kg da embalagem = ${fmtQtd(qtdPeso)} kg)`
        : qtdConvertida > it.qCom
          ? ` (${fmtQtd(it.qCom)} × ${fmtQtd(it.fator)} = ${fmtQtd(qtdConvertida)} na embalagem convertida)`
          : it.qTrib && it.qTrib !== it.qCom
            ? ` (quantidade tributável ${fmtQtd(it.qTrib)} ${it.uTrib || ''})`
            : '')
      + (it.itensAgrupados
        ? ` (soma dos itens ${it.itensAgrupados.map((x) => `${x.cProd} (${fmtQtd(x.qtdConvertida)} ${l.embal_entrada || ''})`).join(' + ')} do XML, mesmo SKU)`
        : '')
      + (escolhido.qok ? '.'
        : escolhido.vok && qtd !== null && qtd < escolhido.qMax - 0.01
          ? '; o valor integral do(s) item(ns) do XML entrou, mas a quantidade '
            + 'gravada é menor que a do XML — o custo unitário ficou maior.'
          : qtd !== null && qtd <= escolhido.qMax + 0.01
            ? '; quantidade menor que a do item (SKU derivado/partido só confere se o custo unitário bater).'
            : '; quantidade da entrada maior que a do item no XML.');
    const parcelas = [
      ['valor do item', it.vProd], ['desconto', -it.vDesc],
      ['ICMS desonerado', -it.vICMSDeson], ['ICMS ST', it.vICMSST],
      ['FCP ST', it.vFCPST], ['IPI', it.vIPI],
      ['IPI devolvido', it.vIPIDevol], ['imposto de importação', it.vII],
      ['frete', it.vFrete], ['seguro', it.vSeg],
      ['outras despesas', it.vOutro],
    ].filter(([, v]) => v).map(([n, v]) => `${n} ${v < 0 ? '−' : '+'} ${moeda(Math.abs(v))}`)
      .join(' ');
    const baseRefIcms = it.vProd - it.vDesc;
    const icmsCalculado = it.vBC && it.pICMS ? it.vBC * it.pICMS / 100 : null;
    const reducaoBaseIcms = it.vBC > 0 && baseRefIcms > 0
      && it.vBC < baseRefIcms * 0.995
      ? (1 - it.vBC / baseRefIcms) * 100 : 0;
    const analiseImpostos = `Cálculo de impostos do item: ${parcelas || `valor do item ${moeda(it.vProd)}`}`
      + ` = valor líquido ${moeda(it.liquido)} (mesma composição do total da nota: `
      + 'produtos − desconto − ICMS desonerado + ICMS ST + FCP ST + frete + seguro '
      + '+ outras despesas + II + IPI + IPI devolvido)'
      + `; BC ICMS ${moeda(it.vBC || 0)}, V. ICMS ${moeda(it.vICMS || 0)}, `
      + `ALÍQ. ICMS ${fmtQtd(it.pICMS || 0)}%, V. IPI ${moeda(it.vIPI || 0)}, `
      + `ALÍQ. IPI ${fmtQtd(it.pIPI || 0)}%`
      + (icmsCalculado !== null
        ? Math.abs(icmsCalculado - it.vICMS) <= 0.02
          ? ` (BC ICMS × ALÍQ. ICMS = ${moeda(icmsCalculado)}, confere com o V. ICMS)`
          : ` (atenção: BC ICMS × ALÍQ. ICMS = ${moeda(icmsCalculado)}, difere do V. ICMS `
            + `${moeda(it.vICMS)} — divergência do XML, não da entrada)`
        : '')
      + (reducaoBaseIcms
        ? `; base de ICMS reduzida em ${fmtQtd(reducaoBaseIcms)}% sobre ${moeda(baseRefIcms)}`
          + ` (ICMS efetivo de ${fmtQtd(it.vICMS / baseRefIcms * 100)}% sobre o valor do item)`
        : '')
      + (it.vICMS ? '; ICMS próprio destacado já está dentro do valor do item, não soma de novo' : '')
      + (it.vIPI ? '; V. IPI já está somado no valor líquido' : it.pIPI
        ? '; ALÍQ. IPI sem V. IPI destacado no item' : '')
      + (it.cst ? `; CFOP ${it.cfop}, CST ${it.cst}` : '')
      + (it.vICMSSTRet ? `; ICMS ST já recolhido anteriormente (CST 60): base ${moeda(it.vBCSTRet)}, `
        + `ICMS ST retido ${moeda(it.vICMSSTRet)}, sem destaque de ICMS na nota` : '')
      + (it.vPIS || it.vCOFINS ? `; PIS ${moeda(it.vPIS)}${it.pPIS ? ` (${fmtQtd(it.pPIS)}%)` : ''} e `
        + `COFINS ${moeda(it.vCOFINS)}${it.pCOFINS ? ` (${fmtQtd(it.pCOFINS)}%)` : ''} do fornecedor, já embutidos no preço` : '')
      + (nota.emitUF && nota.destUF ? `; operação ${nota.emitUF === nota.destUF
          ? `interna (${nota.emitUF}→${nota.destUF}), sem DIFAL/antecipação de entrada (só há em operação interestadual)`
          : `interestadual (${nota.emitUF}→${nota.destUF})`}` : '')
      + (it.infAdProd ? `; observação do item no XML: "${it.infAdProd}"` : '')
      + (nota.totais ? `; na nota: produtos ${moeda(nota.totais.vProd)}, desconto ${moeda(nota.totais.vDesc)}, `
        + `ICMS ST ${moeda(nota.totais.vST)}, IPI ${moeda(nota.totais.vIPI)}, total ${moeda(nota.totais.vNF)}` : '')
      + '.';
    // Custo unitário pelo XML usa a quantidade do XML quando ela
    // diverge da gravada (BIC: 396,32 ÷ 100 = 3,96, não ÷ 50 = 7,93).
    const divisorCustoXml = escolhido.qok ? qtd : (escolhido.qMax || qtd);
    const custoXml = divisorCustoXml ? it.liquido / divisorCustoXml : 0;
    const analiseCusto = ((escolhido.vok || impostoEntrada || grossUpUc || parcialImpostos || semAbatimento)
      && (escolhido.cokEntrada || impostoEntrada || grossUpUc || parcialImpostos || semAbatimento)
      && (escolhido.qok || escolhido.cokUnitario
        || impostoEntrada || grossUpUc || parcialImpostos || semAbatimento)
      ? 'CONFERE — ' : 'NÃO CONFERE — ')
      + `valor da compra na entrada ${valor === null ? '—' : moeda(valor)} × valor líquido do XML `
      + `${moeda(it.liquido)}`
      + (valor === null ? '' : Math.abs(acrescimo) <= tolValor
        ? ' (iguais)'
        : ` (diferença de ${moeda(Math.abs(acrescimo))} ${acrescimo > 0 ? 'acima' : 'abaixo'} do XML`
          + `${it.liquido ? `, ${((Math.abs(acrescimo) / Math.abs(it.liquido)) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%` : ''})`)
      + `; custo atual ${moeda(custo)} × custo pelo XML ${divisorCustoXml ? `${moeda(custoXml)} (${moeda(it.liquido)} ÷ ${fmtQtd(divisorCustoXml)})` : '—'}`
      + (custoConfereValor ? `; custo da entrada confere com o valor da compra (${moeda(valor)} ÷ ${fmtQtd(qtd)} = ${moeda(valor / qtd)})` : '')
      + (grossUpUc
        ? `; o acréscimo bate exatamente com o gross-up de item UC (uso e consumo): `
          + `${moeda(it.liquido)} ÷ (1 − ${(grossUpUc.aliq * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%) `
          + `= ${moeda(it.liquido / (1 - grossUpUc.aliq))} (${grossUpUc.rotulo} não creditáveis somados ao custo `
          + 'pelo CISSPoder). Não é imposto recolhido na entrada nem valor pago a mais ao fornecedor '
          + '(o total da nota é o líquido do XML) e a quantidade confere — não é erro de entrada; '
          + 'se o custo do UC não deve carregar esse gross-up, é a parametrização fiscal do produto no CISSPoder.'
        : parcialImpostos
          ? '; o custo da entrada fica entre o preço sem impostos e o líquido do XML (o CISSPoder somou só parte do IPI/ICMS ST) — não é erro de digitação.'
          : semAbatimento
            ? '; o custo da entrada não abateu o desconto/ICMS desonerado do XML — quantidade e custo conferem entre si.'
            : impostoEntrada
          ? '; o acréscimo é compatível com imposto recolhido na entrada (ICMS ST/antecipação) '
            + 'somado ao custo pelo CISSPoder, que não consta no XML nem no total da nota — não é erro de entrada.'
          : '.');
    const analise = { quantidade: analiseQuantidade, custo: analiseCusto,
      impostos: analiseImpostos, impostoEntrada, grossUpUc: !!grossUpUc,
      parcialImpostos, semAbatimento,
      observacao: !!(grossUpUc || impostoEntrada || parcialImpostos || semAbatimento) };
    const pctDif = it.liquido ? (Math.abs(acrescimo) / Math.abs(it.liquido)) * 100 : 0;
    const explicacaoComponentes = parcialImpostos
      ? `O custo da entrada (${moeda(valor)}) está entre o preço sem impostos (${moeda(it.liquido - impostosXml)}) `
        + `e o líquido do XML (${moeda(it.liquido)}): o CISSPoder somou só parte dos tributos do item `
        + `(${moeda(impostosXml)} de IPI/ICMS ST no XML). A diferença de ${moeda(Math.abs(acrescimo))} `
        + `(${pctDif.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%) vem do cálculo de impostos do ERP, `
        + 'não de digitação: quantidade e custo da entrada conferem entre si.'
      : semAbatimento
        ? `O custo da entrada (${moeda(valor)}) corresponde ao valor do item sem o desconto/ICMS desonerado `
          + `de ${moeda(abatimentoXml)} do XML (líquido ${moeda(it.liquido)}). Quantidade e custo conferem; `
          + `o custo ficou ${moeda(acrescimo)} acima do líquido do XML — conferir se o desconto deve entrar no custo.`
        : '';
    if (ok) {
      return { texto: 'XML OK', classe: 'ok', detalhe, nota, item: it,
        motivos: explicacaoComponentes ? [explicacaoComponentes] : [], analise };
    }
    const motivos = [];
    if (!escolhido.ident) {
      motivos.push('IDENTIFICAÇÃO: o item foi localizado por semelhança de descrição/valor, '
        + 'mas o código do fornecedor e o EAN não conferem com o cadastro do SKU.');
    }
    // Valor integral do item entrando com quantidade menor não é
    // SKU derivado: é erro de quantidade (BIC 50 × 100 UN).
    const derivadoOk = !escolhido.vok && escolhido.cokEntrada
      && qtd !== null && qtd <= escolhido.qMax + 0.01;
    if (qtd !== null && !escolhido.qok && !derivadoOk) {
      motivos.push(`QUANTIDADE: ${analiseQuantidade}`);
    }
    if (valor !== null && !escolhido.vok) {
      motivos.push(`CUSTO: ${analiseCusto}`
        + (acrescimo > Math.abs(it.liquido) * 0.10
          ? ' O acréscimo passa de 10% sobre o líquido, acima do compatível com imposto de entrada.'
          : ''));
    } else if (custo && qtd && !escolhido.cokEntrada && !escolhido.cokUnitario) {
      motivos.push(`CUSTO: ${analiseCusto}`);
    }
    if (transferencia && escolhido.ident && !escolhido.qok) {
      motivos.push('QUANTIDADE: é transferência entre lojas, mas a quantidade da entrada '
        + 'não confere com a quantidade do item no XML.');
    }
    if (!motivos.length) {
      motivos.push('A combinação de quantidade, valor da compra e custo atual '
        + 'da entrada não confere com o item correspondente do XML.');
    }
    const temQtd = motivos.some((m) => m.startsWith('QUANTIDADE'));
    const temCusto = motivos.some((m) => m.startsWith('CUSTO'));
    analise.tipo = temQtd && temCusto ? 'QUANTIDADE E CUSTO'
      : temQtd ? 'QUANTIDADE' : temCusto ? 'CUSTO' : 'IDENTIFICAÇÃO';
    return { texto: 'ERRO DE ENTRADA', classe: 'erro', detalhe, nota, item: it, motivos, analise };
  }

  async function carregarConfrontoXml() {
    const snapshot = [...linhas];
    const chaveCarga = snapshot.map((l) => l.id).join(',');
    if (!snapshot.length || chaveCarga === xmlCargaChave) return;
    xmlCargaChave = chaveCarga;
    xmlConfrontoEstado = 'carregando';
    mapaXml = new Map();
    try {
      // notas distintas da tela -> metadados no Radar XML pela chave
      const notas = new Map();
      for (const l of snapshot) {
        const chave = chaveNotaDe(l);
        if (chave && !notas.has(chave)) notas.set(chave, l);
      }
      const candidatos = await emParalelo([...notas.entries()], 6,
        async ([chave, l]) => {
          const serie = (inteiroDe(l.serie_nf) || '0').padStart(3, '0');
          const nnf = inteiroDe(l.numero_nf).padStart(9, '0');
          const { data, error } = await sb.from('xml_baixados')
            .select('id, loja_id, chave')
            .eq('loja_id', lojaIdDe(l))
            .like('chave', `______%55${serie}${nnf}%`)
            .limit(20);
          if (error) throw new Error(error.message);
          return [chave, data || []];
        });
      const idsXml = [...new Set(candidatos.flatMap(([, rows]) => rows.map((r) => r.id)))];
      const xmlPorId = new Map();
      for (let i = 0; i < idsXml.length; i += 40) {
        const { data, error } = await sb.from('xml_baixados')
          .select('id, loja_id, chave, xml')
          .in('id', idsXml.slice(i, i + 40));
        if (error) throw new Error(error.message);
        for (const row of data || []) xmlPorId.set(row.id, analisarXmlNota(row));
      }
      const notasPorChave = new Map(candidatos.map(([chave, rows]) => [
        chave, rows.map((r) => xmlPorId.get(r.id)).filter(Boolean)
          .filter((n) => `${n.loja_id}|${n.serie}|${n.nnf}` === chave),
      ]));

      // fornecedor (CNPJ) + EANs + código do produto no fornecedor
      const codigos = [...new Set(snapshot
        .map((l) => String(l.cod_fornecedor || '').trim()).filter(Boolean))];
      const fornPorCodigo = new Map();
      for (let i = 0; i < codigos.length; i += 100) {
        const { data, error } = await sb.from('fornecedores')
          .select('id, codigo_fornecedor, razao_social, cnpj_cpf')
          .in('codigo_fornecedor', codigos.slice(i, i + 100));
        if (error) throw new Error(error.message);
        for (const f of data || []) fornPorCodigo.set(String(f.codigo_fornecedor), f);
      }
      const produtoIds = [...new Set(snapshot.map((l) => l.produto_id).filter(Boolean))];
      const eansPorProduto = new Map();
      const codigoPpf = new Map();
      const juntarEan = (produtoId, ean) => {
        const d = soDig(ean);
        if (!produtoId || !d) return;
        if (!eansPorProduto.has(produtoId)) eansPorProduto.set(produtoId, new Set());
        eansPorProduto.get(produtoId).add(d);
      };
      for (const l of snapshot) {
        juntarEan(l.produto_id, referencias?.porSku.get(String(l.sku || ''))?.ean);
      }
      for (let i = 0; i < produtoIds.length; i += 100) {
        const lote = produtoIds.slice(i, i + 100);
        const [eans, ppf] = await Promise.all([
          sb.from('produto_eans').select('produto_id, ean').in('produto_id', lote),
          sb.from('produto_por_fornecedor')
            .select('produto_id, fornecedor_id, codigo_produto_fornecedor')
            .in('produto_id', lote),
        ]);
        if (eans.error) throw new Error(eans.error.message);
        if (ppf.error) throw new Error(ppf.error.message);
        for (const e of eans.data || []) juntarEan(e.produto_id, e.ean);
        for (const x of ppf.data || []) {
          if (x.codigo_produto_fornecedor) {
            const chavePpf = `${x.produto_id}|${x.fornecedor_id}`;
            if (!codigoPpf.has(chavePpf)) codigoPpf.set(chavePpf, []);
            codigoPpf.get(chavePpf).push(String(x.codigo_produto_fornecedor).trim());
          }
        }
      }

      const resultado = new Map();
      for (const l of snapshot) {
        const fornecedor = fornPorCodigo.get(String(l.cod_fornecedor || '').trim());
        const cnpjForn = soDig(fornecedor?.cnpj_cpf);
        const nomeForn = String(l.fornecedor || '').toUpperCase()
          .replace(/[^A-Z0-9]/g, '');
        const candidatas = notasPorChave.get(chaveNotaDe(l)) || [];
        const nota = candidatas.map((n) => {
          let pontos = 0;
          if (cnpjForn && n.emitCnpj === cnpjForn) pontos = 3;
          else if (cnpjForn && n.emitCnpj.slice(0, 8) === cnpjForn.slice(0, 8)) pontos = 2;
          else if (nomeForn && n.emitNome.toUpperCase().replace(/[^A-Z0-9]/g, '')
            .slice(0, 12) && nomeForn.includes(
              n.emitNome.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12))) pontos = 1;
          return { n, pontos };
        }).sort((a, b) => b.pontos - a.pontos)
          .find((x, i, arr) => x.pontos > 0 || arr.length === 1)?.n || null;
        resultado.set(l.id, confrontarLinhaXml(l, nota, fornecedor,
          eansPorProduto.get(l.produto_id) || new Set(),
          fornecedor ? codigoPpf.get(`${l.produto_id}|${fornecedor.id}`) : null));
      }
      if (xmlCargaChave !== chaveCarga) return; // trocou de dia no caminho
      mapaXml = resultado;
      xmlConfrontoEstado = 'pronto';
      desenhar(true);
    } catch (erro) {
      if (xmlCargaChave !== chaveCarga) return;
      xmlCargaChave = '';
      xmlConfrontoEstado = 'erro';
      ui.toast(`Aviso: confronto com o XML não carregou (${erro.message}).`, 'erro');
      desenhar(true);
    }
  }

  function celulaXml(l) {
    const r = confrontoDe(l);
    if (!r) {
      return '<span class="diag alerta" title="Confrontando com o Radar XML…">XML…</span>';
    }
    const estilo = r.classe === 'ok'
      ? 'background:#15803d;color:#ffffff'
      : r.classe === 'erro'
        ? 'background:#dc2626;color:#ffffff'
        : 'background:#64748b;color:#ffffff';
    return `<span class="diag" style="${estilo}" title="${ui.esc(r.detalhe)}">${r.texto}</span>`;
  }

  function contextoRegra(l) {
    const refs = referencias || {
      porSku: new Map(), tabeladoPorProduto: new Map(), tabeladoPorSku: new Map(),
      curvaA: new Set(), curvaAPerfumaria: new Set(),
    };
    const prod = refs.porSku.get(String(l.sku || '')) || {};
    const tabelado = String(l.cod_fornecedor || '').trim() === '14'
      ? (refs.tabeladoPorProduto.get(l.produto_id)
        || refs.tabeladoPorSku.get(String(l.sku || '')) || null)
      : null;
    return { categoria: prod.categoria || '', familia: prod.familia || '', tabelado,
      curvaA: refs.curvaA.has(String(l.sku || '')),
      curvaAPerfumaria: refs.curvaAPerfumaria.has(String(l.sku || '')) };
  }

  // opções de Categoria/Subcategoria/Família a partir dos produtos da tela;
  // subcategoria e família estreitam conforme a categoria escolhida
  function preencherClassificacoes() {
    const refs = referencias?.porSku || new Map();
    const cats = new Set(); const subs = new Set(); const fams = new Set();
    for (const l of linhas) {
      const p = refs.get(String(l.sku || '')) || {};
      if (p.categoria) cats.add(p.categoria);
      if (!categoriaFiltro || p.categoria === categoriaFiltro) {
        if (p.subcategoria) subs.add(p.subcategoria);
        if (p.familia) fams.add(p.familia);
      }
    }
    const preencher = (sel, valores, atual) => {
      if (!sel) return atual;
      const ordenados = [...valores].sort((a, b) => a.localeCompare(b, 'pt-BR'));
      sel.innerHTML = '<option value="">Todas</option>'
        + ordenados.map((v) => `<option value="${ui.esc(v)}">${ui.esc(v)}</option>`).join('');
      sel.value = ordenados.includes(atual) ? atual : '';
      return sel.value;
    };
    categoriaFiltro = preencher(selCategoria, cats, categoriaFiltro);
    subcategoriaFiltro = preencher(selSubcategoria, subs, subcategoriaFiltro);
    familiaFiltro = preencher(selFamilia, fams, familiaFiltro);
    preencher(catSelCategoria, cats, categoriaFiltro);
    preencher(catSelSubcategoria, subs, subcategoriaFiltro);
    if (listaFamilias) {
      listaFamilias.innerHTML = [...fams]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .map((v) => `<option value="${ui.esc(v)}"></option>`).join('');
    }
    if (catCampoFamilia && document.activeElement !== catCampoFamilia) {
      catCampoFamilia.value = familiaFiltro;
    }
  }

  function preencherFornecedores() {
    if (!listaFornecedores) return;

    const mapa = new Map();
    for (const l of linhas) {
      const codigo = (l.cod_fornecedor || '').trim();
      const nome = (l.fornecedor || '').trim();
      if (!codigo && !nome) continue;
      const chave = codigo || nome;
      if (!mapa.has(chave)) {
        mapa.set(chave, codigo && nome ? `${codigo} - ${nome}` : (nome || codigo));
      }
    }

    const opcoes = Array.from(mapa.values())
      .sort((a, b) => a.localeCompare(b, 'pt-BR'))
      .map((texto) => `<option value="${ui.esc(texto)}"></option>`)
      .join('');

    listaFornecedores.innerHTML = opcoes;
  }

  function limitePeriodo() {
    if (periodo === 'todos') return null;
    const hoje = new Date();
    if (periodo === 'mes') {
      return new Date(hoje.getFullYear(), hoje.getMonth(), 1);
    }
    const dias = Number(periodo);
    return new Date(hoje.getTime() - dias * 86400000);
  }

  let mapaDivergentes = null;

  function chaveDataSku(l) {
    return `${String(l.data || '').slice(0, 10)}|${l.sku}`;
  }

  function calcularDivergentes() {
    if (mapaDivergentes) return mapaDivergentes;

    const grupos = new Map();
    for (const l of linhas) {
      const chave = chaveDataSku(l);
      if (!grupos.has(chave)) grupos.set(chave, new Set());
      grupos.get(chave).add((Number(l.custo_atual) || 0).toFixed(2));
    }

    mapaDivergentes = new Set();
    for (const [chave, custos] of grupos) {
      if (custos.size > 1) mapaDivergentes.add(chave);
    }

    return mapaDivergentes;
  }

  function passaNaVariacao(l) {
    const diferenca = (Number(l.custo_atual) || 0) - (Number(l.custo_anterior) || 0);
    const praticada = Number(l.margem_praticada) || 0;
    const cadastrada = Number(l.margem_lucro) || 0;

    if (variacao === 'prejuizo') return praticada < 0;
    if (variacao === 'custo_maior') return diferenca > 0;
    if (variacao === 'custo_menor') return diferenca < 0;
    if (variacao === 'custo_divergente') return calcularDivergentes().has(chaveDataSku(l));
    if (variacao === 'margem_menor') return praticada < cadastrada;
    if (variacao === 'margem_maior') return praticada > cadastrada;
    if (variacao === 'margem_abaixo_10') return praticada < 10;
    if (variacao === 'margem_10_20') return praticada >= 10 && praticada < 20;
    if (variacao === 'margem_20_30') return praticada >= 20 && praticada < 30;
    if (variacao === 'margem_abaixo_30') return praticada < 30;
    if (variacao === 'margem_50_70') return praticada > 50 && praticada < 70;
    if (variacao === 'margem_70_90') return praticada >= 70 && praticada < 90;
    if (variacao === 'margem_acima_90') return praticada >= 90;
    if (variacao === 'margem_acima_50') return praticada > 50;
    return true;
  }

  const statusXmlDe = (l) => confrontoDe(l)?.texto || 'XML…';
  const cfopDe = (l) => String(confrontoDe(l)?.item?.cfop || '').trim();
  function diagnosticoDe(l, np = null) {
    const calculo = np || calcularNovoPreco(l, Number(l.custo_anterior) || 0,
      Number(l.custo_atual) || 0, contextoRegra(l));
    if (calculo.diagnostico) return 'custo_tabelado';
    const praticada = Number(l.margem_praticada) || 0;
    const alvoMargem = Number(l.margem_lucro) || 0;
    if (praticada < 0) return 'prejuizo';
    if (praticada < alvoMargem) return 'abaixo';
    return 'adequada';
  }

  function desenharResumoDia() {
    if (!resumoDia) return;
    const contagens = { ok: 0, erro: 0, sem: 0, pendente: 0, abaixo: 0, custoSubiu: 0 };
    for (const l of linhas) {
      if (linhasOcultas.has(l.id)) continue;
      const status = statusXmlDe(l);
      if (status === 'XML OK') contagens.ok += 1;
      else if (status === 'ERRO DE ENTRADA') contagens.erro += 1;
      else if (status === 'SEM XML') contagens.sem += 1;
      else contagens.pendente += 1;
      if (diagnosticoDe(l) === 'abaixo') contagens.abaixo += 1;
      if ((Number(l.custo_atual) || 0) > (Number(l.custo_anterior) || 0)) {
        contagens.custoSubiu += 1;
      }
    }
    const botao = (acao, rotulo, valor, classe = '') => {
      const ativo = (acao === 'xml' && xmlFiltro === valor)
        || (acao === 'diagnostico' && diagnosticoFiltro === valor)
        || (acao === 'variacao' && variacao === valor);
      return `<button type="button" class="${classe}${ativo ? ' ativo' : ''}"
        data-resumo-acao="${acao}" data-resumo-valor="${ui.esc(valor)}"
        aria-pressed="${ativo}" title="Clique para filtrar; clique de novo para limpar">${rotulo}</button>`;
    };
    resumoDia.innerHTML = `<span class="rotulo">Resumo do dia:</span>`
      + botao('xml', `XML OK ${ui.num(contagens.ok, 0)}`, 'XML OK', 'ok')
      + botao('xml', `ERRO DE ENTRADA ${ui.num(contagens.erro, 0)}`, 'ERRO DE ENTRADA', 'erro')
      + botao('xml', `SEM XML ${ui.num(contagens.sem, 0)}`, 'SEM XML')
      + (contagens.pendente
        ? botao('xml', `Confrontando ${ui.num(contagens.pendente, 0)}`, 'XML…') : '')
      + botao('diagnostico', `Abaixo da margem ${ui.num(contagens.abaixo, 0)}`, 'abaixo')
      + botao('variacao', `Custo subiu ${ui.num(contagens.custoSubiu, 0)}`, 'custo_maior');
    for (const b of resumoDia.querySelectorAll('[data-resumo-acao]')) {
      b.addEventListener('click', () => {
        const { resumoAcao: acao, resumoValor: valor } = b.dataset;
        if (acao === 'xml') {
          xmlFiltro = xmlFiltro === valor ? '' : valor;
          if (selXml) selXml.value = xmlFiltro;
        } else if (acao === 'diagnostico') {
          diagnosticoFiltro = diagnosticoFiltro === valor ? '' : valor;
          if (selDiagnostico) selDiagnostico.value = diagnosticoFiltro;
        } else if (acao === 'variacao') {
          variacao = variacao === valor ? '' : valor;
          if (selVariacao) selVariacao.value = variacao;
        }
        desenhar();
      });
    }
  }

  function filtradas() {
    const skuTexto = skuFiltro.trim().toLowerCase();
    const descTexto = descricaoFiltro.trim().toLowerCase();
    const fornTexto = fornecedorFiltro.trim().toLowerCase();
    const limite = limitePeriodo();

    const lista = linhas.filter((l) => {
      if (linhasOcultas.has(l.id)) return false;
      if (lojaFiltro && (l.loja || '') !== lojaFiltro) return false;

      if (dataFiltro && String(l.data || '').slice(0, 10) !== dataFiltro) return false;

      if (limite) {
        const d = new Date(`${String(l.data).slice(0, 10)}T00:00:00`);
        if (d < limite) return false;
      }

      if (variacao && !passaNaVariacao(l)) return false;

      if (categoriaFiltro || subcategoriaFiltro || familiaFiltro) {
        const p = referencias?.porSku.get(String(l.sku || '')) || {};
        if (categoriaFiltro && p.categoria !== categoriaFiltro) return false;
        if (subcategoriaFiltro && p.subcategoria !== subcategoriaFiltro) return false;
        if (familiaFiltro && !(p.familia || '').toLowerCase().includes(familiaFiltro.toLowerCase())) return false;
      }

      if (skuTexto && !String(l.sku || '').toLowerCase().includes(skuTexto)) return false;

      if (descTexto
        && !String(l.descricao || '').toLowerCase().includes(descTexto)) return false;

      if (fornTexto) {
        const codigo = String(l.cod_fornecedor || '').toLowerCase();
        const nome = String(l.fornecedor || '').toLowerCase();
        const combina = codigo.includes(fornTexto) || nome.includes(fornTexto)
          || `${codigo} - ${nome}`.includes(fornTexto);
        if (!combina) return false;
      }

      if (xmlFiltro && statusXmlDe(l) !== xmlFiltro) return false;
      if (cfopFiltro && !cfopDe(l).includes(cfopFiltro)) return false;
      if (diagnosticoFiltro || regraFiltro) {
        const np = calcularNovoPreco(l, Number(l.custo_anterior) || 0,
          Number(l.custo_atual) || 0, contextoRegra(l));
        if (diagnosticoFiltro && diagnosticoDe(l, np) !== diagnosticoFiltro) return false;
        if (regraFiltro === 'sem_regra' && np.regra !== null) return false;
        if (regraFiltro && regraFiltro !== 'sem_regra'
            && String(np.regra || '') !== regraFiltro) return false;
      }

      return true;
    });

    if (ordenar === 'gerencial_dif') {
      const diferente = (l) => {
        const gerencial = Number(l.custo_gerencial);
        if (!Number.isFinite(gerencial)) return false;
        const atual = Number(l.custo_atual) || 0;
        return Number(gerencial.toFixed(2)) !== Number(atual.toFixed(2));
      };

      return lista
        .filter(diferente)
        .sort((a, b) => Math.abs((Number(b.custo_gerencial) || 0)
          - (Number(b.custo_atual) || 0))
          - Math.abs((Number(a.custo_gerencial) || 0)
            - (Number(a.custo_atual) || 0)));
    }

    if (ordenar === 'sku') {
      return lista.sort((a, b) => String(a.sku).localeCompare(String(b.sku)));
    }
    if (ordenar === 'ordem_margem_menor') {
      return lista.sort((a, b) => (Number(a.margem_praticada) || 0)
        - (Number(b.margem_praticada) || 0));
    }
    if (ordenar === 'ordem_margem_maior') {
      return lista.sort((a, b) => (Number(b.margem_praticada) || 0)
        - (Number(a.margem_praticada) || 0));
    }
    if (ordenar === 'diferenca') {
      const diferencaDe = (l) => (Number(l.custo_atual) || 0)
        - (Number(l.custo_anterior) || 0);
      return lista.sort((a, b) => diferencaDe(b) - diferencaDe(a));
    }
    if (ordenar === 'variacao') {
      const variacaoDe = (l) => {
        const anterior = Number(l.custo_anterior) || 0;
        const atual = Number(l.custo_atual) || 0;
        return anterior ? ((atual - anterior) / anterior) * 100 : -Infinity;
      };
      return lista.sort((a, b) => variacaoDe(b) - variacaoDe(a));
    }
    return lista;
  }

  // Toda chamada comum (filtro, carga, dia) volta para as primeiras 100;
  // só o botão "Carregar mais" mantém e amplia o que já está exibido.
  function desenhar(manterExibidas = false) {
    if (!manterExibidas) exibidas = PAGINA;
    const lista = filtradas();
    const visiveis = lista.slice(0, exibidas);
    if (linhaClicadaId && !visiveis.some((l) => l.id === linhaClicadaId)) linhaClicadaId = null;
    atualizarBotoesSelecionada();
    desenharResumoDia();
    resumo.textContent = `${ui.num(lista.length, 0)} linha(s)`;

    if (!lista.length) {
      alvo.innerHTML = ui.vazio('Nenhum registro. Use "Adicionar linha" ou "Importar lista".');
      desenharBonificacoes();
      desenharErrosEntradas();
      return;
    }

    const partesFiltro = [
      skuFiltro ? `SKU “${skuFiltro}”` : '',
      descricaoFiltro ? `descrição “${descricaoFiltro}”` : '',
      fornecedorFiltro ? `fornecedor “${fornecedorFiltro}”` : '',
    ].filter(Boolean);

    const resumoFiltros = partesFiltro.length ? ` · filtro: ${partesFiltro.join(' · ')}` : '';

    alvo.innerHTML = tabelaAnaliseHtml(lista, visiveis);
    ligar(alvo);
    desenharBonificacoes();
  }

  // Mesma tabela da Análise de alteração de preço, reaproveitada na aba
  // Bonificações (mesmas colunas, rodapé e botões CP/marcar).
  function tabelaAnaliseHtml(lista, visiveis) {
    agendarHistoricoCusto(visiveis);
    const variacaoCusto = lista.reduce((s, l) => s + (
      (Number(l.custo_atual) || 0) - (Number(l.custo_anterior) || 0)), 0);

    return `
      <div class="tabela-rolagem"><table class="tabela-relatorio">
        <thead>
          <tr>
            <th class="col-marcar col-fixa col-fixa-1">Loja<br>Regra</th>
            <th class="col-fixa col-fixa-2">SKU / EAN</th>
            <th class="col-fixa col-fixa-3">Descrição do Produto</th>
            <th>NFE<br>Entrada</th>
            <th>XML<br>Entrada</th>
            <th class="num">XML</th>
            <th>CFOP</th>
            <th class="num">Novo<br>Preço</th>
            <th class="num estreita col-dif">Sugestão<br>Diferença</th>
            <th class="num">Custo<br>gerencial</th>
            <th class="num">Custo<br>anterior</th>
            <th class="num">Custo<br>atual</th>
            <th class="num estreita col-dif">Difere.<br>At-Ant.</th>
            <th class="num estreita col-var">Variação<br>(%)</th>
            <th class="num estreita col-margem">Margem<br>alvo</th>
            <th class="num estreita col-margem">Margem<br>praticada</th>
            <th class="num">Sugestão<br>de preço</th>
                        <th class="num">Preço<br>on-line</th>
            <th class="num">P. on-line<br>- cust. ant.</th>
            <th class="num">Diagnóstico</th>
            <th class="col-fornecedor">Fornecedor</th>
          </tr>
        </thead>
        <tbody>
          ${visiveis.map((l) => {
            const anterior = Number(l.custo_anterior) || 0;
            const atual = Number(l.custo_atual) || 0;
            const variacaoPct = anterior ? ((atual - anterior) / anterior) * 100 : null;
            const praticada = Number(l.margem_praticada) || 0;
            const alvo = Number(l.margem_lucro) || 0;
            const preco = Number(l.preco_offline) || Number(l.preco_online) || 0;
            const prejuizo = praticada < 0 ? atual - preco : 0;
            const np = calcularNovoPreco(l, anterior, atual, contextoRegra(l));
            const prodRef = referencias?.porSku.get(String(l.sku || '')) || {};
            const eanBruto = String(prodRef.ean || l.ean
              || confrontoDe(l)?.item?.cEAN || confrontoDe(l)?.item?.cEANTrib || '')
              .replace(/\D/g, '');
            const eanLinha = eanBruto && !/^0+$/.test(eanBruto)
              && eanBruto !== String(l.sku || '') ? eanBruto : '';
            const catFam = [prodRef.categoria || l.categoria,
              prodRef.familia || l.familia].filter(Boolean).join(' · ');
            const fornecedorLinha = [String(l.cod_fornecedor || '').trim(),
              String(l.fornecedor || '').trim()].filter((v) => v && v !== '—')
              .join(' - ') || '—';
            const nfLinha = l.numero_nf
              ? `NF ${l.numero_nf}/${l.serie_nf || '—'}` : '';
            const alertaCusto = alertaCustoDe(l);
            const classeAlerta = alertaCusto ? ' alerta-custo' : '';
            const tituloAlerta = alertaCusto
              ? ` title="${ui.esc(tituloAlertaCusto(alertaCusto))}"` : '';

            return `<tr tabindex="-1" class="${l.marcado ? 'linha-marcada' : ''}${l.id === linhaClicadaId ? ' linha-selecionada' : ''}"${l.id === linhaClicadaId ? ' style="outline:2px solid #2563eb;outline-offset:-2px"' : ''}
              data-id="${ui.esc(l.id || '')}"
              data-produto="${ui.esc(l.produto_id || '')}"
              data-loja="${ui.esc(l.loja_id || '')}"
              data-sku="${ui.esc(l.sku || '')}"
              data-descricao="${ui.esc(l.descricao || '')}"
              data-custo-atual="${l.custo_atual ?? ''}"
              data-preco-online="${l.preco_online ?? ''}"
              data-novo-preco="${np.novo ?? ''}">
            <td class="col-marcar col-fixa col-fixa-1"><div style="display:flex;flex-direction:column;align-items:center;gap:2px"><span>${ui.esc(siglaLoja(l.loja))}</span>${podeEditar && !l.sinteticaBonif
              ? `<button type="button" class="marcar ${l.marcado ? 'on' : ''}"
                   data-marcar="${ui.esc(l.id)}" title="Regra ${
                     np.regra === null ? '—' : String(np.regra).padStart(2, '0')} · ${
                     l.marcado ? 'Desmarcar linha' : 'Marcar linha em azul'}">${
                     np.regra === null ? '—' : String(np.regra).padStart(2, '0')}</button>`
              : `<span class="marcar" title="Regra ${
                     np.regra === null ? '—' : String(np.regra).padStart(2, '0')}">${
                     np.regra === null ? '—' : String(np.regra).padStart(2, '0')}</span>`}</div></td>
            <td class="mono col-fixa col-fixa-2"><b>${ui.esc(l.sku || '')}</b>${eanLinha
              ? `<span class="sub-linha">${ui.esc(eanLinha)}</span>` : ''}</td>
            <td class="col-fixa col-fixa-3">${ui.esc(l.descricao || '')}${catFam
              ? `<span class="sub-linha">${ui.esc(catFam)}</span>` : ''}</td>
            <td>${ui.esc(l.embal_entrada || '—')} @ ${l.qtd_nf_entrada === null || l.qtd_nf_entrada === undefined
              ? '—' : Number(l.qtd_nf_entrada).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}</td>
            <td>${(() => { const item = confrontoDe(l)?.item;
              return item ? `${ui.esc(item.uCom || '—')} @ ${Number(item.qCom || 0)
                .toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
                : '—'; })()}</td>
            <td>${celulaXml(l)}</td>
            <td class="mono">${ui.esc(confrontoDe(l)?.item?.cfop || '—')}
              <button type="button" class="marcar" data-copiar="${ui.esc(l.id)}"
                title="Copiar linha: SKU, descrição, custo atual, VENDA, novo preço">CP</button></td>
            ${(() => {
              const fmt = (v) => (v === null ? '—' : moeda(v));
              const estilo = !alertaCusto && np.cor
                ? ` style="background:${np.cor};color:${np.texto}"` : '';
              return `<td class="num${classeAlerta}"${estilo}${tituloAlerta}>${fmt(np.novo)}</td>`
                + `<td class="num${classeAlerta}"${estilo}${tituloAlerta}>${fmt(np.sugestao)}`
                + ` <button type="button" class="marcar" data-ocultar="${ui.esc(l.id)}"`
                + ` style="min-width:16px;height:16px;padding:0 3px;font-size:10px"`
                + ` title="Excluir linha só da tabela (não exclui do banco)">x</button></td>`;
            })()}
            <td class="num">${l.custo_gerencial === null ? '—' : moeda(l.custo_gerencial)}</td>
            <td class="num">${l.custo_anterior === null ? '—' : moeda(l.custo_anterior)}</td>
            <td class="num forte${classeAlerta}"${tituloAlerta}>${l.custo_atual === null ? '—' : moeda(l.custo_atual)}</td>
            <td class="num estreita col-dif">${l.custo_anterior === null || l.custo_atual === null ? '—'
              : (() => {
                const dif = atual - anterior;
                if (!dif) return '<span class="variacao">R$ 0,00</span>';
                const classe = dif < 0 ? 'alta' : 'baixa';
                const sinal = dif > 0 ? '+' : '−';
                return `<span class="variacao ${classe}">${sinal}${moeda(Math.abs(dif))}</span>`;
              })()}</td>
            <td class="num estreita col-var">${variacaoPct === null ? '—'
              : `<span class="variacao ${variacaoPct > 0 ? 'alta' : variacaoPct < 0 ? 'baixa' : ''}">${
                variacaoPct > 0 ? '+' : ''}${
                variacaoPct.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%</span>`}</td>
            <td class="num estreita col-margem">${pct(l.margem_lucro)}</td>
            <td class="num estreita col-margem ${praticada < alvo ? 'abaixo' : ''}">${
              pct(l.margem_praticada)}</td>
            <td class="num">${l.sugestao_preco === null ? '—' : moeda(l.sugestao_preco)}</td>
            <td class="num">${l.preco_online === null ? '—' : moeda(l.preco_online)}</td>
            <td class="num">${(() => { const d = difOnAnt(l); return d === null ? '—' : moeda(d); })()}</td>
            <td>${np.diagnostico
              ? `<span class="diag" style="background:#dc2626;color:#ffffff">${np.diagnostico}</span>`
              : praticada < 0
                ? `<span class="diag ruim">Prejuízo Direto (-${moeda(prejuizo)}/un)</span>`
                : praticada < alvo
                  ? '<span class="diag alerta">Abaixo da margem alvo</span>'
                  : '<span class="diag ok">Margem adequada</span>'}</td>
            <td class="col-fornecedor">${ui.esc(fornecedorLinha)}${nfLinha
              ? `<span class="sub-linha">${ui.esc(nfLinha)}</span>` : ''}</td>
          </tr>`;
          }).join('')}
        </tbody>
        <tfoot><tr>
          <th colspan="11" class="num">Variação total de custo</th>
          <th colspan="10" class="num">${moeda(variacaoCusto)}</th>
        </tr></tfoot>
      </table></div>
      ${visiveis.length < lista.length ? `<div style="display:flex;justify-content:center;margin-top:12px">
        <button type="button" class="botao-pequeno" id="carregar-mais">
          Carregar mais (${visiveis.length} de ${lista.length})</button></div>` : ''}`;

  }

  // Aba Bonificações: itens de remessa em bonificação (CFOP 5910 dentro
  // do estado / 6910 fora do estado) referentes ao dia selecionado na aba
  // Análise de Preço, na mesma tabela da Análise de alteração de preço.
  // Entram (a) as linhas da Análise do dia cujo item confrontado no XML é
  // 5910/6910 (bonificação dentro de nota de venda) e (b) os itens
  // 5910/6910 dos XMLs emitidos no dia que não têm linha na Análise (nota
  // só de bonificação não entra na Análise), montados do XML + cadastro.
  // Item com linha na Análise em outro dia não duplica: aparece no dia da
  // entrada, pela linha da Análise.
  async function carregarBonificacoesXml(dataAlvo) {
    bonifCacheData = dataAlvo;
    bonifEstado = 'carregando';
    bonifErro = '';
    try {
      const seguinte = new Date(new Date(`${dataAlvo}T12:00:00Z`).getTime() + 86400000)
        .toISOString().slice(0, 10);
      const { data: rows, error } = await sb.from('xml_baixados')
        .select('id, loja_id, chave, xml, emitida_em')
        .gte('emitida_em', `${dataAlvo}T03:00:00Z`)
        .lt('emitida_em', `${seguinte}T03:00:00Z`)
        .limit(1000);
      if (error) throw new Error(error.message);
      const itensBonif = [];
      for (const row of rows || []) {
        if (!row.xml || !row.xml.includes('<det')) continue;
        const nota = analisarXmlNota(row);
        for (const item of nota.itens) {
          if (['5910', '6910'].includes(String(item.cfop || '').trim())) {
            itensBonif.push({ nota, item });
          }
        }
      }
      if (bonifCacheData !== dataAlvo) return;
      if (!itensBonif.length) {
        bonifListaSintetica = [];
        bonifEstado = 'pronto';
        desenharBonificacoes();
      desenharErrosEntradas();
        return;
      }

      // já tem linha na Análise (em qualquer dia)? então não monta outra
      const nnfs = [...new Set(itensBonif.map(({ nota }) => nota.nnf).filter(Boolean))];
      const { data: linhasNf, error: erroLinhas } = await sb.from('preco_analises')
        .select('id, data, loja_id, sku, numero_nf, serie_nf, valor_compra, qtd_nf_entrada')
        .in('numero_nf', nnfs).limit(1000);
      if (erroLinhas) throw new Error(erroLinhas.message);
      const qMaxDe = (item) => Math.max(...item.quantidades, item.qCom || 0);
      const pendentes = itensBonif.filter(({ nota, item }) =>
        !(linhasNf || []).some((l) =>
          inteiroDe(l.numero_nf) === nota.nnf
          && (inteiroDe(l.serie_nf) || '0') === nota.serie
          && (!l.loja_id || l.loja_id === nota.loja_id)
          && l.valor_compra !== null
          && Math.abs(Number(l.valor_compra) - item.liquido)
            <= Math.max(0.06, Math.abs(item.liquido) * 0.003)
          && (l.qtd_nf_entrada === null
            || Math.abs(Number(l.qtd_nf_entrada) - qMaxDe(item)) <= 0.01
            || Math.abs(Number(l.qtd_nf_entrada) - item.qCom) <= 0.01)));

      // fornecedor pelo CNPJ do emitente (exato, depois raiz = filial)
      const cnpjs = [...new Set(pendentes.map(({ nota }) => nota.emitCnpj).filter(Boolean))];
      const fornPorCnpj = new Map();
      if (cnpjs.length) {
        const { data: forns, error: erroForn } = await sb.from('fornecedores')
          .select('id, codigo_fornecedor, razao_social, cnpj_cpf')
          .in('cnpj_cpf', cnpjs);
        if (erroForn) throw new Error(erroForn.message);
        for (const f of forns || []) fornPorCnpj.set(soDig(f.cnpj_cpf), f);
        for (const cnpj of cnpjs.filter((c) => !fornPorCnpj.has(c))) {
          const { data: filiais } = await sb.from('fornecedores')
            .select('id, codigo_fornecedor, razao_social, cnpj_cpf')
            .ilike('cnpj_cpf', `${cnpj.slice(0, 8)}%`).limit(5);
          if (filiais?.length) fornPorCnpj.set(cnpj, filiais[0]);
        }
      }

      // produto: código do fornecedor (PPF), EAN do XML ou cProd = SKU
      const fornIds = [...new Set([...fornPorCnpj.values()].map((f) => f.id))];
      const cProds = [...new Set(pendentes.map(({ item }) => item.cProd.trim()).filter(Boolean))];
      const eans = [...new Set(pendentes.flatMap(({ item }) =>
        [item.cEAN, item.cEANTrib]).filter((e) => e && !/^0+$/.test(e)))];
      const produtoPorPpf = new Map();
      const produtoPorEan = new Map();
      const produtoPorSku = new Map();
      if (fornIds.length && cProds.length) {
        const { data: ppf, error: erroPpf } = await sb.from('produto_por_fornecedor')
          .select('produto_id, fornecedor_id, codigo_produto_fornecedor')
          .in('fornecedor_id', fornIds)
          .in('codigo_produto_fornecedor', cProds).limit(1000);
        if (erroPpf) throw new Error(erroPpf.message);
        for (const x of ppf || []) {
          produtoPorPpf.set(`${x.fornecedor_id}|${String(x.codigo_produto_fornecedor).trim()}`,
            x.produto_id);
        }
      }
      if (eans.length) {
        const { data: rowsEan, error: erroEan } = await sb.from('produto_eans')
          .select('produto_id, ean').in('ean', eans).limit(1000);
        if (erroEan) throw new Error(erroEan.message);
        for (const x of rowsEan || []) produtoPorEan.set(soDig(x.ean), x.produto_id);
      }
      const skusCProd = cProds.filter((c) => /^\d+$/.test(c));
      const produtoIds = new Set([...produtoPorPpf.values(), ...produtoPorEan.values()]);
      const produtosPorId = new Map();
      if (produtoIds.size || skusCProd.length) {
        const consultas = [];
        if (produtoIds.size) {
          consultas.push(sb.from('produtos')
            .select('id, sku, descricao, ean, categoria_id, familia_id, markup, margem_objetiva, margem_realizada')
            .in('id', [...produtoIds]).limit(1000));
        }
        if (skusCProd.length) {
          consultas.push(sb.from('produtos')
            .select('id, sku, descricao, ean, categoria_id, familia_id, markup, margem_objetiva, margem_realizada')
            .in('sku', skusCProd).limit(1000));
        }
        for (const { data: prods, error: erroProd } of await Promise.all(consultas)) {
          if (erroProd) throw new Error(erroProd.message);
          for (const pr of prods || []) {
            produtosPorId.set(pr.id, pr);
            produtoPorSku.set(String(pr.sku), pr);
          }
        }
      }
      const nomesCatFam = { categoria: new Map(), familia: new Map() };
      for (const [tabela, campo, mapa] of [
        ['arm_categorias', 'categoria_id', nomesCatFam.categoria],
        ['arm_familias', 'familia_id', nomesCatFam.familia],
      ]) {
        const ids = [...new Set([...produtosPorId.values()]
          .map((pr) => pr[campo]).filter(Boolean))];
        if (ids.length) {
          const { data: nomes } = await sb.from(tabela)
            .select('id, descricao').in('id', ids).limit(1000);
          for (const n of nomes || []) mapa.set(n.id, n.descricao || '');
        }
      }
      const ppePorProdutoLoja = new Map();
      if (produtosPorId.size) {
        const { data: ppes, error: erroPpe } = await sb
          .from('produto_por_estabelecimento')
          .select('loja_id, produto_id, preco_online, preco_offline, custo_reposicao, custo_ultima_compra, custo_ultima_entrada')
          .in('produto_id', [...produtosPorId.keys()]).limit(1000);
        if (erroPpe) throw new Error(erroPpe.message);
        for (const x of ppes || []) ppePorProdutoLoja.set(`${x.produto_id}|${x.loja_id}`, x);
      }
      if (bonifCacheData !== dataAlvo) return;

      bonifSinteticas.clear();
      bonifConfronto.clear();
      bonifListaSintetica = pendentes.map(({ nota, item }) => {
        const fornecedor = fornPorCnpj.get(nota.emitCnpj) || null;
        const produtoId = (fornecedor
            && produtoPorPpf.get(`${fornecedor.id}|${item.cProd.trim()}`))
          || produtoPorEan.get(item.cEAN) || produtoPorEan.get(item.cEANTrib)
          || produtoPorSku.get(item.cProd.trim())?.id || null;
        const produto = produtoId ? produtosPorId.get(produtoId) : null;
        const ppe = produtoId
          ? ppePorProdutoLoja.get(`${produtoId}|${nota.loja_id}`) : null;
        const qtd = qMaxDe(item) || item.qCom || 0;
        const custoAtual = qtd ? item.liquido / qtd : 0;
        const custoAnterior = Number(ppe?.custo_ultima_entrada)
          || Number(ppe?.custo_reposicao) || Number(ppe?.custo_ultima_compra)
          || custoAtual;
        const precoOnline = ppe?.preco_online ?? null;
        const precoOffline = ppe?.preco_offline ?? null;
        const preco = Number(precoOffline) || Number(precoOnline) || 0;
        const margemAlvo = Number(produto?.margem_objetiva) || Number(produto?.markup) || 0;
        const linha = {
          id: `xmlbonif:${nota.id}:${item.nItem}`,
          sinteticaBonif: true,
          data: dataAlvo,
          loja_id: nota.loja_id,
          loja: lojas.find((x) => x.id === nota.loja_id)?.nome || '',
          produto_id: produtoId,
          sku: produto ? String(produto.sku) : '—',
          ean: produto?.ean || item.cEAN || item.cEANTrib || '',
          categoria: nomesCatFam.categoria.get(produto?.categoria_id) || '',
          familia: nomesCatFam.familia.get(produto?.familia_id) || '',
          descricao: produto?.descricao || item.xProd,
          embal_entrada: (item.uCom || '').replace(/\d+(?:[.,]\d+)?$/, '') || item.uCom || '—',
          qtd_nf_entrada: qtd,
          valor_compra: item.liquido,
          custo_atual: custoAtual,
          custo_anterior: custoAnterior,
          custo_gerencial: Number(ppe?.custo_reposicao) || custoAnterior,
          margem_lucro: margemAlvo,
          margem_praticada: preco
            ? ((preco - custoAtual) / preco) * 100
            : (Number(produto?.margem_realizada) || 0),
          sugestao_preco: margemAlvo > 0 && margemAlvo < 100
            ? custoAtual / (1 - margemAlvo / 100) : null,
          preco_online: precoOnline,
          preco_offline: precoOffline,
          numero_nf: nota.nnf,
          serie_nf: nota.serie,
          cod_fornecedor: fornecedor?.codigo_fornecedor ?? '—',
          fornecedor: fornecedor?.razao_social || nota.emitNome || '—',
          marcado: false,
        };
        bonifSinteticas.set(linha.id, linha);
        bonifConfronto.set(linha.id, {
          texto: 'XML OK', classe: 'ok', nota, item, motivos: [],
          detalhe: `NF ${nota.nnf}/${nota.serie} · ${nota.emitNome} · item ${item.cProd} `
            + `${item.xProd} · XML: ${item.qCom} ${item.uCom}, ${moeda(item.liquido)} `
            + `· CFOP ${item.cfop} (bonificação; nota sem linha na Análise)`,
        });
        return linha;
      });
      bonifEstado = 'pronto';
    } catch (erro) {
      if (bonifCacheData !== dataAlvo) return;
      bonifEstado = 'erro';
      bonifErro = erro.message;
      bonifListaSintetica = [];
    }
    desenharBonificacoes();
  }

  function desenharBonificacoes() {
    const dia = dataFiltro ? dataFiltro.split('-').reverse().join('/') : '';
    tituloBonificacoes.textContent =
      `Análise de bonificações do dia${dia ? ` ${dia}` : ''}`;
    if (!dataFiltro) {
      resumoBonificacoes.textContent = '0 linha(s)';
      alvoBonificacoes.innerHTML = ui.vazio(
        'Selecione a data na aba Análise de Preço.');
      return;
    }
    if (bonifCacheData !== dataFiltro && bonifEstado !== 'carregando') {
      carregarBonificacoesXml(dataFiltro);
    }
    const confrontoCarregando = xmlConfrontoEstado === 'carregando'
      || xmlConfrontoEstado === 'aguardando';
    if (confrontoCarregando || bonifEstado === 'carregando'
        || bonifCacheData !== dataFiltro) {
      resumoBonificacoes.textContent = 'confrontando XML…';
      alvoBonificacoes.innerHTML = ui.vazio(
        'Confrontando as notas do dia com o Radar XML para identificar as bonificações (CFOP 5910/6910)…');
      return;
    }
    const daAnalise = linhas.filter((l) =>
      String(l.data || '').slice(0, 10) === dataFiltro
      && String(mapaXml.get(l.id)?.item?.cfop || '').split(' + ')
        .some((cf) => ['5910', '6910'].includes(cf.trim())));
    const lista = [...daAnalise, ...bonifListaSintetica]
      .filter((l) => !linhasOcultas.has(l.id)).sort((a, b) =>
      String(a.loja).localeCompare(String(b.loja))
      || (Number(a.cod_fornecedor) || 0) - (Number(b.cod_fornecedor) || 0)
      || (Number(a.numero_nf) || 0) - (Number(b.numero_nf) || 0)
      || String(a.sku).localeCompare(String(b.sku)));
    ultimaListaBonificacoes = lista;
    const notas = new Set(lista.map((l) =>
      `${l.loja_id || l.loja}|${l.numero_nf}|${l.serie_nf}`)).size;
    resumoBonificacoes.textContent =
      `${ui.num(lista.length, 0)} linha(s) · ${ui.num(notas, 0)} nota(s) · CFOP 5910/6910`
      + (xmlConfrontoEstado === 'erro' ? ' · confronto da Análise não carregou' : '')
      + (bonifEstado === 'erro' ? ` · XML do dia não carregou (${bonifErro})` : '');
    alvoBonificacoes.innerHTML = lista.length
      ? tabelaAnaliseHtml(lista, lista)
      : ui.vazio(`Nenhuma bonificação (CFOP 5910/6910) no dia ${dia}.`);
    if (lista.length) ligar(alvoBonificacoes);
  }

  // Aba Erros de Entradas: mesma tabela e mesma data selecionada da aba
  // Bonificações, mostrando só as linhas do dia cujo confronto com o XML
  // resultou em ERRO DE ENTRADA (quantidade e/ou custo divergentes).
  function desenharErrosEntradas() {
    const dia = dataFiltro ? dataFiltro.split('-').reverse().join('/') : '';
    tituloErrosEntradas.textContent =
      `Análise de erros de entradas do dia${dia ? ` ${dia}` : ''}`;
    if (!dataFiltro) {
      ultimaListaErrosEntradas = [];
      resumoErrosEntradas.textContent = '0 linha(s)';
      alvoErrosEntradas.innerHTML = ui.vazio(
        'Selecione a data na aba Análise de Preço.');
      return;
    }
    if (xmlConfrontoEstado === 'carregando' || xmlConfrontoEstado === 'aguardando') {
      ultimaListaErrosEntradas = [];
      resumoErrosEntradas.textContent = 'confrontando XML…';
      alvoErrosEntradas.innerHTML = ui.vazio(
        'Confrontando as notas do dia com o Radar XML para identificar os erros de entradas…');
      return;
    }
    const lista = linhas.filter((l) => !linhasOcultas.has(l.id)
      && String(l.data || '').slice(0, 10) === dataFiltro
      && mapaXml.get(l.id)?.texto === 'ERRO DE ENTRADA')
      .sort((a, b) =>
        String(a.loja).localeCompare(String(b.loja))
        || (Number(a.cod_fornecedor) || 0) - (Number(b.cod_fornecedor) || 0)
        || (Number(a.numero_nf) || 0) - (Number(b.numero_nf) || 0)
        || String(a.sku).localeCompare(String(b.sku)));
    ultimaListaErrosEntradas = lista;
    const notas = new Set(lista.map((l) =>
      `${l.loja_id || l.loja}|${l.numero_nf}|${l.serie_nf}`)).size;
    resumoErrosEntradas.textContent =
      `${ui.num(lista.length, 0)} linha(s) · ${ui.num(notas, 0)} nota(s) · ERRO DE ENTRADA`
      + (xmlConfrontoEstado === 'erro' ? ' · confronto da Análise não carregou' : '');
    alvoErrosEntradas.innerHTML = lista.length
      ? tabelaAnaliseHtml(lista, lista)
      : ui.vazio(xmlConfrontoEstado === 'erro'
        ? 'O confronto com o XML não carregou; não foi possível identificar os erros de entradas do dia.'
        : `Nenhum erro de entrada no dia ${dia}.`);
    if (lista.length) ligar(alvoErrosEntradas);
  }

  // Dados do XML da linha p/ a aba "Dados do XML" do formulário:
  // reaproveita o confronto da coluna XML; sem ele (linha nova ou ainda
  // carregando), localiza a nota no Radar XML e confronta na hora.
  async function dadosXmlDaLinha(l) {
    const pronto = l.id ? confrontoDe(l) : null;
    if (pronto && (pronto.nota || pronto.texto === 'SEM XML')) return pronto;
    if (!inteiroDe(l.numero_nf)) {
      return { texto: 'SEM XML', nota: null, item: null,
        detalhe: 'Informe o Nº nota fiscal e a Série NF na aba Dados do Cadastro.' };
    }
    const achou = await localizarXml(l);
    if (achou.naoEncontrado || achou.apenasResumo) {
      return { texto: 'SEM XML', nota: null, item: null,
        detalhe: achou.apenasResumo
          ? `Só o resumo da NF ${achou.nf}/${achou.serie} foi baixado (chave ${achou.chave}).`
          : `NF ${l.numero_nf}/${l.serie_nf || '—'} não encontrada no Radar XML` };
    }
    const { data: doc, error } = await sb.from('xml_baixados')
      .select('id, loja_id, chave, xml').eq('id', achou.registro.id).single();
    if (error || !doc?.xml) throw new Error(error?.message || 'XML vazio.');
    const nota = analisarXmlNota(doc);
    let fornecedor = null;
    let produtoId = l.produto_id || null;
    const eans = new Set();
    let codigoFornecedor = null;
    if (String(l.cod_fornecedor || '').trim()) {
      const { data } = await sb.from('fornecedores')
        .select('id, codigo_fornecedor, razao_social, cnpj_cpf')
        .eq('codigo_fornecedor', String(l.cod_fornecedor).trim()).limit(1);
      fornecedor = data?.[0] || null;
    }
    if (!produtoId && l.sku) {
      const { data } = await sb.from('produtos').select('id, ean')
        .eq('sku', String(l.sku).trim()).limit(1);
      produtoId = data?.[0]?.id || null;
      if (data?.[0]?.ean) eans.add(soDig(data[0].ean));
    }
    if (produtoId) {
      const [eansResp, ppfResp] = await Promise.all([
        sb.from('produto_eans').select('ean').eq('produto_id', produtoId),
        fornecedor
          ? sb.from('produto_por_fornecedor').select('codigo_produto_fornecedor')
            .eq('produto_id', produtoId).eq('fornecedor_id', fornecedor.id)
          : Promise.resolve({ data: [] }),
      ]);
      for (const e of eansResp.data || []) eans.add(soDig(e.ean));
      codigoFornecedor = (ppfResp.data || [])
        .map((x) => String(x.codigo_produto_fornecedor || '').trim()).filter(Boolean);
    }
    return confrontarLinhaXml(l, nota, fornecedor, eans, codigoFornecedor);
  }

  // ---------------------------------------------------------------- formulário
  function abrirFormulario(registro) {
    const editando = !!registro.id;
    const campo = (rotulo, nome, valor, tipo = 'text', extra = '') => `
      <label class="campo"><span>${rotulo}</span>
        <input name="${nome}" type="${tipo}" value="${ui.esc(valor ?? '')}" ${extra}></label>`;

    const { fechar, corpo } = ui.modal({
      titulo: editando ? 'Editar linha' : 'Adicionar linha',
      largura: '980px',
      corpo: `
        <div class="abas-filtro" role="tablist" style="margin-bottom:14px">
          <button type="button" class="aba-filtro ativa" data-aba-form="versus"
            role="tab">Cadastro Versus XML</button>
          <button type="button" class="aba-filtro" data-aba-form="cadastro"
            role="tab">Dados do Cadastro</button>
          <button type="button" class="aba-filtro" data-aba-form="xml"
            role="tab">Dados do XML</button>
        </div>
        <div id="form-aba-versus">
          <div id="versus-conteudo" class="sub">Consultando o XML da nota no Radar XML…</div>
        </div>
        <div id="form-aba-cadastro" class="oculto">
        <div class="grade grade-3">
          ${campo('Data', 'data', (registro.data || new Date().toISOString()).slice(0, 10), 'date')}
          <label class="campo"><span>Loja</span>
            <select name="loja">
              <option value="">—</option>
              ${lojas.map((l) => `<option value="${ui.esc(l.nome)}" ${
                l.nome === registro.loja ? 'selected' : ''}>${ui.esc(l.nome)}</option>`).join('')}
            </select></label>
          ${campo('Cód. fornecedor', 'cod_fornecedor', registro.cod_fornecedor)}
          ${campo('Descrição fornecedor', 'fornecedor', registro.fornecedor)}
          ${campo('Nº nota fiscal', 'numero_nf', registro.numero_nf)}
          ${campo('Série NF', 'serie_nf', registro.serie_nf)}
          ${campo('SKU', 'sku', registro.sku)}
          ${campo('Descrição', 'descricao', registro.descricao)}
          ${campo('Custo anterior', 'custo_anterior', registro.custo_anterior, 'number', 'step="0.0001"')}
          ${campo('Margem lucro (%)', 'margem_lucro', registro.margem_lucro, 'number', 'step="0.01"')}
          ${campo('Custo atual (NF)', 'custo_atual', registro.custo_atual, 'number', 'step="0.0001"')}
          ${campo('Custo gerencial', 'custo_gerencial', registro.custo_gerencial, 'number', 'step="0.0001"')}
          ${campo('Preço on-line', 'preco_online', registro.preco_online, 'number', 'step="0.01"')}
          ${campo('Preço off-line', 'preco_offline', registro.preco_offline, 'number', 'step="0.01"')}
          ${campo('EMBALAGEM ENTRADA', 'embal_entrada', registro.embal_entrada, 'text', 'style="background:#f5f0dc"')}
          ${campo('QTD NF ENTRADA', 'qtd_nf_entrada', registro.qtd_nf_entrada, 'number', 'step="0.001" style="background:#f5f0dc"')}
          ${campo('VALOR DA COMPRA', 'valor_compra', registro.valor_compra, 'number', 'step="0.01" style="background:#f5f0dc"')}
        </div>
        <div class="sub" style="margin-top:8px">
          A <strong>margem praticada</strong> e a <strong>sugestão de preço</strong> são
          calculadas automaticamente.
        </div>
        </div>
        <div id="form-aba-xml" class="oculto">
          <div class="sub" id="xml-form-status" style="margin-bottom:10px">
            Clique na aba para consultar o XML da nota no Radar XML.</div>
          <div class="grade grade-3">
            ${campo('CHAVE DE ACESSO', 'xml_chave', '', 'text', 'readonly')}
            ${campo('Nº NOTA FISCAL', 'xml_nnf', '', 'text', 'readonly')}
            ${campo('SÉRIE NOTA FISCAL', 'xml_serie', '', 'text', 'readonly')}
            ${campo('RAZÃO SOCIAL DO FORNECEDOR', 'xml_emit_nome', '', 'text', 'readonly')}
            ${campo('CNPJ DO FORNECEDOR', 'xml_emit_cnpj', '', 'text', 'readonly')}
            ${campo('NATUREZA DA OPERAÇÃO', 'xml_natop', '', 'text', 'readonly')}
            ${campo('Código Interno do XML Fornecedor', 'xml_cprod', '', 'text', 'readonly')}
            ${campo('DESCRIÇÃO DO PRODUTO / SERVIÇO', 'xml_xprod', '', 'text', 'readonly')}
            ${campo('NCM', 'xml_ncm', '', 'text', 'readonly')}
            ${campo('CFOP', 'xml_cfop', '', 'text', 'readonly')}
            ${campo('UNIDADE', 'xml_unidade', '', 'text', 'readonly')}
            ${campo('QUANTIDADE', 'xml_quantidade', '', 'text', 'readonly')}
            ${campo('VALOR UNITÁRIO', 'xml_vunit', '', 'text', 'readonly')}
            ${campo('VALOR TOTAL', 'xml_vtotal', '', 'text', 'readonly')}
            ${campo('BC ICMS', 'xml_vbc_icms', '', 'text', 'readonly')}
            ${campo('V. ICMS', 'xml_vicms', '', 'text', 'readonly')}
            ${campo('V. IPI', 'xml_vipi', '', 'text', 'readonly')}
            ${campo('ALÍQ. ICMS', 'xml_picms', '', 'text', 'readonly')}
            ${campo('ALÍQ. IPI', 'xml_pipi', '', 'text', 'readonly')}
          </div>
        </div>
        <div class="linha-acoes" style="margin-top:12px">
          <button type="button" class="botao-primario" id="salvar">${
            editando ? 'Salvar' : 'Adicionar'}</button>
          <button type="button" id="cancelar">Cancelar</button>
        </div>
        <div class="sub" id="info" style="margin-top:8px"></div>`,
    });

    corpo.querySelector('#cancelar').addEventListener('click', fechar);

    // abas Dados do Cadastro | Dados do XML (somente leitura, do Radar XML)
    const fmtXmlNum = (v, casas = 4) => (v === null || v === undefined || v === ''
      ? '' : Number(v).toLocaleString('pt-BR',
        { minimumFractionDigits: 2, maximumFractionDigits: casas }));
    const fmtCnpj = (v) => {
      const d = soDig(v);
      return d.length === 14
        ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
        : d;
    };
    let xmlFormChave = '';
    async function preencherAbaXml() {
      const status = corpo.querySelector('#xml-form-status');
      const valor = (nome) => corpo.querySelector(`[name="${nome}"]`)?.value.trim() || '';
      const linha = {
        ...registro,
        numero_nf: valor('numero_nf') || registro.numero_nf,
        serie_nf: valor('serie_nf') || registro.serie_nf,
        cod_fornecedor: valor('cod_fornecedor') || registro.cod_fornecedor,
        fornecedor: valor('fornecedor') || registro.fornecedor,
        sku: valor('sku') || registro.sku,
        descricao: valor('descricao') || registro.descricao,
        loja: valor('loja') || registro.loja,
        loja_id: lojas.find((x) => x.nome === (valor('loja') || registro.loja))?.id
          || registro.loja_id || null,
      };
      const chaveBusca = [linha.loja_id, linha.numero_nf, linha.serie_nf,
        linha.cod_fornecedor, linha.sku].join('|');
      if (chaveBusca === xmlFormChave) return;
      xmlFormChave = chaveBusca;
      status.textContent = 'Consultando o XML da nota no Radar XML…';
      const por = (nome, v) => {
        const el = corpo.querySelector(`[name="${nome}"]`);
        if (el) el.value = v ?? '';
      };
      try {
        const r = await dadosXmlDaLinha(linha);
        if (chaveBusca !== xmlFormChave) return;
        const nota = r.nota;
        const it = r.item;
        por('xml_chave', nota?.chave || '');
        por('xml_nnf', nota?.nnf || '');
        por('xml_serie', nota?.serie || '');
        por('xml_emit_nome', nota?.emitNome || '');
        por('xml_emit_cnpj', nota ? fmtCnpj(nota.emitCnpj) : '');
        por('xml_natop', nota?.natOp || '');
        por('xml_cprod', it?.cProd || '');
        por('xml_xprod', it?.xProd || '');
        por('xml_ncm', it?.ncm || '');
        por('xml_cfop', it?.cfop || '');
        por('xml_unidade', it?.uCom || '');
        por('xml_quantidade', it ? fmtXmlNum(it.qCom) : '');
        por('xml_vunit', it ? fmtXmlNum(it.vUnCom) : '');
        por('xml_vtotal', it ? fmtXmlNum(it.vProd, 2) : '');
        por('xml_vbc_icms', it ? fmtXmlNum(it.vBC || 0, 2) : '');
        por('xml_vicms', it ? fmtXmlNum(it.vICMS || 0, 2) : '');
        por('xml_vipi', it ? fmtXmlNum(it.vIPI || 0, 2) : '');
        por('xml_picms', it ? fmtXmlNum(it.pICMS || 0, 2) : '');
        por('xml_pipi', it ? fmtXmlNum(it.pIPI || 0, 2) : '');
        status.innerHTML = `<strong>${ui.esc(r.texto || '')}</strong>`
          + (r.detalhe ? ` — ${ui.esc(r.detalhe)}` : '');
      } catch (erro) {
        xmlFormChave = '';
        status.innerHTML = `<span style="color:#b3261e">Erro ao consultar o XML: ${
          ui.esc(erro.message || String(erro))}</span>`;
      }
    }
    // Aba Cadastro Versus XML (primeira, somente leitura): topo com
    // SKU/EAN/nome, comparativo no desenho do print e, embaixo, os
    // detalhes do confronto reaproveitando dadosXmlDaLinha (mesma
    // consulta da aba Dados do XML, sem consulta pesada nova).
    let versusChave = '';
    async function preencherAbaVersus() {
      const alvo = corpo.querySelector('#versus-conteudo');
      const valor = (nome) => corpo.querySelector(`[name="${nome}"]`)?.value.trim() || '';
      const numForm = (nome, padrao) => {
        const v = valor(nome);
        if (v === '') return padrao ?? null;
        // input type=number devolve ponto decimal (347.29); numero()
        // remove pontos de milhar e transformaria em 34729.
        const n = v.includes(',') ? numero(v) : Number(v);
        return Number.isFinite(n) ? n : (padrao ?? null);
      };
      const linha = {
        ...registro,
        data: valor('data') || registro.data,
        loja: valor('loja') || registro.loja,
        loja_id: lojas.find((x) => x.nome === (valor('loja') || registro.loja))?.id
          || registro.loja_id || null,
        cod_fornecedor: valor('cod_fornecedor') || registro.cod_fornecedor,
        fornecedor: valor('fornecedor') || registro.fornecedor,
        numero_nf: valor('numero_nf') || registro.numero_nf,
        serie_nf: valor('serie_nf') || registro.serie_nf,
        sku: valor('sku') || registro.sku,
        descricao: valor('descricao') || registro.descricao,
        custo_anterior: numForm('custo_anterior', registro.custo_anterior),
        margem_lucro: numForm('margem_lucro', registro.margem_lucro),
        custo_atual: numForm('custo_atual', registro.custo_atual),
        custo_gerencial: numForm('custo_gerencial', registro.custo_gerencial),
        preco_online: numForm('preco_online', registro.preco_online),
        preco_offline: numForm('preco_offline', registro.preco_offline),
        embal_entrada: valor('embal_entrada') || registro.embal_entrada,
        qtd_nf_entrada: numForm('qtd_nf_entrada', registro.qtd_nf_entrada),
        valor_compra: numForm('valor_compra', registro.valor_compra),
      };
      const chave = JSON.stringify([linha.loja_id, linha.numero_nf, linha.serie_nf,
        linha.cod_fornecedor, linha.sku, linha.descricao, linha.embal_entrada,
        linha.qtd_nf_entrada, linha.valor_compra, linha.custo_atual]);
      if (chave === versusChave) return;
      versusChave = chave;
      alvo.innerHTML = '<div class="sub">Consultando o XML da nota no Radar XML…</div>';
      let r;
      try {
        r = await dadosXmlDaLinha(linha);
      } catch (erro) {
        versusChave = '';
        alvo.innerHTML = `<span style="color:#b3261e">Erro ao consultar o XML: ${
          ui.esc(erro.message || String(erro))}</span>`;
        return;
      }
      if (chave !== versusChave) return;
      const nota = r.nota;
      const it = r.item;
      const comp = comparativoErroEntrada(linha, it);
      const eanReal = (...candidatos) => candidatos
        .map((e) => soDig(e))
        .find((e) => e.length >= 8 && e !== soDig(linha.sku)) || '—';
      const ean = eanReal(referencias?.porSku.get(String(linha.sku || ''))?.ean,
        it?.cEAN, it?.cEANTrib);
      const fmtV = (v) => (v === null || v === undefined || v === ''
        ? '—' : moeda(v));
      const fmtN = (v, casas = 2) => (v === null || v === undefined || v === ''
        ? '—' : Number(v).toLocaleString('pt-BR',
          { minimumFractionDigits: casas, maximumFractionDigits: casas }));
      const campoVersus = (rotulo, valorCampo, fundo) => `
        <label class="campo" style="margin:0"><span>${ui.esc(rotulo)}</span>
          <input type="text" readonly value="${ui.esc(valorCampo)}"
            style="background:${fundo}"></label>`;
      const linhaVersus = (rotulo, campos, fundo) => `
        <div style="display:grid;grid-template-columns:170px repeat(4,minmax(130px,1fr));
          gap:10px;align-items:end;margin-top:10px">
          <span class="aba-filtro ativa" style="text-align:center;cursor:default">${
            ui.esc(rotulo)}</span>
          ${campos.map(([nome, v]) => campoVersus(nome, v, fundo)).join('')}
        </div>`;
      const detalhe = (rotulo, v) => `
        <label class="campo" style="margin:0"><span>${ui.esc(rotulo)}</span>
          <input type="text" readonly value="${ui.esc(v ?? '—')}"></label>`;
      const dataFmt = linha.data
        ? String(linha.data).slice(0, 10).split('-').reverse().join('/') : '—';
      const statusCor = r.texto === 'XML OK' ? '#15803d'
        : r.texto === 'ERRO DE ENTRADA' ? '#b3261e' : '#64748b';
      const motivos = (r.motivos || []).filter(Boolean);
      const analises = [r.analise?.quantidade, r.analise?.custo, r.analise?.impostos]
        .filter(Boolean);
      alvo.innerHTML = `
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:baseline">
          <strong style="font-size:18px">SKU ${ui.esc(linha.sku || '—')}</strong>
          <span>EAN ${ui.esc(ean)}</span>
          <span>${ui.esc(linha.descricao || '—')}</span>
          <strong style="color:${statusCor}">${ui.esc(r.texto || 'SEM XML')}</strong>
        </div>
        <div style="overflow-x:auto;padding-bottom:4px">
          <div style="min-width:760px">
            ${linhaVersus('Dados do Cadastro', [
              ['EMBALAGEM ENTRADA', comp.cadastro.embalagem],
              ['QTD NF ENTRADA', comp.cadastro.quantidade],
              ['VALOR DA COMPRA', comp.cadastro.valorCompra],
              ['VALOR UNITÁRIO', comp.cadastro.valorUnitario],
            ], '#f5f0dc')}
            ${linhaVersus('Dados do XML', [
              ['UNIDADE', comp.xml.unidade],
              ['QUANTIDADE', comp.xml.quantidade],
              ['VALOR TOTAL', comp.xml.valorTotal],
              ['VALOR UNITÁRIO', comp.xml.valorUnitario],
            ], '#fff')}
          </div>
        </div>
        ${it ? '' : `<div class="sub" style="margin-top:8px">${
          ui.esc(r.detalhe || 'Item correspondente não identificado no XML.')}</div>`}
        <h3 style="margin:18px 0 10px">Detalhes</h3>
        <div class="grade grade-3">
          ${detalhe('Status do confronto', r.texto || 'SEM XML')}
          ${detalhe('Fornecedor', `${linha.cod_fornecedor || '—'} - ${
            nota?.emitNome || linha.fornecedor || '—'}`)}
          ${detalhe('NF / Série', `${nota?.nnf || linha.numero_nf || '—'} / ${
            nota?.serie || linha.serie_nf || '—'}`)}
          ${detalhe('Data', dataFmt)}
          ${detalhe('Loja', linha.loja || '—')}
          ${detalhe('Chave de acesso', nota?.chave || '—')}
          ${detalhe('Custo anterior', fmtV(linha.custo_anterior))}
          ${detalhe('Custo atual (NF)', fmtV(linha.custo_atual))}
          ${detalhe('Custo gerencial', fmtV(linha.custo_gerencial))}
          ${detalhe('Margem lucro (%)', fmtN(linha.margem_lucro))}
          ${detalhe('Preço on-line', fmtV(linha.preco_online))}
          ${detalhe('Preço off-line', fmtV(linha.preco_offline))}
          ${detalhe('Item XML — código', it?.cProd || '—')}
          ${detalhe('Item XML — descrição', it?.xProd || '—')}
          ${detalhe('Item XML — EAN', eanReal(it?.cEAN, it?.cEANTrib))}
          ${detalhe('CFOP / NCM', it ? `${it.cfop || '—'} / ${it.ncm || '—'}` : '—')}
          ${detalhe('Valor do item XML', it ? fmtV(it.vProd) : '—')}
          ${detalhe('Valor líquido XML', it ? fmtV(it.liquido) : '—')}
          ${detalhe('BC ICMS / V. ICMS', it
            ? `${fmtV(it.vBC || 0)} / ${fmtV(it.vICMS || 0)}` : '—')}
          ${detalhe('Alíq. ICMS / Alíq. IPI', it
            ? `${fmtN(it.pICMS || 0)}% / ${fmtN(it.pIPI || 0)}%` : '—')}
          ${detalhe('V. IPI / ICMS ST', it
            ? `${fmtV(it.vIPI || 0)} / ${fmtV(it.vICMSST || 0)}` : '—')}
          ${detalhe('PIS / COFINS', it
            ? `${fmtV(it.vPIS || 0)} / ${fmtV(it.vCOFINS || 0)}` : '—')}
          ${detalhe('Desconto do item', it ? fmtV(it.vDesc || 0) : '—')}
          ${detalhe('Natureza da operação', nota?.natOp || '—')}
        </div>
        ${r.detalhe ? `<div class="sub" style="margin-top:12px"><strong>Confronto:</strong> ${
          ui.esc(r.detalhe)}</div>` : ''}
        ${motivos.map((m) => `<div class="sub" style="margin-top:8px"><strong>Motivo:</strong> ${
          ui.esc(m)}</div>`).join('')}
        ${analises.map((a) => `<div class="sub" style="margin-top:8px">${ui.esc(a)}</div>`).join('')}`;
    }
    for (const b of corpo.querySelectorAll('[data-aba-form]')) {
      b.addEventListener('click', () => {
        const aba = b.dataset.abaForm;
        for (const x of corpo.querySelectorAll('[data-aba-form]')) {
          x.classList.toggle('ativa', x === b);
        }
        corpo.querySelector('#form-aba-versus')
          .classList.toggle('oculto', aba !== 'versus');
        corpo.querySelector('#form-aba-cadastro')
          .classList.toggle('oculto', aba !== 'cadastro');
        corpo.querySelector('#form-aba-xml')
          .classList.toggle('oculto', aba !== 'xml');
        if (aba === 'versus') preencherAbaVersus();
        if (aba === 'xml') preencherAbaXml();
      });
    }
    preencherAbaVersus();

    corpo.querySelector('#salvar').addEventListener('click', async () => {
      const dados = {};
      for (const c of CAMPOS_TEXTO) {
        const el = corpo.querySelector(`[name="${c}"]`);
        dados[c] = el ? (el.value.trim() || null) : null;
      }
      for (const c of CAMPOS_NUMERO) {
        const el = corpo.querySelector(`[name="${c}"]`);
        dados[c] = el ? numero(el.value) : null;
      }
      dados.data = corpo.querySelector('[name="data"]').value || null;

      if (!dados.sku) { ui.toast('Informe o SKU.', 'erro'); return; }

      dados.margem_praticada = calcularMargem(
        dados.custo_atual,
        dados.preco_offline || dados.preco_online);
      dados.sugestao_preco = calcularSugestao(dados.custo_atual, dados.margem_lucro);

      const botao = corpo.querySelector('#salvar');
      botao.disabled = true;
      botao.textContent = 'Salvando…';

      try {
        if (editando) await atualizar('preco_analises', registro.id, dados);
        else {
          dados.criado_por = ctx.perfil?.id || null;
          await criar('preco_analises', dados);
        }
        ui.toast(editando ? 'Linha atualizada.' : 'Linha adicionada.');
        fechar();
        await carregar();
      } catch (erro) {
        ui.toast(erro.message, 'erro');
        botao.disabled = false;
        botao.textContent = editando ? 'Salvar' : 'Adicionar';
      }
    });
  }

  raiz.querySelector('#adicionar')?.addEventListener('click', () => abrirFormulario({}));


  const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
    'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  /**
   * Aba Resumo: apresentação do produto estilo dashboard.
   * KPIs, rosca de estoque por loja, tabela por loja (estoque, custo,
   * preço, cobertura, situação/oportunidade), compra x venda mês a mês
   * (compra das notas em preco_analises: qtd_nf_entrada/valor_compra;
   * venda de produto_vendas_mensais) e oportunidades (transferir, excesso,
   * ruptura, preço <= custo). Giro: venda dos últimos 3 meses fechados ÷ dias da janela;
   * excesso > 45 dias, ruptura < 5 dias.
   */
  async function mostrarVendas(tr) {
    const alvo = raiz.querySelector('#vendas-info');
    if (!alvo) return;
    const produtoId = tr.dataset.produto;
    const lojaClicada = tr.dataset.loja;
    const sku = tr.dataset.sku;
    const descricao = tr.dataset.descricao || '';
    alvo.innerHTML = 'Consultando…';
    try {
      if (!produtoId || !sku) {
        alvo.innerHTML = `<b>${ui.esc(descricao)}</b><br>
          <span style="color:#b45309">Produto não vinculado ao cadastro — sem resumo.</span>`;
        return;
      }
      const hoje = new Date();
      const janela = [];
      for (let i = 0; i < 12; i++) {
        const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
        janela.push({ ano: d.getFullYear(), mes: d.getMonth() + 1 });
      }
      const anos = [...new Set(janela.map((m) => m.ano))];
      const [ppeResp, vendasResp, notasResp, produtoResp] = await Promise.all([
        sb.from('produto_por_estabelecimento')
          .select('loja_id, estoque, preco_online, custo_reposicao, custo_ultima_compra')
          .eq('produto_id', produtoId),
        sb.from('produto_vendas_mensais')
          .select('loja_id, ano, mes, quantidade, valor_venda')
          .eq('produto_id', produtoId).in('ano', anos),
        sb.from('preco_analises')
          .select('loja_id, data, qtd_nf_entrada, valor_compra, custo_atual')
          .eq('sku', sku).order('data', { ascending: false }).limit(1000),
        sb.from('produtos').select('sku, descricao, unidade, ean')
          .eq('id', produtoId).maybeSingle(),
      ]);
      const ppe = ppeResp.data || [];
      const vendas = vendasResp.data || [];
      const notas = notasResp.data || [];
      const produto = produtoResp.data || {};
      const num = (v) => Number(v) || 0;
      const brl = (v) => num(v).toLocaleString('pt-BR',
        { style: 'currency', currency: 'BRL' });
      const nu = (v, d = 0) => num(v).toLocaleString('pt-BR',
        { minimumFractionDigits: d, maximumFractionDigits: d });
      const cobFmt = (c) => (c == null ? 'sem giro' : c > 999 ? '>999 d' : `${nu(c)} d`);

      // giro dos últimos 3 meses fechados, por loja
      const refVendas = await mesReferenciaVendas();
      const giroJanela = janelaGiroDe(refVendas);
      const giroChaves = new Set(giroJanela.map((j) => `${j.ano}-${j.mes}`));
      const giroDias = diasDaJanela(giroJanela);
      const giroRotulo = rotuloGiro(giroJanela);
      const giro = new Map();
      for (const v of vendas) {
        if (giroChaves.has(`${v.ano}-${v.mes}`)) {
          giro.set(v.loja_id, (giro.get(v.loja_id) || 0) + num(v.quantidade));
        }
      }
      const porLoja = lojas.map((loja) => {
        const v = ppe.find((x) => x.loja_id === loja.id) || {};
        const estoque = num(v.estoque);
        // custo da ultima entrada (custo_atual mais recente da loja);
        // sem entrada, cai para custo reposicao/ultima compra
        const ultimaNota = notas.find((n) => n.loja_id === loja.id && num(n.custo_atual) > 0);
        const custo = ultimaNota ? num(ultimaNota.custo_atual)
          : num(v.custo_reposicao) || num(v.custo_ultima_compra);
        const preco = num(v.preco_online);
        const media = (giro.get(loja.id) || 0) / (giroDias || 1);
        const cobertura = media > 0 ? estoque / media : null;
        let situacao = 'Saudável', cor = '#059669';
        if (estoque < 0) { situacao = 'Estoque negativo'; cor = '#dc2626'; }
        else if (cobertura != null && cobertura < 5) { situacao = 'Ruptura'; cor = '#dc2626'; }
        else if (cobertura != null && cobertura > 45) { situacao = 'Excesso'; cor = '#d97706'; }
        else if (media <= 0 && estoque > 0) { situacao = 'Sem giro'; cor = '#64748b'; }
        return { loja, estoque, custo, preco, media, cobertura,
          valorEstoque: Math.max(estoque, 0) * custo, situacao, cor,
          margem: preco > 0 && custo > 0 ? (preco - custo) / preco * 100 : null };
      });
      const totalEstoque = porLoja.reduce((s, l) => s + l.estoque, 0);
      const totalValor = porLoja.reduce((s, l) => s + l.valorEstoque, 0);
      const mediaTotal = porLoja.reduce((s, l) => s + l.media, 0);
      const clicada = porLoja.find((l) => l.loja.id === lojaClicada) || porLoja[0];

      // oportunidades
      const oportunidades = [];
      const origens = porLoja.filter((l) => l.cobertura != null && l.cobertura > 45);
      const destinos = porLoja.filter((l) => l.cobertura != null && l.cobertura < 5);
      for (const d of destinos) {
        const necessidade = d.media * 5 - d.estoque;
        const origem = origens.filter((o) => o.loja.id !== d.loja.id)
          .sort((a, b) => (b.estoque - b.media * 30) - (a.estoque - a.media * 30))[0];
        if (origem) {
          const qtd = Math.min(necessidade, origem.estoque - origem.media * 30);
          if (qtd > 0) oportunidades.push(
            `Transferir ${nu(qtd, 3)} un de ${origem.loja.nome} (excesso, ${cobFmt(origem.cobertura)}) para ${d.loja.nome} (ruptura, ${cobFmt(d.cobertura)}) — resolve sem comprar.`);
        } else {
          oportunidades.push(
            `Comprar ${nu(necessidade, 3)} un para ${d.loja.nome} (ruptura, ${cobFmt(d.cobertura)}; sem excesso em outra loja) — ${brl(necessidade * d.custo)} a custo.`);
        }
      }
      for (const o of origens) {
        if (!destinos.length) oportunidades.push(
          `${o.loja.nome} em excesso: ${nu(o.estoque, 3)} un, ${cobFmt(o.cobertura)} de cobertura, ${brl((o.estoque - o.media * 45) * o.custo)} parados acima de 45 dias.`);
      }
      for (const l of porLoja) {
        if (l.estoque < 0) oportunidades.push(
          `${l.loja.nome} com estoque negativo (${nu(l.estoque, 3)} un) — conferir entrada/baixa.`);
        if (l.preco > 0 && l.custo > 0 && l.preco <= l.custo) oportunidades.push(
          `${l.loja.nome} vendendo no custo ou abaixo: preço ${brl(l.preco)} x custo ${brl(l.custo)} (margem ${nu(l.margem, 2)}%).`);
        if (l.preco <= 0 && l.estoque > 0) oportunidades.push(
          `${l.loja.nome} sem preço de venda com ${nu(l.estoque, 3)} un em estoque.`);
        if (l.media <= 0 && l.estoque > 0) oportunidades.push(
          `${l.loja.nome} sem giro ${giroRotulo} com ${nu(l.estoque, 3)} un (${brl(l.valorEstoque)}) parados.`);
      }
      if (!oportunidades.length) oportunidades.push(
        'Nenhuma oportunidade imediata: cobertura saudável nas lojas, sem excesso, ruptura ou preço no custo.');

      // compra x venda por mês (todas as lojas)
      const compraQtd = new Map(), compraValor = new Map();
      for (const n of notas) {
        const d = new Date(`${n.data}T00:00:00`);
        const k = `${d.getFullYear()}-${d.getMonth() + 1}`;
        compraQtd.set(k, (compraQtd.get(k) || 0) + num(n.qtd_nf_entrada));
        compraValor.set(k, (compraValor.get(k) || 0) + num(n.valor_compra));
      }
      const vendaQtd = new Map(), vendaValor = new Map();
      for (const v of vendas) {
        const k = `${v.ano}-${v.mes}`;
        vendaQtd.set(k, (vendaQtd.get(k) || 0) + num(v.quantidade));
        vendaValor.set(k, (vendaValor.get(k) || 0) + num(v.valor_venda));
      }
      const serie = (mapa) => janela.map(({ ano, mes }) => mapa.get(`${ano}-${mes}`) || 0);
      const linhaTabela = (rotulo, valores, fmt) => {
        const total = valores.reduce((s, v) => s + v, 0);
        return `<tr><td style="text-align:left;white-space:nowrap">${rotulo}</td>`
          + valores.map((v) => `<td class="num ${v ? '' : 'zero-mensal'}">${fmt(v)}</td>`).join('')
          + `<td class="num"><b>${fmt(total)}</b></td>`
          + `<td class="num"><b>${fmt(total / valores.length)}</b></td></tr>`;
      };
      const fmtQtd = (v) => nu(v, 3);
      const fmtValor = (v) => nu(v, 2);

      // rosca estoque a custo por loja
      const CORES = ['#2563eb', '#7c3aed', '#0891b2', '#d97706'];
      let off = 0;
      const segs = porLoja.map((l, idx) => {
        const p = totalValor > 0 ? l.valorEstoque / totalValor * 100 : 0;
        const seg = p > 0 ? `<circle cx="21" cy="21" r="15.915" fill="none"
          stroke="${CORES[idx % 4]}" stroke-width="6"
          stroke-dasharray="${Math.max(p - 0.4, 0.1)} ${100 - p + 0.4}"
          stroke-dashoffset="${25 - off}"><title>${ui.esc(l.loja.nome)}: ${nu(p, 1)}%</title></circle>` : '';
        off += p;
        return seg;
      }).join('');

      const kpi = (rotulo, valor, sub, hl) => `<div style="flex:1;min-width:150px;
        border:1px solid #e2e8f0;border-radius:14px;padding:14px;
        ${hl ? 'background:linear-gradient(135deg,#2563eb,#7c3aed);color:#fff;border:0' : 'background:#fff'}">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:.04em;opacity:.75">${rotulo}</div>
        <div style="font-size:22px;font-weight:800;margin:4px 0">${valor}</div>
        <div style="font-size:12px;opacity:.75">${sub}</div></div>`;

      alvo.innerHTML = `
        <div style="margin-bottom:10px">
          <b style="font-size:16px">${ui.esc(produto.sku || sku)} — ${ui.esc(produto.descricao || descricao)}</b>
          <span class="sub"> · ${ui.esc(produto.unidade || '')}${produto.ean ? ` · EAN ${ui.esc(produto.ean)}` : ''}</span>
        </div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:14px">
          ${kpi('Estoque total', `${nu(totalEstoque, 3)} un`, 'somando as 4 lojas', false)}
          ${kpi('Valor em estoque (custo)', brl(totalValor), 'estoque x custo por loja', true)}
          ${kpi('Preço de venda', brl(clicada?.preco), ui.esc(clicada?.loja.nome || ''), false)}
          ${kpi('Custo', brl(clicada?.custo), clicada?.margem != null ? `margem ${nu(clicada.margem, 2)}%` : 'sem margem', false)}
          ${kpi('Cobertura', cobFmt(clicada?.cobertura), ui.esc(clicada?.loja.nome || ''), false)}
          ${kpi('Venda média/dia', nu(mediaTotal, 3), `${giroRotulo}, 4 lojas`, false)}
        </div>
        <div style="display:grid;grid-template-columns:minmax(260px,1fr) 2fr;gap:14px;margin-bottom:14px">
          <div style="border:1px solid #e2e8f0;border-radius:14px;padding:16px;background:#fff">
            <h3 style="margin:0 0 12px">Estoque a custo por loja</h3>
            <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
              <svg width="170" height="170" viewBox="0 0 42 42" role="img">
                <circle cx="21" cy="21" r="15.915" fill="none" stroke="#e8edf5" stroke-width="6"/>${segs}
                <text x="21" y="20.5" text-anchor="middle" font-size="3.2" font-weight="700" fill="#0f172a">${brl(totalValor)}</text>
                <text x="21" y="25" text-anchor="middle" font-size="2.2" fill="#64748b">estoque a custo</text>
              </svg>
              <div style="display:grid;gap:8px;font-size:13px;flex:1;min-width:150px">
                ${porLoja.map((l, idx) => `<div style="display:flex;gap:8px;align-items:center">
                  <i style="width:12px;height:12px;border-radius:3px;background:${CORES[idx % 4]};display:inline-block"></i>
                  ${ui.esc(l.loja.nome)}<b style="margin-left:auto">${totalValor > 0 ? nu(l.valorEstoque / totalValor * 100, 1) : '0,0'}%</b></div>`).join('')}
              </div>
            </div>
          </div>
          <div style="border:1px solid #e2e8f0;border-radius:14px;padding:16px;background:#fff;overflow-x:auto">
            <h3 style="margin:0 0 12px">Produto por estabelecimento</h3>
            <table class="tabela-relatorio">
              <thead><tr><th>Loja</th><th class="num">Estoque</th>
                <th class="num">Estoque a custo</th><th class="num">Custo</th>
                <th class="num">Preço venda</th><th class="num">Margem</th>
                <th class="num">Venda média/dia</th><th class="num">Cobertura</th>
                <th>Situação</th></tr></thead>
              <tbody>${porLoja.map((l) => `<tr>
                <td>${ui.esc(l.loja.nome)}${l.loja.id === lojaClicada ? ' (selecionada)' : ''}</td>
                <td class="num ${l.estoque < 0 ? '' : ''}" ${l.estoque < 0 ? 'style="color:#dc2626;font-weight:700"' : ''}>${nu(l.estoque, 3)}</td>
                <td class="num">${brl(l.valorEstoque)}</td>
                <td class="num">${brl(l.custo)}</td>
                <td class="num">${brl(l.preco)}</td>
                <td class="num">${l.margem == null ? '—' : `${nu(l.margem, 2)}%`}</td>
                <td class="num">${nu(l.media, 3)}</td>
                <td class="num">${cobFmt(l.cobertura)}</td>
                <td style="color:${l.cor};font-weight:700">${l.situacao}</td></tr>`).join('')}
              </tbody>
              <tfoot><tr><td><b>Total</b></td>
                <td class="num"><b>${nu(totalEstoque, 3)}</b></td>
                <td class="num"><b>${brl(totalValor)}</b></td>
                <td colspan="4"></td>
                <td class="num"><b>${nu(mediaTotal, 3)}</b></td>
                <td colspan="2"></td></tr></tfoot>
            </table>
          </div>
        </div>
        <div style="border:1px solid #e2e8f0;border-radius:14px;padding:16px;background:#fff;margin-bottom:14px">
          <h3 style="margin:0 0 10px">Oportunidades</h3>
          <ul style="margin:0;padding-left:18px;line-height:1.7">
            ${oportunidades.map((o) => `<li>${ui.esc(o)}</li>`).join('')}
          </ul>
        </div>
        <div style="border:1px solid #e2e8f0;border-radius:14px;padding:16px;background:#fff">
          <h3 style="margin:0 0 12px">Compra x Venda por mês (4 lojas)</h3>
          <div style="overflow:auto">
            <table class="tabela-relatorio tabela-vendas">
              <thead><tr><th></th>
                ${janela.map(({ ano, mes }) => `<th class="num">${MESES_CURTOS[mes - 1]}/${ano}</th>`).join('')}
                <th class="num">Total<br>Período</th><th class="num">Média<br>Período</th>
              </tr></thead>
              <tbody>
                ${linhaTabela('Quantidade de Compra', serie(compraQtd), fmtQtd)}
                ${linhaTabela('Quantidade de Venda', serie(vendaQtd), fmtQtd)}
                ${linhaTabela('Valor de Compra', serie(compraValor), fmtValor)}
                ${linhaTabela('Valor de Venda', serie(vendaValor), fmtValor)}
              </tbody>
            </table>
          </div>
          <div class="sub" style="margin-top:6px">Compra das notas de entrada
            (quantidade e valor por nota); venda mensal do produto.
            Giro/cobertura: venda ${giroRotulo} ÷ ${giroDias} dias; excesso acima de
            45 dias, ruptura abaixo de 5 dias.</div>
        </div>`;
    } catch (erro) {
      alvo.innerHTML = `<span style="color:#b3261e">${ui.esc(erro.message)}</span>`;
    }
  }

  // ------------------------------------------- aba Dados Gerais (HTML)
  // Clicar na linha guarda o produto; ao abrir a aba "Dados Gerais" o HTML
  // profissional é gerado (análise da linha + resumo do produto).
  let dgSel = null;
  let dgPendente = false;
  let dgGerando = false;
  let dgHtml = '';

  // ------------------------------------------------ aba Nfe (DANFE em HTML)
  // Ao clicar numa linha, localiza o XML da nota (xml_baixados) pelo número da
  // NF, série, loja e fornecedor, e gera o DANFE na aba Nfe.
  let nfeToken = 0;
  let nfeHtml = '';
  let nfeXml = '';
  let nfeNome = 'nfe';

  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ');
  const tokensNome = (s) => new Set(semAcento(s).split(/\s+/)
    .filter((w) => w.length >= 4 && !['LTDA', 'COMERCIO', 'COMERCIAL', 'PRODUTOS', 'ALIMENTICIOS',
      'DISTRIBUIDORA', 'INDUSTRIA', 'EIRELI'].includes(w)));

  // Ajusta o quadro (iframe) à altura do conteúdo. Se o quadro estiver oculto
  // (aba fechada), não dá para medir: fica a altura padrão e a medida é refeita
  // quando a aba é aberta.
  function ajustarAlturaFrame(frame, seletor) {
    try {
      const alvoFrame = frame?.contentDocument?.querySelector(seletor);
      if (!alvoFrame || frame.offsetParent === null) return;
      frame.style.height = `${Math.max(700, Math.ceil(alvoFrame.getBoundingClientRect().height) + 40)}px`;
    } catch { /* mantém a altura padrão */ }
  }

  // Zoom do DANFE (aba Nfe): mantém o nível escolhido ao trocar de linha.
  const ZOOMS_NFE = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
  let nfeZoom = 1;

  function aplicarZoomNfe(frame) {
    try {
      const folhaNfe = frame?.contentDocument?.querySelector('.folha');
      if (!folhaNfe) return;
      folhaNfe.style.zoom = String(nfeZoom);
      // com zoom, a folha mantém a largura A4 (senão o texto seria reflowado, não ampliado)
      folhaNfe.style.maxWidth = nfeZoom === 1 ? '' : 'none';
      const rotulo = raiz.querySelector('#nfe-zoom-valor');
      if (rotulo) rotulo.textContent = `${Math.round(nfeZoom * 100)}%`;
      if (frame.offsetParent === null) return; // aba oculta: refaz ao abrir
      const rolagem = frame.parentElement;
      const largura = Math.ceil(folhaNfe.getBoundingClientRect().width) + 48;
      frame.style.width = `${Math.max(rolagem.clientWidth, largura)}px`;
      ajustarAlturaFrame(frame, '.folha');
    } catch { /* mantém o tamanho atual */ }
  }

  function mudarZoomNfe(sentido) {
    let i = ZOOMS_NFE.findIndex((z) => z >= nfeZoom - 1e-9);
    if (i < 0) i = ZOOMS_NFE.length - 1;
    if (sentido === 0) nfeZoom = 1;
    else {
      nfeZoom = ZOOMS_NFE[Math.min(Math.max(i + sentido, 0), ZOOMS_NFE.length - 1)];
    }
    aplicarZoomNfe(raiz.querySelector('#nfe-frame'));
  }

  function nfeMensagem(texto, erro = false) {
    const alvoNfe = raiz.querySelector('#nfe-conteudo');
    const acoes = raiz.querySelector('#nfe-acoes');
    if (acoes) acoes.innerHTML = '';
    alvoNfe.className = 'sub';
    alvoNfe.innerHTML = erro
      ? `<span style="color:#b3261e">${texto}</span>` : texto;
  }

  async function localizarXml(linha) {
    const nf = String(linha.numero_nf || '').replace(/\D/g, '');
    if (!nf) throw new Error('A linha não tem número de nota fiscal.');
    const serie = (String(linha.serie_nf || '').replace(/\D/g, '') || '1').padStart(3, '0');
    const padrao = `${'_'.repeat(22)}${serie}${nf.padStart(9, '0')}%`;
    const { data: cands, error } = await sb.from('xml_baixados')
      .select('id, chave, schema, emitente_cnpj, emitente_nome, emitida_em, loja_id')
      .like('chave', padrao);
    if (error) throw new Error(`Erro ao consultar os XMLs: ${error.message}`);
    if (!cands?.length) return { naoEncontrado: true, nf, serie };

    // fornecedor pelo código da linha (pode não ter CNPJ ou não estar visível)
    let cnpjForn = '';
    let nomeForn = linha.fornecedor || '';
    if (linha.cod_fornecedor) {
      try {
        const { data: fs } = await sb.from('fornecedores')
          .select('cnpj_cpf, razao_social, nome_fantasia')
          .eq('codigo_fornecedor', String(linha.cod_fornecedor)).limit(1);
        if (fs?.length) {
          cnpjForn = String(fs[0].cnpj_cpf || '').replace(/\D/g, '');
          nomeForn = fs[0].razao_social || nomeForn;
        }
      } catch { /* sem acesso ao cadastro: segue só com o nome da linha */ }
    }
    const tokF = tokensNome(`${nomeForn} ${linha.fornecedor || ''}`);
    const avaliados = cands.map((c) => {
      const cnpjC = String(c.emitente_cnpj || c.chave.slice(6, 20)).replace(/\D/g, '');
      const cnpjOk = cnpjForn.length === 14 ? cnpjC.slice(0, 8) === cnpjForn.slice(0, 8) : null;
      const sobreposto = [...tokensNome(c.emitente_nome)].filter((w) => tokF.has(w)).length;
      return { c, cnpjOk, nomeOk: sobreposto > 0, lojaOk: !!linha.loja_id && c.loja_id === linha.loja_id,
        completo: /procnfe/i.test(c.schema || '') };
    }).filter((a) => a.cnpjOk !== false);
    if (!avaliados.length) return { naoEncontrado: true, nf, serie, outroFornecedor: true };
    avaliados.sort((a, b) => (b.lojaOk - a.lojaOk) || ((b.cnpjOk === true) - (a.cnpjOk === true))
      || (b.nomeOk - a.nomeOk) || (b.completo - a.completo)
      || String(b.c.emitida_em).localeCompare(String(a.c.emitida_em)));
    const melhor = avaliados[0];
    if (!melhor.lojaOk && melhor.cnpjOk !== true && !melhor.nomeOk) {
      return { naoEncontrado: true, nf, serie, outroFornecedor: true };
    }
    if (!melhor.completo) return { apenasResumo: true, nf, serie, chave: melhor.c.chave };
    const criterios = ['número e série da NF'];
    if (melhor.lojaOk) criterios.push('loja de destino');
    if (melhor.cnpjOk === true) criterios.push('CNPJ do fornecedor');
    else if (melhor.nomeOk) criterios.push('nome do fornecedor (cadastro sem CNPJ)');
    return { registro: melhor.c, criterios };
  }

  async function gerarNfe(sel) {
    const meuToken = ++nfeToken;
    const linha = linhaPorId(sel.id);
    if (!linha) { nfeMensagem('Linha não encontrada.', true); return; }
    nfeHtml = ''; nfeXml = '';
    nfeMensagem(`Localizando o XML da NF ${ui.esc(linha.numero_nf || '')}…`);
    try {
      const achou = await localizarXml(linha);
      if (meuToken !== nfeToken) return; // outra linha foi clicada
      const dadosNota = `NF <b>${ui.esc(linha.numero_nf || '—')}</b> · série ${ui.esc(linha.serie_nf || '—')}`
        + ` · fornecedor cód. <b>${ui.esc(linha.cod_fornecedor || '—')}</b> ${ui.esc(linha.fornecedor || '')}`
        + ` · ${ui.esc(linha.loja || '')}`;
      if (achou.naoEncontrado) {
        nfeMensagem(`${dadosNota}<br><br>XML não encontrado na base (xml_baixados)`
          + `${achou.outroFornecedor ? ': há nota com esse número, mas de outro fornecedor/loja' : ''}. `
          + 'Baixe o XML pelo sistema Baixar-XML e clique na linha novamente.');
        return;
      }
      if (achou.apenasResumo) {
        nfeMensagem(`${dadosNota}<br><br>Só o resumo da nota foi baixado (chave ${ui.esc(achou.chave)}). `
          + 'Falta o XML completo (procNFe) para montar o DANFE — conclua o download no Baixar-XML.');
        return;
      }
      const { data: doc, error } = await sb.from('xml_baixados').select('xml')
        .eq('id', achou.registro.id).single();
      if (meuToken !== nfeToken) return;
      if (error || !doc?.xml) throw new Error(error?.message || 'XML vazio.');
      nfeXml = doc.xml;
      nfeNome = `NFe_${achou.registro.chave}`;
      // Destaca no DANFE a linha do produto clicado (bege, negrito, fonte
      // maior): item identificado pelo confronto com o XML; só destaca se
      // o confronto for desta mesma nota. Sem item identificado, sem destaque.
      let destaque = {};
      try {
        const confronto = await dadosXmlDaLinha(linha);
        if (meuToken !== nfeToken) return;
        if (confronto?.nota?.chave === soDig(achou.registro.chave)) {
          if (confronto.item) {
            destaque = { destaqueNItem: confronto.item.nItem || '',
              destaqueNItens: confronto.item.nItens || null,
              destaqueCProd: confronto.item.cProd || '' };
          }
          if (confronto.texto === 'ERRO DE ENTRADA' || confronto.analise?.observacao) {
            const nota = confronto.nota;
            const it = confronto.item;
            destaque.erroEntrada = {
              nota: `NF ${nota.nnf || linha.numero_nf || '—'} · série ${nota.serie || linha.serie_nf || '—'}`
                + ` · chave ${nota.chave || achou.registro.chave || '—'}`,
              fornecedor: `${linha.cod_fornecedor || '—'} - ${nota.emitNome || linha.fornecedor || '—'}`
                + `${nota.emitCnpj ? ` · CNPJ/CPF ${nota.emitCnpj}` : ''}`
                + `${nota.natOp ? ` · ${nota.natOp}` : ''}`,
              loja: `${linha.loja || '—'}${linha.data ? ` · entrada em ${String(linha.data).slice(0, 10).split('-').reverse().join('/')}` : ''}`,
              entrada: `SKU ${linha.sku || '—'} - ${linha.descricao || '—'} · `
                + `${linha.embal_entrada || '—'} @ ${linha.qtd_nf_entrada ?? '—'} · `
                + `valor da compra ${linha.valor_compra == null ? '—' : moeda(linha.valor_compra)} · `
                + `custo atual ${moeda(linha.custo_atual)}`,
              xml: it
                ? `código ${it.cProd || '—'} - ${it.xProd || '—'} · ${it.uCom || '—'} @ ${it.qCom} · `
                  + `CFOP ${it.cfop || '—'} · NCM ${it.ncm || '—'} · valor do item ${moeda(it.vProd)} · `
                  + `valor líquido ${moeda(it.liquido)}`
                : 'Item correspondente não identificado no XML.',
              titulo: confronto.texto === 'ERRO DE ENTRADA' ? '' : 'OBSERVAÇÃO — SEM ERRO DE ENTRADA',
              motivos: confronto.motivos?.length ? confronto.motivos
                : [confronto.analise?.grossUpUc
                    ? 'Quantidade e custo conferem; a diferença para o XML é o gross-up de impostos do item UC somado ao custo pelo CISSPoder (ver análise do custo e cálculo de impostos acima).'
                    : confronto.analise?.impostoEntrada
                      ? 'Quantidade e custo conferem; a diferença para o XML é imposto recolhido na entrada somado ao custo (ver análise do custo e cálculo de impostos acima).'
                      : confronto.detalhe || 'Divergência entre a entrada e o XML.'],
              comparativo: comparativoErroEntrada(linha, it),
              tipo: confronto.analise?.tipo || '',
              quantidade: confronto.analise?.quantidade || '',
              custo: confronto.analise?.custo || '',
              impostos: confronto.analise?.impostos || '',
            };
          }
        }
      } catch { /* sem destaque: DANFE sai como antes */ }
      nfeHtml = montarDanfeHtml(doc.xml, { barra: true, ...destaque });
      const htmlFrame = montarDanfeHtml(doc.xml, { barra: false, ...destaque });

      const alvoNfe = raiz.querySelector('#nfe-conteudo');
      const acoes = raiz.querySelector('#nfe-acoes');
      alvoNfe.className = '';
      alvoNfe.innerHTML = `<div class="sub" style="margin-bottom:10px">${dadosNota}<br>`
        + `XML localizado por: ${ui.esc(achou.criterios.join(', '))} · chave ${ui.esc(achou.registro.chave)}</div>`
        + '<div id="nfe-rolagem" style="overflow-x:auto"><iframe id="nfe-frame" title="DANFE" '
        + 'style="width:100%;height:900px;border:1px solid #e2e8f0;border-radius:12px;background:#e5e7eb">'
        + '</iframe></div>';
      const frame = alvoNfe.querySelector('#nfe-frame');
      frame.addEventListener('load', () => aplicarZoomNfe(frame));
      frame.srcdoc = htmlFrame;
      acoes.innerHTML = `<span style="display:inline-flex;gap:4px;align-items:center">
        <button type="button" class="botao-pequeno" id="nfe-zoom-menos" title="Diminuir zoom" aria-label="Diminuir zoom">−</button>
        <button type="button" class="botao-pequeno" id="nfe-zoom-valor" title="Voltar para 100%" style="min-width:56px">${Math.round(nfeZoom * 100)}%</button>
        <button type="button" class="botao-pequeno" id="nfe-zoom-mais" title="Aumentar zoom" aria-label="Aumentar zoom">+</button></span>
        <button type="button" class="botao-pequeno" id="nfe-abrir">Abrir em nova aba</button>
        <button type="button" class="botao-pequeno" id="nfe-imprimir">Imprimir / PDF</button>
        <button type="button" class="botao-pequeno" id="nfe-xml">Baixar XML</button>`;
      acoes.querySelector('#nfe-zoom-menos').addEventListener('click', () => mudarZoomNfe(-1));
      acoes.querySelector('#nfe-zoom-mais').addEventListener('click', () => mudarZoomNfe(1));
      acoes.querySelector('#nfe-zoom-valor').addEventListener('click', () => mudarZoomNfe(0));
      acoes.querySelector('#nfe-abrir').addEventListener('click', () => {
        const url = URL.createObjectURL(new Blob([nfeHtml], { type: 'text/html;charset=utf-8' }));
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      });
      acoes.querySelector('#nfe-imprimir').addEventListener('click', () => {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      });
      acoes.querySelector('#nfe-xml').addEventListener('click', () => {
        const url = URL.createObjectURL(new Blob([nfeXml], { type: 'application/xml' }));
        const a = document.createElement('a');
        a.href = url; a.download = `${nfeNome}.xml`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      });
    } catch (erro) {
      if (meuToken === nfeToken) nfeMensagem(ui.esc(erro.message || String(erro)), true);
    }
  }

  function marcarNfe(tr) {
    gerarNfe({ ...tr.dataset });
  }

  function marcarDadosGerais(tr) {
    dgSel = { ...tr.dataset };
    dgPendente = true;
    dgHtml = '';
    const alvoDg = raiz.querySelector('#dg-conteudo');
    const acoes = raiz.querySelector('#dg-acoes');
    if (acoes) acoes.innerHTML = '';
    if (alvoDg) {
      alvoDg.className = 'sub';
      alvoDg.textContent = `Produto selecionado: ${dgSel.sku} — ${dgSel.descricao || ''}. `
        + 'O HTML é gerado ao abrir esta aba.';
    }
    // se a aba já estiver aberta, gera na hora
    if (!painelCompraVenda.classList.contains('oculto')) gerarDadosGeraisSePendente();
  }

  async function gerarDadosGeraisSePendente() {
    if (!dgSel || !dgPendente || dgGerando) return;
    dgPendente = false;
    dgGerando = true;
    const alvoDg = raiz.querySelector('#dg-conteudo');
    const acoes = raiz.querySelector('#dg-acoes');
    alvoDg.className = 'sub';
    alvoDg.textContent = 'Gerando HTML…';
    try {
      dgHtml = await gerarDadosGerais(dgSel);
      alvoDg.className = '';
      alvoDg.innerHTML = '<iframe id="dg-frame" title="Dados Gerais" '
        + 'style="width:100%;height:900px;border:1px solid #e2e8f0;border-radius:12px;background:#f1f5f9"></iframe>';
      const frame = alvoDg.querySelector('#dg-frame');
      frame.addEventListener('load', () => ajustarAlturaFrame(frame, '.pag'));
      frame.srcdoc = dgHtml;
      acoes.innerHTML = `<button type="button" class="botao-pequeno" id="dg-abrir">Abrir em nova aba</button>
        <button type="button" class="botao-pequeno" id="dg-imprimir">Imprimir / PDF</button>`;
      acoes.querySelector('#dg-abrir').addEventListener('click', () => {
        const url = URL.createObjectURL(new Blob([dgHtml], { type: 'text/html;charset=utf-8' }));
        window.open(url, '_blank');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      });
      acoes.querySelector('#dg-imprimir').addEventListener('click', () => {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      });
    } catch (erro) {
      alvoDg.className = 'sub';
      alvoDg.innerHTML = `<span style="color:#b3261e">${ui.esc(erro.message || String(erro))}</span>`;
    } finally {
      dgGerando = false;
    }
  }

  async function gerarDadosGerais(sel) {
    const produtoId = sel.produto;
    const sku = sel.sku;
    const linha = linhaPorId(sel.id) || {};
    if (!produtoId || !sku) {
      throw new Error('Produto não vinculado ao cadastro — não é possível gerar os dados gerais.');
    }
    const hoje = new Date();
    const janela = [];
    for (let i = 0; i < 12; i++) {
      const dt = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
      janela.push({ ano: dt.getFullYear(), mes: dt.getMonth() + 1 });
    }
    const anos = [...new Set(janela.map((j) => j.ano))];
    const [ppeResp, vendasResp, notasResp, produtoResp] = await Promise.all([
      sb.from('produto_por_estabelecimento')
        .select('loja_id, estoque, preco_online, custo_reposicao, custo_ultima_compra')
        .eq('produto_id', produtoId),
      sb.from('produto_vendas_mensais')
        .select('loja_id, ano, mes, quantidade, valor_venda')
        .eq('produto_id', produtoId).in('ano', anos),
      sb.from('preco_analises')
        .select('loja_id, loja, data, qtd_nf_entrada, valor_compra, custo_atual, custo_anterior, numero_nf, fornecedor')
        .eq('sku', sku).order('data', { ascending: false }).limit(1000),
      sb.from('produtos')
        .select('sku, descricao, unidade, ean, categoria_id, subcategoria_id, familia_id, marca_id')
        .eq('id', produtoId).maybeSingle(),
    ]);
    const ppe = ppeResp.data || [];
    const vendas = vendasResp.data || [];
    const notas = notasResp.data || [];
    const prod = produtoResp.data || {};
    const num = (v) => Number(v) || 0;
    const nu = (v, c = 0) => num(v).toLocaleString('pt-BR',
      { minimumFractionDigits: c, maximumFractionDigits: c });
    const cobFmt = (c) => (c == null ? 'sem giro' : c > 999 ? '>999 d' : `${nu(c)} d`);

    const nomeDe = async (tabela, id) => {
      if (!id) return '';
      const { data } = await sb.from(tabela).select('descricao').eq('id', id).maybeSingle();
      return data?.descricao || '';
    };
    const [categoria, subcategoria, familia, marca] = await Promise.all([
      nomeDe('arm_categorias', prod.categoria_id),
      nomeDe('arm_subcategorias', prod.subcategoria_id),
      nomeDe('arm_familias', prod.familia_id),
      nomeDe('arm_marcas', prod.marca_id),
    ]);

    const refVendas = await mesReferenciaVendas();
    const giroJanela = janelaGiroDe(refVendas);
    const giroChaves = new Set(giroJanela.map((j) => `${j.ano}-${j.mes}`));
    const giroDias = diasDaJanela(giroJanela);
    const giroRotulo = rotuloGiro(giroJanela);
    const giro = new Map();
    for (const v of vendas) {
      if (giroChaves.has(`${v.ano}-${v.mes}`)) {
        giro.set(v.loja_id, (giro.get(v.loja_id) || 0) + num(v.quantidade));
      }
    }
    const porLoja = lojas.map((loja) => {
      const v = ppe.find((x) => x.loja_id === loja.id) || {};
      const estoque = num(v.estoque);
      const ultimaNota = notas.find((n) => n.loja_id === loja.id && num(n.custo_atual) > 0);
      const custo = ultimaNota ? num(ultimaNota.custo_atual)
        : num(v.custo_reposicao) || num(v.custo_ultima_compra);
      const preco = num(v.preco_online);
      const media = (giro.get(loja.id) || 0) / (giroDias || 1);
      const cobertura = media > 0 ? estoque / media : null;
      let situacao = 'Saudável'; let cor = '#059669';
      if (estoque < 0) { situacao = 'Estoque negativo'; cor = '#dc2626'; }
      else if (cobertura != null && cobertura < 5) { situacao = 'Ruptura'; cor = '#dc2626'; }
      else if (cobertura != null && cobertura > 45) { situacao = 'Excesso'; cor = '#d97706'; }
      else if (media <= 0 && estoque > 0) { situacao = 'Sem giro'; cor = '#64748b'; }
      return { id: loja.id, nome: loja.nome, estoque, custo, preco, media, cobertura,
        valorEstoque: Math.max(estoque, 0) * custo, situacao, cor,
        margem: preco > 0 && custo > 0 ? (preco - custo) / preco * 100 : null };
    });
    const totalEstoque = porLoja.reduce((s, l) => s + l.estoque, 0);
    const totalValor = porLoja.reduce((s, l) => s + l.valorEstoque, 0);
    const mediaTotal = porLoja.reduce((s, l) => s + l.media, 0);
    const clicada = porLoja.find((l) => l.id === sel.loja) || porLoja[0];

    const oportunidades = [];
    const origens = porLoja.filter((l) => l.cobertura != null && l.cobertura > 45);
    const destinos = porLoja.filter((l) => l.cobertura != null && l.cobertura < 5);
    for (const dst of destinos) {
      const necessidade = dst.media * 5 - dst.estoque;
      const origem = origens.filter((o) => o.id !== dst.id)
        .sort((a, b) => (b.estoque - b.media * 30) - (a.estoque - a.media * 30))[0];
      if (origem) {
        const qtd = Math.min(necessidade, origem.estoque - origem.media * 30);
        if (qtd > 0) oportunidades.push(
          `Transferir ${nu(qtd, 3)} un de ${origem.nome} (excesso, ${cobFmt(origem.cobertura)}) para ${dst.nome} (ruptura, ${cobFmt(dst.cobertura)}) — resolve sem comprar.`);
      } else {
        oportunidades.push(
          `Comprar ${nu(necessidade, 3)} un para ${dst.nome} (ruptura, ${cobFmt(dst.cobertura)}; sem excesso em outra loja) — ${moeda(necessidade * dst.custo)} a custo.`);
      }
    }
    for (const o of origens) {
      if (!destinos.length) oportunidades.push(
        `${o.nome} em excesso: ${nu(o.estoque, 3)} un, ${cobFmt(o.cobertura)} de cobertura, ${moeda((o.estoque - o.media * 45) * o.custo)} parados acima de 45 dias.`);
    }
    for (const l of porLoja) {
      if (l.estoque < 0) oportunidades.push(
        `${l.nome} com estoque negativo (${nu(l.estoque, 3)} un) — conferir entrada/baixa.`);
      if (l.preco > 0 && l.custo > 0 && l.preco <= l.custo) oportunidades.push(
        `${l.nome} vendendo no custo ou abaixo: preço ${moeda(l.preco)} x custo ${moeda(l.custo)} (margem ${nu(l.margem, 2)}%).`);
      if (l.preco <= 0 && l.estoque > 0) oportunidades.push(
        `${l.nome} sem preço de venda com ${nu(l.estoque, 3)} un em estoque.`);
      if (l.media <= 0 && l.estoque > 0) oportunidades.push(
        `${l.nome} sem giro ${giroRotulo} com ${nu(l.estoque, 3)} un (${moeda(l.valorEstoque)}) parados.`);
    }
    if (!oportunidades.length) oportunidades.push(
      'Nenhuma oportunidade imediata: cobertura saudável nas lojas, sem excesso, ruptura ou preço no custo.');

    const compraQtd = new Map(); const compraValor = new Map();
    for (const n of notas) {
      const dt = new Date(`${n.data}T00:00:00`);
      const k = `${dt.getFullYear()}-${dt.getMonth() + 1}`;
      compraQtd.set(k, (compraQtd.get(k) || 0) + num(n.qtd_nf_entrada));
      compraValor.set(k, (compraValor.get(k) || 0) + num(n.valor_compra));
    }
    const vendaQtd = new Map(); const vendaValor = new Map();
    for (const v of vendas) {
      const k = `${v.ano}-${v.mes}`;
      vendaQtd.set(k, (vendaQtd.get(k) || 0) + num(v.quantidade));
      vendaValor.set(k, (vendaValor.get(k) || 0) + num(v.valor_venda));
    }

    // análise da linha clicada (mesmas regras da tabela)
    const anterior = num(linha.custo_anterior);
    const atual = num(linha.custo_atual);
    const praticada = num(linha.margem_praticada);
    const alvoM = num(linha.margem_lucro);
    const precoRef = num(linha.preco_offline) || num(linha.preco_online);
    const np = calcularNovoPreco(linha, anterior, atual, contextoRegra(linha));
    let diag = { texto: 'Margem adequada', nivel: 'ok' };
    if (np.diagnostico) diag = { texto: np.diagnostico, nivel: 'ruim' };
    else if (praticada < 0) diag = { texto: `Prejuízo Direto (-${moeda(atual - precoRef)}/un)`, nivel: 'ruim' };
    else if (praticada < alvoM) diag = { texto: 'Abaixo da margem alvo', nivel: 'alerta' };

    return montarHtmlDadosGerais({
      produto: { sku: prod.sku || sku, descricao: prod.descricao || sel.descricao || '',
        unidade: prod.unidade || '', ean: prod.ean || '', categoria, subcategoria, familia, marca },
      linha, np, diag,
      variacaoPct: anterior ? ((atual - anterior) / anterior) * 100 : null,
      difOnAnt: difOnAnt(linha),
      porLoja, totalEstoque, totalValor, mediaTotal, clicada, lojaClicada: sel.loja,
      oportunidades, janela, compraQtd, compraValor, vendaQtd, vendaValor,
      giroRotulo, giroDias,
      notas: notas.slice(0, 8),
      geradoEm: hoje.toLocaleString('pt-BR'),
    });
  }

  async function mostrarCategorias(tr) {
    const alvoInfo = raiz.querySelector('#categoria-info');
    if (!alvoInfo) return;

    const produtoId = tr.dataset.produto;
    const sku = tr.dataset.sku;
    const descricao = tr.dataset.descricao || '';

    alvoInfo.innerHTML = 'Consultando…';

    try {
      let produto = null;

      if (produtoId) {
        const { data } = await sb.from('produtos')
          .select('id, sku, descricao, categoria_id, subcategoria_id, familia_id')
          .eq('id', produtoId).maybeSingle();
        produto = data;
      }

      if (!produto && sku) {
        const { data } = await sb.from('produtos')
          .select('id, sku, descricao, categoria_id, subcategoria_id, familia_id')
          .eq('sku', sku).maybeSingle();
        produto = data;
      }

      if (!produto) {
        alvoInfo.innerHTML = `<b>${ui.esc(sku)}</b> — ${ui.esc(descricao)}<br>
          <span style="color:#b45309">Produto não localizado no cadastro.</span>`;
        return;
      }

      const nomes = async (tabela, id) => {
        if (!id) return '—';
        const { data } = await sb.from(tabela).select('descricao').eq('id', id).maybeSingle();
        return data?.descricao || '—';
      };

      const [categoria, subcategoria, familia] = await Promise.all([
        nomes('arm_categorias', produto.categoria_id),
        nomes('arm_subcategorias', produto.subcategoria_id),
        nomes('arm_familias', produto.familia_id),
      ]);

      alvoInfo.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;gap:26px;align-items:flex-start">
          <div>
            <div class="sub">Produto</div>
            <b>${ui.esc(produto.sku)} — ${ui.esc(produto.descricao || descricao)}</b>
          </div>
          <div><div class="sub">Categoria</div><b>${ui.esc(categoria)}</b></div>
          <div><div class="sub">Subcategoria</div><b>${ui.esc(subcategoria)}</b></div>
          <div><div class="sub">Família</div><b>${ui.esc(familia)}</b></div>
        </div>`;
    } catch (erro) {
      alvoInfo.innerHTML = `<span style="color:#b3261e">${ui.esc(erro.message)}</span>`;
    }
  }

  function selecionarLinha(tr, { focar = false } = {}) {
    if (!tr) return;
    for (const outra of raiz.querySelectorAll('#tabela tbody tr.linha-selecionada, #tabela-bonificacoes tbody tr.linha-selecionada, #tabela-erros-entradas tbody tr.linha-selecionada')) {
      outra.classList.remove('linha-selecionada');
      outra.style.outline = '';
    }
    tr.classList.add('linha-selecionada');
    linhaClicadaId = tr.dataset.id || null;
    atualizarBotoesSelecionada();
    tr.style.outline = '2px solid #2563eb';
    tr.style.outlineOffset = '-2px';
    if (focar) {
      tr.focus({ preventScroll: true });
      tr.scrollIntoView({ block: 'nearest' });
    }
    mostrarHistoricoRodape(tr);
    mostrarCategorias(tr);
    mostrarVendas(tr);
    mostrarCadastro(tr);
    mostrarHistorico(tr);
    marcarDadosGerais(tr);
    marcarNfe(tr);
    mostrarWebProduto(tr);
    mostrarCalculadora(tr);
  }

  // Setas ↑/↓ (e PageUp/PageDown) trocam a linha selecionada sem mouse,
  // alimentando Nfe/Cadastro/Web/Calculadora igual ao clique. Não interfere ao
  // digitar em campo/botão; no fim das 100 exibidas, carrega mais.
  function navegarLinhas(ev, container) {
    if (!['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(ev.key)) return;
    if (ev.target.closest('input, select, textarea, button, a, [contenteditable]')) return;
    const linhasTabela = [...container.querySelectorAll('tbody tr[data-id]')];
    if (!linhasTabela.length) return;
    const atual = linhasTabela.findIndex((tr) => tr.dataset.id === linhaClicadaId);
    const passo = ev.key === 'PageDown' ? 10 : ev.key === 'PageUp' ? -10
      : ev.key === 'ArrowDown' ? 1 : -1;
    let destino = atual < 0 ? (passo > 0 ? 0 : linhasTabela.length - 1) : atual + passo;
    ev.preventDefault();
    if (destino >= linhasTabela.length && container === alvo
        && filtradas().length > linhasTabela.length) {
      exibidas += PAGINA;
      desenhar(true);
      const novas = [...alvo.querySelectorAll('tbody tr[data-id]')];
      selecionarLinha(novas[Math.min(destino, novas.length - 1)], { focar: true });
      return;
    }
    destino = Math.max(0, Math.min(destino, linhasTabela.length - 1));
    selecionarLinha(linhasTabela[destino], { focar: true });
  }
  alvo.addEventListener('keydown', (ev) => navegarLinhas(ev, alvo));
  alvoBonificacoes.addEventListener('keydown', (ev) => navegarLinhas(ev, alvoBonificacoes));
  alvoErrosEntradas.addEventListener('keydown', (ev) => navegarLinhas(ev, alvoErrosEntradas));

  function textoCp(linha) {
    const np = calcularNovoPreco(linha, Number(linha.custo_anterior) || 0,
      Number(linha.custo_atual) || 0, contextoRegra(linha));
    return [
      linha.sku || '',
      linha.descricao || '',
      '',
      linha.custo_atual === null || linha.custo_atual === undefined
        ? '' : moeda(linha.custo_atual).replace(/\u00a0/g, ' '),
      'VENDA',
      np.novo === null ? '' : moeda(np.novo).replace(/\u00a0/g, ' '),
    ].join('\t');
  }

  async function copiarTextoCp(texto, mensagem) {
    try {
      await navigator.clipboard.writeText(texto);
      ui.toast(mensagem);
    } catch {
      const area = document.createElement('textarea');
      area.value = texto;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copiou = document.execCommand('copy');
      area.remove();
      ui.toast(copiou ? mensagem : 'Não foi possível copiar.',
        copiou ? undefined : 'erro');
    }
  }

  async function copiarLinhasCp(lista) {
    if (!lista.length) {
      ui.toast('Nenhuma linha filtrada para copiar.', 'erro');
      return;
    }
    await aguardarCurvaA();
    await copiarTextoCp(lista.map(textoCp).join('\n'),
      lista.length === 1 ? 'Linha copiada.'
        : `${ui.num(lista.length, 0)} linhas copiadas no formato CP.`);
  }
  raiz.querySelector('#copiar-filtradas')?.addEventListener('click',
    () => copiarLinhasCp(filtradas()));
  raiz.querySelector('#copiar-bonificacoes')?.addEventListener('click',
    () => copiarLinhasCp(ultimaListaBonificacoes));
  raiz.querySelector('#copiar-erros-entradas')?.addEventListener('click',
    () => copiarLinhasCp(ultimaListaErrosEntradas));

  function ligar(container = alvo) {
    container.querySelector('#carregar-mais')?.addEventListener('click', () => {
      exibidas += PAGINA;
      desenhar(true);
    });

    for (const tr of container.querySelectorAll('tbody tr')) {
      tr.style.cursor = 'pointer';
      tr.addEventListener('click', (ev) => {
        if (ev.target.closest('button')) return;
        selecionarLinha(tr);
      });
    }

    // Botão CP (coluna CFOP): copia a linha separada por TAB,
    // pronta para colar em colunas do Excel:
    // SKU, DESCRIÇÃO, (coluna vazia), CUSTO ATUAL, VENDA, NOVO PREÇO.
    for (const b of container.querySelectorAll('[data-copiar]')) {
      b.addEventListener('click', async () => {
        const linha = linhaPorId(b.dataset.copiar);
        if (!linha) return;
        await copiarLinhasCp([linha]);
      });
    }

    // Botão x (Sugestão Diferença): oculta a linha só na tela/memória.
    // Não apaga do banco; recarregar a página traz a linha de volta.
    // Como filtradas() exclui as ocultas, contagem, impressão,
    // exportação e CP filtradas também ficam sem ela.
    for (const b of container.querySelectorAll('[data-ocultar]')) {
      b.addEventListener('click', () => {
        linhasOcultas.add(b.dataset.ocultar);
        if (linhaClicadaId === b.dataset.ocultar) linhaClicadaId = null;
        desenhar(true);
        desenharErrosEntradas();
      });
    }

    for (const b of container.querySelectorAll('[data-marcar]')) {
      b.addEventListener('click', async () => {
        const linha = linhas.find((x) => x.id === b.dataset.marcar);
        if (!linha) return;

        const novoValor = !linha.marcado;
        b.disabled = true;

        try {
          const { error } = await sb.from('preco_analises')
            .update({ marcado: novoValor }).eq('id', linha.id);
          if (error) throw new Error(error.message);

          linha.marcado = novoValor;

          // atualiza só a linha, sem redesenhar a tabela (não volta ao topo)
          const tr = b.closest('tr');
          if (tr) tr.classList.toggle('linha-marcada', novoValor);

          b.classList.toggle('on', novoValor);
          // o rótulo continua sendo o número da regra; só o estado muda
          b.title = `Regra ${b.textContent} · ${novoValor ? 'Desmarcar linha' : 'Marcar linha em azul'}`;
          b.disabled = false;
        } catch (erro) {
          ui.toast(erro.message, 'erro');
          b.disabled = false;
        }
      });
    }

  }

  // ---------------------------------------------------------------- importar
  raiz.querySelector('#importar')?.addEventListener('click', () => {
    const { fechar, corpo } = ui.modal({
      titulo: 'Importar Lista',
      largura: '980px',
      corpo: `
        <div style="display:flex;justify-content:flex-end;margin-bottom:4px">
          <button type="button" id="cancelar-layout">Cancelar</button>
        </div>

        <h2 style="font-size:22px;margin:6px 0 14px;color:#111827">Layout de Importação</h2>

        <div class="tabela-rolagem"><table style="font-size:11.5px">
          <thead><tr>
            ${['DATA', 'LOJA', 'CÓD. FORNEC.', 'DESCRIÇÃO FORNECEDOR', 'Nº NF', 'SÉRIE NF',
              'SKU', 'DESCRIÇÃO', 'CUSTO ANTERIOR', 'MARGEM LUCRO', 'CUSTO ATUAL',
              'CUSTO GERENCIAL', 'PREÇO ON-LINE', 'PREÇO OFF-LINE']
              .map((c) => `<th style="padding:6px 8px;text-align:left;font-size:10px;
                color:#374151;border-bottom:1px solid #e5e7eb">${c}</th>`).join('')}
          </tr></thead>
        </table></div>

        <div style="margin-top:14px;padding:14px 16px;background:#f8fafc;
             border:1px solid #e5e7eb;border-radius:8px;color:#4b5563;font-size:13px;
             line-height:1.55">
          <p style="margin:0 0 8px">A <strong>primeira linha</strong> do arquivo deve conter
            estes títulos — a ordem pode variar, o sistema identifica pelo nome.</p>
          <ul style="margin:0;padding-left:18px">
            <li><strong>SKU</strong> — obrigatório</li>
            <li><strong>DATA</strong> — dd/mm/aaaa ou aaaa-mm-dd</li>
            <li><strong>LOJA</strong> — nome do estabelecimento</li>
            <li>Valores em reais podem usar vírgula (12,90)</li>
            <li>Formatos aceitos: <strong>.xlsx</strong>, <strong>.csv</strong> ou
              <strong>.tsv</strong></li>
          </ul>
          <p style="margin:10px 0 0">
            <strong>Calculados automaticamente:</strong>
            % margem praticada = (preço off-line − custo atual) ÷ preço off-line;
            sugestão de preço = custo atual ÷ (1 − margem lucro%).</p>
        </div>

        <div style="margin-top:16px">
          <button type="button" class="botao-primario" id="btn-importar">Importar lista</button>
        </div>`,
    });

    corpo.querySelector('#cancelar-layout').addEventListener('click', fechar);
    corpo.querySelector('#btn-importar').addEventListener('click', () => {
      fechar();
      raiz.querySelector('#arquivo').click();
    });
  });

  raiz.querySelector('#arquivo').addEventListener('change', async (ev) => {
    const arquivo = ev.target.files?.[0];
    if (!arquivo) return;

    try {
      ui.toast('Lendo arquivo…');
      const linhasArq = await lerArquivo(arquivo);
      if (!linhasArq.length) { ui.toast('Arquivo vazio.', 'erro'); return; }

      const cabecalho = linhasArq[0].map((c) => String(c || '').trim().toUpperCase());
      const acha = (opcoes) => cabecalho.findIndex(
        (h) => opcoes.some((o) => h === o || h.includes(o)));

      const mapa = {
        data: acha(['DATA']),
        loja: acha(['LOJA']),
        cod_fornecedor: acha(['CÓD', 'COD']),
        fornecedor: acha(['DESCRIÇÃO FORNECEDOR', 'DESCRICAO FORNECEDOR', 'FORNECEDOR']),
        numero_nf: acha(['Nº NF', 'N. NF', 'NOTA FISCAL', 'NF']),
        serie_nf: acha(['SÉRIE', 'SERIE']),
        sku: acha(['SKU']),
        descricao: acha(['DESCRIÇÃO', 'DESCRICAO']),
        custo_anterior: acha(['CUSTO ANTERIOR']),
        margem_lucro: acha(['MARGEM LUCRO', 'LUCRO CADASTRO', 'MARGEM']),
        custo_atual: acha(['CUSTO ATUAL', 'CUSTO DA NOTA']),
        custo_gerencial: acha(['CUSTO GERENCIAL']),
        preco_online: acha(['ON-LINE', 'ONLINE']),
        preco_offline: acha(['OFF-LINE', 'OFFLINE']),
      };

      const registros = [];
      for (const linha of linhasArq.slice(1)) {
        const pega = (campo) => (mapa[campo] >= 0 ? linha[mapa[campo]] : '');
        const sku = String(pega('sku') || '').trim();
        if (!sku) continue;

        const brutoData = String(pega('data') || '').trim();
        let data = null;
        const br = brutoData.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (br) data = `${br[3]}-${br[2]}-${br[1]}`;
        else if (/^\d{4}-\d{2}-\d{2}/.test(brutoData)) data = brutoData.slice(0, 10);

        const custo_atual = numero(pega('custo_atual'));
        const margem_lucro = numero(pega('margem_lucro'));
        const preco_offline = numero(pega('preco_offline'));
        const preco_online = numero(pega('preco_online'));

        registros.push({
          data: data || [new Date().getFullYear(), String(new Date().getMonth() + 1).padStart(2, '0'), String(new Date().getDate()).padStart(2, '0')].join('-'),
          loja: String(pega('loja') || '').trim() || null,
          cod_fornecedor: String(pega('cod_fornecedor') || '').trim() || null,
          fornecedor: String(pega('fornecedor') || '').trim() || null,
          numero_nf: String(pega('numero_nf') || '').trim() || null,
          serie_nf: String(pega('serie_nf') || '').trim() || null,
          sku,
          descricao: String(pega('descricao') || '').trim() || null,
          custo_anterior: numero(pega('custo_anterior')),
          margem_lucro,
          custo_atual,
          custo_gerencial: numero(pega('custo_gerencial')),
          preco_online,
          preco_offline,
          margem_praticada: calcularMargem(custo_atual, preco_offline || preco_online),
          sugestao_preco: calcularSugestao(custo_atual, margem_lucro),
        });
      }

      if (!registros.length) { ui.toast('Nenhuma linha válida (SKU).', 'erro'); return; }

      // Idempotência: o hash do arquivo identifica a importação. Se o mesmo
      // arquivo já foi importado, pergunta se substitui as linhas anteriores
      // em vez de duplicar tudo silenciosamente.
      const bytes = await arquivo.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const importacaoHash = [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, '0')).join('');
      let jaImportadas = 0;
      {
        const { count, error } = await sb.from('preco_analises')
          .select('id', { count: 'exact', head: true })
          .eq('importacao_hash', importacaoHash);
        if (error) throw new Error(error.message);
        jaImportadas = count || 0;
      }
      if (jaImportadas > 0) {
        const substituir = window.confirm(
          `Este mesmo arquivo já foi importado (${jaImportadas} linha(s)).\n`
          + 'Clique OK para SUBSTITUIR essas linhas pelas novas, ou Cancelar para não importar.');
        if (!substituir) { ui.toast('Importação cancelada.'); return; }
        const { error } = await sb.from('preco_analises')
          .delete().eq('importacao_hash', importacaoHash);
        if (error) throw new Error(error.message);
        ui.toast(`${jaImportadas} linha(s) antigas removidas; importando de novo…`);
      }
      for (const registro of registros) registro.importacao_hash = importacaoHash;

      let inseridos = 0;
      for (let i = 0; i < registros.length; i += 100) {
        const lote = registros.slice(i, i + 100);
        const { error } = await sb.from('preco_analises').insert(lote);
        if (error) throw new Error(error.message);
        inseridos += lote.length;
      }

      ui.toast(`${inseridos} linha(s) importada(s).`);
      await carregar();
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      ev.target.value = '';
    }
  });

  // -------------------------------------------------------- análise completa
  raiz.querySelector('#analise-completa')?.addEventListener('click', async () => {
    if (!dataFiltro) {
      ui.toast('Selecione um dia no filtro Data para gerar a Análise Completa.', 'erro');
      campoData.focus();
      return;
    }

    if (ocupado) return;
    ocupado = true;
    const botao = raiz.querySelector('#analise-completa');
    const textoOriginal = botao.textContent;
    botao.disabled = true;
    botao.textContent = 'Gerando…';

    try {
      const data = await buscarAnalises((q) => q.eq('data', dataFiltro));
      if (!data?.length) {
        ui.toast('Nenhum movimento nesse dia.', 'erro');
        return;
      }

      const resposta = await fetch(`assets/relatorio.html?v=${Date.now()}`);
      const template = await resposta.text();

      const dia = Number(dataFiltro.slice(8, 10));
      const num = (x) => (x === null || x === undefined ? 0 : Number(x));

      const linhas = data.map((l) => {
        const empresa = Number((l.loja || '').match(/LOJA\s*(\d+)/i)?.[1] || 0);
        const nota = `${l.numero_nf || ''}/${l.serie_nf || ''}`;
        return `[${dia},${empresa},${JSON.stringify(String(l.sku || ''))},`
          + `${JSON.stringify(l.descricao || '')},${JSON.stringify(l.fornecedor || '')},`
          + `${JSON.stringify(nota)},${num(l.custo_anterior)},${num(l.margem_lucro)},`
          + `${num(l.custo_atual)},${num(l.margem_praticada)},${num(l.sugestao_preco)},`
          + `${num(l.custo_gerencial)},${num(l.preco_online)},${num(l.preco_offline)}]`;
      });

      const inicioArray = template.indexOf('[', template.indexOf('const D='));
      if (inicioArray < 0) throw new Error('Template do relatório inválido.');

      // percorre o array respeitando strings para achar o fechamento
      let nivel = 0;
      let emTexto = false;
      let escape = false;
      let fimArray = -1;

      for (let i = inicioArray; i < template.length; i += 1) {
        const ch = template[i];
        if (emTexto) {
          if (escape) escape = false;
          else if (ch === '\\') escape = true;
          else if (ch === '"') emTexto = false;
          continue;
        }
        if (ch === '"') emTexto = true;
        else if (ch === '[') nivel += 1;
        else if (ch === ']') {
          nivel -= 1;
          if (nivel === 0) { fimArray = i; break; }
        }
      }

      if (fimArray < 0) throw new Error('Template do relatório inválido.');

      let html = template.slice(0, inicioArray)
        + `[${linhas.join(',')}]`
        + template.slice(fimArray + 1);

      const br = dataFiltro.split('-');
      const rotuloDia = `${br[2]}/${br[1]}/${br[0]}`;
      html = html.replace(/<select id="fd">[\s\S]*?<\/select>/,
        `<select id="fd"><option value="${dia}">${rotuloDia}</option></select>`);

      const janela = window.open('', '_blank');
      if (!janela) { ui.toast('Libere pop-ups para ver o relatório.', 'erro'); return; }
      janela.document.write(html);
      janela.document.close();
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      ocupado = false;
      botao.disabled = false;
      botao.textContent = textoOriginal;
    }
  });

  // ---------------------------------------------------------------- impressão
  raiz.querySelector('#imprimir')?.addEventListener('click', async () => {
    if (ocupado) return;
    ocupado = true;
    const janela = window.open('', '_blank');
    if (!janela) { ocupado = false; ui.toast('Libere pop-ups para imprimir.', 'erro'); return; }

    try {
      await aguardarCurvaA();
      const lista = filtradas();
      if (!lista.length) { janela.close(); ui.toast('Nada para imprimir.', 'erro'); return; }

      const totalCusto = lista.reduce((s, l) => s + (Number(l.custo_atual) || 0), 0);
      const abaixo = lista.filter((l) => (Number(l.margem_praticada) || 0)
        < (Number(l.margem_lucro) || 0)).length;

      const linhasHtml = lista.map((l) => `<tr>
        <td>${dataBR(l.data)}</td>
        <td>${siglaLoja(l.loja)}</td>
        <td>${l.cod_fornecedor || ''}</td>
        <td>${l.fornecedor || ''}</td>
        <td class="mono">${l.sku || ''}</td>
        <td>${l.descricao || ''}</td>
        <td>${l.embal_entrada || ''}</td>
        <td class="num">${l.qtd_nf_entrada === null || l.qtd_nf_entrada === undefined ? ''
          : Number(l.qtd_nf_entrada).toLocaleString('pt-BR', { maximumFractionDigits: 3 })}</td>
        ${(() => {
          const np = calcularNovoPreco(l, Number(l.custo_anterior) || 0,
            Number(l.custo_atual) || 0, contextoRegra(l));
          const fmt = (v) => (v === null ? '' : moeda(v));
          return `<td class="num">${fmt(np.novo)}</td><td class="num">${fmt(np.sugestao)}</td>`;
        })()}
        <td class="num">${l.custo_gerencial === null ? '' : moeda(l.custo_gerencial)}</td>
        <td class="num">${l.custo_anterior === null ? '' : moeda(l.custo_anterior)}</td>
        <td class="num">${l.custo_atual === null ? '' : moeda(l.custo_atual)}</td>
        <td class="num">${l.custo_anterior === null || l.custo_atual === null ? ''
          : moeda((Number(l.custo_atual) || 0) - (Number(l.custo_anterior) || 0))}</td>
        <td class="num">${(() => {
          const a = Number(l.custo_anterior) || 0;
          const b = Number(l.custo_atual) || 0;
          if (!a) return '';
          const p = ((b - a) / a) * 100;
          return `${p > 0 ? '+' : ''}${p.toFixed(2).replace('.', ',')}%`;
        })()}</td>
        <td class="num">${pct(l.margem_lucro)}</td>
        <td class="num ${(Number(l.margem_praticada) || 0) < (Number(l.margem_lucro) || 0)
          ? 'zero' : ''}">${pct(l.margem_praticada)}</td>
        <td class="num">${l.sugestao_preco === null ? '' : moeda(l.sugestao_preco)}</td>
        <td class="num">${l.preco_online === null ? '' : moeda(l.preco_online)}</td>
        <td class="num">${(() => { const d = difOnAnt(l); return d === null ? '' : moeda(d); })()}</td>
        <td>${l.numero_nf || ''}</td>
        <td>${l.serie_nf || ''}</td>
      </tr>`).join('');

      const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Análise de Alteração de Preço de Venda</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;padding:22px 24px;font-family:"Segoe UI",Arial,sans-serif;color:#111827;
       font-size:9.5px}
  h1{font-size:18px;margin:0 0 4px;color:#0f2744}
  .sub{color:#6b7280;font-size:9px}
  .topo{display:flex;justify-content:space-between;border-bottom:2px solid #0f2744;
        padding-bottom:8px;margin-bottom:12px}
  table{width:100%;border-collapse:collapse}
  th,td{border:1px solid #d1d5db;padding:3px 5px;text-align:left}
  th{background:#0f2744;color:#fff;font-size:8px;text-transform:uppercase}
  td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
  td.mono{font-family:ui-monospace,Consolas,monospace}
  td.zero{color:#b3261e;font-weight:700;background:#fdecea}
  tfoot td{background:#e5e7eb;font-weight:700}
  .rodape{margin-top:8px;font-size:8.5px;color:#6b7280}
  @page{size:A4 landscape;margin:8mm}
</style></head><body>
  <div class="topo">
    <div><h1>Análise de Alteração de Preço de Venda</h1>
      <div class="sub">${lista.length} linha(s)${lojaFiltro ? ` · ${lojaFiltro}` : ''}${
        resumoFiltros} · ${abaixo} abaixo da margem cadastrada</div></div>
    <div class="sub" style="text-align:right">Emissão: ${
      new Date().toLocaleDateString('pt-BR')}</div>
  </div>
  <table>
    <thead><tr>
      <th>Data</th><th>Loja</th><th>Cód. Forn.</th><th>Descrição fornecedor</th>
      <th>SKU</th><th>Descrição</th>
      <th>Embal. Entrada</th>
      <th class="num">Qtd NF Entrada</th>
      <th class="num">Novo Preço</th>
      <th class="num">Sugestão Diferença</th>
      <th class="num">Custo gerencial</th>
      <th class="num">Custo anterior</th><th class="num">Custo atual</th>
      <th class="num">Difere. At-Ant.</th>
      <th class="num">Variação (%)</th><th class="num">Margem alvo</th>
      <th class="num">Margem praticada</th>
      <th class="num">Sugestão</th>
      <th class="num">Preço on-line</th><th class="num">P. on-line - cust. ant.</th>
      <th>Nº NF</th><th>Série</th>
    </tr></thead>
    <tbody>${linhasHtml}</tbody>
    <tfoot><tr><td colspan="12">Custo atual total</td>
      <td class="num">${moeda(totalCusto)}</td>
      <td colspan="9"></td></tr></tfoot>
  </table>
  <div class="rodape">Gerado pelo sistema Análise de Preço de Venda em ${
    new Date().toLocaleString('pt-BR')}.</div>
  <script>window.onload = function () { window.print(); };<\/script>
</body></html>`;

      janela.document.write(html);
      janela.document.close();
    } finally {
      ocupado = false;
    }
  });

  // ---------------------------------------------------------------- excel
  raiz.querySelector('#exportar')?.addEventListener('click', async () => {
    if (ocupado) return;
    ocupado = true;

    try {
      await aguardarCurvaA();
      const lista = filtradas();
      if (!lista.length) { ui.toast('Nada para exportar.', 'erro'); return; }

      const dados = [['DATA', 'LOJA', 'CÓD. FORNEC.', 'DESCRIÇÃO FORNECEDOR',
        'SKU', 'DESCRIÇÃO', 'EMBAL. ENTRADA', 'QTD NF ENTRADA', 'NOVO PREÇO', 'SUGESTÃO DIFERENÇA',
        'CUSTO GERENCIAL', 'CUSTO ANTERIOR',
        'CUSTO ATUAL', 'DIFERE. AT-ANT.', 'VARIAÇÃO (%)', 'MARGEM ALVO (%)',
        '% MARGEM PRATICADA',
        'SUGESTÃO DE PREÇO', 'PREÇO ON-LINE', 'P. ON-LINE - CUST. ANT',
        'Nº NF', 'SÉRIE NF']];

      for (const l of lista) {
        const anterior = Number(l.custo_anterior) || 0;
        const atual = Number(l.custo_atual) || 0;
        const variacaoPct = anterior ? ((atual - anterior) / anterior) * 100 : 0;
        const dOnAnt = difOnAnt(l);
        const np = calcularNovoPreco(l, anterior, atual, contextoRegra(l));

        dados.push([
          dataBR(l.data), siglaLoja(l.loja), l.cod_fornecedor || '', l.fornecedor || '',
          l.sku || '', l.descricao || '',
          l.embal_entrada || '',
          l.qtd_nf_entrada === null || l.qtd_nf_entrada === undefined ? '' : Number(l.qtd_nf_entrada),
          np.novo === null ? '' : Number(np.novo.toFixed(2)),
          np.sugestao === null ? '' : Number(np.sugestao.toFixed(2)),
          Number(l.custo_gerencial) || 0, anterior, atual,
          Number((atual - anterior).toFixed(4)), Number(variacaoPct.toFixed(2)),
          Number(l.margem_lucro) || 0, Number(l.margem_praticada) || 0,
          Number(l.sugestao_preco) || 0,
          Number(l.preco_online) || 0, dOnAnt === null ? '' : Number(dOnAnt.toFixed(2)),
          l.numero_nf || '', l.serie_nf || '',
        ]);
      }

      const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
      const planilha = XLSX.utils.aoa_to_sheet(dados);
      planilha['!cols'] = [{ wch: 11 }, { wch: 8 }, { wch: 13 }, { wch: 30 },
        { wch: 10 }, { wch: 40 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 14 },
        { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 15 }, { wch: 12 },
        { wch: 13 }, { wch: 16 }, { wch: 15 }, { wch: 13 }, { wch: 16 },
        { wch: 10 }, { wch: 8 }];

      const livro = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(livro, planilha, 'Análise de preço');

      const bytes = XLSX.write(livro, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `analise-preco-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);

      ui.toast(`${lista.length} linha(s) exportada(s).`);
    } catch (erro) {
      ui.toast(erro.message, 'erro');
    } finally {
      ocupado = false;
    }
  });

  // ---------------------------------------------------------- nova sugestão
  // Substitui o antigo Exportar Resumo (25/12/2026): gera o relatório
  // "Sugestão de novo preço de venda" do dia selecionado, no mesmo
  // critério do HTML de 23/12/2026 — preço-base pelas regras 01–09,
  // ajustado por estoque da loja, vendas dos últimos 3 meses fechados,
  // cobertura, variação de custo e margem atual, com a coluna
  // "Motivo do valor sugerido" — publica o HTML standalone no
  // repositório temporario e abre o link quando responder 200.
  raiz.querySelector('#nova-sugestao')?.addEventListener('click', async (ev) => {
    if (ocupado) return;
    ocupado = true;
    const botao = ev.currentTarget;
    const rotuloOriginal = botao.textContent;
    // Abre a aba já no clique (senão o navegador bloqueia o popup
    // depois das consultas/publicação) e aponta para o link no fim.
    const janela = window.open('about:blank', '_blank');
    if (janela) {
      janela.document.write('<title>Nova Sugestão</title>'
        + '<p style="font-family:Arial,sans-serif;padding:24px">'
        + 'Gerando a sugestão de novo preço de venda…</p>');
    }
    try {
      botao.disabled = true;
      botao.textContent = 'Gerando…';
      const dataSel = campoData.value || dataFiltro || await ultimoDiaComDados();
      if (!dataSel) throw new Error('Selecione um dia com dados na Análise.');
      if (!linhas.some((l) => String(l.data || '').slice(0, 10) === dataSel)) {
        await carregarDia(dataSel);
      }
      await aguardarCurvaA();
      const doDia = linhas.filter((l) => !linhasOcultas.has(l.id)
        && String(l.data || '').slice(0, 10) === dataSel)
        .sort((a, b) => String(a.loja || '').localeCompare(String(b.loja || ''), 'pt-BR')
          || String(a.sku || '').localeCompare(String(b.sku || ''), 'pt-BR', { numeric: true }));
      if (!doDia.length) {
        throw new Error(`Nenhuma linha da Análise em ${dataBR(dataSel)}.`);
      }
      ui.toast(`Gerando Nova Sugestão de ${dataBR(dataSel)} com ${doDia.length} linha(s)…`);

      const produtoIdDe = (l) => l.produto_id
        || referencias?.porSku.get(String(l.sku || ''))?.produto_id || null;
      const produtoIds = [...new Set(doDia.map(produtoIdDe).filter(Boolean))];
      const lotes = (lista, tamanho) => {
        const partes = [];
        for (let i = 0; i < lista.length; i += tamanho) {
          partes.push(lista.slice(i, i + tamanho));
        }
        return partes;
      };

      // Estoque da loja (PPE) e vendas dos últimos 3 meses fechados.
      const estoquePorChave = new Map();
      for (const lote of lotes(produtoIds, 80)) {
        const { data, error } = await sb.from('produto_por_estabelecimento')
          .select('produto_id, loja_id, estoque').in('produto_id', lote);
        if (error) throw new Error(error.message);
        for (const r of data || []) {
          estoquePorChave.set(`${r.produto_id}|${r.loja_id}`, r.estoque);
        }
      }
      const refVendas = await mesReferenciaVendas();
      const janelaVendas = janelaGiroDe(refVendas);
      const rotuloVendas = rotuloGiro(janelaVendas) || 'últimos 3 meses fechados';
      const diasVendas = diasDaJanela(janelaVendas) || 91;
      const vendasPorChave = new Map();
      if (janelaVendas.length) {
        const filtroMeses = janelaVendas
          .map((j) => `and(ano.eq.${j.ano},mes.eq.${j.mes})`).join(',');
        for (const lote of lotes(produtoIds, 50)) {
          const { data, error } = await sb.from('produto_vendas_mensais')
            .select('produto_id, loja_id, quantidade, valor_venda')
            .in('produto_id', lote).or(filtroMeses);
          if (error) throw new Error(error.message);
          for (const r of data || []) {
            const chave = `${r.produto_id}|${r.loja_id}`;
            const atual = vendasPorChave.get(chave) || { qtd: 0, valor: 0 };
            atual.qtd += Number(r.quantidade) || 0;
            atual.valor += Number(r.valor_venda) || 0;
            vendasPorChave.set(chave, atual);
          }
        }
      }

      const numFmt = (v, casas = 2) => (v === null || v === undefined
        ? '—' : Number(v).toLocaleString('pt-BR', {
          minimumFractionDigits: casas, maximumFractionDigits: casas }));
      const pctFmt = (v) => (v === null || v === undefined ? '—' : `${numFmt(v, 1)}%`);
      const passoPreco = (preco, direcao) => {
        const valores = [];
        for (let b = Math.max(0, Math.floor(preco) - 2); b <= Math.floor(preco) + 2; b++) {
          const finais = b < 10 ? [0.49, 0.59, 0.99] : [0.99];
          for (const c of finais) valores.push(Math.round((b + c) * 100) / 100);
        }
        const ordenados = [...new Set(valores)].sort((a, b) => a - b);
        if (direcao > 0) return ordenados.find((v) => v > preco + 0.001) ?? preco;
        return [...ordenados].reverse().find((v) => v < preco - 0.001) ?? preco;
      };
      const textoRegra = (l, np, ctx) => {
        const alvo = Number(l.margem_lucro) || 0;
        const praticada = Number(l.margem_praticada) || 0;
        const margemPratAlvo = praticada > 0 ? praticada : (alvo > 0 ? alvo : 45);
        const rotuloPratAlvo = praticada > 0 ? 'praticada' : (alvo > 0 ? 'alvo' : 'padrão 45%');
        switch (np.regra) {
          case 1: return 'Regra 01 NORSA: venda tabelada, sem arredondar';
          case 2: return 'Regra 02 Perfumaria Curva A Holding: custo +40%';
          case 3: return 'Regra 03 Perfumaria fora Curva A Holding: custo +50%';
          case 4: return 'Regra 04 família IOG: custo +40%';
          case 5: return 'Regra 05 leite pasteurizado: custo +20%';
          case 6: return `Regra 06 ${ctx.categoria}: margem ${rotuloPratAlvo} ${numFmt(margemPratAlvo, 1)}% sobre custo`;
          case 7: return `Regra 07 ${ctx.categoria}: margem ${rotuloPratAlvo} ${numFmt(margemPratAlvo, 1)}% sobre custo`;
          case 8: return `Regra 08 PEPSICO: margem ${numFmt(margemPratAlvo, 1)}% sobre custo`;
          case 9: {
            const m = alvo > 0 ? alvo : (praticada > 0 ? praticada : 45);
            const rotulo = alvo > 0 ? 'alvo' : (praticada > 0 ? 'praticada' : 'padrão 45%');
            return `Regra 09: margem ${rotulo} ${numFmt(m, 1)}% sobre custo`;
          }
          default: return 'Sem regra (sem custo atual)';
        }
      };

      const itens = doDia.map((l) => {
        const ctx = contextoRegra(l);
        const prod = referencias?.porSku.get(String(l.sku || '')) || {};
        const anterior = Number(l.custo_anterior) || 0;
        const atual = Number(l.custo_atual) || 0;
        const online = Number(l.preco_online) || 0;
        const alvo = Number(l.margem_lucro) || 0;
        const np = calcularNovoPreco(l, anterior, atual, ctx);
        // NOVO PREÇO 0 = preço da regra igual ao on-line.
        const base = np.novo === null ? null : (np.novo === 0 ? online : np.novo);
        const chave = `${produtoIdDe(l)}|${lojaIdDe(l)}`;
        const estoqueBruto = estoquePorChave.get(chave);
        const estoque = estoqueBruto === undefined || estoqueBruto === null
          ? null : Number(estoqueBruto);
        const vendas = vendasPorChave.get(chave) || { qtd: 0, valor: 0 };
        const vendaDia = vendas.qtd ? vendas.qtd / diasVendas : 0;
        const cobertura = estoque !== null && vendaDia > 0 ? estoque / vendaDia : null;
        const margemAtual = online > 0 && atual > 0 ? (online - atual) / online * 100 : null;
        const varCusto = anterior > 0 && atual > 0 ? (atual - anterior) / anterior * 100 : null;
        let sugestao = base;
        let acao = 'manter regra';
        const motivos = [];
        if (base === null) {
          sugestao = online > 0 ? online : null;
          acao = 'revisar cadastro';
          motivos.push('Sem custo atual válido: manter preço on-line e revisar entrada/cadastro antes de alterar');
        } else {
          motivos.push(`${textoRegra(l, np, ctx)}; bruto ${moeda(np.sugestao)} → ${moeda(base)}`);
          if (online > 0) motivos.push(`on-line ${moeda(online)}, margem atual ${pctFmt(margemAtual)}`);
          if (varCusto !== null && Math.abs(varCusto) >= 1) {
            motivos.push(`custo ${varCusto > 0 ? 'subiu' : 'caiu'} ${pctFmt(Math.abs(varCusto))} (${moeda(anterior)} → ${moeda(atual)})`);
          }
          if (ctx.curvaA) motivos.push('Curva A Holding Geral: item de giro, evitar salto acima da regra');
          if (ctx.curvaAPerfumaria && ctx.categoria.toUpperCase() === 'PERFUMARIA') {
            motivos.push('Curva A Perfumaria');
          }
          const desc = String(l.descricao || '').toUpperCase();
          const categoria = ctx.categoria.toUpperCase();
          let mercado = '';
          if (categoria === 'HORTIFRUTI' && ['TOMATE', 'CEBOLA', 'BATATA'].some((x) => desc.includes(x))) {
            mercado = 'mercado dez/26 pressionado (IPCA-15 tomate +16,52%, cebola +15,76%, batata +11,81%): repasse pela regra é defensável, sem desconto adicional';
          } else if (desc.includes('LEITE') && (desc.includes('LONGA VIDA') || desc.includes(' UHT'))) {
            mercado = 'mercado: leite longa vida caiu 2,11% no IPCA-15 dez/26: não forçar alta além da regra';
          } else if (desc.includes('CAFE') || desc.includes('CAFÉ')) {
            mercado = 'mercado: café moído caiu 0,99% no IPCA-15 dez/26: segurar repasse extra';
          } else if (categoria === 'PERFUMARIA') {
            mercado = 'mercado on-line/farmácias muito promocional em perfumaria/fraldas: preço precisa ser competitivo por unidade';
          } else if (String(l.cod_fornecedor || '').trim() === '14') {
            mercado = 'bebidas NORSA: referência externa Coca-Cola 2L em supermercados cerca de R$ 9,50–13,00; tabelado manda';
          } else if (categoria === 'HORTIFRUTI') {
            mercado = 'FLV Fortaleza/cesta em alta forte em 2026: margem precisa acompanhar custo, mas giro e perda limitam salto';
          }
          if (mercado) motivos.push(mercado);
          if (estoque !== null) {
            motivos.push(`estoque loja ${numFmt(estoque)}; vendas ${rotuloVendas} ${numFmt(vendas.qtd, 0)} un (${moeda(vendas.valor)})`
              + (cobertura !== null ? `; cobertura ~${numFmt(cobertura, 0)} dias` : ''));
          } else {
            motivos.push(`sem estoque PPE localizado; vendas ${rotuloVendas} ${numFmt(vendas.qtd, 0)} un`);
          }
          if (np.regra === 1) {
            acao = online !== base ? 'aplicar tabelado' : 'manter';
            const custoTabela = Number(ctx.tabelado?.valor_custo) || 0;
            if (custoTabela > 0 && atual > custoTabela) {
              motivos.push(`atenção: custo atual acima do custo tabelado ${moeda(custoTabela)}`);
            }
          } else if (online > 0 && Math.abs(base - online) < 0.005) {
            acao = 'manter';
            motivos.push('regra confirma o preço atual');
          } else if (estoque !== null && cobertura !== null && cobertura > 90
            && base > online && online > 0 && vendas.qtd > 0) {
            const cand = passoPreco(online, 1);
            if (cand < base && margemAtual !== null && margemAtual > 5) {
              sugestao = cand;
              acao = 'subir parcial';
              motivos.push(`excesso de estoque (>90 dias): subir só um degrau agora para ${moeda(cand)}, reavaliar giro antes do preço cheio da regra`);
            } else {
              acao = 'subir regra';
            }
          } else if (estoque !== null && estoque <= 0 && vendas.qtd > 0 && base < online) {
            sugestao = online;
            acao = 'manter apesar regra menor';
            motivos.push('estoque zerado/negativo com venda no trimestre: não baixar preço agora; risco de ruptura/perda de margem');
          } else if (base > online && online > 0) {
            acao = 'subir regra';
            if (margemAtual !== null && alvo > 0 && margemAtual < alvo) {
              motivos.push(`margem atual abaixo do alvo ${pctFmt(alvo)}: alta recompõe margem`);
            }
          } else if (online > 0 && base < online) {
            if ((cobertura !== null && cobertura > 60) || (varCusto !== null && varCusto <= -5)) {
              acao = 'baixar regra';
              motivos.push('baixa sustentada por estoque/custo: ajuda giro sem ficar abaixo da regra');
            } else {
              sugestao = online;
              acao = 'manter apesar regra menor';
              motivos.push('regra indica menor, mas sem excesso de estoque nem queda forte de custo: manter e não entregar margem');
            }
          } else if (online <= 0) {
            acao = 'cadastrar preço regra';
            motivos.push('sem preço on-line: cadastrar pelo valor da regra');
          }
          // Salto acima de 25% de uma vez tende a travar o giro.
          if (np.regra !== 1 && online > 0 && sugestao && sugestao > online * 1.25) {
            const cand = Math.max(passoPreco(online, 1), arredondar99(online * 1.10, ctx.curvaA));
            if (cand < sugestao) {
              motivos.push(`salto da regra seria ${pctFmt((sugestao / online - 1) * 100)}: por mercado/giro, subir parcial ~10% para ${moeda(cand)} e reavaliar venda antes do preço cheio`);
              sugestao = cand;
              acao = 'subir parcial';
            }
          }
          if (np.regra !== 1 && online > 0 && sugestao && sugestao < online * 0.75
            && acao === 'baixar regra') {
            const cand = arredondar99(online * 0.90, ctx.curvaA);
            if (cand > sugestao) {
              motivos.push(`queda da regra seria ${pctFmt((1 - sugestao / online) * 100)}: baixar parcial ~10% para ${moeda(cand)}, preservando margem e testando giro`);
              sugestao = cand;
              acao = 'baixar parcial';
            }
          }
        }
        const margemSug = sugestao && atual > 0 ? (sugestao - atual) / sugestao * 100 : null;
        const dif = sugestao !== null && online > 0 ? sugestao - online : null;
        return {
          l, prod, ctx, regra: np.regra, base, sugestao, dif, acao,
          anterior: anterior || null, atual: atual || null, online: online || null,
          margemAtual, margemSug, estoque, vendas,
          motivo: `${motivos.join('; ')}.`,
        };
      });

      const subir = itens.filter((x) => x.dif !== null && x.dif > 0.004).length;
      const baixar = itens.filter((x) => x.dif !== null && x.dif < -0.004).length;
      const manter = itens.filter((x) => x.dif !== null && Math.abs(x.dif) <= 0.004).length;
      const semOnline = itens.filter((x) => !x.online).length;
      const contar = (chave) => {
        const mapa = new Map();
        for (const x of itens) mapa.set(chave(x), (mapa.get(chave(x)) || 0) + 1);
        return [...mapa.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'pt-BR'));
      };
      const acoes = contar((x) => x.acao);
      const lojasDoDia = contar((x) => x.l.loja || '');
      const agora = new Date();
      const geradoEm = agora.toLocaleString('pt-BR');
      const linhasHtml = itens.map((x, i) => {
        const classe = x.dif !== null && x.dif > 0.004 ? 'sobe'
          : (x.dif !== null && x.dif < -0.004 ? 'desce' : 'mantem');
        const difTxt = x.dif === null ? '—'
          : `${x.dif > 0 ? '+' : ''}${moeda(x.dif)}`;
        return `<tr class="${classe}" data-loja="${ui.esc(x.l.loja || '')}" data-acao="${ui.esc(x.acao)}">`
          + `<td>${i + 1}</td><td>${ui.esc(x.l.loja || '')}</td>`
          + `<td><b>${ui.esc(x.l.sku || '')}</b><br><small>${ui.esc(x.prod.ean || '')}</small></td>`
          + `<td>${ui.esc(x.l.descricao || '')}<br><small>${ui.esc(x.ctx.categoria)} · ${ui.esc(x.ctx.familia)}</small></td>`
          + `<td>${ui.esc(`${String(x.l.cod_fornecedor || '').trim()} - ${x.l.fornecedor || ''}`)}<br><small>NF ${ui.esc(`${x.l.numero_nf || ''}/${x.l.serie_nf || ''}`)}</small></td>`
          + `<td class="n">${x.anterior ? moeda(x.anterior) : '—'}</td>`
          + `<td class="n"><b>${x.atual ? moeda(x.atual) : '—'}</b></td>`
          + `<td class="n">${x.online ? moeda(x.online) : '—'}</td>`
          + `<td>${x.regra ? String(x.regra).padStart(2, '0') : '—'}</td>`
          + `<td class="n">${x.base ? moeda(x.base) : '—'}</td>`
          + `<td class="n sug"><b>${x.sugestao ? moeda(x.sugestao) : '—'}</b></td>`
          + `<td class="n">${difTxt}</td>`
          + `<td class="n">${pctFmt(x.margemAtual)} → ${pctFmt(x.margemSug)}</td>`
          + `<td class="n">${numFmt(x.estoque)}</td>`
          + `<td class="n">${numFmt(x.vendas.qtd, 0)}<br><small>${moeda(x.vendas.valor)}</small></td>`
          + `<td><span class="badge">${ui.esc(x.acao)}</span></td>`
          + `<td class="motivo">${ui.esc(x.motivo)}</td></tr>`;
      }).join('');
      const cartoes = [
        [`Linhas ${dataBR(dataSel)}`, itens.length], ['Subir', subir],
        ['Baixar', baixar], ['Manter', manter], ['Sem preço on-line', semOnline],
      ].map(([rotulo, valor]) => `<div class="card"><span>${ui.esc(rotulo)}</span><b>${valor}</b></div>`).join('');
      const acoesTxt = acoes.map(([k, v]) => `${k}: ${v}`).join(' · ');
      const htmlRelatorio = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">`
        + `<meta name="viewport" content="width=device-width,initial-scale=1">`
        + `<title>Sugestão de novo preço de venda — Análise ${dataBR(dataSel)}</title><style>`
        + `body{font-family:Arial,sans-serif;margin:0;background:#f4f6f8;color:#17202a}`
        + `header{background:#12365f;color:#fff;padding:22px}h1{margin:0 0 6px;font-size:26px}`
        + `main{padding:18px}.cards{display:flex;gap:12px;flex-wrap:wrap;margin:14px 0}`
        + `.card{background:#fff;border-radius:10px;padding:14px 18px;box-shadow:0 1px 4px #0002;min-width:130px}`
        + `.card span{display:block;color:#667;font-size:13px}.card b{font-size:28px}`
        + `.box{background:#fff;border-radius:10px;padding:16px;margin:14px 0;line-height:1.5}`
        + `input,select{padding:9px;border:1px solid #bbb;border-radius:7px;margin:4px}`
        + `.wrap{overflow:auto;background:#fff;border-radius:10px;max-height:75vh}`
        + `table{border-collapse:collapse;min-width:1900px;width:100%;font-size:13px}`
        + `th{position:sticky;top:0;background:#12365f;color:#fff;padding:9px;text-align:left;z-index:2}`
        + `td{border-bottom:1px solid #e5e8eb;padding:8px;vertical-align:top}tr:hover{background:#f0f6ff}`
        + `.n{text-align:right;white-space:nowrap}.sug{background:#e8f7e8;font-size:15px}`
        + `.desce .sug{background:#fff0d6}.motivo{min-width:430px;line-height:1.4}small{color:#667}`
        + `.badge{background:#e8eef7;border-radius:12px;padding:3px 8px;white-space:nowrap}`
        + `button{padding:9px 14px;border:0;border-radius:7px;background:#12365f;color:#fff;cursor:pointer}`
        + `@media print{.filtros,button{display:none}.wrap{max-height:none;overflow:visible}table{min-width:0;font-size:9px}}`
        + `</style></head><body><header><h1>Sugestão de novo preço de venda — ${dataBR(dataSel)}</h1>`
        + `<div>Claeck / União da Família · ${itens.length} linhas da Análise de Preço de Venda · gerado em ${ui.esc(geradoEm)}</div></header><main>`
        + `<div class="cards">${cartoes}</div>`
        + `<div class="box"><h2>Como foi feita a pesquisa e a sugestão</h2>`
        + `<p><b>Base obrigatória:</b> regras 01–09 vigentes do app (NORSA tabelado; Perfumaria Curva A Holding +40%/fora +50%; IOG +40%; leite pasteurizado +20%; Hortifruti/Cereais/PEPSICO margem praticada/alvo; demais margem alvo/praticada; arredondamento ,49/,59/,99 com exceção Curva A Geral). Depois a sugestão foi ajustada por <b>estoque da loja, vendas ${ui.esc(rotuloVendas)}, cobertura, variação de custo e margem atual</b>: excesso acima de 90 dias sobe só um degrau; estoque zerado/negativo com giro não baixa; baixa só com excesso ou queda forte de custo; salto acima de 25% sobe parcial (~10%) e queda acima de 25% baixa parcial (~10%).</p>`
        + `<p><b>Mercado de referência consultado em 25/12/2026 (amostra representativa, não preço item a item de concorrente):</b> IPCA-15 dez/2026 alimentação no domicílio +1,43%, tomate +16,52%, cebola +15,76%, batata-inglesa +11,81%, carnes +2,47%, leite longa vida −2,11% e café moído −0,99%; DIEESE cesta de Fortaleza R$ 879,55 em nov/2026 (+31,15% em 12 meses); InfoPrice cesta Brasil nov/2026 tomate R$ 17,11/kg, cebola R$ 8,73/kg, batata R$ 7,15/kg, leite R$ 6,51/L; referências on-line Coca-Cola 2L em supermercados cerca de R$ 9,50–13,00 e fraldas Pampers em farmácias/marketplaces com forte promoção por unidade. Fontes: <a href="https://focogoias.com.br/o-que-ficou-mais-caro-e-mais-barato-no-supermercado-em-2026-confira-a-lista/">IPCA-15/IBGE via Foco Goiás</a>, <a href="https://www.infoprice.co/blog/inflacao-dos-alimentos/">InfoPrice</a>, <a href="https://www.dieese.org.br/analisecestabasica/2026/202610cestabasica/index.html?page=17">DIEESE Fortaleza</a>, <a href="https://m.ptcontext.com/q/quanto-vale-a-coca-cola-no-mercado/">referência Coca-Cola</a>, <a href="https://nerdofertas.com/precos/p/fralda-pampers-pants-ajuste-total-bag-tamanho-g-72-unidades">referência Pampers</a>.</p>`
        + `<p><b>Leitura:</b> ${ui.esc(acoesTxt)}. Preço sugerido é recomendação para conferência antes de alterar no CISSPoder; itens sem custo, tabelado divergente ou estoque negativo merecem revisão. A coluna <b>Motivo do valor sugerido</b> explica cada valor com regra, custo, margem, estoque, vendas e mercado quando aplicável.</p></div>`
        + `<div class="box filtros"><input id="q" placeholder="Buscar SKU, descrição, fornecedor..." size="42">`
        + `<select id="loja"><option value="">Todas as lojas</option>${lojasDoDia.map(([k]) => `<option>${ui.esc(k)}</option>`).join('')}</select>`
        + `<select id="acao"><option value="">Todas as ações</option>${acoes.map(([k]) => `<option>${ui.esc(k)}</option>`).join('')}</select>`
        + `<button onclick="window.print()">Imprimir / salvar PDF</button> <span id="cont"></span></div>`
        + `<div class="wrap"><table id="t"><thead><tr><th>#</th><th>Loja</th><th>SKU / EAN</th><th>Descrição</th><th>Fornecedor</th><th>Custo anterior</th><th>Custo atual</th><th>Preço on-line</th><th>Regra</th><th>Preço regra</th><th>Novo preço sugerido</th><th>Diferença</th><th>Margem atual → sugerida</th><th>Estoque loja</th><th>Vendas ${ui.esc(rotuloVendas)}</th><th>Ação</th><th>Motivo do valor sugerido</th></tr></thead><tbody>${linhasHtml}</tbody></table></div>`
        + `</main><script>`
        + `const q=document.getElementById('q'),loja=document.getElementById('loja'),acao=document.getElementById('acao'),cont=document.getElementById('cont');`
        + `function filtrar(){let n=0;document.querySelectorAll('#t tbody tr').forEach(tr=>{const ok=(!q.value||tr.innerText.toLowerCase().includes(q.value.toLowerCase()))&&(!loja.value||tr.dataset.loja===loja.value)&&(!acao.value||tr.dataset.acao===acao.value);tr.style.display=ok?'':'none';if(ok)n++});cont.textContent=n+' linha(s)'}`
        + `[q,loja,acao].forEach(e=>e.addEventListener('input',filtrar));filtrar();`
        + `</script></body></html>`;

      botao.textContent = 'Publicando…';
      const { data: cfg, error: erroCfg } = await sb.from('config_publicacao')
        .select('github_token').eq('id', 1).maybeSingle();
      if (erroCfg || !cfg?.github_token) {
        throw new Error('Token de publicação não configurado.');
      }
      const dois = (n) => String(n).padStart(2, '0');
      const carimbo = `${agora.getFullYear()}${dois(agora.getMonth() + 1)}${dois(agora.getDate())}`
        + `-${dois(agora.getHours())}${dois(agora.getMinutes())}${dois(agora.getSeconds())}`;
      const nome = `sugestao-preco-analise-${dataSel.replace(/-/g, '')}-${carimbo}.html`;
      const bytes = new TextEncoder().encode(htmlRelatorio);
      let binario = '';
      for (let i = 0; i < bytes.length; i += 32768) {
        binario += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
      }
      const resposta = await fetch(
        `https://api.github.com/repos/jmarysystems/temporario/contents/${nome}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${cfg.github_token}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: `Nova Sugestão Análise ${dataBR(dataSel)} ${nome}`,
            content: btoa(binario),
          }),
        });
      if (!resposta.ok) {
        const erro = await resposta.json().catch(() => ({}));
        throw new Error(erro.message || `GitHub ${resposta.status}`);
      }
      const url = `https://www.jmarysystems.com.br/temporario/${nome}`;
      botao.textContent = 'Aguardando link…';
      ui.toast(`Nova Sugestão de ${dataBR(dataSel)} publicada (${itens.length} linhas). Aguardando o link…`);
      // GitHub Pages leva alguns segundos para servir o arquivo novo;
      // espera responder 200 antes de abrir (senão abre 404).
      let noAr = false;
      const limite = Date.now() + 180000;
      while (Date.now() < limite) {
        try {
          const r = await fetch(`${url}?v=${Date.now()}`, { cache: 'no-store' });
          if (r.ok) { noAr = true; break; }
        } catch { /* ainda publicando */ }
        await new Promise((ok) => { setTimeout(ok, 5000); });
      }
      if (janela && !janela.closed) janela.location.href = url;
      else window.open(url, '_blank');
      ui.toast(noAr
        ? `Nova Sugestão pronta: ${itens.length} linhas (subir ${subir}, baixar ${baixar}, manter ${manter}). ${url}`
        : `Nova Sugestão publicada, link ainda propagando: ${url}`);
    } catch (erro) {
      if (janela && !janela.closed) janela.close();
      ui.toast(erro.message, 'erro');
    } finally {
      ocupado = false;
      botao.disabled = false;
      botao.textContent = rotuloOriginal;
    }
  });

  // ---------------------------------------------------------------- filtros
  const temporizadores = new WeakMap();
  const aoDigitar = (campo, aplicar) => {
    campo.addEventListener('input', () => {
      clearTimeout(temporizadores.get(campo));
      temporizadores.set(campo, setTimeout(() => { aplicar(campo.value); desenhar(); }, 250));
    });
  };

  for (const aba of raiz.querySelectorAll('[data-aba]')) {
    aba.addEventListener('click', () => {
      for (const b of raiz.querySelectorAll('[data-aba]')) {
        const ativa = b === aba;
        b.classList.toggle('ativa', ativa);
        b.setAttribute('aria-selected', String(ativa));
      }
      raiz.querySelector('#aba-basicos')
        .classList.toggle('oculto', aba.dataset.aba !== 'basicos');
      raiz.querySelector('#aba-complementos')
        .classList.toggle('oculto', aba.dataset.aba !== 'complementos');
    });
  }

  aoDigitar(campoSku, (valor) => { skuFiltro = valor; });
  aoDigitar(campoDescricao, (valor) => { descricaoFiltro = valor; });
  aoDigitar(campoFornecedor, (valor) => { fornecedorFiltro = valor; });

  selLoja.addEventListener('change', () => { lojaFiltro = selLoja.value; desenhar(); });
  selCategoria?.addEventListener('change', () => {
    categoriaFiltro = selCategoria.value;
    preencherClassificacoes();
    desenhar();
  });
  selSubcategoria?.addEventListener('change', () => {
    subcategoriaFiltro = selSubcategoria.value; desenhar();
  });
  selFamilia?.addEventListener('change', () => {
    familiaFiltro = selFamilia.value; preencherClassificacoes(); desenhar();
  });
  catSelCategoria?.addEventListener('change', () => {
    categoriaFiltro = catSelCategoria.value;
    preencherClassificacoes();
    desenhar();
  });
  catSelSubcategoria?.addEventListener('change', () => {
    subcategoriaFiltro = catSelSubcategoria.value;
    preencherClassificacoes();
    desenhar();
  });
  catCampoFamilia?.addEventListener('change', () => {
    familiaFiltro = catCampoFamilia.value.trim();
    preencherClassificacoes();
    desenhar();
  });
  campoData.addEventListener('change', async () => {
    dataFiltro = campoData.value;
    try {
      // Sem dia selecionado volta para o último dia com dados.
      if (!dataFiltro) {
        dataFiltro = await ultimoDiaComDados();
        campoData.value = dataFiltro;
        if (!dataFiltro) { desenhar(); return; }
      }
      await carregarDia(dataFiltro);
    } catch (erro) {
      ui.toast(`Não foi possível carregar o dia: ${erro.message}`, 'erro');
      desenhar();
    }
  });
  selVariacao.addEventListener('change', () => { variacao = selVariacao.value; desenhar(); });
  selXml?.addEventListener('change', () => { xmlFiltro = selXml.value; desenhar(); });
  selDiagnostico?.addEventListener('change', () => {
    diagnosticoFiltro = selDiagnostico.value; desenhar();
  });
  selRegra?.addEventListener('change', () => { regraFiltro = selRegra.value; desenhar(); });
  if (campoCfop) aoDigitar(campoCfop, (valor) => {
    cfopFiltro = valor.replace(/\D/g, '');
  });
  selPeriodo.addEventListener('change', () => { periodo = selPeriodo.value; desenhar(); });
  selOrdenar.addEventListener('change', () => { ordenar = selOrdenar.value; desenhar(); });

  // Botão "Retirar Produtos Preço Novo = 0" (Dados Básicos, depois de
  // Ordenar por): oculta da tabela as linhas filtradas cujo NOVO PREÇO
  // calculado é R$ 0,00 (igual ao on-line). Só da tela/memória, pelo
  // mesmo linhasOcultas do botão x — nada é apagado do banco e
  // recarregar a página traz as linhas de volta. Como filtradas()
  // exclui as ocultas, contagem, resumo, impressão, Excel, CP
  // filtradas e Nova Sugestão também ficam sem elas.
  btnRetirarPrecoNovoZero?.addEventListener('click', () => {
    const alvos = filtradas().filter((l) => calcularNovoPreco(
      l, Number(l.custo_anterior) || 0, Number(l.custo_atual) || 0,
      contextoRegra(l)).novo === 0);
    if (!alvos.length) {
      ui.toast('Nenhum produto com NOVO PREÇO = R$ 0,00 na tabela.');
      return;
    }
    for (const l of alvos) linhasOcultas.add(l.id);
    if (linhaClicadaId && alvos.some((l) => l.id === linhaClicadaId)) {
      linhaClicadaId = null;
    }
    desenhar(true);
    desenharErrosEntradas();
    ui.toast(`${alvos.length} produto(s) com NOVO PREÇO = R$ 0,00 `
      + 'retirado(s) da tabela. Nada foi apagado do banco.');
  });

  await carregar();
}

// ------------------------------------------------------------------ arquivo
async function lerArquivo(arquivo) {
  const nome = arquivo.name.toLowerCase();

  if (nome.endsWith('.xlsx') || nome.endsWith('.xls')) {
    const XLSX = await import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
    const buffer = await arquivo.arrayBuffer();
    const livro = XLSX.read(buffer, { type: 'array' });
    const planilha = livro.Sheets[livro.SheetNames[0]];
    return XLSX.utils.sheet_to_json(planilha, { header: 1, blankrows: false, raw: false });
  }

  const texto = await arquivo.text();
  return texto.split(/\r?\n/).filter((l) => l.trim()).map((linha) => {
    if (linha.includes('\t')) return linha.split('\t');
    if (linha.includes(';')) return linha.split(';');
    return linha.split(',');
  });
}
