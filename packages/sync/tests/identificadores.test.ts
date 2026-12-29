import { describe, expect, test } from "vitest";
import { cenario, criarTarefa, editar, enviarAMinha, titulosNoServidor } from "./apoio.ts";

describe("identificadores", () => {
  test("o que vem em maiúsculas, como o UUID do Swift, vale o mesmo registro", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Antes");
    await mac.motor.sincronizar();

    await editar(mac, tarefa.toUpperCase(), { title: "Depois" });
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Depois"]);
  });

  test("a escolha sobre um conflito também aceita maiúsculas", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const web = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Original");
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    await editar(web, tarefa, { title: "Da web" });
    await web.motor.sincronizar();
    await editar(mac, tarefa, { title: "Do Mac" });
    await mac.motor.sincronizar();

    await enviarAMinha(mac, tarefa.toUpperCase());
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Do Mac"]);
  });

  test("o servidor recusa sem recibo o que chega em maiúsculas", () => {
    const { servidor } = cenario();
    const token = servidor.abrirSessao("conta-a");
    const resposta = servidor.enviar(token, {
      contract: "sync/v1",
      request_id: "pedido",
      epoch: "1",
      commands: [
        {
          contract: "sync/v1",
          command: "criarTarefa",
          operation_id: "01990000-0000-7000-8000-00000000000A",
          entity_id: "01990000-0000-7000-8000-000000000001",
          observed_version: null,
          after: null,
          changes: { title: { next: "Maiúscula" } },
          created_at: "2026-12-25T12:00:00.000Z",
        },
      ],
    });

    expect(resposta).toMatchObject({ results: [{ error: { code: "invalido" } }] });
  });
});
