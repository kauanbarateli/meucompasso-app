/** `pnpm banco:subir`, `banco:parar` e `banco:apagar`, sempre no contêiner desta cópia. */
import { conteiner } from "./conteiner.ts";

const meu = conteiner();
const acao = process.argv[2];

if (acao === "subir") {
  const banco = meu.ligar();
  console.log(`Contêiner ${meu.projeto} no ar em ${banco.host}:${banco.porta}.`);
} else if (acao === "parar") {
  meu.parar();
  console.log(`Contêiner ${meu.projeto} parado. Os dados ficam.`);
} else if (acao === "apagar") {
  meu.apagar();
  console.log(`Contêiner ${meu.projeto} removido, com rede e dados.`);
} else {
  throw new Error("Use subir, parar ou apagar.");
}
