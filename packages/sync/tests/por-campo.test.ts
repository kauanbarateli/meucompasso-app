/** Comandos `porCampo`: cada campo do registro anda sozinho na fila. */
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor, type Motor } from "@app/sync/motor";
import type { Campos, Catalogo } from "@app/sync/protocolo";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import { describe, expect, test } from "vitest";
import { geradorRepetivel } from "./apoio.ts";

const CATALOGO: Catalogo = {
  criarLista: { type: "lista", acao: "criar", campos: ["nome", "proibido", "outro"] },
  marcar: { type: "lista", acao: "editar", porCampo: true },
};

/** O serviço daqui recusa marcar `proibido`, como um dia que ele não aceita. */
const ler = (_: string, valores: Campos) => (valores.proibido === true ? null : valores);

async function preparar() {
  const relogio = relogioControlado(instante("2026-03-16T14:00:00.000Z"));
  const servidor = criarServidorEmMemoria({ relogio, catalogo: CATALOGO, ler });
  const motor = criarMotor({
    armazem: armazemEmMemoria("conta-a"),
    transporte: transporteEmMemoria(servidor, servidor.abrirSessao("conta-a"), "conta-a"),
    relogio,
    ids: geradorRepetivel(relogio, 14),
    catalogo: CATALOGO,
  });
  // Os dias nascem sem marca: o que a tela diz ter visto é o que o serviço tem.
  const { entityId } = await motor.registrar({
    command: "criarLista",
    changes: { nome: "Dias", proibido: false, outro: false },
  });
  await motor.sincronizar();
  return { motor, entityId };
}

async function marcar(motor: Motor, entityId: string, campo: string, marcado: boolean) {
  const [registro] = (await motor.visao()).registros;
  if (!registro) throw new Error("O registro sumiu.");
  return motor.registrar({
    command: "marcar",
    entityId,
    visto: { ...registro, fields: { ...registro.fields, [campo]: !marcado } },
    changes: { [campo]: marcado },
  });
}

const estados = async (motor: Motor) =>
  (await motor.visao()).pendencias
    .filter(({ estado }) => estado !== "recebido")
    .map(({ changes, estado }) => [Object.keys(changes)[0], estado]);

describe("comando por campo", () => {
  test("o campo recusado não segura os outros", async () => {
    const { motor, entityId } = await preparar();
    await marcar(motor, entityId, "proibido", true);
    await marcar(motor, entityId, "outro", true);
    await motor.sincronizar();

    expect(await estados(motor)).toEqual([["proibido", "corrigir"]]);
    const [registro] = (await motor.visao()).registros;
    expect(registro?.fields.outro).toBe(true);
  });

  test("o mesmo campo parado segura o que vem depois dele, e só ele", async () => {
    const { motor, entityId } = await preparar();
    await marcar(motor, entityId, "proibido", true);
    await motor.sincronizar();
    await marcar(motor, entityId, "proibido", false);
    await marcar(motor, entityId, "outro", true);
    await motor.sincronizar();

    expect(await estados(motor)).toEqual([
      ["proibido", "corrigir"],
      ["proibido", "pendente"],
    ]);
  });

  test("descartar a parada indicada deixa as outras cadeias como estavam", async () => {
    const { motor, entityId } = await preparar();
    await marcar(motor, entityId, "proibido", true);
    await motor.sincronizar();
    await marcar(motor, entityId, "outro", true);
    const [presa] = (await motor.visao()).pendencias;

    await motor.resolver(entityId, { tipo: "descartar", operacao: presa?.operationId ?? "" });

    expect(await estados(motor)).toEqual([["outro", "pendente"]]);
    await motor.sincronizar();
    expect(await estados(motor)).toEqual([]);
  });
});
