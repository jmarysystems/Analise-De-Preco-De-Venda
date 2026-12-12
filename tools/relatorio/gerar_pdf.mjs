// Gera o PDF do relatório de análise de preços (para o GitHub Action).
import fs from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer';

const RAIZ = process.cwd();
const TEMPLATE = path.join(RAIZ, 'assets', 'relatorio.html');
const SAIDA_DIR = path.join(RAIZ, 'saida');

const SUPABASE_URL = process.env.SUPABASE_URL;
const CHAVE = process.env.SUPABASE_SERVICE_ROLE_KEY
  || process.env.SUPABASE_KEY
  || process.env.SUPABASE_ANON_KEY;

function dataSaoPaulo(deslocamentoDias = 0) {
  const agora = new Date();
  const fuso = new Date(agora.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  fuso.setDate(fuso.getDate() + deslocamentoDias);
  const ano = fuso.getFullYear();
  const mes = String(fuso.getMonth() + 1).padStart(2, '0');
  const dia = String(fuso.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

async function consultar(data) {
  const base = `${SUPABASE_URL}/rest/v1/preco_analises`
    + `?select=loja,numero_nf,serie_nf,sku,descricao,fornecedor,`
    + `custo_anterior,margem_lucro,custo_atual,margem_praticada,`
    + `sugestao_preco,custo_gerencial,preco_online,preco_offline`
    + `&data=eq.${data}&order=id`;

  // O PostgREST devolve no máximo 1000 linhas por requisição;
  // pagina com limit/offset para não cortar dias com mais movimento.
  const linhas = [];
  const PAGINA = 1000;
  for (let offset = 0; ; offset += PAGINA) {
    const resposta = await fetch(`${base}&limit=${PAGINA}&offset=${offset}`, {
      headers: {
        apikey: CHAVE,
        Authorization: `Bearer ${CHAVE}`,
      },
    });

    if (!resposta.ok) {
      throw new Error(`Supabase ${resposta.status}: ${await resposta.text()}`);
    }

    const pagina = await resposta.json();
    linhas.push(...pagina);
    if (pagina.length < PAGINA) break;
  }

  return linhas;
}

async function ultimaDataComDados(dataInicial) {
  const url = `${SUPABASE_URL}/rest/v1/preco_analises`
    + `?select=data&data=lte.${dataInicial}&order=data.desc&limit=1`;

  const resposta = await fetch(url, {
    headers: { apikey: CHAVE, Authorization: `Bearer ${CHAVE}` },
  });
  if (!resposta.ok) return dataInicial;

  const linhas = await resposta.json();
  return linhas[0]?.data || dataInicial;
}

function montarArray(linhas, dataISO) {
  const dia = Number(dataISO.slice(8, 10));
  const numero = (v) => (v === null || v === undefined ? 0 : Number(v));

  return '[' + linhas.map((l) => {
    const empresa = Number((l.loja || '').match(/LOJA\s*(\d+)/i)?.[1] || 0);
    const nota = `${l.numero_nf || ''}/${l.serie_nf || ''}`;
    return `[${dia},${empresa},${JSON.stringify(String(l.sku || ''))},`
      + `${JSON.stringify(l.descricao || '')},${JSON.stringify(l.fornecedor || '')},`
      + `${JSON.stringify(nota)},${numero(l.custo_anterior)},${numero(l.margem_lucro)},`
      + `${numero(l.custo_atual)},${numero(l.margem_praticada)},`
      + `${numero(l.sugestao_preco)},${numero(l.custo_gerencial)},`
      + `${numero(l.preco_online)},${numero(l.preco_offline)}]`;
  }).join(',') + ']';
}

function injetarDados(template, arrayTexto, dataISO) {
  const inicioArray = template.indexOf('[', template.indexOf('const D='));
  if (inicioArray < 0) throw new Error('Template sem o array de dados (const D=).');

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

  if (fimArray < 0) throw new Error('Não foi possível localizar o fim do array.');

  let html = template.slice(0, inicioArray) + arrayTexto + template.slice(fimArray + 1);

  const dia = Number(dataISO.slice(8, 10));
  const [ano, mes, d] = dataISO.split('-');
  html = html.replace(/<select id="fd">[\s\S]*?<\/select>/,
    `<select id="fd"><option value="${dia}">${d}/${mes}/${ano}</option></select>`);

  return html;
}

async function main() {
  if (!SUPABASE_URL || !CHAVE) {
    throw new Error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.');
  }

  const dataPedida = process.env.DATA || dataSaoPaulo(-1);
  let data = dataPedida;
  let linhas = await consultar(data);

  if (!linhas.length) {
    console.log(`Sem movimento em ${data}; buscando a última data com dados…`);
    data = await ultimaDataComDados(dataPedida);
    linhas = await consultar(data);
  }

  if (!linhas.length) {
    console.log('Nenhum registro encontrado. PDF não gerado.');
    process.exit(0);
  }

  console.log(`Data: ${data} | linhas: ${linhas.length}`);

  const template = await fs.readFile(TEMPLATE, 'utf8');
  const html = injetarDados(template, montarArray(linhas, data), data);

  const navegador = await puppeteer.launch({
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const pagina = await navegador.newPage();
    await pagina.setContent(html, { waitUntil: 'networkidle0' });
    await new Promise((ok) => setTimeout(ok, 800));

    await fs.mkdir(SAIDA_DIR, { recursive: true });
    const arquivo = path.join(SAIDA_DIR, `analise-precos-${data}.pdf`);

    await pagina.pdf({
      path: arquivo,
      format: 'A4',
      landscape: true,
      printBackground: true,
      margin: { top: '10mm', right: '10mm', bottom: '10mm', left: '10mm' },
    });

    await fs.writeFile(path.join(SAIDA_DIR, 'ultima-data.txt'), data, 'utf8');
    console.log('PDF gerado:', arquivo);
  } finally {
    await navegador.close();
  }
}

main().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
