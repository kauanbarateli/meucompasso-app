/** Ferramenta de operação para o Postgres local desta cópia. A listagem só imprime totais. */
import { identificador } from "../../packages/base/identificadores.ts";
import { listarTotaisDeAtividade } from "../../packages/servidor/atividade.ts";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { conteiner } from "./conteiner.ts";
import { conectar } from "./local.ts";

const [acao = "listar", alvo, ...resto] = process.argv.slice(2);
if (resto.length || (acao === "listar" ? alvo : acao !== "marcar-teste" || !alvo)) {
  throw new Error("Use pessoas:ativas ou pessoas:ativas marcar-teste <conta>.");
}

const endereco = conteiner().endereco();
if (!endereco) throw new Error("O banco local não está no ar: pnpm banco:subir.");

if (acao === "marcar-teste" && alvo) {
  const conta = identificador(alvo);
  const conexao = await conectar(endereco, endereco.usuario, "app");
  try {
    const resultado = await conexao.query(
      "SELECT activity_private.mark_test_account($1::uuid) AS marked",
      [conta],
    );
    if (!resultado.rows[0]?.marked) throw new Error("Conta inexistente.");
    console.log("Conta de teste marcada.");
  } finally {
    await conexao.end();
  }
} else {
  const banco = criarBanco({
    host: endereco.host,
    port: endereco.porta,
    user: "app_service",
    password: endereco.senha,
    database: "app",
  });
  try {
    console.log(JSON.stringify(await listarTotaisDeAtividade(banco), null, 2));
  } finally {
    await banco.fechar();
  }
}
