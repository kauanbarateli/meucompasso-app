import { diaCivil, fuso, instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  type Aviso,
  adiar,
  atrasado,
  central,
  type Escolha,
  horarioDaMarca,
  type Item,
  marcaDoAviso,
  marcaDoCompromisso,
  planejar,
  planejarCompromissos,
  podeTocar,
  previaDoFuso,
} from "../dominio.ts";

const SAO_PAULO = fuso("America/Sao_Paulo");
const MANAUS = fuso("America/Manaus");
const em = instante;

/** Tarefa para 19/03 às 17h em São Paulo: 20h em UTC. */
const tarefa = (mudancas: Partial<Item> = {}): Item => ({
  prazo: diaCivil("2026-03-19"),
  hora: "17:00",
  ativo: true,
  mudadoEm: em("2026-03-19T10:00:00Z"),
  ...mudancas,
});
const naHora: Escolha = {
  antecedencia: "na_hora",
  hora: null,
  definidaEm: em("2026-03-19T10:00:00Z"),
};
const MANHA = em("2026-03-19T12:00:00Z");

const aviso = (mudancas: Partial<Aviso> = {}): Aviso => ({
  marca: "2026-03-19T17:00|na_hora",
  horario: em("2026-03-19T20:00:00Z"),
  adiadoAte: null,
  tocadoEm: null,
  vistoEm: null,
  cancelado: false,
  ...mudancas,
});

const plano = (dados: Partial<Parameters<typeof planejar>[0]> = {}) =>
  planejar({
    item: tarefa(),
    escolha: naHora,
    preferencia: { desligado: false, mudadoEm: null },
    avisos: [],
    fuso: SAO_PAULO,
    agora: MANHA,
    ...dados,
  });

const NADA = { criar: null, marcar: [], cancelar: [] };

describe("o horário", () => {
  it.each([
    ["na_hora", "2026-03-19T20:00:00.000Z"],
    ["10_minutos", "2026-03-19T19:50:00.000Z"],
    ["1_hora", "2026-03-19T19:00:00.000Z"],
    ["1_dia", "2026-03-18T20:00:00.000Z"],
  ] as const)("%s antes do prazo", (antecedencia, esperado) => {
    const marca = marcaDoAviso(tarefa(), { ...naHora, antecedencia }) ?? "";
    expect(horarioDaMarca(marca, SAO_PAULO)).toBe(esperado);
  });

  it("sem hora no item, vale a escolhida, e 9h para quem não escolheu", () => {
    const semHora = tarefa({ hora: null });
    expect(marcaDoAviso(semHora, naHora)).toBe("2026-03-19T09:00|na_hora");
    expect(marcaDoAviso(semHora, { ...naHora, hora: "14:30" })).toBe("2026-03-19T14:30|na_hora");
  });

  it("sem prazo, não há marca", () => {
    expect(marcaDoAviso(tarefa({ prazo: null }), naHora)).toBeNull();
  });

  it("9h que não existe avança o tamanho do salto", () => {
    // Samoa pulou o dia 30/12/2011 inteiro: as 9h dele caem nas 9h do dia 31.
    expect(horarioDaMarca("2011-12-30T09:00|na_hora", fuso("Pacific/Apia"))).toBe(
      "2011-12-30T19:00:00.000Z",
    );
  });

  it("9h que existe duas vezes toca na primeira", () => {
    // Kwajalein voltou 23 horas em 1969: o dia 30/09 aconteceu duas vezes.
    expect(horarioDaMarca("1969-09-30T09:00|na_hora", fuso("Pacific/Kwajalein"))).toBe(
      "1969-09-29T22:00:00.000Z",
    );
  });

  it("no horário de verão, a hora pulada avança e a repetida usa a primeira", () => {
    const NOVA_YORK = fuso("America/New_York");
    expect(horarioDaMarca("2026-03-08T02:30|na_hora", NOVA_YORK)).toBe("2026-03-08T07:30:00.000Z");
    expect(horarioDaMarca("2026-11-01T01:30|na_hora", NOVA_YORK)).toBe("2026-11-01T05:30:00.000Z");
  });
});

describe("o plano depois de uma mudança", () => {
  it("cria o aviso pedido", () => {
    expect(plano().criar).toEqual({
      marca: "2026-03-19T17:00|na_hora",
      horario: "2026-03-19T20:00:00.000Z",
    });
  });

  it("repetir com o aviso já gravado não muda nada", () => {
    expect(plano({ avisos: [aviso()] })).toEqual(NADA);
  });

  it("concluir, pausar, cancelar ou excluir antes da hora cancela", () => {
    expect(plano({ item: tarefa({ ativo: false }), avisos: [aviso()] }).cancelar).toEqual([
      aviso().marca,
    ]);
    expect(plano({ item: null, avisos: [aviso()] }).cancelar).toEqual([aviso().marca]);
  });

  it("desligar o tipo cancela o próximo e deixa o histórico", () => {
    const antigo = aviso({
      marca: "2026-03-18T17:00|na_hora",
      horario: em("2026-03-18T20:00:00Z"),
      tocadoEm: em("2026-03-18T20:00:00Z"),
    });
    const preferencia = { desligado: true, mudadoEm: MANHA };
    expect(plano({ preferencia, avisos: [antigo, aviso()] })).toEqual({
      ...NADA,
      cancelar: [aviso().marca],
    });
  });

  it("mudar o prazo troca a ocorrência pela nova", () => {
    const amanha = tarefa({ prazo: diaCivil("2026-03-20"), hora: "10:00" });
    expect(plano({ item: amanha, avisos: [aviso()] })).toEqual({
      criar: { marca: "2026-03-20T10:00|na_hora", horario: "2026-03-20T13:00:00.000Z" },
      marcar: [],
      cancelar: [aviso().marca],
    });
  });

  it("reabrir devolve o cancelado que ainda não venceu", () => {
    expect(plano({ avisos: [aviso({ cancelado: true })] }).marcar).toEqual([
      { marca: aviso().marca, horario: aviso().horario },
    ]);
    const depois = em("2026-03-19T21:00:00Z");
    expect(plano({ avisos: [aviso({ cancelado: true })], agora: depois })).toEqual(NADA);
  });

  it("trocar o fuso move o que ainda não tocou, sem criar outro", () => {
    expect(plano({ fuso: MANAUS, avisos: [aviso()] })).toEqual({
      ...NADA,
      marcar: [{ marca: aviso().marca, horario: "2026-03-19T21:00:00.000Z" }],
    });
  });

  it("trocar o fuso não repete o que já tocou", () => {
    const tocado = aviso({ tocadoEm: em("2026-03-19T20:00:00Z") });
    const depois = em("2026-03-19T20:30:00Z");
    expect(plano({ fuso: MANAUS, avisos: [tocado], agora: depois })).toEqual(NADA);
    const visto = aviso({ vistoEm: em("2026-03-19T20:01:00Z") });
    expect(plano({ fuso: MANAUS, avisos: [visto], agora: depois })).toEqual(NADA);
  });

  it("trocar o fuso não perde o que caiu no intervalo: toca já, como atrasado", () => {
    // Em Noronha, uma hora à frente, as 17h da tarefa foram às 19h UTC.
    const agora = em("2026-03-19T19:30:00Z");
    const { marcar } = plano({ fuso: fuso("America/Noronha"), avisos: [aviso()], agora });
    expect(marcar).toEqual([{ marca: aviso().marca, horario: "2026-03-19T19:00:00.000Z" }]);
    const movido = aviso({ horario: marcar[0]?.horario ?? aviso().horario });
    expect(podeTocar(movido, agora)).toBe(true);
    expect(atrasado(movido, agora)).toBe(true);
  });

  it("na hora de tocar, vale o fuso de agora e não o do agendamento", () => {
    // A fila chegou às 20h, mas a conta já está em Manaus, onde as 17h são às 21h.
    const agora = em("2026-03-19T20:00:00Z");
    expect(plano({ fuso: MANAUS, avisos: [aviso()], agora }).marcar).toEqual([
      { marca: aviso().marca, horario: "2026-03-19T21:00:00.000Z" },
    ]);
  });

  it("com a fila atrasada, concluir antes da hora ainda cancela, e depois dela não", () => {
    const agora = em("2026-03-19T23:00:00Z");
    const antes = tarefa({ ativo: false, mudadoEm: em("2026-03-19T19:59:00Z") });
    expect(plano({ item: antes, avisos: [aviso()], agora }).cancelar).toEqual([aviso().marca]);
    const depois = tarefa({ ativo: false, mudadoEm: em("2026-03-19T20:30:00Z") });
    expect(plano({ item: depois, avisos: [aviso()], agora })).toEqual(NADA);
    expect(podeTocar(aviso(), agora)).toBe(true);
  });

  it("religar o tipo depois da hora não cria aviso do que passou", () => {
    const preferencia = { desligado: false, mudadoEm: em("2026-03-19T21:00:00Z") };
    expect(plano({ preferencia, agora: preferencia.mudadoEm })).toEqual(NADA);
  });

  it("sem aviso, o que estava marcado sai", () => {
    const tirado = { ...naHora, antecedencia: null, definidaEm: MANHA };
    expect(plano({ escolha: tirado, avisos: [aviso()] }).cancelar).toEqual([aviso().marca]);
  });

  it("não avisa do que já tinha passado quando a pessoa pediu", () => {
    const tarde = { ...naHora, definidaEm: em("2026-03-19T21:00:00Z") };
    expect(plano({ escolha: tarde, agora: tarde.definidaEm })).toEqual(NADA);
  });

  it("pedido antes da hora e tratado depois dela ainda nasce", () => {
    expect(plano({ agora: em("2026-03-19T23:00:00Z") }).criar).not.toBeNull();
  });

  it("o adiado fica onde a pessoa pôs, e concluir o cancela", () => {
    const adiado = aviso({ adiadoAte: em("2026-03-19T23:00:00Z") });
    const agora = em("2026-03-19T21:00:00Z");
    expect(plano({ fuso: MANAUS, avisos: [adiado], agora })).toEqual(NADA);
    expect(plano({ item: tarefa({ ativo: false }), avisos: [adiado], agora }).cancelar).toEqual([
      adiado.marca,
    ]);
  });
});

describe("adiar, atraso e central", () => {
  const AGORA = em("2026-03-19T20:05:00Z");

  it("adia a partir de agora, e até as 9h de amanhã no fuso da conta", () => {
    expect(adiar("10_minutos", AGORA, SAO_PAULO)).toBe("2026-03-19T20:15:00.000Z");
    expect(adiar("1_hora", AGORA, SAO_PAULO)).toBe("2026-03-19T21:05:00.000Z");
    expect(adiar("amanha_9h", AGORA, SAO_PAULO)).toBe("2026-03-20T12:00:00.000Z");
  });

  it("atrasado é o que tocou mais de cinco minutos depois", () => {
    expect(atrasado(aviso({ tocadoEm: em("2026-03-19T20:04:00Z") }), AGORA)).toBe(false);
    expect(atrasado(aviso({ tocadoEm: em("2026-03-19T22:00:00Z") }), AGORA)).toBe(true);
    expect(atrasado(aviso(), em("2026-03-19T19:00:00Z"))).toBe(false);
  });

  it("separa próximos de histórico, esquece o cancelado e conta os não vistos", () => {
    const proximo = aviso({ marca: "p", horario: em("2026-03-20T13:00:00Z") });
    const naoVisto = aviso({ marca: "n" });
    const visto = aviso({ marca: "v", horario: em("2026-03-18T20:00:00Z"), vistoEm: AGORA });
    const velho = aviso({ marca: "a", horario: em("2025-11-01T20:00:00Z") });
    const cancelado = aviso({ marca: "c", cancelado: true });

    const tela = central([proximo, visto, velho, cancelado, naoVisto], AGORA);

    expect(tela.proximos.map((um) => um.marca)).toEqual(["p"]);
    expect(tela.historico.map((um) => um.marca)).toEqual(["n", "v"]);
    expect(tela.naoVistos).toBe(1);
  });

  it("a prévia do fuso mostra o antes e o depois do que ainda vai tocar", () => {
    const [linha] = previaDoFuso([aviso()], MANAUS, MANHA);
    expect(linha).toMatchObject({
      antes: "2026-03-19T20:00:00.000Z",
      depois: "2026-03-19T21:00:00.000Z",
    });
  });
});

describe("o aviso de compromisso", () => {
  const AS_10 = em("2026-03-19T13:00:00.000Z");
  const AS_9H50 = em("2026-03-19T12:50:00.000Z");
  const marcado = (mudancas: Partial<Aviso> = {}) => ({
    ...aviso({ marca: marcaDoCompromisso(AS_10), horario: AS_9H50, ...mudancas }),
    item: "um",
  });
  const planoDe = (dados: Partial<Parameters<typeof planejarCompromissos>[0]> = {}) =>
    planejarCompromissos({
      compromissos: [{ item: "um", inicio: AS_10, antecedencia: "10_minutos" }],
      avisos: [],
      preferencia: { desligado: false, mudadoEm: null },
      agora: MANHA,
      ...dados,
    });
  const VAZIO = { criar: [], marcar: [], cancelar: [] };

  it("marca pela antecedência, com a marca presa ao começo", () => {
    expect(planoDe()).toEqual({
      ...VAZIO,
      criar: [{ item: "um", marca: marcaDoCompromisso(AS_10), horario: AS_9H50 }],
    });
  });

  it("outra antecedência muda só o horário do que não tocou", () => {
    const compromissos = [{ item: "um", inicio: AS_10, antecedencia: "30_minutos" as const }];
    expect(planoDe({ compromissos, avisos: [marcado()] }).marcar).toEqual([
      { item: "um", marca: marcaDoCompromisso(AS_10), horario: "2026-03-19T12:30:00.000Z" },
    ]);
    expect(planoDe({ compromissos, avisos: [marcado({ tocadoEm: AS_9H50 })] })).toEqual(VAZIO);
  });

  it("cancela o que sumiu, o que foi movido e o que começou sem ter tocado", () => {
    const fora = [{ item: "um", marca: marcaDoCompromisso(AS_10) }];
    expect(planoDe({ compromissos: [], avisos: [marcado()] }).cancelar).toEqual(fora);
    expect(planoDe({ avisos: [marcado()], agora: AS_10 }).cancelar).toEqual(fora);
    const movido = [
      { item: "um", inicio: em("2026-03-19T14:00:00.000Z"), antecedencia: "10_minutos" as const },
    ];
    expect(planoDe({ compromissos: movido, avisos: [marcado()] })).toMatchObject({
      cancelar: fora,
      criar: [{ horario: "2026-03-19T13:50:00.000Z" }],
    });
  });

  it("conserva o adiado de um compromisso que já começou", () => {
    const adiado = marcado({ adiadoAte: em("2026-03-19T13:05:00.000Z") });
    expect(planoDe({ compromissos: [], avisos: [adiado], agora: AS_10 })).toEqual(VAZIO);
  });

  it("não marca sem antecedência nem com o tipo desligado", () => {
    const semAviso = [{ item: "um", inicio: AS_10, antecedencia: null }];
    expect(planoDe({ compromissos: semAviso })).toEqual(VAZIO);
    expect(planoDe({ preferencia: { desligado: true, mudadoEm: null } })).toEqual(VAZIO);
  });
});
