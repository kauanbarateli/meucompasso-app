/** Hábitos gravados no aparelho pelo executor comum, sem serviço. Só dados inventados. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { fuso, instante } from "@app/base/tempo";
import { type Comando, criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { describe, expect, it } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { campoDoDia, respostaPersonagem, respostaRotina } from "../contrato.ts";
import { montarRotina } from "../dominio.ts";
import { areaDeHabitos } from "../local.ts";

const CONTA = "00000000-0000-7000-8000-000000000001";
const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;
// Segunda-feira, 11h em São Paulo.
const SEGUNDA = "2026-03-16T14:00:00Z";

function aparelho(inicio = SEGUNDA, disco = armazemDoMac()) {
  const relogio = relogioControlado(instante(inicio));
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  let regiao = fuso("America/Sao_Paulo");
  const abrir = () =>
    abrirDadosLocais({
      conta: CONTA,
      armazem: disco.porta,
      areas: [areaDeHabitos(CONTA)],
      relogio,
      fuso: () => regiao,
    });
  const viajar = (nome: string) => {
    regiao = fuso(nome);
  };
  const enviar = (
    porta: PortaDeDados,
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) =>
    porta.enviar(
      criarOperacao({ command, entity_id, observed_version, changes }, { ids, relogio }),
    );
  /** Quem cria manda todos os campos, como a tela. Os que vierem substituem. */
  const pedirCriacao = (porta: PortaDeDados, id: string, campos: Record<string, unknown>) => {
    const todos = { name: "Hábito inventado", weekly_target: 3, icon: "target", ...campos };
    const changes = Object.fromEntries(
      Object.entries(todos).map(([nome, next]) => [nome, { next }]),
    );
    return enviar(porta, "criarHabito", id, null, changes);
  };
  async function criar(porta: PortaDeDados, campos: Record<string, unknown> = {}) {
    const id = ids.novo();
    expect(await pedirCriacao(porta, id, campos)).toMatchObject({
      result: "applied",
      version: 1,
    });
    return id;
  }
  /** Envia sobre a versão que a tela leria agora. */
  async function mudar(
    porta: PortaDeDados,
    command: string,
    id: string,
    changes: Comando["changes"],
  ) {
    const { version } = await detalhe(porta, id);
    return enviar(porta, command, id, version, changes);
  }
  const marcar = (porta: PortaDeDados, id: string, dia: string, visto: unknown = false) =>
    mudar(porta, "marcarDia", id, { [campoDoDia(dia)]: { seen: visto, next: true } });
  const desmarcar = (porta: PortaDeDados, id: string, dia: string) =>
    mudar(porta, "desmarcarDia", id, { [campoDoDia(dia)]: { seen: true, next: false } });
  const pausar = (porta: PortaDeDados, id: string) =>
    mudar(porta, "pausarHabito", id, { paused: { seen: false, next: true } });
  const retomar = (porta: PortaDeDados, id: string) =>
    mudar(porta, "retomarHabito", id, { paused: { seen: true, next: false } });
  const arquivar = (porta: PortaDeDados, id: string) =>
    mudar(porta, "arquivarHabito", id, { archived: { seen: false, next: true } });
  const desarquivar = (porta: PortaDeDados, id: string) =>
    mudar(porta, "desarquivarHabito", id, { archived: { seen: true, next: false } });
  const passar = (tempo: number) => relogio.avancar(tempo);

  return {
    ids,
    disco,
    abrir,
    viajar,
    passar,
    enviar,
    pedirCriacao,
    criar,
    mudar,
    marcar,
    desmarcar,
    pausar,
    retomar,
    arquivar,
    desarquivar,
  };
}

interface Detalhe {
  id: string;
  version: number;
  name: string;
  icon: string;
  weekly_target: number;
  week_days: number;
  paused: boolean;
  archived: boolean;
}

const detalhe = async (porta: PortaDeDados, id: string) =>
  (await porta.consultar("detalheDoHabito", { id })) as Detalhe;

/** Como a tela: confere o formato e monta pela regra do domínio. */
const linhas = async (porta: PortaDeDados) =>
  respostaRotina.parse(await porta.consultar("rotinaDeHabitos"));
const rotina = async (porta: PortaDeDados) => montarRotina(await linhas(porta));
const primeiro = async (porta: PortaDeDados) => (await linhas(porta)).habitos[0];
const personagem = async (porta: PortaDeDados) =>
  respostaPersonagem.parse(await porta.consultar("personagemDeHabitos"));

const tudo = async (porta: PortaDeDados) => ({
  rotina: await linhas(porta),
  lista: await porta.consultar("listaDeHabitos"),
  personagem: await personagem(porta),
});

const aplicado = { result: "applied" };

describe("Hábitos no aparelho", () => {
  it("aceita todos os comandos da tela e reabre com tudo", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = await mac.criar(porta, { name: "Ler" });

    const recibos = [
      await mac.mudar(porta, "editarHabito", id, {
        name: { seen: "Ler", next: "Ler 20 minutos" },
        icon: { seen: "target", next: "book" },
        weekly_target: { seen: 3, next: 5 },
      }),
      await mac.marcar(porta, id, "2026-03-16"),
      await mac.desmarcar(porta, id, "2026-03-16"),
      await mac.marcar(porta, id, "2026-03-16"),
      await mac.pausar(porta, id),
      await mac.retomar(porta, id),
      await mac.arquivar(porta, id),
      await mac.desarquivar(porta, id),
      await mac.enviar(porta, "mudarPersonagemDeHabitos", CONTA, 1, {
        haircut: { seen: "ondas", next: "cachos" },
      }),
    ];

    expect(recibos).toMatchObject(recibos.map(() => aplicado));
    expect(await detalhe(porta, id)).toEqual({
      id,
      version: 9,
      name: "Ler 20 minutos",
      icon: "book",
      weekly_target: 5,
      week_days: 0,
      paused: false,
      archived: false,
    });
    expect(await porta.consultar("listaDeHabitos")).toEqual({
      habitos: [{ id, version: 9, name: "Ler 20 minutos", icon: "book" }],
    });
    expect(await linhas(porta)).toEqual({
      hoje: "2026-03-16",
      fuso: "America/Sao_Paulo",
      habitos: [
        {
          id,
          version: 9,
          nome: "Ler 20 minutos",
          icone: "book",
          inicio: "2026-03-16",
          metas: [{ desde: "2026-03-16", vezes: 5 }],
          paradas: [],
          marcas: ["2026-03-16"],
          estudo: [],
        },
      ],
    });
    expect(await personagem(porta)).toMatchObject({ id: CONTA, version: 2, haircut: "cachos" });
    expect(await tudo(mac.abrir())).toEqual(await tudo(porta));
  });

  it("repetir o mesmo pedido devolve o mesmo recibo, e o hábito não nasce duas vezes", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const operacao = criarOperacao(
      {
        command: "criarHabito",
        entity_id: mac.ids.novo(),
        observed_version: null,
        changes: {
          name: { next: "Caminhar" },
          weekly_target: { next: 2 },
          icon: { next: "steps" },
        },
      },
      { ids: mac.ids, relogio: relogioControlado(instante(SEGUNDA)) },
    );

    const um = await porta.enviar(operacao);

    expect(await porta.enviar(operacao)).toEqual(um);
    expect((await linhas(porta)).habitos).toHaveLength(1);
  });

  it("o hábito que não existe não tem detalhe nem recebe comando", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = mac.ids.novo();

    await expect(porta.consultar("detalheDoHabito", { id })).rejects.toMatchObject({
      codigo: "nao_encontrado",
    });
    expect(
      await mac.enviar(porta, "pausarHabito", id, 1, { paused: { seen: false, next: true } }),
    ).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  });

  it.each([
    ["sem nome", { name: "   " }],
    ["com nome grande demais", { name: "x".repeat(201) }],
    ["com meta zero", { weekly_target: 0 }],
    ["com meta de oito", { weekly_target: 8 }],
    ["com meta que não bate com os dias", { weekly_target: 2, week_days: 21 }],
    ["com um dia que a semana não tem", { week_days: 128 }],
    ["com ícone desconhecido", { icon: "foguete" }],
    ["com campo desconhecido", { cor: "anil" }],
  ])("recusa o hábito %s", async (_nome, campos) => {
    const mac = aparelho();
    const porta = mac.abrir();

    const recibo = await mac.pedirCriacao(porta, mac.ids.novo(), campos);

    expect(recibo).toMatchObject({ result: "rejected", code: "invalido" });
    expect((await linhas(porta)).habitos).toEqual([]);
  });

  it("edição feita sobre o que já mudou vira conflito, e outro campo se junta", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = await mac.criar(porta, { name: "Ler" });
    await mac.enviar(porta, "editarHabito", id, 1, { name: { seen: "Ler", next: "Reler" } });

    const atrasado = await mac.enviar(porta, "editarHabito", id, 1, {
      name: { seen: "Ler", next: "Ler mais" },
    });
    const outroCampo = await mac.enviar(porta, "editarHabito", id, 1, {
      icon: { seen: "target", next: "book" },
    });

    expect(atrasado).toMatchObject({
      result: "conflict",
      conflicts: [{ field: "name", current: "Reler" }],
    });
    expect(outroCampo).toMatchObject(aplicado);
    expect(await detalhe(porta, id)).toMatchObject({ name: "Reler", icon: "book" });
  });
});

describe("marcar o dia no aparelho", () => {
  it("o dia sem marca foi visto como falso, e a segunda marca dele não muda nada", async () => {
    const mac = aparelho("2026-03-18T14:00:00Z");
    const porta = mac.abrir();
    const id = await mac.criar(porta);

    // Quarta: a segunda e a terça da semana da estreia também recebem marca.
    const recibos = [
      await mac.marcar(porta, id, "2026-03-16"),
      await mac.marcar(porta, id, "2026-03-18"),
      await mac.marcar(porta, id, "2026-03-18"),
    ];

    expect(recibos).toMatchObject([aplicado, aplicado, aplicado]);
    expect((await primeiro(porta))?.marcas).toEqual(["2026-03-16", "2026-03-18"]);
    await mac.desmarcar(porta, id, "2026-03-18");
    expect(await mac.desmarcar(porta, id, "2026-03-18")).toMatchObject(aplicado);
    expect((await primeiro(porta))?.marcas).toEqual(["2026-03-16"]);
  });

  it.each([
    ["o futuro", "2026-03-17"],
    ["antes da semana em que o hábito nasceu", "2026-03-15"],
    ["um dia que não existe", "2026-02-30"],
  ])("não marca %s, como o serviço", async (_nome, dia) => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = await mac.criar(porta);

    const recibo = await mac.marcar(porta, id, dia);

    expect(recibo).toMatchObject({ result: "conflict", conflicts: [{ field: campoDoDia(dia) }] });
    expect((await primeiro(porta))?.marcas).toEqual([]);
  });

  it.each([
    ["2026-03-17", "dia_sem_marca", "Este dia ainda não chegou."],
    ["2026-03-15", "dia_sem_marca", "Este dia é anterior ao hábito."],
    ["2026-02-30", "invalido", expect.any(String)],
  ])(
    "sem dizer o que via, o dia %s é recusado e nada se grava",
    async (dia, code, message) => {
      const mac = aparelho();
      const porta = mac.abrir();
      const id = await mac.criar(porta);

      expect(await mac.marcar(porta, id, dia, null)).toMatchObject({
        result: "rejected",
        code,
        message,
      });
      expect((await primeiro(porta))?.marcas).toEqual([]);
    },
  );

  it("o pausado é recusado com o motivo, e a marca de antes da pausa fica e se tira", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = await mac.criar(porta);
    await mac.marcar(porta, id, "2026-03-16");
    mac.passar(DIA);
    await mac.pausar(porta, id);

    expect(await mac.marcar(porta, id, "2026-03-17")).toMatchObject({
      result: "conflict",
      conflicts: [{ field: "day_2026_03_17", current: "paused" }],
    });
    expect(await mac.marcar(porta, id, "2026-03-17", "paused")).toMatchObject({
      result: "rejected",
      code: "dia_sem_marca",
      message: "Este dia está pausado e não recebe marca.",
    });
    expect((await primeiro(porta))?.marcas).toEqual(["2026-03-16"]);
    expect(await mac.desmarcar(porta, id, "2026-03-16")).toMatchObject(aplicado);
    expect((await primeiro(porta))?.marcas).toEqual([]);
  });

  it("um comando leva um dia só, e marcar não edita o hábito", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = await mac.criar(porta);
    const dia = { seen: false, next: true };

    const recibos = [
      await mac.mudar(porta, "marcarDia", id, { day_2026_03_16: dia, day_2026_03_15: dia }),
      await mac.mudar(porta, "editarHabito", id, { day_2026_03_16: dia }),
    ];

    expect(recibos).toMatchObject([{ code: "invalido" }, { code: "invalido" }]);
    expect((await primeiro(porta))?.marcas).toEqual([]);
  });
});

describe("virada do dia, do mês e do ano", () => {
  it.each([
    ["do dia", "2026-03-18T02:59:00Z", "2026-03-17", "2026-03-18"],
    ["do mês", "2026-04-01T02:59:00Z", "2026-03-31", "2026-04-01"],
    ["do ano", "2027-01-01T02:59:00Z", "2026-12-31", "2027-01-01"],
  ])("na virada %s, o dia seguinte só recebe marca depois da meia-noite", async (...caso) => {
    const [, vespera, hoje, amanha] = caso;
    const mac = aparelho(vespera);
    const porta = mac.abrir();
    const id = await mac.criar(porta);

    expect(await mac.marcar(porta, id, hoje)).toMatchObject(aplicado);
    expect(await mac.marcar(porta, id, amanha)).toMatchObject({ result: "conflict" });
    mac.passar(2 * MINUTO);
    expect(await mac.marcar(porta, id, amanha)).toMatchObject(aplicado);

    const depois = await rotina(porta);
    expect(depois.hoje).toBe(amanha);
    expect(depois.habitos[0]?.feitas).toBe(2);
    expect((await primeiro(porta))?.marcas).toEqual([hoje, amanha]);
    // O mês da tela é o de hoje: na virada do mês e do ano, a véspera fica no anterior.
    expect(depois.mes.registros).toBe(hoje.slice(0, 7) === amanha.slice(0, 7) ? 2 : 1);
    expect(await tudo(mac.abrir())).toEqual(await tudo(porta));
  });

  it("a meta mudada na semana que atravessa o ano vale dela em diante", async () => {
    // Quinta, 24/12/2026.
    const mac = aparelho("2026-12-24T14:00:00Z");
    const porta = mac.abrir();
    const id = await mac.criar(porta, { weekly_target: 1 });
    await mac.marcar(porta, id, "2026-12-24");
    // Sexta, 01/01/2027: a semana começou em 28/12.
    mac.passar(8 * DIA);

    await mac.mudar(porta, "editarHabito", id, { weekly_target: { seen: 1, next: 5 } });

    expect((await primeiro(porta))?.metas).toEqual([
      { desde: "2026-12-21", vezes: 1 },
      { desde: "2026-12-28", vezes: 5 },
    ]);
    expect((await rotina(porta)).habitos[0]).toMatchObject({
      meta: 5,
      sequencia: { primeiraSemana: false, semanas: 1 },
    });
  });

  it("o dia é o do fuso do Mac, e trocar de fuso não mexe no que já foi marcado", async () => {
    // Quarta, 23h30 em São Paulo; quinta, 2h30 em Lisboa.
    const mac = aparelho("2026-03-19T02:30:00Z");
    const porta = mac.abrir();
    mac.viajar("Europe/Lisbon");
    const id = await mac.criar(porta);
    expect(await mac.marcar(porta, id, "2026-03-19")).toMatchObject(aplicado);

    mac.viajar("America/Sao_Paulo");

    expect((await linhas(porta)).hoje).toBe("2026-03-18");
    expect((await primeiro(porta))?.marcas).toEqual(["2026-03-19"]);
    // A marca que ficou no futuro pela troca de fuso ainda se tira.
    expect(await mac.desmarcar(porta, id, "2026-03-19")).toMatchObject(aplicado);
    expect((await primeiro(porta))?.marcas).toEqual([]);
  });
});

describe("meta, pausa e arquivo no aparelho", () => {
  const SEGUNDA_QUARTA_SEXTA = 1 + 4 + 16;

  it("os dias escolhidos dão a meta, e só o número volta a vezes por semana", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = await mac.criar(porta, { week_days: SEGUNDA_QUARTA_SEXTA });
    expect(await detalhe(porta, id)).toMatchObject({
      weekly_target: 3,
      week_days: SEGUNDA_QUARTA_SEXTA,
    });

    await mac.mudar(porta, "editarHabito", id, {
      week_days: { seen: SEGUNDA_QUARTA_SEXTA, next: 10 },
    });
    expect((await primeiro(porta))?.metas).toEqual([
      { desde: "2026-03-16", vezes: 2, escolhidos: 10 },
    ]);

    await mac.mudar(porta, "editarHabito", id, { weekly_target: { seen: 2, next: 4 } });
    expect((await primeiro(porta))?.metas).toEqual([{ desde: "2026-03-16", vezes: 4 }]);
  });

  it("trocar só o nome não mexe na meta, mesmo semanas depois", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = await mac.criar(porta, { name: "Ler", week_days: SEGUNDA_QUARTA_SEXTA });
    mac.passar(14 * DIA);

    await mac.mudar(porta, "editarHabito", id, { name: { seen: "Ler", next: "Reler" } });

    expect((await primeiro(porta))?.metas).toEqual([
      { desde: "2026-03-16", vezes: 3, escolhidos: SEGUNDA_QUARTA_SEXTA },
    ]);
  });

  it("parar e voltar no mesmo dia não deixa período; em dias diferentes, fica o intervalo", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = await mac.criar(porta);

    await mac.pausar(porta, id);
    await mac.retomar(porta, id);
    expect((await primeiro(porta))?.paradas).toEqual([]);

    await mac.pausar(porta, id);
    mac.passar(2 * DIA);
    await mac.retomar(porta, id);
    expect((await primeiro(porta))?.paradas).toEqual([
      { motivo: "pausa", de: "2026-03-16", ate: "2026-03-18" },
    ]);

    // Pausar de novo no dia em que retomou mantém o hábito parado.
    await mac.pausar(porta, id);
    expect((await primeiro(porta))?.paradas).toEqual([
      { motivo: "pausa", de: "2026-03-16", ate: "2026-03-18" },
      { motivo: "pausa", de: "2026-03-18", ate: null },
    ]);
    expect(await detalhe(porta, id)).toMatchObject({ paused: true, archived: false });
  });

  it("nada se apaga sozinho: o arquivado volta com as marcas mais de um ano depois", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const id = await mac.criar(porta);
    await mac.marcar(porta, id, "2026-03-16");
    await mac.arquivar(porta, id);
    expect((await rotina(porta)).arquivados).toMatchObject([{ id }]);

    mac.passar(400 * DIA);
    await mac.criar(porta, { name: "Outro" });

    expect((await rotina(porta)).arquivados).toMatchObject([{ id }]);
    await mac.desarquivar(porta, id);
    expect((await primeiro(porta))?.marcas).toEqual(["2026-03-16"]);
  });
});

describe("personagem no aparelho", () => {
  const padrao = {
    id: CONTA,
    version: 1,
    haircut: "ondas",
    hair_color: "preto",
    glasses: "redondos",
    tone: "tom_1",
    shirt: "preta",
    visible: true,
  };

  it("sem escolha vale o padrão, e ler não grava nada", async () => {
    const mac = aparelho();
    const porta = mac.abrir();

    expect(await porta.consultar("personagemDeHabitos")).toEqual(padrao);
    expect(mac.disco.conteudo()).toEqual([]);
  });

  it("o mesmo campo entra em conflito, outro se junta, e ocultar não apaga a escolha", async () => {
    const mac = aparelho();
    const porta = mac.abrir();
    const mudar = (changes: Comando["changes"]) =>
      mac.enviar(porta, "mudarPersonagemDeHabitos", CONTA, 1, changes);
    await mudar({ haircut: { seen: "ondas", next: "cachos" } });

    expect(await mudar({ haircut: { seen: "ondas", next: "longo" } })).toMatchObject({
      result: "conflict",
      conflicts: [{ field: "haircut", current: "cachos" }],
    });
    expect(await mudar({ visible: { seen: true, next: false } })).toMatchObject(aplicado);
    expect(await porta.consultar("personagemDeHabitos")).toEqual({
      ...padrao,
      version: 3,
      haircut: "cachos",
      visible: false,
    });
  });

  it.each<[string, Comando["changes"]]>([
    ["código fora da lista", { tone: { seen: "tom_1", next: "tom_9" } }],
    ["campo desconhecido", { chapeu: { seen: null, next: "boina" } }],
  ])("recusa %s", async (_nome, changes) => {
    const mac = aparelho();
    const porta = mac.abrir();

    const recibo = await mac.enviar(porta, "mudarPersonagemDeHabitos", CONTA, 1, changes);

    expect(recibo).toMatchObject({ result: "rejected", code: "invalido" });
    expect(await porta.consultar("personagemDeHabitos")).toEqual(padrao);
  });

  it("só o da conta existe", async () => {
    const mac = aparelho();
    const porta = mac.abrir();

    const recibo = await mac.enviar(porta, "mudarPersonagemDeHabitos", mac.ids.novo(), 1, {
      visible: { seen: true, next: false },
    });

    expect(recibo).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  });
});
