import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { pendenciasDePublicacao } from "./legal/textos.ts";
import { verificarArmazenamentoReal } from "./servidor/configuracao-do-armazenamento.ts";

for (const nome of ["USO_LOCAL", "ARQUIVOS_SIMULADOS", "EMAIL_SIMULADO", "DESAFIO_SIMULADO"]) {
  if (process.env[nome]) {
    throw new Error(`${nome} liga simuladores e é só desta máquina: tire-a da produção.`);
  }
}

if (process.env.ABUSO_LIMITES_ATIVOS === "sim") {
  throw new Error("Limites de abuso exigem desafio real, ainda não configurado.");
}

const armazenamento = verificarArmazenamentoReal(process.env);
if (armazenamento.situacao === "incompleta") {
  throw new Error(
    `Configuração de armazenamento incompleta: ${armazenamento.variaveis.join(", ")}.`,
  );
}

const [
  manifesto = new URL("./.next/server/app-paths-manifest.json", import.meta.url),
  pasta,
  servidor = process.argv[2] ? null : fileURLToPath(new URL("./.next/server", import.meta.url)),
] = process.argv.slice(2);
const rotas = JSON.parse(readFileSync(manifesto, "utf8"));
for (const rota of Object.keys(rotas)) {
  if (
    rota === "/vitrine/page" ||
    rota === "/isolada/page" ||
    rota.startsWith("/simulacao-conexoes/") ||
    rota.startsWith("/uso/")
  )
    throw new Error(`A rota de demonstração ${rota} entrou na produção.`);
}

// A lista de senhas vazadas é só do servidor. A sentinela vem dentro dela.
const estaticos =
  pasta ?? (process.argv[2] ? null : fileURLToPath(new URL("./.next/static", import.meta.url)));
function conferir(pasta, texto, motivo) {
  if (!pasta || !existsSync(pasta)) return;
  for (const entrada of readdirSync(pasta, { recursive: true, withFileTypes: true })) {
    if (!entrada.isFile()) continue;
    const arquivo = join(entrada.parentPath, entrada.name);
    if (readFileSync(arquivo, "utf8").includes(texto)) {
      throw new Error(`${motivo}: ${arquivo}`);
    }
  }
}

conferir(
  estaticos,
  "sentinela-da-lista-de-senhas",
  "A lista de senhas entrou no que vai ao navegador",
);
for (const pasta of [estaticos, servidor]) {
  conferir(pasta, "segredo-simulado-", "O provedor simulado entrou na produção");
  conferir(pasta, "pagina-so-do-ambiente-de-uso", "A caixa do ambiente de uso entrou na produção");
}

const pendencias = pendenciasDePublicacao();
if (pendencias.length > 0) {
  const campos = pendencias.join(", ");
  if (process.env.COMPILACAO_DE_PROVA !== "1") {
    throw new Error(`Publicação bloqueada por pendências nos textos: ${campos}.`);
  }
  console.warn(`Compilação de prova com pendências de publicação nos textos: ${campos}.`);
}
