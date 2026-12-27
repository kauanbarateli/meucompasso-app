/**
 * As escolhas do envio com o motor de verdade em memória: este Mac, outro aparelho e o serviço.
 * A edição e a exclusão entram na fila pelo próprio teste; a tela de hoje ainda não as oferece.
 */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor, type Transporte } from "@app/sync/motor";
import type { Campos, Catalogo } from "@app/sync/protocolo";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { describe, expect, it } from "vitest";
import { criarEnvioNaTela } from "../pacote/envio.ts";

const CATALOGO: Catalogo = {
  ...catalogoLocalDeTarefas,
  editarTarefa: {
    type: "tarefa",
    acao: "editar",
    acompanha: { due_time: ["due_on"], due_on: ["due_time"] },
    limpaAoNulo: { due_on: ["due_time"] },
  },
  excluirTarefa: { type: "tarefa", acao: "excluir" },
};

function mundo() {
  const relogio = relogioControlado(instante("2026-03-16T14:00:00.000Z"));
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: CATALOGO,
    ler: (command, valores) =>
      command === "criarTarefa" ? { description: "", due_on: null, ...valores } : valores,
  });
  let aparelhos = 0;
  function aparelho() {
    const semente = ++aparelhos;
    let numero = 0;
    const armazem = armazemEmMemoria("conta-a");
    const direto = transporteEmMemoria(servidor, servidor.abrirSessao("conta-a"), "conta-a");
    const rede = { fora: false };
    const transporte: Transporte = {
      titular: "conta-a",
      async enviar(pedido) {
        if (rede.fora) throw new Error("sem rede");
        return direto.enviar(pedido);
      },
      async receber(pedido) {
        if (rede.fora) throw new Error("sem rede");
        return direto.receber(pedido);
      },
    };
    const motor = criarMotor({
      armazem,
      transporte,
      relogio,
      ids: criarGeradorDeIds({
        relogio,
        preencherComAleatorios: (bytes) => {
          numero++;
          bytes.fill(0);
          bytes[bytes.length - 1] = numero;
          bytes[bytes.length - 2] = semente;
        },
      }),
      catalogo: CATALOGO,
    });
    const registro = async (id: string) => {
      const achado = (await motor.visao()).registros.find(({ entity_id }) => entity_id === id);
      if (!achado) throw new Error("O aparelho não mostra esta tarefa.");
      return achado;
    };
    return {
      motor,
      rede,
      async criar(title: string) {
        const changes = { title, description: "", due_on: null };
        return (await motor.registrar({ command: "criarTarefa", changes })).entityId;
      },
      async editar(id: string, changes: Campos) {
        const visto = await registro(id);
        await motor.registrar({ command: "editarTarefa", entityId: id, changes, visto });
      },
      async excluir(id: string) {
        await motor.registrar({
          command: "excluirTarefa",
          entityId: id,
          visto: await registro(id),
        });
      },
      async titulo(id: string) {
        return (await registro(id)).fields.title;
      },
      envio(semRede: () => boolean = () => rede.fora) {
        const envio = criarEnvioNaTela(
          {
            visao: motor.visao,
            registrar: motor.registrar,
            resolver: motor.resolver,
            retomar: async () => void envio.terminou(await motor.sincronizar()),
            emCurso: () => false,
            proximaTentativa: () => null,
            ultimaLeitura: () => armazem.transacao((tx) => tx.marcos().ultimaLeitura ?? null),
          },
          semRede,
        );
        return envio;
      },
    };
  }
  const noServidor = () => servidor.registros("conta-a").map(({ fields }) => fields);
  return { relogio, aparelho, noServidor };
}

/** A mesma tarefa nos dois aparelhos, já em dia. */
async function doisAparelhos() {
  const { aparelho, noServidor, relogio } = mundo();
  const mac = aparelho();
  const web = aparelho();
  const id = await mac.criar("Comprar café");
  await mac.motor.sincronizar();
  await web.motor.sincronizar();
  return { mac, web, id, noServidor, relogio };
}

async function emConflito() {
  const cena = await doisAparelhos();
  const { mac, web, id } = cena;
  await web.editar(id, { title: "Café da web" });
  await web.motor.sincronizar();
  await mac.editar(id, { title: "Café do Mac" });
  await mac.motor.sincronizar();
  const envio = mac.envio();
  await envio.atualizar();
  const [conflito] = envio.resumo()?.conflitos ?? [];
  if (!conflito) throw new Error("Era para haver um conflito.");
  return { ...cena, envio, conflito };
}

describe("campo a campo", () => {
  it("campos diferentes nos dois lados valem os dois, sem pergunta", async () => {
    const { mac, web, id, noServidor } = await doisAparelhos();
    await web.editar(id, { due_on: "2026-03-20" });
    await web.motor.sincronizar();
    await mac.editar(id, { title: "Comprar café em grão" });
    await mac.motor.sincronizar();

    expect(noServidor()).toEqual([
      expect.objectContaining({ title: "Comprar café em grão", due_on: "2026-03-20" }),
    ]);
    const envio = mac.envio();
    await envio.atualizar();
    expect(envio.resumo()).toMatchObject({ situacao: "em_dia", conflitos: [], esperando: 0 });
  });

  it("o mesmo campo mostra os dois valores, e nada se descarta antes da escolha", async () => {
    const { envio, conflito, noServidor } = await emConflito();

    expect(envio.resumo()?.situacao).toBe("precisa_de_voce");
    expect(conflito.campos).toEqual([
      expect.objectContaining({ campo: "title", meu: "Café do Mac", outro: "Café da web" }),
    ]);
    expect(noServidor()[0]?.title).toBe("Café da web");
    await expect(envio.resolverConflito(conflito, {})).rejects.toThrow("Escolha todos");
    await envio.atualizar();
    expect(envio.resumo()?.conflitos).toHaveLength(1);
  });

  it("ficar com o deste Mac vira comando novo e chega ao outro aparelho", async () => {
    const { mac, web, id, envio, conflito, noServidor } = await emConflito();

    await envio.resolverConflito(conflito, { title: "meu" });
    await mac.motor.sincronizar();
    await web.motor.sincronizar();

    expect(noServidor()[0]?.title).toBe("Café do Mac");
    expect(await web.titulo(id)).toBe("Café do Mac");
    await envio.atualizar();
    expect(envio.resumo()).toMatchObject({ situacao: "em_dia", conflitos: [] });
  });

  it("ficar com o do outro não manda nada de novo, e este Mac passa a mostrá-lo", async () => {
    const { mac, id, envio, conflito, noServidor } = await emConflito();

    await envio.resolverConflito(conflito, { title: "outro" });
    await mac.motor.sincronizar();

    expect(noServidor()[0]?.title).toBe("Café da web");
    expect(await mac.titulo(id)).toBe("Café da web");
  });
});

describe("tarefa excluída em outro lugar", () => {
  async function excluidaNaWeb() {
    const cena = await doisAparelhos();
    const { mac, web, id } = cena;
    const envio = mac.envio();
    // O título é lembrado enquanto a tarefa ainda está à vista.
    await envio.atualizar();
    await web.excluir(id);
    await web.motor.sincronizar();
    await mac.editar(id, { description: "Levar o moinho" });
    await mac.motor.sincronizar();
    await envio.atualizar();
    return { ...cena, envio };
  }

  it("não volta sozinha: o escrito fica como rascunho", async () => {
    const { envio, id, noServidor } = await excluidaNaWeb();

    expect(noServidor()).toEqual([]);
    expect(envio.resumo()).toMatchObject({
      situacao: "precisa_de_voce",
      rascunhos: [{ id, titulo: "Comprar café", escrito: { description: "Levar o moinho" } }],
    });
  });

  it("criar de novo leva o texto para uma tarefa nova", async () => {
    const { mac, envio, id, noServidor } = await excluidaNaWeb();

    await envio.criarDeNovo(id, {
      title: "Comprar café",
      description: "Levar o moinho",
      due_on: null,
    });
    await mac.motor.sincronizar();

    expect(noServidor()).toEqual([
      expect.objectContaining({ title: "Comprar café", description: "Levar o moinho" }),
    ]);
    await envio.atualizar();
    expect(envio.resumo()).toMatchObject({ situacao: "em_dia", rascunhos: [] });
  });

  it("descartar tira o rascunho sem mandar nada", async () => {
    const { mac, envio, id, noServidor } = await excluidaNaWeb();

    await envio.descartarRascunho(id);
    await mac.motor.sincronizar();

    expect(noServidor()).toEqual([]);
    await envio.atualizar();
    expect(envio.resumo()).toMatchObject({ situacao: "em_dia", rascunhos: [] });
  });
});

describe("sem internet", () => {
  it("conta o que espera e sai quando a pessoa manda tentar", async () => {
    const { mac, id, noServidor } = await doisAparelhos();
    const envio = mac.envio();
    mac.rede.fora = true;
    await mac.editar(id, { title: "Comprar chá" });
    envio.terminou(await mac.motor.sincronizar());
    await envio.atualizar();
    expect(envio.resumo()).toMatchObject({ situacao: "sem_internet", esperando: 1 });

    let avisos = 0;
    envio.observar(() => avisos++);
    await envio.atualizar();
    expect(avisos).toBe(0);

    mac.rede.fora = false;
    envio.tentarAgora();
    await mac.motor.sincronizar();
    envio.terminou({ situacao: "em_dia" });
    await envio.atualizar();

    expect(noServidor()[0]?.title).toBe("Comprar chá");
    expect(envio.resumo()).toMatchObject({ situacao: "em_dia", esperando: 0 });
    expect(avisos).toBeGreaterThan(0);
  });
});

describe("prazo e hora no conflito", () => {
  async function prazoEmConflito() {
    const cena = await doisAparelhos();
    const { mac, web, id } = cena;
    await mac.editar(id, { due_on: "2026-03-20", due_time: "09:00" });
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    await web.editar(id, { due_on: null, due_time: null });
    await web.motor.sincronizar();
    await mac.editar(id, { due_on: "2026-03-21", due_time: "10:00" });
    await mac.motor.sincronizar();
    const envio = mac.envio();
    await envio.atualizar();
    const conflito = envio.resumo()?.conflitos[0];
    if (!conflito) throw new Error("Era para haver conflito de prazo.");
    return { ...cena, envio, conflito };
  }

  it("recusa escolhas de lados diferentes para dia e hora", async () => {
    const { envio, conflito } = await prazoEmConflito();
    await expect(
      envio.resolverConflito(conflito, { due_on: "outro", due_time: "meu" }),
    ).rejects.toThrow("dia e hora");
    await envio.atualizar();
    expect(envio.resumo()?.conflitos).toHaveLength(1);
  });

  it.each(["meu", "outro"] as const)("a escolha %s conserva dia e hora juntos", async (lado) => {
    const { mac, envio, conflito, noServidor } = await prazoEmConflito();
    await envio.resolverConflito(conflito, { due_on: lado, due_time: lado });
    await mac.motor.sincronizar();
    expect(noServidor()).toMatchObject([
      { due_on: lado === "meu" ? "2026-03-21" : null, due_time: lado === "meu" ? "10:00" : null },
    ]);
    await envio.atualizar();
    expect(envio.resumo()?.conflitos).toEqual([]);
  });
});

it.each(["meu", "outro"] as const)(
  "conserva o par visto mesmo com conflito só no dia: %s",
  async (lado) => {
    const { mac, web, id, noServidor } = await doisAparelhos();
    await mac.editar(id, { due_on: "2026-03-20", due_time: "09:00" });
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    await web.editar(id, { due_on: null, due_time: null });
    await web.motor.sincronizar();
    await mac.editar(id, { due_on: "2026-03-21" });
    await mac.motor.sincronizar();
    const envio = mac.envio();
    await envio.atualizar();
    const conflito = envio.resumo()?.conflitos[0];
    if (!conflito) throw new Error("Era para haver conflito de prazo.");
    expect(conflito.campos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ campo: "due_on", meu: "2026-03-21", outro: null }),
        expect.objectContaining({ campo: "due_time", meu: "09:00", outro: null }),
      ]),
    );
    await envio.resolverConflito(conflito, { due_on: lado, due_time: lado });
    await mac.motor.sincronizar();
    expect(noServidor()).toMatchObject([
      { due_on: lado === "meu" ? "2026-03-21" : null, due_time: lado === "meu" ? "09:00" : null },
    ]);
  },
);

it("uma tarefa parada não bloqueia a captura de mesmo identificador", async () => {
  const id = "01990000-0000-7000-8000-000000000001";
  const visao = {
    registros: [],
    pendencias: [
      {
        operationId: "operacao-tarefa",
        entityId: id,
        command: "editarTarefa",
        estado: "corrigir",
        criadaEm: "2026-03-16T14:00:00.000Z",
        changes: { title: { seen: "A", next: "B" } },
        recibo: null,
        recusa: null,
        atual: null,
      },
      {
        operationId: "operacao-captura",
        entityId: id,
        command: "criarCaptura",
        estado: "pendente",
        criadaEm: "2026-03-16T14:00:00.000Z",
        changes: { text: { next: "Captura" } },
        recibo: null,
        recusa: null,
        atual: null,
      },
    ],
  } as unknown as import("@app/sync/motor").Visao;
  const fonte = {
    visao: async () => visao,
    registrar: async () => ({ entityId: id, operationId: null }),
    resolver: async () => {},
    retomar: async () => {},
    emCurso: () => false,
    proximaTentativa: () => null,
    ultimaLeitura: async () => null,
  };
  const envio = criarEnvioNaTela(fonte, () => false);
  await envio.atualizar();
  expect(envio.resumo()).toMatchObject({ esperando: 1, paradas: 1 });
});
