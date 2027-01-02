/** A leitura especial usa a mesma resposta e capacidade nas duas cascas. */
import { readFileSync } from "node:fs";
import { respostaDaPreviaDeExtrato } from "@app/financas/contrato";
import { expect, it } from "vitest";
import { CAPACIDADES_DOS_APLICATIVOS } from "../../web/servidor/aplicativos.ts";

const ler = (caminho: string) =>
  readFileSync(new URL(`../../../${caminho}`, import.meta.url), "utf8");

it("a prévia tem formato, exemplo e capacidade do aplicativo", () => {
  const casos = JSON.parse(ler("contracts/ponte-mac/v1/respostas-do-servico.json")) as {
    rota?: string;
    pagina: { dados?: unknown };
  }[];
  const caso = casos.find((item) => item.rota === "previa_extrato");
  expect(caso?.pagina.dados).toBeDefined();
  expect(respostaDaPreviaDeExtrato.parse(caso?.pagina.dados)).toEqual(caso?.pagina.dados);
  expect(CAPACIDADES_DOS_APLICATIVOS.map(({ nome }) => nome)).toContain("financas.ler");
  const swift = ler("apps/mac/Packages/DadosLocais/Sources/RespostaDoContrato.swift");
  for (const campo of [
    "oculto",
    "versaoDaPreferencia",
    "linhas",
    "codificacao",
    "separador",
    "situacao",
    "descricao",
    "centavos",
  ]) {
    expect(swift).toContain(`"${campo}":`);
  }
});
