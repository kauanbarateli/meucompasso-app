import { armazemPersistente, type LinhaDoArmazem } from "@app/sync/armazem";
import { transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { Comando } from "@app/sync/protocolo";
import { expect, test } from "vitest";
import { recusaDoPedido } from "../../cliente/mac.ts";
import { CATALOGO, cenario, geradorRepetivel } from "./apoio.ts";

test.each([true, false])(
  "guarda a correção após resposta perdida pela ponte, serviço aplicou=%s",
  async (aplicou) => {
    const mundo = cenario();
    const ids = geradorRepetivel(mundo.relogio, 818);
    const token = mundo.servidor.abrirSessao("conta-a");
    const direto = transporteEmMemoria(mundo.servidor, token, "conta-a");
    const linhas = new Map<string, LinhaDoArmazem["valor"]>();
    const revisao = "01990000-0000-7000-8000-000000000011";
    const armazem = armazemPersistente("conta-a", {
      async carregar() {
        return { revisao, linhas: [...linhas].map(([id, valor]) => ({ id, valor })) };
      },
      async gravar(_revisao, mudancas) {
        expect(
          recusaDoPedido({
            contract: "ponte-mac/v1",
            type: "copia",
            action: "motorGravar",
            revisao,
            mudancas,
          }),
        ).toBeNull();
        for (const mudanca of mudancas) {
          if (mudanca.tipo === "gravar") linhas.set(mudanca.id, structuredClone(mudanca.valor));
          else if (mudanca.tipo === "apagar") linhas.delete(mudanca.id);
          else if (mudanca.tipo === "descartar_carga") {
            for (const id of linhas.keys()) if (id.startsWith("carga.")) linhas.delete(id);
          } else {
            for (const id of linhas.keys()) if (id.startsWith("copia.")) linhas.delete(id);
            for (const [id, valor] of [...linhas])
              if (id.startsWith("carga.")) {
                linhas.set(`copia.${id.slice(6)}`, valor);
                linhas.delete(id);
              }
          }
        }
        return revisao;
      },
    });
    const motor = criarMotor({
      armazem,
      transporte: direto,
      relogio: mundo.relogio,
      ids,
      catalogo: CATALOGO,
    });
    const comando: Comando = {
      contract: "sync/v1",
      operation_id: ids.novo(),
      entity_id: ids.novo(),
      command: "criarTarefa",
      created_at: mundo.relogio.agora(),
      observed_version: null,
      after: null,
      changes: { title: { next: "Texto A" }, description: { next: "" }, due_on: { next: null } },
    };
    if (aplicou)
      await direto.enviar({
        contract: "sync/v1",
        request_id: ids.novo(),
        epoch: "1",
        commands: [comando],
      });
    await motor.adotar("conta-a", comando);
    const [vista] = (await motor.visao()).registros;
    if (!vista) throw new Error("Criação em dúvida ausente.");
    await motor.registrar({
      command: "editarTarefa",
      entityId: comando.entity_id,
      visto: vista,
      changes: { title: "Texto B" },
    });
    await motor.sincronizar();
    const [presa] = (await motor.visao()).pendencias;
    if (!presa) throw new Error("Criação em dúvida ausente.");
    await motor.resolver(comando.entity_id, {
      tipo: "enviar",
      operacao: comando.operation_id,
      visto: presa.atual,
    });
    await motor.sincronizar();
    expect(mundo.servidor.registros("conta-a")).toMatchObject([{ fields: { title: "Texto B" } }]);
    expect((await motor.visao()).pendencias).toEqual([]);
  },
);
