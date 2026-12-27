/**
 * O programa `vercel` de mentira. Não decide nada: leva argumentos, entrada e ambiente ao
 * simulador, que responde com a saída e o código.
 *
 * `node vercel-falso-cli.ts <endereço do simulador> <argumentos do vercel>`
 */
import { text } from "node:stream/consumers";

const [simulador = "", ...argumentos] = process.argv.slice(2);
// Só `env add` lê a entrada, como o programa de verdade.
const entrada = argumentos[0] === "env" ? await text(process.stdin) : "";
const resposta = await fetch(`${simulador}/_cli`, {
  method: "POST",
  body: JSON.stringify({ argumentos, entrada, pasta: process.cwd(), ambiente: process.env }),
});
const { codigo, saida, erro } = (await resposta.json()) as {
  codigo: number;
  saida: string;
  erro: string;
};
process.stdout.write(saida);
process.stderr.write(erro);
process.exitCode = codigo;
