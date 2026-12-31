import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor, type Transporte } from "@app/sync/motor";
import type { RespostaDeRecebimento } from "@app/sync/protocolo";
import { describe, expect, test } from "vitest";
import {
  CATALOGO,
  cenario,
  criarTarefa,
  DIA,
  editar,
  excluir,
  geradorRepetivel,
  titulosNoServidor,
} from "./apoio.ts";

const cinco = ["T1", "T2", "T3", "T4", "T5"];

async function comCincoTarefas(diasDeRetencao?: number) {
  const mundo = cenario({ tamanhoDaPagina: 2, ...(diasDeRetencao ? { diasDeRetencao } : {}) });
  const web = mundo.aparelho("conta-a");
  const ids: string[] = [];
  for (const titulo of cinco) ids.push(await criarTarefa(web, titulo));
  await web.motor.sincronizar();
  return { ...mundo, web, ids };
}

describe("recebimento paginado e retomada", () => {
  test("a carga completa junta as páginas", async () => {
    const { aparelho } = await comCincoTarefas();
    const mac = aparelho("conta-a");
    await mac.motor.sincronizar();

    expect(await mac.titulos()).toEqual(cinco);
  });

  test("queda entre a página e o cursor: a retomada não perde nem duplica", async () => {
    const { servidor, relogio } = await comCincoTarefas();
    for (let gravacao = 1; gravacao <= 6; gravacao++) {
      let restam = gravacao;
      const armazem = armazemEmMemoria("conta-a", {
        antesDeGravar: () => {
          if (--restam === 0) throw new Error("queda");
        },
      });
      const abrir = () =>
        criarMotor({
          armazem,
          transporte: transporteEmMemoria(servidor, servidor.abrirSessao("conta-a"), "conta-a"),
          relogio,
          ids: geradorRepetivel(relogio, gravacao),
          catalogo: CATALOGO,
        });
      await abrir()
        .sincronizar()
        .catch(() => undefined);
      const depois = abrir();
      await depois.sincronizar();

      const { registros } = await depois.visao();
      expect(registros.map((r) => r.fields.title).sort()).toEqual(cinco);
    }
  });

  test("cursor vencido refaz a carga, some o que foi excluído e a pendência fica", async () => {
    // Retenção curta, para o cursor vencer sem a pendência passar do prazo de conferência.
    const { servidor, relogio, aparelho, web, ids } = await comCincoTarefas(10);
    const mac = aparelho("conta-a");
    await mac.motor.sincronizar();
    await excluir(web, ids[0] ?? "");
    await web.motor.sincronizar();
    relogio.avancar(11 * DIA);
    servidor.limpar();

    mac.rede.fora = true;
    await editar(mac, ids[1] ?? "", { title: "Editada" });
    mac.rede.fora = false;
    await mac.motor.sincronizar();

    expect(await mac.titulos()).toEqual(["Editada", "T3", "T4", "T5"]);
    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Editada", "T3", "T4", "T5"]);
  });

  test("servidor restaurado abre época nova: o cliente refaz a carga sem tocar nas pendências", async () => {
    const { servidor, aparelho, web } = await comCincoTarefas();
    const mac = aparelho("conta-a");
    await mac.motor.sincronizar();
    const copia = servidor.copiar();
    await criarTarefa(web, "Depois da cópia");
    await web.motor.sincronizar();
    await mac.motor.sincronizar();

    mac.rede.fora = true;
    await criarTarefa(mac, "Pendente");
    servidor.restaurar(copia);
    mac.rede.fora = false;
    await mac.motor.sincronizar();

    expect(await mac.titulos()).toEqual(["Pendente", ...cinco]);
    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Pendente", ...cinco]);
  });

  test("depois de restaurar, uma exclusão pendente pede conferência", async () => {
    const { servidor, aparelho, web, ids } = await comCincoTarefas();
    const copia = servidor.copiar();
    const mac = aparelho("conta-a");
    await editar(web, ids[0] ?? "", { title: "Vista pelo Mac" });
    await web.motor.sincronizar();
    await mac.motor.sincronizar();

    mac.rede.fora = true;
    await excluir(mac, ids[0] ?? "");
    servidor.restaurar(copia);
    web.reiniciar();
    await web.motor.sincronizar();
    // A versão se repete com outro conteúdo: a versão sozinha não protege.
    await editar(web, ids[0] ?? "", { title: "Nunca vista pelo Mac" });
    await web.motor.sincronizar();
    mac.rede.fora = false;
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toContain("Nunca vista pelo Mac");
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
  });

  test("resposta antiga entregue no lugar da nova é ignorada", async () => {
    const { servidor, relogio, web } = await comCincoTarefas();
    const direto = transporteEmMemoria(servidor, servidor.abrirSessao("conta-a"), "conta-a");
    let guardada: RespostaDeRecebimento | undefined;
    let repetir = false;
    const transporte: Transporte = {
      titular: "conta-a",
      enviar: (pedido) => direto.enviar(pedido),
      receber: async (pedido) => {
        if (repetir && guardada) {
          repetir = false;
          return guardada;
        }
        guardada = await direto.receber(pedido);
        return guardada;
      },
    };
    const mac = criarMotor({
      armazem: armazemEmMemoria("conta-a"),
      transporte,
      relogio,
      ids: geradorRepetivel(relogio, 9),
      catalogo: CATALOGO,
    });
    await mac.sincronizar();
    await criarTarefa(web, "Nova");
    await web.motor.sincronizar();

    repetir = true;
    expect(await mac.sincronizar()).toEqual({ situacao: "sem_rede" });
    await mac.sincronizar();
    expect((await mac.visao()).registros).toHaveLength(6);
  });
});
