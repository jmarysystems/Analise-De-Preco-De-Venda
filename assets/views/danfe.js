// Gerado a partir do módulo danfe.js do sistema (tabela Code 128 incluída).
const CODES = ["11011001100", "11001101100", "11001100110", "10010011000", "10010001100", "10001001100", "10011001000", "10011000100", "10001100100", "11001001000", "11001000100", "11000100100", "10110011100", "10011011100", "10011001110", "10111001100", "10011101100", "10011100110", "11001110010", "11001011100", "11001001110", "11011100100", "11001110100", "11101101110", "11101001100", "11100101100", "11100100110", "11101100100", "11100110100", "11100110010", "11011011000", "11011000110", "11000110110", "10100011000", "10001011000", "10001000110", "10110001000", "10001101000", "10001100010", "11010001000", "11000101000", "11000100010", "10110111000", "10110001110", "10001101110", "10111011000", "10111000110", "10001110110", "11101110110", "11010001110", "11000101110", "11011101000", "11011100010", "11011101110", "11101011000", "11101000110", "11100010110", "11101101000", "11101100010", "11100011010", "11101111010", "11001000010", "11110001010", "10100110000", "10100001100", "10010110000", "10010000110", "10000101100", "10000100110", "10110010000", "10110000100", "10011010000", "10011000010", "10000110100", "10000110010", "11000010010", "11001010000", "11110111010", "11000010100", "10001111010", "10100111100", "10010111100", "10010011110", "10111100100", "10011110100", "10011110010", "11110100100", "11110010100", "11110010010", "11011011110", "11011110110", "11110110110", "10101111000", "10100011110", "10001011110", "10111101000", "10111100010", "11110101000", "11110100010", "10111011110", "10111101110", "11101011110", "11110101110", "11010000100", "11010010000", "11010011100"];
/**
 * DANFE (retrato, A4) em HTML a partir do XML de uma NF-e (procNFe 4.00).
 * montarDanfeHtml(textoXml, { barra }) devolve um documento HTML completo.
 */
const STOP = '1100011101011';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const t = (el, sel) => {
  const r = el ? el.querySelector(sel) : null;
  return r ? (r.textContent || '').trim() : '';
};

const milhar = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
function num(v, casas = 2) {
  if (v === '' || v == null) return '';
  const [a, b] = Math.abs(Number(v)).toFixed(casas).split('.');
  return `${Number(v) < 0 ? '-' : ''}${milhar(a)}${b ? `,${b}` : ''}`;
}
function qtd(v) {
  if (v === '' || v == null) return '';
  const x = Number(v);
  let s = x.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  const [a, b] = s.split('.');
  return milhar(a) + (b ? `,${b}` : '');
}
function unit(v) {
  const x = Number(v);
  let s = x.toFixed(10).replace(/0+$/, '');
  if ((s.split('.')[1] || '').length < 2) s = x.toFixed(2);
  const [a, b] = s.split('.');
  return `${milhar(a)},${b}`;
}
function cnpj(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return d;
}
const cep = (v) => (v && v.length === 8 ? `${v.slice(0, 5)}-${v.slice(5)}` : v || '');
function fone(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}
function data(v, hora = false) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}:\d{2}))?/);
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}${hora && m[4] ? ` ${m[4]}` : ''}`;
}
const campo = (rotulo, valor, cls = '') =>
  `<div class="c ${cls}"><span>${rotulo}</span><b>${valor}</b></div>`;

/** Código de barras Code 128 (subconjunto C) da chave de 44 dígitos, em SVG. */
function barrasSvg(chave) {
  const vals = [105];
  for (let i = 0; i < chave.length; i += 2) vals.push(Number(chave.slice(i, i + 2)));
  let soma = 105;
  for (let i = 1; i < vals.length; i++) soma += vals[i] * i;
  vals.push(soma % 103);
  const bits = vals.map((v) => CODES[v]).join('') + STOP;
  const q = 10;
  let rects = '';
  for (let i = 0; i < bits.length;) {
    if (bits[i] === '0') { i++; continue; }
    let j = i;
    while (j < bits.length && bits[j] === '1') j++;
    rects += `<rect x="${q + i}" y="0" width="${j - i}" height="40"/>`;
    i = j;
  }
  return `<svg viewBox="0 0 ${bits.length + 2 * q} 40" preserveAspectRatio="none" `
    + `shape-rendering="crispEdges" fill="#000" role="img" aria-label="Código de barras da chave de acesso">${rects}</svg>`;
}

export function montarDanfeHtml(textoXml, { barra = true, destaqueNItem = '', destaqueNItens = null, destaqueCProd = '', erroEntrada = null } = {}) {
  const limpo = textoXml.replace(/\sxmlns(:\w+)?="[^"]*"/g, '');
  const doc = new DOMParser().parseFromString(limpo, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('XML inválido: não foi possível ler a NF-e.');
  const inf = doc.querySelector('infNFe');
  if (!inf) throw new Error('XML sem o grupo infNFe: não é uma NF-e.');
  const ide = inf.querySelector('ide');
  const emit = inf.querySelector('emit');
  const dest = inf.querySelector('dest');
  const tot = inf.querySelector('total ICMSTot');
  const transp = inf.querySelector('transp');
  const prot = doc.querySelector('protNFe infProt');
  const chave = (inf.getAttribute('Id') || '').replace(/^NFe/, '');
  const chaveFmt = chave.replace(/(.{4})(?=.)/g, '$1 ');
  const ee = emit?.querySelector('enderEmit');
  const de = dest?.querySelector('enderDest');
  const cplEmit = t(ee, 'xCpl');
  const enderecoEmit = `${t(ee, 'xLgr')}, ${t(ee, 'nro')}${cplEmit ? ` - ${cplEmit}` : ''}`;
  const frete = { 0: '0-Remetente (CIF)', 1: '1-Destinatário (FOB)', 2: '2-Terceiros',
    3: '3-Próprio Remetente', 4: '4-Próprio Destinatário', 9: '9-Sem Frete' };
  const tp = transp?.querySelector('transporta');
  const vol = transp?.querySelector('vol');

  const dups = [...inf.querySelectorAll('cobr dup')].map((d) =>
    `<div class="dup"><span>Nº ${esc(t(d, 'nDup'))}</span><span>Venc. ${data(t(d, 'dVenc'))}</span>`
    + `<b>R$ ${num(t(d, 'vDup'))}</b></div>`).join('');

  // Linha do produto clicado na Análise: bege, negrito e fonte um pouco
  // maior. Identifica pelo nItem do XML; sem nItem, pelo cProd (1ª ocorrência).
  let destaqueUsado = false;
  const nItensDestaque = new Set((destaqueNItens?.length
    ? destaqueNItens : [destaqueNItem]).filter(Boolean).map(String));
  let erroEntradaUsado = false;
  const caixaErroEntrada = () => {
    if (!erroEntrada || erroEntradaUsado) return '';
    erroEntradaUsado = true;
    const motivos = Array.isArray(erroEntrada.motivos) ? erroEntrada.motivos : [erroEntrada.motivos].filter(Boolean);
    const obs = !!erroEntrada.titulo;
    const comp = erroEntrada.comparativo;
    const campoComparativo = (rotulo, valor) =>
      `<div class="comparativo-campo"><span>${esc(rotulo)}</span><b>${esc(valor ?? '—')}</b></div>`;
    const linhaComparativo = (rotulo, classe, campos) => `
        <div class="comparativo-linha ${classe}">
          <div class="comparativo-rotulo">${esc(rotulo)}</div>
          ${campos.map(([nome, valor]) => campoComparativo(nome, valor)).join('')}
        </div>`;
    const comparativo = comp ? `<div class="erro-largo comparativo">
        ${linhaComparativo('Dados do Cadastro', 'cadastro', [
          ['EMBALAGEM ENTRADA', comp.cadastro?.embalagem],
          ['QTD NF ENTRADA', comp.cadastro?.quantidade],
          ['VALOR DA COMPRA', comp.cadastro?.valorCompra],
          ['VALOR UNITÁRIO', comp.cadastro?.valorUnitario],
        ])}
        ${linhaComparativo('Dados do XML', 'xml', [
          ['UNIDADE', comp.xml?.unidade],
          ['QUANTIDADE', comp.xml?.quantidade],
          ['VALOR TOTAL', comp.xml?.valorTotal],
          ['VALOR UNITÁRIO', comp.xml?.valorUnitario],
        ])}
      </div>` : '';
    return `<tr class="erro-entrada${obs ? ' observacao' : ''}"><td colspan="14">
      <div class="erro-titulo">${obs ? esc(erroEntrada.titulo)
        : `ERRO DE ENTRADA${erroEntrada.tipo ? ` — ${esc(erroEntrada.tipo)}` : ''}`} — CONFERÊNCIA COM O XML</div>
      <div class="erro-grade">
        <div><span>Nota fiscal</span><b>${esc(erroEntrada.nota || '—')}</b></div>
        <div><span>Fornecedor</span><b>${esc(erroEntrada.fornecedor || '—')}</b></div>
        <div><span>Loja</span><b>${esc(erroEntrada.loja || '—')}</b></div>
        <div><span>Entrada no sistema</span><b>${esc(erroEntrada.entrada || '—')}</b></div>
        <div class="erro-largo"><span>Dados do XML</span><b>${esc(erroEntrada.xml || '—')}</b></div>
        ${comparativo}
        ${erroEntrada.quantidade ? `<div class="erro-largo"><span>Análise da quantidade</span><b>${esc(erroEntrada.quantidade)}</b></div>` : ''}
        ${erroEntrada.custo ? `<div class="erro-largo"><span>Análise do custo</span><b>${esc(erroEntrada.custo)}</b></div>` : ''}
        ${erroEntrada.impostos ? `<div class="erro-largo"><span>Cálculo de impostos</span><b>${esc(erroEntrada.impostos)}</b></div>` : ''}
        <div class="erro-largo"><span>${obs ? 'Conclusão' : 'Motivo do erro'}</span><b>${motivos.map((m) => esc(m)).join('<br>') || 'Divergência entre a entrada e o XML.'}</b></div>
      </div></td></tr>`;
  };
  const linhas = [...inf.querySelectorAll('det')].map((det, indice) => {
    const p = det.querySelector('prod');
    const icms = det.querySelector('imposto ICMS')?.firstElementChild || null;
    const ipit = det.querySelector('imposto IPI IPITrib');
    const cst = t(icms, 'CST') || t(icms, 'CSOSN');
    const adProd = t(det, 'infAdProd');
    const nItem = det.getAttribute('nItem') || String(indice + 1);
    // Itens somados do mesmo SKU: destaca todas as linhas; a caixa de
    // erro/observação entra só acima da primeira delas.
    const destaque = nItensDestaque.size
      ? nItensDestaque.has(nItem)
      : !destaqueUsado && destaqueCProd && t(p, 'cProd') === String(destaqueCProd);
    const caixa = destaque && !destaqueUsado ? caixaErroEntrada() : '';
    if (destaque) destaqueUsado = true;
    return `${caixa}<tr${destaque ? ' class="destaque"' : ''}><td>${esc(t(p, 'cProd'))}</td>`
      + `<td class="d">${esc(t(p, 'xProd'))}${adProd ? `<small>${esc(adProd)}</small>` : ''}</td>`
      + `<td>${esc(t(p, 'NCM'))}</td><td>${t(icms, 'orig')}${cst}</td><td>${esc(t(p, 'CFOP'))}</td>`
      + `<td>${esc(t(p, 'uCom'))}</td><td class="n">${qtd(t(p, 'qCom'))}</td>`
      + `<td class="n">${unit(t(p, 'vUnCom'))}</td><td class="n">${num(t(p, 'vProd'))}</td>`
      + `<td class="n">${num(t(icms, 'vBC') || 0)}</td><td class="n">${num(t(icms, 'vICMS') || 0)}</td>`
      + `<td class="n">${num(t(ipit, 'vIPI') || 0)}</td><td class="n">${num(t(icms, 'pICMS') || 0)}</td>`
      + `<td class="n">${num(t(ipit, 'pIPI') || 0)}</td></tr>`;
  }).join('');
  const linhasComErro = erroEntrada && !erroEntradaUsado
    ? caixaErroEntrada() + linhas : linhas;

  const ibs = t(inf, 'total IBSCBSTot gIBS vIBS');
  const cbs = t(inf, 'total IBSCBSTot gCBS vCBS');
  let adicional = [t(inf, 'infAdic infCpl'), t(inf, 'infAdic infAdFisco')].filter(Boolean).join(' | ');
  if (ibs || cbs) adicional += ` | Valor aproximado IBS: R$ ${num(ibs || 0)} · CBS: R$ ${num(cbs || 0)}`;
  const homolog = t(ide, 'tpAmb') === '2';
  const nNF = t(ide, 'nNF');
  const serie = t(ide, 'serie');

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DANFE NF-e ${esc(nNF)} — Série ${esc(serie)}</title>
<style>
@page{size:A4;margin:7mm}
*{box-sizing:border-box}
body{margin:0;background:#e5e7eb;font:8pt/1.25 Arial,Helvetica,sans-serif;color:#000}
.barra{position:sticky;top:0;background:#0f2447;color:#fff;padding:8px 16px;display:flex;gap:12px;align-items:center;z-index:2}
.barra button{background:#2563eb;color:#fff;border:0;border-radius:8px;padding:7px 16px;font-size:13px;cursor:pointer}
.folha{width:210mm;max-width:100%;margin:12px auto;background:#fff;padding:7mm;box-shadow:0 2px 10px rgba(0,0,0,.2);position:relative}
.l{display:flex}.l>*{min-width:0}
.box{border:1px solid #000;margin:-1px 0 0 -1px;padding:2px 4px}
.c{border:1px solid #000;margin:-1px 0 0 -1px;padding:2px 4px;flex:1;min-height:25px;overflow:hidden}
.c span{display:block;font-size:6pt;text-transform:uppercase;color:#222}
.c b{display:block;font-size:8.5pt;font-weight:700;word-break:break-word}
.c.dir b{text-align:right}.c.ctr b{text-align:center}
.f1{flex:1}.f2{flex:2}.f3{flex:3}.f4{flex:4}.f5{flex:5}
.tit{font-size:7pt;font-weight:700;text-transform:uppercase;margin:6px 0 1px}
.canhoto .c b{font-size:7pt;font-weight:400}
.corte{border-top:1px dashed #000;margin:5px 0}
.emit{text-align:center;padding:6px}
.emit .nome{font-size:11pt;font-weight:700}
.danfe{text-align:center}
.danfe h1{font-size:13pt;margin:2px 0}.danfe p{margin:1px 0;font-size:7pt}
.es{border:1px solid #000;display:inline-block;padding:1px 8px;font-size:12pt;margin:3px}
.chave svg{width:100%;height:34px;display:block}
table{border-collapse:collapse;width:100%;font-size:7pt}
th,td{border:1px solid #000;padding:2px 3px;vertical-align:top}
th{font-size:6pt;text-transform:uppercase;background:#f1f1f1;text-align:center}
td.n{text-align:right;white-space:nowrap}td.d small{display:block;color:#333;font-size:6pt}
tr.destaque td{background:#f5f0dc;font-weight:700;font-size:8pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}
tr.destaque td.d small{font-size:7pt;font-weight:700}
tr.erro-entrada td{background:#fff7ed;border:2px solid #dc2626;padding:6px 8px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
tr.erro-entrada.observacao td{background:#f0fdf4;border-color:#16a34a}
tr.erro-entrada.observacao .erro-titulo{color:#15803d}
tr.erro-entrada.observacao .erro-grade span{color:#166534}
.erro-titulo{color:#b91c1c;font-size:9pt;font-weight:800;margin-bottom:5px}
.erro-grade{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;font-size:7.5pt;line-height:1.3}
.erro-grade span{display:block;font-size:6pt;font-weight:700;text-transform:uppercase;color:#7f1d1d}
.erro-grade b{font-weight:700;word-break:break-word}
.erro-grade .erro-largo{grid-column:1/-1}
.comparativo{display:grid;gap:5px;margin:2px 0}
.comparativo-linha{display:grid;grid-template-columns:112px repeat(4,minmax(0,1fr));gap:8px;align-items:end}
.comparativo-rotulo{background:#2563eb;color:#fff;border-radius:999px;padding:5px 8px;text-align:center;font-size:7pt;font-weight:700;white-space:nowrap;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.comparativo-campo span{display:block;font-size:6pt;font-weight:700;text-transform:uppercase;color:#333;margin-bottom:2px}
.comparativo-campo b{display:block;border:1px solid #d6cfae;border-radius:5px;padding:4px 6px;min-height:19px;background:#fff;font-size:8pt;font-weight:400;word-break:break-word}
.comparativo-linha.cadastro .comparativo-campo b{background:#f5f0dc}
thead{display:table-header-group}tr{break-inside:avoid}
.dup{display:inline-flex;gap:10px;border:1px solid #000;padding:2px 6px;margin:2px 4px 2px 0}
.adic{min-height:70px;font-size:7.5pt;white-space:pre-wrap}
.marca{position:absolute;inset:40% 0 auto;text-align:center;font-size:48pt;color:rgba(220,0,0,.15);transform:rotate(-20deg);pointer-events:none}
@media print{body{background:#fff}.barra{display:none}.folha{box-shadow:none;margin:0;padding:0;width:auto;zoom:1!important}}
</style></head><body>
${barra ? `<div class="barra"><b>DANFE · NF-e ${esc(nNF)}</b>
<button onclick="window.print()">Imprimir / salvar PDF</button></div>` : ''}
<div class="folha">
${homolog ? '<div class="marca">SEM VALOR FISCAL</div>' : ''}

<div class="l canhoto">
  <div class="c f5"><span>Recebemos de ${esc(t(emit, 'xNome'))} os produtos constantes da Nota Fiscal Eletrônica indicada ao lado.
    Emissão: ${data(t(ide, 'dhEmi'))} · Valor total: R$ ${num(t(tot, 'vNF'))} · Destinatário: ${esc(t(dest, 'xNome'))}</span><b>&nbsp;</b></div>
  <div class="c f1 ctr" style="flex:1.1"><span>NF-e</span><b>Nº ${esc(nNF)}<br>Série ${esc(serie)}</b></div>
</div>
<div class="l canhoto"><div class="c f1"><span>Data de recebimento</span><b>&nbsp;</b></div>
  <div class="c f3"><span>Identificação e assinatura do recebedor</span><b>&nbsp;</b></div></div>
<div class="corte"></div>

<div class="l">
  <div class="box emit f4" style="flex:3.2">
    <div class="nome">${esc(t(emit, 'xNome'))}</div>
    <div>${esc(enderecoEmit)}<br>${esc(t(ee, 'xBairro'))} · CEP ${cep(t(ee, 'CEP'))}<br>
    ${esc(t(ee, 'xMun'))} - ${esc(t(ee, 'UF'))} · Fone ${fone(t(ee, 'fone'))}</div></div>
  <div class="box danfe" style="flex:1.7"><h1>DANFE</h1><p>Documento Auxiliar da<br>Nota Fiscal Eletrônica</p>
    <p>0 - Entrada<br>1 - Saída <span class="es">${esc(t(ide, 'tpNF'))}</span></p>
    <p><b>Nº ${esc(nNF)}</b><br>Série ${esc(serie)}</p></div>
  <div style="flex:3">
    <div class="box chave">${barrasSvg(chave)}</div>
    <div class="c"><span>Chave de acesso</span><b style="font-size:8pt">${chaveFmt}</b></div>
    <div class="box" style="font-size:7pt;text-align:center">Consulta de autenticidade no portal nacional da NF-e<br>www.nfe.fazenda.gov.br/portal ou no site da Sefaz autorizadora</div>
  </div>
</div>
<div class="l">
  ${campo('Natureza da operação', esc(t(ide, 'natOp')), 'f3')}
  ${campo('Protocolo de autorização de uso', `${esc(t(prot, 'nProt'))} - ${data(t(prot, 'dhRecbto'), true)}`, 'f2')}
</div>
<div class="l">
  ${campo('Inscrição estadual', esc(t(emit, 'IE')))}
  ${campo('Inscrição estadual do subst. trib.', '')}
  ${campo('CNPJ', cnpj(t(emit, 'CNPJ')))}
</div>

<div class="tit">Destinatário / Remetente</div>
<div class="l">
  ${campo('Nome / Razão social', esc(t(dest, 'xNome')), 'f4')}
  ${campo('CNPJ / CPF', cnpj(t(dest, 'CNPJ') || t(dest, 'CPF')), 'f2')}
  ${campo('Data da emissão', data(t(ide, 'dhEmi')), 'f1')}
</div>
<div class="l">
  ${campo('Endereço', esc(`${t(de, 'xLgr')}, ${t(de, 'nro')}`), 'f4')}
  ${campo('Bairro / Distrito', esc(t(de, 'xBairro')), 'f2')}
  ${campo('CEP', cep(t(de, 'CEP')), 'f1')}
  ${campo('Data da saída / entrada', data(t(ide, 'dhSaiEnt') || t(ide, 'dhEmi')), 'f1')}
</div>
<div class="l">
  ${campo('Município', esc(t(de, 'xMun')), 'f4')}
  ${campo('Fone / Fax', fone(t(de, 'fone')), 'f2')}
  ${campo('UF', esc(t(de, 'UF')), 'f1')}
  ${campo('Inscrição estadual', esc(t(dest, 'IE')), 'f2')}
</div>

<div class="tit">Fatura / Duplicatas</div>
<div class="box">${dups || '&nbsp;'}</div>

<div class="tit">Cálculo do imposto</div>
<div class="l">
  ${campo('Base de cálc. do ICMS', num(t(tot, 'vBC')), 'dir')}${campo('Valor do ICMS', num(t(tot, 'vICMS')), 'dir')}
  ${campo('Base de cálc. ICMS ST', num(t(tot, 'vBCST')), 'dir')}${campo('Valor do ICMS ST', num(t(tot, 'vST')), 'dir')}
  ${campo('Valor total dos produtos', num(t(tot, 'vProd')), 'dir')}
</div>
<div class="l">
  ${campo('Valor do frete', num(t(tot, 'vFrete')), 'dir')}${campo('Valor do seguro', num(t(tot, 'vSeg')), 'dir')}
  ${campo('Desconto', num(t(tot, 'vDesc')), 'dir')}${campo('Outras despesas', num(t(tot, 'vOutro')), 'dir')}
  ${campo('Valor do IPI', num(t(tot, 'vIPI')), 'dir')}${campo('Valor total da nota', num(t(tot, 'vNF')), 'dir')}
</div>

<div class="tit">Transportador / Volumes transportados</div>
<div class="l">
  ${campo('Razão social', esc(t(tp, 'xNome')), 'f4')}${campo('Frete', frete[t(transp, 'modFrete')] || '', 'f2')}
  ${campo('CNPJ / CPF', cnpj(t(tp, 'CNPJ') || t(tp, 'CPF')), 'f2')}
</div>
<div class="l">
  ${campo('Endereço', esc(t(tp, 'xEnder')), 'f4')}${campo('Município', esc(t(tp, 'xMun')), 'f2')}
  ${campo('UF', esc(t(tp, 'UF')), 'f1')}${campo('Inscrição estadual', esc(t(tp, 'IE')), 'f2')}
</div>
<div class="l">
  ${campo('Quantidade', esc(t(vol, 'qVol')), 'dir')}${campo('Espécie', esc(t(vol, 'esp')))}
  ${campo('Marca', esc(t(vol, 'marca')))}${campo('Numeração', esc(t(vol, 'nVol')))}
  ${campo('Peso bruto', num(t(vol, 'pesoB'), 3), 'dir')}${campo('Peso líquido', num(t(vol, 'pesoL'), 3), 'dir')}
</div>

<div class="tit">Dados dos produtos / serviços</div>
<table><thead><tr><th>Código</th><th>Descrição do produto / serviço</th><th>NCM/SH</th><th>O/CST</th><th>CFOP</th>
<th>UN</th><th>Quant.</th><th>V. unit.</th><th>V. total</th><th>BC ICMS</th><th>V. ICMS</th><th>V. IPI</th>
<th>Alíq. ICMS</th><th>Alíq. IPI</th></tr></thead><tbody>
${linhasComErro}
</tbody></table>

<div class="tit">Dados adicionais</div>
<div class="l"><div class="box adic f3" style="flex:3"><span style="font-size:6pt;text-transform:uppercase">Informações complementares</span><br>${esc(adicional)}</div>
<div class="box adic" style="flex:1.4"><span style="font-size:6pt;text-transform:uppercase">Reservado ao fisco</span></div></div>
</div></body></html>`;
}
