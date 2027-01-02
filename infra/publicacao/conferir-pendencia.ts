/**
 * Recusa se o ambiente tem publicação indeterminada. Só lê. É o passo que a produção exige do
 * ensaio antes de publicar: o que a hospedagem não registra, como um retorno recusado antes de
 * virar pedido, está anotado no banco dele, e a produção não recebe acesso a esse banco.
 *
 * `node infra/publicacao/conferir-pendencia.ts --alvo ensaio --confirmar ensaio`
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { carregarAmbientes, impressaoDoBanco } from "./alvo.ts";
import { temPendencia } from "./lib/banco-do-alvo.ts";
import { executar } from "./lib/comando.ts";

export async function conferirPendencia(
  argumentos: string[],
  variaveis: NodeJS.ProcessEnv,
): Promise<string> {
  const { values } = parseArgs({
    args: argumentos,
    options: {
      alvo: { type: "string" },
      confirmar: { type: "string" },
      ambientes: {
        type: "string",
        default: fileURLToPath(new URL("../ambientes", import.meta.url)),
      },
    },
  });
  const ambiente = carregarAmbientes(values.ambientes).get(values.alvo ?? "");
  if (!ambiente || values.confirmar !== ambiente.nome) {
    throw new Error("Recusado: escreva --alvo <ambiente> e --confirmar <ambiente>.");
  }
  const endereco = variaveis.BANCO_MIGRADOR_URL ?? "";
  // Banco errado sem pendência nenhuma passaria por ambiente resolvido.
  if (!endereco || impressaoDoBanco(endereco) !== ambiente.impressaoDoBanco) {
    throw new Error(`Recusado: BANCO_MIGRADOR_URL não é o banco de ${ambiente.nome}.`);
  }
  if (await temPendencia(endereco)) {
    throw new Error(
      `Recusado: ${ambiente.nome} tem publicação indeterminada. Resolva lá, com consertar, ` +
        "antes de publicar no ambiente seguinte.",
    );
  }
  return `${ambiente.nome}: sem pendência`;
}

if (import.meta.main) {
  await executar(async () => {
    console.log(await conferirPendencia(process.argv.slice(2), process.env));
  });
}
