import { moduloDosPacotes } from "@app/servidor/exportacao";
import * as fontesDaCopia from "@app/servidor/exportacao-dados";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import * as trabalhos from "@app/servidor/trabalhos";
import { expect, it, vi } from "vitest";
import { MODULOS, montagem } from "../servidor/montagem.ts";

it("todo módulo montado com dado pessoal declara sua parte da cópia ou o motivo da exclusão", () => {
  const modulos: readonly ModuloNoServidor[] = MODULOS.filter(
    ({ id, inventario }) =>
      id !== moduloDosPacotes.id && inventario.some((tabela) => "guarda" in tabela),
  );
  const exportaveis = modulos.filter(({ dadosDaConta }) => !dadosDaConta.soNoAplicativo);
  expect(new Set(fontesDaCopia.fontesDaExportacao(modulos).map((fonte) => fonte.modulo))).toEqual(
    new Set(exportaveis.map((modulo) => modulo.id)),
  );
});

it("montagem configura trabalhos de todos os módulos registrados", async () => {
  const executor = vi.spyOn(trabalhos, "criarExecutor");
  const registrados = MODULOS as unknown as ModuloNoServidor[];
  const adicional: ModuloNoServidor = {
    id: "adicional-sintetico",
    inventario: [],
    comandos: {},
    consultas: {},
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    trabalho: { gravar: async () => {} },
  };
  registrados.push(adicional);
  vi.stubEnv("BANCO_SERVICO_URL", "postgresql://app_service@127.0.0.1:5432/app");
  vi.stubEnv("APP_ORIGEM", "http://127.0.0.1:3000");
  vi.stubEnv("SESSAO_SEGREDO", "segredo sintético da montagem sem conexão");
  vi.stubEnv("RECIBO_CHAVE", "chave sintética da montagem");
  try {
    expect(montagem().executor).toBe(executor.mock.results[0]?.value);
    const fontes = executor.mock.calls[0]?.[0];
    expect(fontes?.modulos.map(({ id }) => id)).toEqual(registrados.map(({ id }) => id));
    expect(fontes?.modulos.find(({ id }) => id === adicional.id)?.trabalho).toBe(
      adicional.trabalho,
    );
    expect(fontes?.modulos.find(({ id }) => id === "exportacao")?.trabalho).toBeDefined();
    expect(fontes?.modulos.find(({ id }) => id === "arquivos")?.trabalho).toBeDefined();
  } finally {
    await executor.mock.calls[0]?.[0].banco.fechar();
    await montagem().banco.fechar();
    registrados.pop();
    vi.unstubAllEnvs();
    executor.mockRestore();
  }
});

it("as capacidades, situações e motivos da cópia têm rótulos declarados pelo módulo", () => {
  expect(fontesDaCopia.conferirRotulosDeCapacidade(MODULOS)).toHaveProperty(
    ["tarefas.ler"],
    "Ler tarefas",
  );
  const fontes = fontesDaCopia.fontesDaExportacao(
    MODULOS.filter(({ id }) => id !== moduloDosPacotes.id),
  );
  for (const fonte of fontes) {
    const leituras =
      fonte.modo === "paginado" ? [fonte.parte.leitura] : Object.values(fonte.leitura ?? {});
    for (const leitura of leituras) if (leitura) fontesDaCopia.conferirRotulos(leitura);
  }
  expect(
    fontes.find((fonte) => fonte.modulo === "tarefas" && fonte.modo === "paginado"),
  ).toMatchObject({
    parte: { leitura: { campos: { status: { valores: { paused: "Pausada" } } } } },
  });
});

it("monta a cópia com todos os módulos reais e deixa o Cofre fora", () => {
  const fontes = fontesDaCopia.fontesDaExportacao(
    MODULOS.filter(({ id }) => id !== moduloDosPacotes.id),
  );
  expect(fontes.some(({ modulo }) => modulo === "cofre")).toBe(false);
  const habitos = fontes.find((fonte) => fonte.modulo === "habitos");
  expect(habitos).toMatchObject({
    modo: "legado",
    leitura: {
      habitos: { titulo: "Hábitos" },
      metas: { titulo: "Metas dos hábitos" },
      marcas: { titulo: "Dias marcados" },
      paradas: { titulo: "Pausas e arquivos" },
    },
  });
  for (const fonte of fontes) {
    const leituras =
      fonte.modo === "paginado" ? [fonte.parte.leitura] : Object.values(fonte.leitura ?? {});
    for (const leitura of leituras) if (leitura) fontesDaCopia.conferirRotulos(leitura);
  }
  fontesDaCopia.conferirRotulosDeCapacidade(MODULOS);
});
