/** Lista técnica de superfícies, sem dados de conta. As etiquetas não substituem o resultado das provas. */
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import pedidoDaPonte from "../../../contracts/ponte-mac/v1/pedido.schema.json" with {
  type: "json",
};
import { INVENTARIO } from "../servidor/inventario.ts";
import { MODULOS } from "../servidor/montagem.ts";

type Molde = {
  oneOf?: Molde[];
  properties?: {
    type?: { const?: string; enum?: string[] };
    action?: { const?: string; enum?: string[] };
  };
};

function pedidosDaPonte(): string[] {
  const definicoes = pedidoDaPonte.$defs as unknown as Record<string, Molde>;
  const extrair = (molde: Molde): string[] => {
    if (molde.oneOf) return molde.oneOf.flatMap(extrair);
    const tipo = molde.properties?.type;
    const acao = molde.properties?.action;
    const tipos = tipo?.const ? [tipo.const] : (tipo?.enum ?? []);
    const acoes = acao?.const ? [acao.const] : (acao?.enum ?? []);
    return tipos.flatMap((t) => (acoes.length ? acoes.map((a) => `${t}/${a}`) : [t]));
  };
  return [
    ...new Set(
      pedidoDaPonte.oneOf.flatMap(({ $ref }) =>
        extrair(definicoes[$ref.split("/").at(-1) ?? ""] ?? {}),
      ),
    ),
  ].sort();
}

it("emite a matriz de tabelas, operações, rotas e pedidos da ponte, sem dados de pessoa", () => {
  const modulos = MODULOS as readonly ModuloNoServidor[];
  const tabelas = INVENTARIO.map((item) => ({
    nome: item.tabela,
    pessoal: "guarda" in item,
    prova:
      "guarda" in item && Object.hasOwn(item.colunas, "owner_id")
        ? "acesso-cruzado.banco.test.ts: tabela com amostra; lacunas aparecem na saída"
        : "revisão específica de acesso e retenção necessária",
  })).sort((a, b) => a.nome.localeCompare(b.nome));
  const comandos = modulos.flatMap((modulo) =>
    Object.keys(modulo.comandos).map((nome) => ({
      modulo: modulo.id,
      nome,
      prova: "acesso-cruzado.banco.test.ts: entrada sintética; conferir aceitação e massa",
    })),
  );
  const consultas = modulos.flatMap((modulo) =>
    Object.entries(modulo.consultas).map(([nome, consulta]) => ({
      modulo: modulo.id,
      nome,
      externa: Boolean(consulta.deFora),
      corpo: Boolean(consulta.entradaNoCorpo),
      prova:
        "acesso-cruzado.banco.test.ts: montagem declarativa; provedores configurados exigem prova própria",
    })),
  );
  const privadas = modulos.flatMap((modulo) =>
    Object.keys(modulo.privadas ?? {}).map((nome) => ({
      modulo: modulo.id,
      nome,
      prova: "acesso-cruzado.banco.test.ts: entradas sintéticas; conferir validade e massa",
    })),
  );
  const rotas = Object.keys(import.meta.glob("../app/**/route.ts"))
    .map((arquivo) => ({
      caminho: arquivo.replace("../app", "").replace(/\/route\.ts$/, ""),
      prova: "privadas.banco.test.ts: sem sessão; prova A/B por rota ainda precisa ser conferida",
    }))
    .sort((a, b) => a.caminho.localeCompare(b.caminho));
  const ponte = pedidosDaPonte().map((pedido) => ({
    pedido,
    prova:
      "PonteTests.swift e mac.test.ts: contrato; isolamento A/B específico ainda precisa ser conferido",
  }));
  expect(tabelas.length).toBeGreaterThan(0);
  expect(comandos.length).toBeGreaterThan(80);
  expect(consultas.length).toBeGreaterThan(0);
  expect(rotas.length).toBeGreaterThan(30);
  expect(ponte.length).toBeGreaterThan(10);
  // É inventário de nomes técnicos; a prova de acesso e sua massa são executadas separadamente.
  console.info(
    "MC30-02-MATRIZ",
    JSON.stringify({ tabelas, comandos, consultas, privadas, rotas, ponte }),
  );
});
