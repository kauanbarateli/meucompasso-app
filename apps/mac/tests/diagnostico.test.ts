import { observarErrosDaInterface } from "@app/cliente/diagnostico";
import { recusaDoPedido } from "@app/cliente/mac";
import { expect, it } from "vitest";
import { telaDoDiagnosticoDoMac } from "../pacote/diagnostico.ts";

it.each(["habitos", "agenda", "financas", "estudos"])(
  "relata %s sem o texto da falha",
  async (tela) => {
    const janela = new EventTarget();
    const avisos: unknown[] = [];
    const parar = observarErrosDaInterface(
      janela,
      () => telaDoDiagnosticoDoMac(`/${tela}`),
      async (aviso) => {
        avisos.push(aviso);
      },
    );
    janela.dispatchEvent(Object.assign(new Event("error"), { message: "SEGREDO" }));
    expect(avisos).toEqual([{ code: "falha_interface", screen: tela }]);
    expect(
      recusaDoPedido({
        contract: "ponte-mac/v1",
        type: "diagnostico",
        code: "falha_interface",
        screen: tela,
      }),
    ).toBeNull();
    expect(JSON.stringify(avisos)).not.toContain("SEGREDO");
    parar();
  },
);
