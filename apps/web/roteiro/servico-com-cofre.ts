/**
 * Um servidor do site com o Cofre liberado só para as contas do caso: a liberação vem do
 * ambiente, e o servidor comum do roteiro sobe sem ela.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { expect } from "./casca.ts";

const SITE = fileURLToPath(new URL("..", import.meta.url));

async function portaLivre() {
  const reserva = createServer().listen(0, "127.0.0.1");
  await once(reserva, "listening");
  const endereco = reserva.address();
  if (!endereco || typeof endereco === "string") throw new Error("Porta local indisponível.");
  await new Promise<void>((pronto) => reserva.close(() => pronto()));
  return endereco.port;
}

export async function subirComCofre(modo: "start" | "dev", titular: string) {
  const porta = await portaLivre();
  const origem = `http://localhost:${porta}`;
  const ambiente = {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: "1",
    APP_ORIGEM: origem,
    COFRE_CONTAS_DE_TESTE: titular,
    // O que o Next escolheria para este modo, e não o que o executor deixou no ambiente.
    NODE_ENV: modo === "dev" ? ("development" as const) : ("production" as const),
  };
  const processo: ChildProcess = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", modo, "-H", "localhost", "-p", String(porta)],
    { cwd: SITE, env: ambiente, stdio: "ignore" },
  );
  const saiu = once(processo, "exit");
  const parar = async () => {
    processo.kill();
    await saiu;
  };
  try {
    await expect
      .poll(async () => (await fetch(`${origem}/entrar`).catch(() => null))?.ok ?? false, {
        timeout: 120_000,
      })
      .toBe(true);
  } catch (falha) {
    await parar();
    throw falha;
  }
  return { origem, parar };
}
