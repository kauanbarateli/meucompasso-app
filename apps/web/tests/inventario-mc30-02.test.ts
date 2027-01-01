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
  const rotas = Object.keys(
    import.meta.glob(["../app/**/route.ts", "../app/.well-known/**/route.ts"]),
  )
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
  // A matriz de lacunas com massa real sai da prova de banco em linhas JSON curtas.
  expect(privadas.length).toBeGreaterThan(0);
});

// Conhecidas, mas sem prova A/B por rota identificada. Rota nova exige classificação explícita.
const ROTAS_AINDA_SEM_PROVA = [
  "/.well-known/oauth-authorization-server/oauth",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/api/mcp",
  "/api",
  "/api/[...caminho]",
  "/api/aplicativo/criar-conta",
  "/api/aplicativo/entrada",
  "/api/aplicativo/recuperar-senha",
  "/api/aceite",
  "/api/cancelar-avisos",
  "/api/comecar-outra-conta",
  "/api/conexoes/[servico]/autorizar",
  "/api/conexoes/[servico]/retorno",
  "/api/conexoes/google/seletor/autorizar",
  "/api/conexoes/google/seletor/retorno",
  "/api/conferir-recuperacao",
  "/api/confirmar-email",
  "/api/conta",
  "/api/entrar",
  "/api/exclusao",
  "/api/mcp",
  "/api/nova-senha",
  "/api/operacao",
  "/api/operacao/diagnostico",
  "/api/operacao/vivo",
  "/api/recuperar-senha",
  "/api/reenviar-confirmacao",
  "/api/sair",
  "/api/saude",
  "/api/saude/banco",
  "/api/trabalhos",
  "/api/trocar-email",
  "/api/trocar-senha",
  "/api/v1/arquivos/[...caminho]",
  "/api/v1/comandos",
  "/api/v1/consultas/[nome]",
  "/api/v1/exportacao/[[...parte]]",
  "/api/v1/extratos/previa",
  "/api/v1/lote-de-consultas",
  "/api/v1/privadas/[nome]",
  "/api/v1/rascunhos/chave",
  "/api/v1/sync/recebimento",
  "/api/v1/timbro/[...caminho]",
  "/api/webhooks/clickup/[canal]",
  "/oauth/[...caminho]",
] as const;

// Provas por cenário não eliminam a lacuna de outros caminhos da mesma rota.
const ROTAS_COM_PROVA: Record<string, string> = {
  "/api/v1/capas/[coverId]":
    "capas.banco.test.ts: a imagem passa pelo servidor, só para quem tem sessão",
  "/api/aplicativo/entrar":
    "aplicativo-entrada.banco.test.ts: senha errada e conta ausente respondem igual",
  "/api/conexoes/[servico]/chave":
    "acesso-cruzado-clickup-chave.banco.test.ts: a conta A tenta a conexão da conta B pela rota",
  "/api/v1/consultas/[nome]": "acesso-cruzado.banco.test.ts: detalheDaTarefa pela rota",
  "/api/v1/lote-de-consultas": "acesso-cruzado.banco.test.ts: detalheDaTarefa pela rota",
};

it("não acrescenta rota sem registrar sua prova ou a lacuna", () => {
  const existentes = Object.keys(
    import.meta.glob(["../app/**/route.ts", "../app/.well-known/**/route.ts"]),
  )
    .map((arquivo) => arquivo.replace("../app", "").replace(/\/route\.ts$/, ""))
    .sort();
  // A lista explicita pendências; não é uma afirmação de que o isolamento passou.
  expect(Object.values(ROTAS_COM_PROVA).every((teste) => teste.length > 0)).toBe(true);
  const classificadas = new Set<string>([
    ...ROTAS_AINDA_SEM_PROVA,
    ...Object.keys(ROTAS_COM_PROVA),
  ]);
  // A fotografia pública pode omitir rotas internas; toda rota presente precisa de classificação.
  expect(existentes.filter((rota) => !classificadas.has(rota))).toEqual([]);
});
