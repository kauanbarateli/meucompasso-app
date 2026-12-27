/**
 * `pnpm busca:refazer` põe na fila, para cada conta com algo no índice, a reconstrução dele. Só
 * no banco local desta cópia; na restauração ela é pedida sozinha. A saída só diz quantas contas.
 */
import { pedirReconstrucaoDaBusca } from "../../modules/busca/servidor.ts";
import { instante } from "../../packages/base/tempo.ts";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { conteiner } from "./conteiner.ts";

const endereco = conteiner().endereco();
if (!endereco) throw new Error("O banco local não está no ar: pnpm banco:subir.");
const { host, porta, senha } = endereco;
const banco = criarBanco({
  host,
  port: porta,
  user: "app_service",
  password: senha,
  database: "app",
});
try {
  const contas = await pedirReconstrucaoDaBusca(banco, instante(new Date().toISOString()));
  console.log(`${contas} conta(s) na fila.`);
} finally {
  await banco.fechar();
}
