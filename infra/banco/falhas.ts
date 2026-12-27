/**
 * `pnpm trabalhos:falhas` lista as falhas definitivas; `pnpm trabalhos:reprocessar <número>`
 * devolve uma à fila. Só no banco local desta cópia. A saída não tem conteúdo nem titular.
 */
import { type Banco, criarBanco } from "../../packages/servidor/banco.ts";
import { falhas, reprocessar } from "../../packages/servidor/trabalhos.ts";
import { conteiner } from "./conteiner.ts";

const USO = "Use: falhas listar, ou falhas reprocessar <número>.";

export async function tratarFalhas(
  banco: Banco,
  [acao, numero]: string[],
  escrever: (linha: string) => void,
) {
  if (acao === "listar") {
    const lista = await falhas(banco);
    for (const falha of lista) {
      escrever(
        [
          falha.numero,
          `módulo ${falha.modulo}`,
          `registro ${falha.tipo}`,
          `${falha.tentativas} tentativas`,
          `erro ${[falha.erro_tipo, falha.erro_codigo].filter(Boolean).join(" ")}`,
          falha.falhou_em.toISOString(),
        ].join(" · "),
      );
    }
    if (!lista.length) escrever("Nenhuma falha definitiva.");
  } else if (acao === "reprocessar" && numero && /^\d{1,18}$/.test(numero)) {
    const voltou = await reprocessar(banco, numero);
    escrever(voltou ? "Voltou à fila." : "Não há falha definitiva com esse número.");
  } else {
    throw new Error(USO);
  }
}

if (import.meta.main) {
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
    await tratarFalhas(banco, process.argv.slice(2), (linha) => console.log(linha));
  } finally {
    await banco.fechar();
  }
}
