/**
 * O `neon` de mentira como programa: `node neon-falso.ts <pasta> <argumentos>`. O projeto fica
 * em `<pasta>/estado.json`. A criação faz o efeito, avisa em `<pasta>/criando` e demora a
 * responder, para dar tempo de interromper. `roles` falha: nada chega a abrir conexão.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { VERSAO_DE_MENTIRA } from "../cli.ts";
import { simuladorDoNeon } from "./simulador.ts";

const [pasta = "", ...argumentos] = process.argv.slice(2);
const estado = join(pasta, "estado.json");
appendFileSync(join(pasta, "pedidos.txt"), `${argumentos.slice(0, 2).join(" ")}\n`);
if (argumentos[0] === "--version") {
  process.stdout.write(`${VERSAO_DE_MENTIRA}\n`);
  process.exit(0);
}

const neon = simuladorDoNeon(
  { falhar: (verbo) => (verbo === "roles" ? { erro: "o ensaio para aqui" } : undefined) },
  existsSync(estado) ? JSON.parse(readFileSync(estado, "utf8")) : undefined,
);
const { codigo, saida, erro } = await neon.executar(argumentos);
writeFileSync(estado, JSON.stringify(neon.guardar()));
if (argumentos[1] === "create") {
  writeFileSync(join(pasta, "criando"), "");
  await esperar(1_500);
}
process.stdout.write(saida);
process.stderr.write(erro);
process.exitCode = codigo;
