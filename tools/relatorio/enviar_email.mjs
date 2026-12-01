// Envia por e-mail o PDF gerado do relatório de análise de preços.
import fs from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';

const RAIZ = process.cwd();
const SAIDA_DIR = path.join(RAIZ, 'saida');

const HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const PORTA = Number(process.env.SMTP_PORT || 465);
const USUARIO = process.env.SMTP_USER;
const SENHA = process.env.SMTP_PASS;
const PARA = process.env.MAIL_TO || 'cleilsoninfo2@gmail.com';
const COPIA = process.env.MAIL_CC || '';

function dataBR(iso) {
  if (!iso) return '';
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
}

async function main() {
  if (!USUARIO || !SENHA) {
    throw new Error('Defina SMTP_USER e SMTP_PASS (senha de app do Gmail).');
  }

  const arquivos = await fs.readdir(SAIDA_DIR).catch(() => []);
  const pdfs = arquivos.filter((f) => f.startsWith('analise-precos-') && f.endsWith('.pdf'));

  if (!pdfs.length) {
    console.log('Nenhum PDF em saida/. Nada a enviar.');
    process.exit(0);
  }

  const nomeArquivo = pdfs.sort().at(-1);
  const caminho = path.join(SAIDA_DIR, nomeArquivo);
  const data = (await fs.readFile(path.join(SAIDA_DIR, 'ultima-data.txt'), 'utf8').catch(() => ''))
    .trim();

  const transporte = nodemailer.createTransport({
    host: HOST,
    port: PORTA,
    secure: PORTA === 465,
    auth: { user: USUARIO, pass: SENHA },
  });

  const assunto = `Relatório de Análise de Preços e Custos — ${dataBR(data)}`;

  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;color:#111827">
      <h2 style="color:#0f2744;margin:0 0 6px">Relatório de Análise de Preços e Custos</h2>
      <p style="margin:0 0 12px;color:#4b5563">
        Movimento de entrada x custos por nota — <strong>${dataBR(data)}</strong>
      </p>
      <p style="margin:0 0 12px;color:#4b5563">
        O arquivo em PDF está em anexo, com as abas: Visão geral, Margens, Custos,
        Entre lojas, Cadastro, Fornecedores, Ações e Dados.
      </p>
      <p style="margin:0;color:#6b7280;font-size:12px">
        Relatório gerado automaticamente pelo sistema JMarySystems.
      </p>
    </div>`;

  const info = await transporte.sendMail({
    from: `"Relatório de Preços" <${USUARIO}>`,
    to: PARA,
    cc: COPIA || undefined,
    subject: assunto,
    html,
    attachments: [{ filename: nomeArquivo, path: caminho }],
  });

  console.log('E-mail enviado:', info.messageId, '->', PARA);
}

main().catch((erro) => {
  console.error(erro);
  process.exit(1);
});
