import { describe, expect, test } from "vitest";
import { cenario, criarTarefa, DIA, editar, enviarAMinha, titulosNoServidor } from "./apoio.ts";

describe("comando parado além do prazo de conferência", () => {
  async function parado(desvio = 0) {
    const mundo = cenario();
    const mac = mundo.aparelho("conta-a");
    await mac.motor.sincronizar();
    mac.rede.fora = true;
    const tarefa = await criarTarefa(mac, "Antiga");
    mundo.relogio.avancar(61 * DIA);
    mac.relogio.avancar(desvio);
    mac.rede.fora = false;
    return { ...mundo, mac, tarefa };
  }

  test("não sai sozinho e sai depois da conferência", async () => {
    const { servidor, mac, tarefa } = await parado();
    await mac.motor.sincronizar();
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual([]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);

    await enviarAMinha(mac, tarefa);
    await mac.motor.sincronizar();
    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Antiga"]);
  });

  test("atrasar o relógio do aparelho não solta o comando", async () => {
    const { servidor, mac } = await parado(-90 * DIA);
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual([]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
  });

  test("com o recibo já apagado, conferir não repete o efeito nem desfaz o que veio depois", async () => {
    const { servidor, relogio, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const web = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Original");
    await mac.motor.sincronizar();

    await editar(mac, tarefa, { description: "feita" });
    // O envio chega, a resposta não: o Mac não sabe que foi aplicado.
    mac.rede.perderEnvios = 1;
    await mac.motor.sincronizar();
    expect(servidor.registros("conta-a")).toMatchObject([{ fields: { description: "feita" } }]);
    mac.rede.fora = true;
    relogio.avancar(91 * DIA);
    servidor.limpar();

    await web.motor.sincronizar();
    await editar(web, tarefa, { description: "" });
    await web.motor.sincronizar();
    mac.rede.fora = false;
    await mac.motor.sincronizar();

    expect(servidor.registros("conta-a")).toMatchObject([{ fields: { description: "" } }]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
  });
});

test("recibo expirado não autoriza sobrescrever valor que não foi apresentado", async () => {
  const { servidor, relogio, aparelho } = cenario();
  const mac = aparelho("conta-a");
  const web = aparelho("conta-a");
  const tarefa = await criarTarefa(mac, "Original");
  await mac.motor.sincronizar();
  await editar(mac, tarefa, { description: "Texto do Mac" });
  mac.rede.perderEnvios = 1;
  await mac.motor.sincronizar();
  mac.rede.fora = true;
  relogio.avancar(91 * DIA);
  servidor.limpar();
  await web.motor.sincronizar();
  await editar(web, tarefa, { description: "Texto da web" });
  await web.motor.sincronizar();
  mac.rede.fora = false;
  await mac.motor.sincronizar();
  await enviarAMinha(mac, tarefa);
  await mac.motor.sincronizar();
  expect(servidor.registros("conta-a")).toMatchObject([
    { fields: { description: "Texto da web" } },
  ]);
  expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);
});
