/**
 * As portas dos servidores de roteiro desta cópia do repositório. Saem do caminho da pasta, como o
 * nome do projeto do banco: sem configurar, a mesma cópia tem sempre as mesmas, e outra tem as
 * dela. É um resumo, e não um registro: duas cópias podem cair no mesmo bloco (uma chance em 2900
 * por par), e a segunda a rodar recebe o aviso de porta ocupada.
 */
import { createHash } from "node:crypto";
import { connect } from "node:net";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));

/** Cada cópia tem um bloco de dez, abaixo da faixa que o sistema sorteia. */
export function portas(raiz = RAIZ) {
  const resumo = createHash("sha256").update(resolve(raiz)).digest().readUInt32BE(0);
  const bloco = 20_000 + (resumo % 2_900) * 10;
  return {
    roteiroNext: bloco,
    roteiroMemoria: bloco + 1,
    vitrineNext: bloco + 2,
    vitrinePacote: bloco + 3,
    vitrineIsolada: bloco + 4,
    pagina: bloco + 5,
    roteiroMac: bloco + 6,
    roteiroComEnvio: bloco + 7,
  };
}

/** A origem que o serviço aceita no roteiro. Quem sobe o servidor e quem abre a sessão a leem. */
export const origemDoRoteiro = (raiz = RAIZ) => `http://localhost:${portas(raiz).roteiroNext}`;

/** A origem do segundo serviço do roteiro, o que envia e-mail de faz de conta. */
export const origemDoRoteiroComEnvio = (raiz = RAIZ) =>
  `http://localhost:${portas(raiz).roteiroComEnvio}`;

const atende = (porta: number, host: string) =>
  new Promise<boolean>((pronto) => {
    const conexao = connect({ port: porta, host });
    conexao.once("connect", () => {
      conexao.destroy();
      pronto(true);
    });
    conexao.once("error", () => pronto(false));
  });

/** Recusa começar em cima de quem já atende. Só avisa: o outro programa não é nosso. */
export async function exigirPortasLivres(...numeros: number[]): Promise<void> {
  for (const porta of numeros) {
    const respostas = await Promise.all([atende(porta, "127.0.0.1"), atende(porta, "::1")]);
    if (!respostas.includes(true)) continue;
    throw new Error(
      `A porta ${porta}, desta cópia, está ocupada por outro programa. Nada foi encerrado: ` +
        "feche o programa ou espere ele terminar, e rode de novo. " +
        `\`lsof -nP -iTCP:${porta} -sTCP:LISTEN\` mostra quem é.`,
    );
  }
}
