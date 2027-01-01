import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor, type Visao } from "@app/sync/motor";
import { expect, it } from "vitest";
import {
  type EstadoDosPerfis,
  ID_DO_ESTADO_DO_PAINEL,
  usarDesenhoNovo,
  visaoGeral,
  voltarParaArrumacao,
} from "../dominio.ts";
import { escreverPerfis, lerPerfis } from "../lib/perfis-gravados.ts";
import { catalogoLocalDoPainel, perfisNaCopia } from "../local.ts";

it("o Mac sem rede reabre o desenho novo e guarda a volta na mesma fila", async () => {
  const geral = visaoGeral([{ id: "tarefas", lugar: { coluna: "larga", ordem: 1 } }]);
  const estado = { selecionado: geral.id, perfis: [geral] };
  const relogio = relogioControlado(instante("2026-12-29T12:00:00.000Z"));
  let numero = 0;
  const ids = criarGeradorDeIds({
    relogio,
    preencherComAleatorios: (bytes) => {
      numero += 1;
      bytes.fill(numero);
    },
  });
  const armazem = armazemEmMemoria("conta-a");
  const abrir = () =>
    criarMotor({
      ids,
      relogio,
      armazem,
      catalogo: catalogoLocalDoPainel,
      registrosIniciais: [
        {
          type: "perfis_painel",
          entity_id: ID_DO_ESTADO_DO_PAINEL,
          version: 1,
          fields: { state: escreverPerfis(estado) },
        },
      ],
      transporte: {
        titular: "conta-a",
        async receber() {
          throw new Error("Sem rede.");
        },
        async enviar() {
          throw new Error("Sem rede.");
        },
      },
    });
  let motor = abrir();
  async function gravar(perfis: EstadoDosPerfis) {
    const visto = (await motor.visao()).registros[0];
    if (!visto) throw new Error("Falta a cópia.");
    await motor.registrar({
      command: "mudarPainel",
      entityId: ID_DO_ESTADO_DO_PAINEL,
      visto,
      changes: { state: escreverPerfis(perfis) },
    });
  }
  const novo = usarDesenhoNovo(estado);
  if (!novo) throw new Error("Falta o desenho novo.");
  await gravar(novo);
  motor.encerrar();
  motor = abrir();
  const copia = perfisNaCopia(await motor.visao());
  expect(copia.state).toBe(escreverPerfis(novo));
  const volta = voltarParaArrumacao(lerPerfis(copia.state ?? ""));
  if (!volta) throw new Error("Falta a referência ao perfil anterior.");
  await gravar(volta);
  const visao = await motor.visao();
  expect(perfisNaCopia(visao).state).toBe(escreverPerfis(volta));
  expect(volta.selecionado).toBe(geral.id);
  expect(visao.pendencias.at(-1)).toMatchObject({ command: "mudarPainel", estado: "pendente" });
  motor.encerrar();
});

it("mostra o estado virtual e destaca a versão do outro aparelho num conflito", () => {
  expect(perfisNaCopia({ registros: [], pendencias: [] })).toEqual({ version: 1, state: null });
  const visao: Visao = {
    registros: [
      {
        type: "perfis_painel",
        entity_id: ID_DO_ESTADO_DO_PAINEL,
        version: 2,
        fields: { state: "minha versão" },
        epoca: "1",
        apos: "operacao",
        situacao: "em_conflito",
      },
    ],
    pendencias: [
      {
        operationId: "operacao",
        entityId: ID_DO_ESTADO_DO_PAINEL,
        command: "mudarPainel",
        estado: "conflito",
        criadaEm: "2026-12-27T12:00:00.000Z",
        changes: { state: { seen: null, next: "minha versão" } },
        recibo: null,
        recusa: null,
        atual: { version: 3, epoca: "1", fields: { state: "outra versão" } },
      },
    ],
  };
  expect(perfisNaCopia(visao)).toEqual({
    version: 2,
    state: "minha versão",
    conflito: { outro: "outra versão" },
  });
});
