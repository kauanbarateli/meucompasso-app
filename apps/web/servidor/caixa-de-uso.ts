/**
 * A caixa de e-mail do ambiente de uso, em `/uso/caixa`. Só a rota `.desenvolvimento.ts` importa
 * este arquivo: a compilação comum não o leva.
 *
 * - **Ameaça:** alguém de fora ler um link ou código que vale como senha, ou um site aberto no
 *   navegador apontar o próprio nome para esta máquina e ler a página.
 * - **Limite:** responde só no modo de uso, a quem chamou o endereço desta máquina pelo nome
 *   dela e a partir dela. Não pede sessão: quem usa a máquina já lê o arquivo.
 */
import { randomBytes } from "node:crypto";
import { type EmailGuardado, lerCaixa, usoLocal } from "./uso-local.ts";

type Ambiente = Readonly<Record<string, string | undefined>>;

/** A compilação de produção procura por isto no que o servidor leva, e recusa. */
const MARCA = "pagina-so-do-ambiente-de-uso";

const DESTA_MAQUINA = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function daPropriaMaquina(pedido: Request, origem: string) {
  const casa = new URL(origem).host;
  const encaminhado = pedido.headers.get("x-forwarded-host");
  const de = pedido.headers.get("x-forwarded-for");
  return (
    pedido.headers.get("host") === casa &&
    (encaminhado === null || encaminhado === casa) &&
    (de === null || de.split(",").every((parte) => DESTA_MAQUINA.has(parte.trim())))
  );
}

const escapar = (texto: string) =>
  texto.replace(/[&<>"']/g, (sinal) => `&#${sinal.charCodeAt(0)};`);

const quando = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium" });

function mensagem(email: EmailGuardado) {
  const link = email.link && /^https?:\/\//.test(email.link) ? escapar(email.link) : null;
  return `<article>
<h2>${escapar(email.assunto)}</h2>
<p class="apoio">Para ${escapar(email.para)}, em ${quando.format(new Date(email.quando))}</p>
${email.codigo ? `<p>Código: <strong class="codigo">${escapar(email.codigo)}</strong></p>` : ""}
${link ? `<p><a class="link" href="${link}">Abrir o link desta mensagem</a></p>` : ""}
<p class="texto">${escapar(email.texto)}</p>
</article>`;
}

const ESTILO = `:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:1.5rem}
article{border:1px solid GrayText;border-radius:12px;padding:1rem 1.25rem;margin-block:1rem}
h2{font-size:1.1rem;margin:0}
.apoio{opacity:.8;margin-top:.25rem}
.codigo{font-size:2rem;letter-spacing:.2em}
.link{display:inline-block;border:2px solid LinkText;border-radius:8px;padding:.5rem 1rem;font-weight:600}
.link:focus-visible{outline:3px solid Highlight;outline-offset:2px}
.texto{white-space:pre-wrap;overflow-wrap:anywhere}`;

export function paginaDaCaixa(pedido: Request, ambiente: Ambiente = process.env): Response {
  const { APP_ORIGEM: origem, USO_PASTA: pasta } = ambiente;
  if (!usoLocal(ambiente) || !origem || !pasta || !daPropriaMaquina(pedido, origem)) {
    return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  }
  // O proxy já escolheu o número deste pedido e o pôs na política dele.
  const numero = pedido.headers.get("x-nonce") ?? randomBytes(16).toString("base64");
  const emails = lerCaixa(pasta);
  const html = `<!doctype html>
<html lang="pt-BR" data-marca="${MARCA}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Caixa de e-mail desta máquina</title>
<style nonce="${escapar(numero)}">${ESTILO}</style>
<main>
<h1>Caixa de e-mail desta máquina</h1>
<p>Neste ambiente nenhum e-mail sai do computador: tudo o que seria enviado aparece aqui, o mais novo em cima. Recarregue para ver os que chegaram.</p>
${emails.length ? emails.map(mensagem).join("\n") : "<p>Nenhuma mensagem ainda.</p>"}
</main>
</html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "same-origin",
      "x-robots-tag": "noindex, nofollow",
      "content-security-policy": `default-src 'none'; style-src 'nonce-${numero}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}
