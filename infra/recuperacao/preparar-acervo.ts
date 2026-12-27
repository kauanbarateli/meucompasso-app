/**
 * Faz um acervo sintético de hoje, para ensaiar `restaurar.ts` sobre um acervo que já existe:
 *
 * `node infra/recuperacao/preparar-acervo.ts --alvo recuperacao-ensaio --pasta <pasta vazia>
 *    --chave <arquivo novo> [--tarefas 3000]`
 *
 * Monta uma origem com banco e arquivos nas portas do ensaio, faz uma cópia completa e um
 * trecho com o relógio de agora, grava a chave fora do acervo e imprime a identidade da origem.
 * As bases são removidas no fim; o acervo fica.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { criarBase } from "../banco/local.ts";
import { semear } from "../banco/sementes.ts";
import { AlvoRecusado, exigirAlvo } from "./alvo.ts";
import { ambienteDeEnsaio, contextoDoEnsaio } from "./ambiente.ts";
import { criarArmazem } from "./armazem.ts";
import { copiar } from "./copia.ts";
import { instalarCaptura } from "./servidor.ts";
import { criarArmazenamentoSimulado } from "./simulado.ts";
import * as sintetico from "./sinteticos.ts";

const { values } = parseArgs({
  options: {
    alvo: { type: "string" },
    pasta: { type: "string" },
    chave: { type: "string" },
    tarefas: { type: "string", default: "3000" },
  },
});
const alvo = exigirAlvo(values.alvo, process.env);
if (!values.pasta || !values.chave) {
  throw new AlvoRecusado("Recusado: informe --pasta e --chave.");
}
mkdirSync(values.pasta, { recursive: true });
if (readdirSync(values.pasta).length) {
  throw new AlvoRecusado("Recusado: a pasta do acervo precisa estar vazia.");
}

const contexto = contextoDoEnsaio();
const principal = ambienteDeEnsaio(contexto, `${alvo}-principal`, "55051");
const destino = ambienteDeEnsaio(contexto, `${alvo}-destino`, "55052");
principal.exigirLivre();
destino.exigirLivre();
const apagar = () => {
  try {
    principal.apagar();
  } finally {
    destino.apagar();
  }
};
for (const sinal of ["SIGINT", "SIGTERM"] as const) {
  process.once(sinal, () => {
    try {
      apagar();
    } finally {
      process.exit(130);
    }
  });
}

try {
  const origem = await principal.novo();
  const oficina = (await destino.novo()).servidor;
  await criarBase(origem.administrador, origem.banco.banco);
  await instalarCaptura(origem.servidor);
  await semear({ ...origem.banco, usuario: "app_service" });
  await sintetico.volume(origem.servidor, Number(values.tarefas));
  const arquivos = criarArmazenamentoSimulado();
  const enviar = (email: string, nome: string) =>
    sintetico.enviarArquivo(origem.banco, arquivos, { email, conteudo: sintetico.pdf(nome) });
  await enviar("a@exemplo.invalid", "contrato");
  await enviar("b@exemplo.invalid", "recibo");

  const bytes = randomBytes(32);
  // `wx`: não passa por cima da chave de um acervo anterior.
  writeFileSync(values.chave, bytes.toString("base64"), { flag: "wx", mode: 0o600 });
  const armazem = criarArmazem({ pasta: values.pasta, chave: bytes });
  const copia = () =>
    copiar({
      origem: origem.servidor,
      oficina,
      armazem,
      armazenamento: arquivos,
      agora: () => new Date(),
    });
  await copia();
  await sintetico.sql(origem.servidor, sintetico.NOVA_TAREFA, ["depois da completa"]);
  const ultima = await copia();
  const [identidade] = await sintetico.sql<{ id: string }>(
    origem.servidor,
    "SELECT id FROM recovery.origin",
  );
  process.stdout.write(`${JSON.stringify({ ponto: ultima.ponto, origem: identidade?.id })}\n`);
} finally {
  apagar();
}
