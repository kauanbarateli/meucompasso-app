import { instante } from "../../packages/base/tempo.ts";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { criarGuardaDiagnostica } from "../../packages/servidor/diagnostico.ts";
import { conteiner } from "./conteiner.ts";

if (import.meta.main) {
  const id = process.argv[2];
  if (id && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
    throw new Error("Informe um código de pedido válido ou execute sem argumento.");
  }
  const endereco = conteiner().endereco();
  if (!endereco) throw new Error("O banco local não está no ar.");
  const { host, porta, senha } = endereco;
  const banco = criarBanco({
    host,
    port: porta,
    user: "app_service",
    password: senha,
    database: "app",
  });
  try {
    const guarda = criarGuardaDiagnostica({ banco, catalogo: {} });
    const agora = instante(new Date().toISOString());
    const dados = id
      ? (await guarda.localizar(id, agora)).map(
          ({ registro: { account_ref: _ref, ...registro }, horario }) => ({
            registro,
            horario,
          }),
        )
      : await guarda.resumo(agora);
    console.log(JSON.stringify(dados, null, 2));
  } catch {
    process.stderr.write("Não foi possível ler o diagnóstico no banco local.\n");
    process.exitCode = 1;
  } finally {
    await banco.fechar();
  }
}
