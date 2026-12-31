/**
 * O ensaio apaga o ambiente que recebe. Por isso o alvo é um nome no formato do ensaio, e
 * não um endereço, e o Docker tem de ser o desta máquina. Tudo aqui roda antes de conectar.
 */
import { homedir } from "node:os";
import { join } from "node:path";

const NOME = /^recuperacao-ensaio(-[a-z0-9]{1,20})?$/;

export class AlvoRecusado extends Error {}

export function exigirAlvo(alvo: string | undefined, ambiente: NodeJS.ProcessEnv): string {
  if (!alvo || !NOME.test(alvo)) {
    throw new AlvoRecusado(
      "Recusado: o alvo é o nome de um ambiente local de ensaio, como recuperacao-ensaio. " +
        "Endereço de banco e outro nome não servem.",
    );
  }
  if (ambiente.DOCKER_HOST || ambiente.DOCKER_CONTEXT) {
    throw new AlvoRecusado(
      "Recusado: tire DOCKER_HOST e DOCKER_CONTEXT, o Docker tem de ser local.",
    );
  }
  return alvo;
}

/** O contexto atual do Docker também pode apontar para fora. */
export function exigirDockerLocal(contexto: string, endereco: string) {
  const padrao = contexto === "default" && endereco === "unix:///var/run/docker.sock";
  const desktop =
    process.platform === "darwin" &&
    contexto === "desktop-linux" &&
    endereco === `unix://${join(homedir(), ".docker", "run", "docker.sock")}`;
  if (!padrao && !desktop) {
    throw new AlvoRecusado(
      "Recusado: use o contexto Docker local padrão, com seu soquete canônico.",
    );
  }
}
