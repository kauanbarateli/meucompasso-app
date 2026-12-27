import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { exigirBancoLocal } from "../../packages/testes/banco-local.ts";
import { AlvoRecusado, exigirDockerLocal } from "./alvo.ts";
import { servidorEmConteiner } from "./servidor.ts";

const COMPOSICAO = fileURLToPath(new URL("../banco/compose.yaml", import.meta.url));
const SEM_REDE = fileURLToPath(new URL("./compose.yaml", import.meta.url));
const RAIZ = fileURLToPath(new URL("../../", import.meta.url));
const MARCA = "/tmp/recovery-run";
const BASE = "app";

export function contextoDoEnsaio() {
  const contexto = spawnSync("docker", ["context", "show"], { encoding: "utf8" });
  if (contexto.status !== 0) throw new AlvoRecusado("Recusado: contexto Docker indisponível.");
  const nome = contexto.stdout.trim();
  const endereco = spawnSync(
    "docker",
    ["context", "inspect", nome, "--format", "{{.Endpoints.docker.Host}}"],
    { encoding: "utf8" },
  );
  exigirDockerLocal(nome, endereco.status === 0 ? endereco.stdout.trim() : "");
  return nome;
}

/** A rotina só remove pelo ID do contêiner criado e depois de ler nele a marca da rodada. */
export function ambienteDeEnsaio(contexto: string, projeto: string, porta: string) {
  const env = { ...process.env, BANCO_PROJETO: projeto, BANCO_PORTA: porta, BANCO_RAIZ: RAIZ };
  const marca = randomBytes(32).toString("hex");
  let id: string | undefined;

  function docker(passos: string[], entrada?: string) {
    return spawnSync("docker", ["--context", contexto, ...passos], {
      env,
      encoding: "utf8",
      ...(entrada === undefined ? {} : { input: entrada }),
    });
  }

  function executar(passos: string[], etapa: string) {
    const saida = docker(passos);
    if (saida.status !== 0) throw new Error(`Docker falhou no passo ${etapa}.`);
    return saida.stdout.trim();
  }

  function exigirLivre() {
    const existentes = executar(
      ["ps", "--all", "--quiet", "--filter", `label=com.docker.compose.project=${projeto}`],
      "conferir alvo",
    );
    if (existentes) {
      throw new AlvoRecusado(
        "Recusado: já existe contêiner no alvo, sem marca desta rodada. Escolha outro ensaio.",
      );
    }
  }

  function apagar() {
    if (!id) return;
    const leitura = docker(["exec", id, "cat", MARCA]);
    if (leitura.status !== 0 || leitura.stdout !== marca) {
      throw new AlvoRecusado(
        "Recusado: o contêiner não confirmou a marca da rodada. Foi preservado.",
      );
    }
    executar(["rm", "--force", "--volumes", id], "remover contêiner da rodada");
    id = undefined;
  }

  async function novo() {
    apagar();
    exigirLivre();
    const criado = executar(
      [
        "compose",
        "--env-file",
        "/dev/null",
        "--project-name",
        projeto,
        "-f",
        COMPOSICAO,
        "-f",
        SEM_REDE,
        "run",
        "--detach",
        "--no-deps",
        "--service-ports",
        "--pull",
        "never",
        "--name",
        `${projeto}-banco-1`,
        "banco",
      ],
      "criar contêiner",
    );
    if (!/^[0-9a-f]{64}$/.test(criado)) {
      throw new AlvoRecusado("Recusado: a criação não devolveu o ID do contêiner.");
    }
    const gravacao = docker(
      ["exec", "--interactive", criado, "sh", "-c", `umask 077; cat > ${MARCA}`],
      marca,
    );
    if (gravacao.status !== 0) {
      throw new AlvoRecusado("Recusado: a marca do contêiner não foi gravada. Foi preservado.");
    }
    id = criado;

    for (let tentativa = 0; tentativa < 60; tentativa += 1) {
      const saude = executar(
        ["inspect", "--format", "{{.State.Health.Status}}", id],
        "conferir Postgres",
      );
      if (saude === "healthy") {
        const endereco = executar(["port", id, "5432/tcp"], "conferir porta");
        if (endereco !== `127.0.0.1:${porta}`) {
          throw new AlvoRecusado("Recusado: a porta publicada não é a porta local do ensaio.");
        }
        const administrador = exigirBancoLocal(`postgresql://postgres@${endereco}/postgres`);
        const banco = { ...administrador, banco: BASE };
        return { banco, administrador, servidor: servidorEmConteiner(banco, id, contexto) };
      }
      if (saude === "unhealthy") break;
      await setTimeout(1_000);
    }
    throw new Error("Postgres do ensaio não ficou pronto.");
  }

  return { exigirLivre, apagar, novo };
}
