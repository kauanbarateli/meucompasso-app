import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import {
  catalogoLocalDeEstudos,
  preferenciaInicialDeEstudos,
  sessoesNaCopia,
} from "@app/estudos/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { expect, it } from "vitest";
import { cenario, geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";
import { ligarEstudosAoMotor } from "../pacote/estudos-do-motor.ts";

it("guarda a criação sem rede e oferece o curso ao reabrir a leitura", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 551);
  const motor = criarMotor({
    armazem: armazemEmMemoria("conta-a"),
    relogio: mundo.relogio,
    ids,
    catalogo: catalogoLocalDeEstudos,
    transporte: {
      titular: "conta-a",
      async receber() {
        throw new Error("sem rede");
      },
      async enviar() {
        throw new Error("sem rede");
      },
    },
  });
  const base: PortaDeDados = {
    conta: "conta-a",
    async consultar() {
      throw new FalhaDeDados("sem_internet", "Sem internet.");
    },
    async enviar() {
      throw new FalhaDeDados("sem_internet", "Sem internet.");
    },
  };
  const dados = ligarEstudosAoMotor(
    base,
    { ...motor, retomar: async () => {}, temLeituraConferida: async () => true },
    () => true,
    () => true,
    () => () => {},
  );
  const id = ids.novo();
  const state = JSON.stringify({
    name: "Curso sintético",
    project_id: null,
    notebook_id: null,
    subjects: [],
  });
  await expect(
    dados.enviar({
      contract: "sync/v1",
      command: "aceitarCurso",
      entity_id: id,
      operation_id: ids.novo(),
      observed_version: null,
      after: null,
      created_at: mundo.relogio.agora(),
      changes: { state: { next: state }, notebook_name: { next: null } },
    }),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("cursos")).toMatchObject({ items: [{ id, state }] });
  expect((await motor.visao()).pendencias).toMatchObject([
    { command: "aceitarCurso", estado: "pendente" },
  ]);
  dados.encerrarEstudos();
});

function aparelho(semente: number, remota: { version: number; selected: string | null }) {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, semente);
  const rede = { fora: true };
  const semRede = () => {
    throw new FalhaDeDados("sem_internet", "Sem internet.");
  };
  const motor = criarMotor({
    armazem: armazemEmMemoria("conta-a"),
    relogio: mundo.relogio,
    ids,
    catalogo: catalogoLocalDeEstudos,
    registrosIniciais: [preferenciaInicialDeEstudos],
    transporte: {
      titular: "conta-a",
      async receber() {
        throw new Error("sem rede");
      },
      async enviar() {
        throw new Error("sem rede");
      },
    },
  });
  const base: PortaDeDados = {
    conta: "conta-a",
    async consultar() {
      if (rede.fora) semRede();
      return remota as never;
    },
    async enviar() {
      return semRede();
    },
  };
  const dados = ligarEstudosAoMotor(
    base,
    { ...motor, retomar: async () => {}, temLeituraConferida: async () => true },
    () => true,
    () => rede.fora,
    () => () => {},
  );
  return { mundo, ids, rede, motor, dados };
}

it("lembra sem rede o último curso escolhido, a partir da linha inicial da conta", async () => {
  const { mundo, ids, motor, dados } = aparelho(552, { version: 1, selected: null });
  expect(await dados.consultar("preferenciaDeEstudos")).toEqual({ version: 1, selected: null });
  const curso = ids.novo();
  await expect(
    dados.enviar({
      contract: "sync/v1",
      command: "selecionarCurso",
      entity_id: preferenciaInicialDeEstudos.entity_id,
      operation_id: ids.novo(),
      observed_version: 1,
      after: null,
      created_at: mundo.relogio.agora(),
      changes: { selected: { seen: null, next: curso } },
    }),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(await dados.consultar("preferenciaDeEstudos")).toEqual({ version: 1, selected: curso });
  expect((await motor.visao()).pendencias).toMatchObject([
    { command: "selecionarCurso", estado: "pendente" },
  ]);
  dados.encerrarEstudos();
});

it("não envia o curso antes do projeto que ainda está na fila", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 554);
  const projeto = ids.novo();
  const enviado = { direto: 0, adotado: 0 };
  const visao = {
    registros: [],
    pendencias: [{ entityId: projeto, command: "criarProjeto", estado: "pendente" }],
  };
  const motor = {
    async visao() {
      return visao;
    },
    async adotar() {
      enviado.adotado++;
    },
    async resolver() {},
    async registrar() {
      return { entityId: "", operationId: null };
    },
    async retomar() {},
    async temLeituraConferida() {
      return true;
    },
  };
  const base: PortaDeDados = {
    conta: "conta-a",
    async consultar() {
      return null;
    },
    async enviar() {
      enviado.direto++;
      throw new Error("não deve enviar");
    },
  };
  const dados = ligarEstudosAoMotor(
    base,
    motor as never,
    () => true,
    () => false,
    () => () => {},
  );
  const state = JSON.stringify({
    name: "Curso",
    project_id: projeto,
    notebook_id: null,
    subjects: [],
  });
  await expect(
    dados.enviar({
      contract: "sync/v1",
      command: "aceitarCurso",
      entity_id: ids.novo(),
      operation_id: ids.novo(),
      observed_version: null,
      after: null,
      created_at: mundo.relogio.agora(),
      changes: { state: { next: state }, notebook_name: { next: null } },
    }),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect(enviado).toEqual({ direto: 0, adotado: 1 });
  dados.encerrarEstudos();
});

it("guarda a sessão feita sem rede, na ordem, e a mostra desfeita", async () => {
  const { mundo, ids, motor, dados } = aparelho(552, { version: 1, selected: null });
  const id = ids.novo();
  const estado = {
    course_id: ids.novo(),
    subject_id: ids.novo(),
    lesson_id: null,
    plan_id: null,
    planned_id: null,
    day: "2026-12-22",
    status: "andando",
    accumulated_ms: 0,
    started_at: mundo.relogio.agora(),
    minutes: null as number | null,
    note: "",
    complete_lesson: false,
  };
  const passos = [
    ["iniciarSessaoEstudo", estado],
    [
      "encerrarSessaoEstudo",
      { ...estado, status: "concluida", started_at: null, minutes: 30, accumulated_ms: 1_800_000 },
    ],
    [
      "desfazerSessaoEstudo",
      { ...estado, status: "desfeita", started_at: null, minutes: 30, accumulated_ms: 1_800_000 },
    ],
  ] as const;

  for (const [command, proximo] of passos) {
    const [vista] = sessoesNaCopia(await motor.visao());
    await expect(
      dados.enviar({
        contract: "sync/v1",
        command,
        entity_id: id,
        operation_id: ids.novo(),
        observed_version: vista?.version ?? null,
        after: null,
        created_at: mundo.relogio.agora(),
        changes: {
          state: vista
            ? { seen: vista.state, next: JSON.stringify(proximo) }
            : { next: JSON.stringify(proximo) },
        },
      }),
    ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  }

  expect((await motor.visao()).pendencias.map(({ command }) => command)).toEqual(
    passos.map(([command]) => command),
  );
  const [final] = sessoesNaCopia(await motor.visao());
  expect(JSON.parse(final?.state ?? "{}")).toMatchObject({ status: "desfeita", minutes: 30 });
  dados.encerrarEstudos();
});
