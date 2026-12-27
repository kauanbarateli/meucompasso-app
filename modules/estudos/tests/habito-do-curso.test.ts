import { diaCivil } from "@app/base/tempo";
import { expect, it } from "vitest";
import { pedidoAoHabito } from "../dominio.ts";

const TERCA = diaCivil("2026-03-17");
const QUARTA = diaCivil("2026-03-18");
const contou = { habito: "h", dia: TERCA };
const base = {
  situacao: "concluida",
  dia: TERCA,
  concluindo: true,
  atual: null,
  ligado: "h",
} as const;

it.each([
  ["concluir com o curso ligado conta", {}, { acao: "registrar", habito: "h", dia: TERCA }],
  ["concluir com o curso desligado não conta", { ligado: null }, null],
  ["sessão andando não conta", { situacao: "andando" }, null],
  ["sessão pausada não conta", { situacao: "pausada" }, null],
  ["corrigir o que nunca contou não passa a contar", { concluindo: false }, null],
  ["corrigir a nota não mexe no hábito", { concluindo: false, atual: contou }, null],
  [
    "corrigir o dia leva a marca junto, no mesmo hábito, mesmo desligado",
    { concluindo: false, atual: contou, ligado: null, dia: QUARTA },
    { acao: "registrar", habito: "h", dia: QUARTA },
  ],
  ["desligar não retira o que já contou", { atual: contou, ligado: null }, null],
  [
    "desfazer retira o que contou, mesmo desligado",
    { situacao: "desfeita", concluindo: false, atual: contou, ligado: null },
    { acao: "retirar" },
  ],
  ["desfazer o que não contou não faz nada", { situacao: "desfeita", concluindo: false }, null],
] as const)("%s", (_nome, muda, esperado) => {
  expect(pedidoAoHabito({ ...base, ...muda })).toEqual(esperado);
});
