/** Quem cria manda todos os campos: sem isso, a edição seguinte conflita com o padrão. */
import { describe, expect, test } from "vitest";
import { cenario, editar, motorCom, tarefaNova, titulosNoServidor } from "./apoio.ts";

describe("criação completa", () => {
  test.each(["title", "description", "due_on"])("sem %s o motor recusa", async (falta) => {
    const motor = motorCom(cenario());
    const { [falta]: _fora, ...incompleta } = tarefaNova("T");

    await expect(motor.registrar({ command: "criarTarefa", changes: incompleta })).rejects.toThrow(
      "todos os campos",
    );
    expect((await motor.visao()).pendencias).toEqual([]);
  });

  test("criar e escrever a descrição sem internet não conflita consigo mesma", async () => {
    const mundo = cenario();
    const motor = motorCom(mundo);
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Só título"),
    });
    await editar(motor, entityId, { description: "Escrita sem internet" });
    await motor.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Só título"]);
    expect((await motor.visao()).pendencias).toEqual([]);
  });
});
