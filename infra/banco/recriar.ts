/**
 * Apaga e refaz o ambiente local: contêiner, base migrada e dados sintéticos. Só funciona
 * com o banco desta máquina.
 */
import { conteiner } from "./conteiner.ts";
import { criarBase } from "./local.ts";
import { semear } from "./sementes.ts";

const meu = conteiner();
const admin = meu.recriar();
await criarBase(admin, "app");
const pessoas = await semear({ ...admin, banco: "app", usuario: "app_service" });

console.log(`Contêiner ${meu.projeto}`);
console.log(`Ambiente local recriado em ${admin.host}:${admin.porta}, base "app".`);
console.log(`Serviço: postgresql://app_service@${admin.host}:${admin.porta}/app`);
console.log(`Contas sintéticas: ${pessoas.join(", ")}`);
console.log("Ao terminar o uso: pnpm banco:parar");
