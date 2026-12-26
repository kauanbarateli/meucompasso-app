import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { describe, expect, test } from "vitest";
import { CATALOGO, cenario, criarTarefa, geradorRepetivel, titulosNoServidor } from "./apoio.ts";

describe("troca de conta e sessão", () => {
  test("três pendentes de A e a conta B entra: nada de A sai como B", async () => {
    const { servidor, aparelho } = cenario();
    const daContaA = aparelho("conta-a");
    daContaA.rede.fora = true;
    for (const titulo of ["A1", "A2", "A3"]) await criarTarefa(daContaA, titulo);

    servidor.revogarSessao(daContaA.token);
    const daContaB = aparelho("conta-b");
    await criarTarefa(daContaB, "B1");
    await daContaB.motor.sincronizar();
    daContaA.rede.fora = false;
    await daContaA.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-b")).toEqual(["B1"]);
    expect(await daContaB.titulos()).toEqual(["B1"]);
    expect(titulosNoServidor(servidor, "conta-a")).toEqual([]);

    daContaA.reiniciar(servidor.abrirSessao("conta-a"));
    await daContaA.motor.sincronizar();
    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["A1", "A2", "A3"]);
    expect(titulosNoServidor(servidor, "conta-b")).toEqual(["B1"]);
  });

  test("o motor não abre um armazém de A sobre a sessão de B", () => {
    const { servidor, relogio } = cenario();
    expect(() =>
      criarMotor({
        armazem: armazemEmMemoria("conta-a"),
        transporte: transporteEmMemoria(servidor, servidor.abrirSessao("conta-b"), "conta-b"),
        relogio,
        ids: geradorRepetivel(relogio, 1),
        catalogo: CATALOGO,
      }),
    ).toThrow("outra conta");
  });

  test("sessão revogada pausa o envio e guarda as pendências", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    await criarTarefa(mac, "A1");
    servidor.revogarSessao(mac.token);

    expect(await mac.motor.sincronizar()).toEqual({ situacao: "pausado", codigo: "sem_sessao" });
    expect((await mac.motor.visao()).pendencias).toHaveLength(1);
    expect(titulosNoServidor(servidor, "conta-a")).toEqual([]);
  });
});
