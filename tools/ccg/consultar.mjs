// Consulta CCG (ccgConsGTIN/SVRS) com certificado A1 dos Secrets do GitHub.
// Secrets (só nomes; valores cadastrados por Cleilson em Settings > Secrets):
//   CCG_CERT_PFX_BASE64  (.pfx da loja em base64)
//   CCG_CERT_SENHA       (senha do .pfx)
import https from 'node:https';
import fs from 'node:fs';
const gtin = String(process.env.GTIN || '').replace(/\D/g, '').padStart(14, '0');
const cnpj = String(process.env.CNPJ || '').replace(/\D/g, '');
const requestId = String(process.env.REQUEST_ID || '');
if (!/^\d{14}$/.test(gtin)) throw new Error('GTIN inválido');
if (!process.env.CCG_CERT_PFX_BASE64 || !process.env.CCG_CERT_SENHA)
  throw new Error('Secrets CCG_CERT_PFX_BASE64/CCG_CERT_SENHA não cadastrados no repositório');
const cons = `<consGTIN xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00">`
  + `<tpAmb>1</tpAmb><verAplic>JMarySystems</verAplic>`
  + (cnpj ? `<CNPJ>${cnpj}</CNPJ>` : '') + `<GTIN>${gtin}</GTIN></consGTIN>`;
const envelope = `<?xml version="1.0" encoding="utf-8"?>`
  + `<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" `
  + `xmlns:xsd="http://www.w3.org/2001/XMLSchema" `
  + `xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>`
  + `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/CCGConsGTIN">${cons}</nfeDadosMsg>`
  + `</soap12:Body></soap12:Envelope>`;
const xml = await new Promise((resolve, reject) => {
  const req = https.request({
    host: 'dfe-servico.svrs.rs.gov.br', path: '/ws/ccgConsGTIN/ccgConsGTIN.asmx',
    method: 'POST', minVersion: 'TLSv1.2',
    pfx: Buffer.from(process.env.CCG_CERT_PFX_BASE64, 'base64'),
    passphrase: process.env.CCG_CERT_SENHA,
    headers: { 'Content-Type': 'application/soap+xml; charset=utf-8',
      'Content-Length': Buffer.byteLength(envelope) },
  }, (res) => { let d = ''; res.on('data', (c) => d += c);
    res.on('end', () => res.statusCode >= 200 && res.statusCode < 300
      ? resolve(d) : reject(new Error(`HTTP ${res.statusCode}: ${d.slice(0, 500)}`))); });
  req.on('error', reject); req.end(envelope);
});
const tag = (n) => { const m = xml.match(new RegExp(`<(?:\\w+:)?${n}>([\\s\\S]*?)</(?:\\w+:)?${n}>`));
  return m ? m[1].replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&').trim() : null; };
const tags = (n) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${n}>([\\s\\S]*?)</(?:\\w+:)?${n}>`, 'g'))].map(m => m[1].trim());
const retorno = { request_id: requestId, gtin, cnpj, consultado_em: new Date().toISOString(),
  cStat: tag('cStat'), xMotivo: tag('xMotivo'), GTIN: tag('GTIN'), tpGTIN: tag('tpGTIN'),
  marca: tag('marca'), xProd: tag('xProd'), tpProd: tag('tpProd'),
  prefixGS1: tag('prefixGS1'), prefixEmp: tag('prefixEmp'),
  CNPJ: tag('CNPJ'), CPF: tag('CPF'), imgURL: tag('imgURL'),
  xOrigem: tag('xOrigem'), xDestino: tag('xDestino'), NCM: tag('NCM'),
  CEST: tags('CEST'), sitGTIN: tag('sitGTIN'), dSit: tag('dSit'),
  pesoB: tag('pesoB'), unidPesoB: tag('unidPesoB'), pesoL: tag('pesoL'),
  unidPesoL: tag('unidPesoL'), indNaoAutoriza: tag('indNaoAutoriza'), xml };
fs.mkdirSync('ccg-resultados', { recursive: true });
fs.writeFileSync(`ccg-resultados/${gtin.replace(/^0+/, '')}.json`, JSON.stringify(retorno, null, 2));
console.log(`cStat=${retorno.cStat} xMotivo=${retorno.xMotivo}`);
