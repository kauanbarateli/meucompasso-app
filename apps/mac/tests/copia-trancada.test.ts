import { fuso, instante } from "@app/base/tempo";
import { FalhaDeDados, type Operacao, type PortaDeDados } from "@app/cliente/dados";
import { armazemEmMemoria } from "@app/sync/memoria";
import type { Armazem } from "@app/sync/motor";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cenario,
  criarTarefa,
  geradorRepetivel,
  motorCom,
} from "../../../packages/sync/tests/apoio.ts";
import { ligarAgendaAoMotor } from "../pacote/agenda-do-motor.ts";
import { ligarCapturaAoMotor } from "../pacote/captura-do-motor.ts";
import { ligarContaAoMotor } from "../pacote/conta-do-motor.ts";
import { atenderComACopiaTrancada } from "../pacote/copia-trancada.ts";
import { ligarEstudosAoMotor } from "../pacote/estudos-do-motor.ts";
import { ligarHabitosAoMotor } from "../pacote/habitos-do-motor.ts";
import { ligarNotasAoMotor } from "../pacote/notas-do-motor.ts";
import { ligarPainelAoMotor } from "../pacote/painel-do-motor.ts";
import { ligarPlanosAoMotor } from "../pacote/planos-do-motor.ts";
import { ligarProjetosAoMotor } from "../pacote/projetos-do-motor.ts";
import { ligarTarefasAoMotor } from "../pacote/tarefas-do-motor.ts";

const sincronizacao = vi.hoisted(() => ({ criar: vi.fn() }));
vi.mock("../pacote/sincronizacao.ts", () => ({ criarSincronizacaoDoMac: sincronizacao.criar }));
vi.mock("../pacote/envio.ts", () => ({
  criarEnvioNaTela: () => ({ atualizar: async () => {}, encerrou: () => {}, encerrar: () => {} }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

const CONTA = "01990000-0000-7000-8000-000000000053";
const AGORA = instante("2026-03-16T14:00:00.000Z");

const recibo = (operacao: Operacao) => ({
  operation_id: operacao.operation_id,
  entity_id: operacao.entity_id,
  result: "applied" as const,
  code: null,
  message: null,
  version: 1,
});

const operacaoDe = (command: string, changes: Operacao["changes"]): Operacao => ({
  contract: "sync/v1",
  command,
  entity_id: "01990000-0000-7000-8000-000000000054",
  operation_id: "01990000-0000-7000-8000-000000000055",
  observed_version: null,
  after: null,
  created_at: AGORA,
  changes,
});

/**
 * Os motores ligados na mesma ordem da casca, sobre um armazém que não abre: é o que acontece
 * depois de uma atualização, até a pessoa liberar a chave.
 */
function mac({ codigo = "copia_trancada", semRede = false } = {}) {
  vi.stubGlobal("window", {
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    addEventListener() {},
    removeEventListener() {},
  });
  const negar = () => Promise.reject(new FalhaDeDados(codigo, "A cópia está trancada."));
  const motor = {
    visao: negar,
    adotar: negar,
    registrar: negar,
    resolver: negar,
    desfazer: negar,
    sincronizar: negar,
    lerMetadado: negar,
    gravarMetadado: negar,
    ultimaLeitura: negar,
    temLeituraConferida: negar,
    retomar: async () => {},
    fuso: () => fuso("America/Fortaleza"),
    segundoPlano: () => {},
    encerrar: () => {},
  };
  sincronizacao.criar.mockReturnValue(motor);

  const consultas: string[] = [];
  const enviados: Operacao[] = [];
  const servico: PortaDeDados = {
    conta: CONTA,
    async consultar(nome) {
      consultas.push(nome);
      if (semRede) throw new FalhaDeDados("sem_internet", "Sem internet.");
      return { de: "serviço", nome, tarefas: [] };
    },
    async enviar(operacao) {
      if (semRede) throw new FalhaDeDados("sem_internet", "Sem internet.");
      enviados.push(operacao);
      return recibo(operacao);
    },
  };

  const aceita = () => true;
  const sem = () => semRede;
  const observar = () => () => {};
  const relogio = { agora: () => AGORA };
  const ids = geradorRepetivel(relogio, 53);
  const fonte = motor as never;
  const ligacao = ligarTarefasAoMotor(
    {} as never,
    servico as never,
    { ids, relogio },
    aceita,
    sem,
    () => null,
  );
  const captura = ligarCapturaAoMotor(ligacao.dados, fonte, aceita, sem);
  const notas = ligarNotasAoMotor(captura, fonte, aceita, sem);
  const projetos = ligarProjetosAoMotor(notas, fonte, relogio, aceita, sem, async () => []);
  const habitos = ligarHabitosAoMotor(
    { dados: projetos, motor: fonte, observar, observarRecibos: observar },
    relogio,
    aceita,
    sem,
  );
  const agenda = ligarAgendaAoMotor(habitos.dados, fonte, relogio, aceita, sem, observar);
  const conta = ligarContaAoMotor(agenda.dados, fonte, aceita, sem, observar);
  const painel = ligarPainelAoMotor(conta, fonte, aceita, sem, observar);
  const estudos = ligarEstudosAoMotor(painel, fonte, aceita, sem, observar);
  const composta = ligarPlanosAoMotor(estudos, fonte, aceita, sem);
  const impedidos: string[] = [];
  const semConfirmacao: boolean[] = [];
  const dados = atenderComACopiaTrancada(
    composta,
    servico,
    () => motor.visao(),
    (motivo, semResposta) => {
      impedidos.push(motivo);
      semConfirmacao.push(semResposta);
    },
  );
  return { dados, composta, consultas, enviados, impedidos, semConfirmacao };
}

/** Uma leitura de cada motor; o Ajustes usa as cinco primeiras. */
const LEITURAS = [
  "perfilDaConta",
  "preferenciaDoMenu",
  "perfisDoPainel",
  "capaDoPainel",
  "personagemDeHabitos",
  "onboarding",
  "planos",
  "sessoesDeEstudo",
  "listaDeTarefas",
  "tarefasDeHoje",
  "listaDeHabitos",
  "rotinaDeHabitos",
  "projetos",
  "materiaisRecentes",
  "notas",
  "agendaDoPainel",
] as const;

describe.each(["copia_trancada", "copia_trancada_com_fila"])("leituras (%s)", (codigo) => {
  it.each(LEITURAS)("com internet, %s mostra o que o serviço respondeu", async (nome) => {
    const { dados } = mac({ codigo });
    await expect(dados.consultar(nome)).resolves.toMatchObject({ de: "serviço", nome });
  });
});

it("sem internet, a leitura que depende da cópia diz que ela está trancada", async () => {
  const { dados } = mac({ semRede: true });
  await expect(dados.consultar("perfilDaConta")).rejects.toMatchObject({
    codigo: "copia_trancada",
  });
});

it("sem a camada, a resposta do serviço se perde ao abrir a cópia", async () => {
  const { composta } = mac();
  await expect(composta.consultar("perfilDaConta")).rejects.toMatchObject({
    codigo: "copia_trancada",
  });
});

/** Um comando de cada caminho: fila própria, envio guardado e direto. */
const PEDIDOS = [
  ["criarCaptura", { text: { seen: null, next: "Texto que a pessoa escreveu" } }],
  ["mudarPainel", { state: { seen: null, next: "{}" } }],
  ["criarTarefa", { title: { seen: null, next: "Texto que a pessoa escreveu" } }],
  ["salvarOnboarding", { finished: { seen: false, next: true } }],
  ["criarProjeto", { name: { seen: null, next: "Texto que a pessoa escreveu" } }],
] as const;

it.each(PEDIDOS)("com algo por enviar, %s não passa na frente e diz o motivo", async (c, ch) => {
  const { dados, enviados, impedidos, semConfirmacao } = mac({
    codigo: "copia_trancada_com_fila",
  });
  await expect(dados.enviar(operacaoDe(c, ch))).rejects.toMatchObject({
    codigo: "copia_trancada_com_fila",
    message: expect.stringContaining("Não foi salvo"),
  });
  expect(enviados).toEqual([]);
  expect(impedidos).toEqual([expect.stringContaining("Seu texto continua aqui.")]);
  expect(semConfirmacao).toEqual([false]);
});

it.each(PEDIDOS)("sem nada na fila, %s vai direto ao serviço", async (c, ch) => {
  const { dados, enviados, impedidos } = mac();
  const operacao = operacaoDe(c, ch);
  await expect(dados.enviar(operacao)).resolves.toMatchObject({ result: "applied" });
  expect(enviados).toEqual([operacao]);
  expect(impedidos).toEqual([]);
});

it("sem nada na fila e sem resposta, não afirma que não salvou", async () => {
  const { dados, impedidos, semConfirmacao } = mac({ semRede: true });
  // O pedido pode ter chegado: só a resposta se perdeu.
  const erro = await dados.enviar(operacaoDe(...PEDIDOS[0])).catch((e: FalhaDeDados) => e);
  expect(erro).toMatchObject({ codigo: "copia_trancada_sem_confirmacao" });
  expect((erro as FalhaDeDados).message).toContain("Não deu para confirmar");
  expect((erro as FalhaDeDados).message).toContain("Seu texto continua aqui.");
  expect((erro as FalhaDeDados).message).not.toContain("Não foi salvo");
  expect(impedidos).toEqual([(erro as FalhaDeDados).message]);
  expect(semConfirmacao).toEqual([true]);
});

it("falha que não é da tranca continua aparecendo", async () => {
  const { dados, consultas } = mac({ codigo: "falha_local" });
  await expect(dados.consultar("perfilDaConta")).rejects.toMatchObject({ codigo: "falha_local" });
  // A resposta que o motor pediu não é pedida de novo, por fora dele.
  expect(consultas.filter((nome) => nome === "perfilDaConta")).toHaveLength(1);
});

it("a alteração antiga continua na fila e sai uma vez só, depois de abrir", async () => {
  const mundo = cenario();
  const base = armazemEmMemoria("conta-a");
  let trancado = false;
  const negar = () =>
    Promise.reject(new FalhaDeDados("copia_trancada_com_fila", "A cópia está trancada."));
  const armazem: Armazem = {
    ...base,
    transacao: (acao) => (trancado ? negar() : base.transacao(acao)),
  };
  let idas = 0;
  const motor = motorCom(
    mundo,
    (direto) => ({
      enviar(pedido) {
        idas++;
        return direto.enviar(pedido);
      },
    }),
    { armazem },
  );
  await motor.sincronizar();
  await criarTarefa({ motor } as never, "Alteração antiga");

  trancado = true;
  const enviados: Operacao[] = [];
  const servico: PortaDeDados = {
    conta: "conta-a",
    consultar: async () => null,
    async enviar(operacao) {
      enviados.push(operacao);
      return recibo(operacao);
    },
  };
  const dados = atenderComACopiaTrancada(servico, servico, () => motor.visao());
  await expect(dados.enviar(operacaoDe(...PEDIDOS[2]))).rejects.toMatchObject({
    codigo: "copia_trancada_com_fila",
  });
  await motor.sincronizar().catch(() => {});
  expect([enviados.length, idas]).toEqual([0, 0]);

  trancado = false;
  expect((await motor.visao()).pendencias).toHaveLength(1);
  await motor.sincronizar();
  await motor.sincronizar();
  expect(idas).toBe(1);
  const { registros, pendencias } = await motor.visao();
  expect(registros.map((registro) => registro.fields.title)).toEqual(["Alteração antiga"]);
  expect(pendencias).toEqual([]);
});
