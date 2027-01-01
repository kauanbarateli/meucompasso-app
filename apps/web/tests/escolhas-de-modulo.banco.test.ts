/**
 * MC04-03: ocultar atalho e desativar módulo (ADR 0095). Os critérios e os dois exemplos do
 * ticket, com um módulo de prova que declara uma conexão com um serviço simulado. O que o Mac faz
 * com a recusa (guardar como pendente) está em packages/sync/tests/recusa.test.ts.
 */
import {
  agendar,
  definirServidor,
  type ModuloNoServidor,
  SEM_PENDENCIAS,
} from "@app/servidor/modulo";
import { criarEscolhasDeModulos, type EscolhaDeModulo } from "@app/servidor/modulos-da-pessoa";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS, NOMES_DOS_ALVOS } from "../servidor/montagem.ts";

/** O que saiu para o serviço de fora. */
const enviados: string[] = [];
const retomadas: string[] = [];
const simulado = definirServidor({
  id: "simulado",
  desativacao: {
    desativavel: true,
    para: {
      conexoes: ["Serviço simulado"],
      avisos: [],
      trabalhos: ["Envio ao serviço simulado"],
    },
    pausar: SEM_PENDENCIAS,
    retomar: async ({ titular }) => {
      retomadas.push(titular);
    },
  },
  rotulosDeCapacidade: {},
  comandos: {},
  consultas: {},
  inventario: [],
  trabalho: {
    async preparar(alvo) {
      enviados.push(alvo.id);
    },
    async gravar() {},
  },
  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
});

const nomes = { ...NOMES_DOS_ALVOS, simulado: "Simulado" };
const registro: ModuloNoServidor[] = [
  ...MODULOS.filter((modulo) => modulo.id !== "modulos"),
  simulado,
];
registro.push(criarEscolhasDeModulos({ modulos: () => registro, nomes }));

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: registro, conta: CONTA });
});
afterAll(() => ambiente?.fechar());
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  enviados.length = 0;
  retomadas.length = 0;
});

async function areas(pessoa: Pessoa) {
  const resposta = await pessoa.consulta("escolhasDeModulos");
  expect(resposta.status).toBe(200);
  return resposta.corpo.data.modulos as EscolhaDeModulo[];
}
const area = async (pessoa: Pessoa, modulo: string) =>
  (await areas(pessoa)).find((candidata) => candidata.modulo === modulo);

/** Cria ou muda a escolha, como a tela faz. */
async function escolher(
  pessoa: Pessoa,
  modulo: string,
  campo: "hidden" | "disabled",
  valor: boolean,
) {
  const atual = await area(pessoa, modulo);
  const resposta = atual?.id
    ? await pessoa.comando("mudarEscolhaDeModulo", {
        entity_id: atual.id,
        observed_version: atual.version,
        changes: { [campo]: { seen: !valor, next: valor } },
      })
    : await pessoa.comando("criarEscolhaDeModulo", {
        changes: {
          module: { next: modulo },
          hidden: { next: campo === "hidden" && valor },
          disabled: { next: campo === "disabled" && valor },
        },
      });
  return resposta.corpo;
}

const habito = (nome: string) => ({
  changes: { name: { next: nome }, icon: { next: "target" }, weekly_target: { next: 3 } },
});
const marca = (entity_id: string) => ({
  entity_id,
  observed_version: 1,
  changes: { day_2026_03_16: { seen: false, next: true } },
});

async function trabalhoSimulado(pessoa: Pessoa) {
  const alvo = ambiente.novoId();
  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    agendar(
      { banco, titular: pessoa.titular, fuso: "UTC" as never, agora: ambiente.relogio.agora() },
      { id: ambiente.novoId(), modulo: "simulado", tipo: "envio", entidade: alvo },
    ),
  );
  return alvo;
}
const situacaoDoTrabalho = async (alvo: string) =>
  (
    await ambiente.comoAdmin<{ status: string; error_code: string | null }>(
      "SELECT status, error_code FROM public.jobs WHERE entity_id = $1",
      [alvo],
    )
  )[0];

describe("ocultar é só do menu", () => {
  it("o endereço, os comandos, as consultas e os avisos da área continuam", async () => {
    expect((await escolher(a, "financas", "hidden", true)).receipt.result).toBe("applied");
    expect(await area(a, "financas")).toMatchObject({ oculto: true, desativado: false });

    const conta = await a.comando("criarContaAPagar", {
      changes: {
        name: { next: "Luz sintética" },
        amount_cents: { next: 14800 },
        due_on: { next: "2026-03-18" },
        alert_time: { next: "09:00" },
      },
    });
    expect(conta.corpo.receipt.result).toBe("applied");
    expect((await a.consulta("contasDoMes")).status).toBe(200);
    await criarExecutor(ambiente.fontes).executar();
    expect(
      await ambiente.comoAdmin(
        "SELECT 1 FROM public.notices WHERE owner_id = $1 AND NOT canceled",
        [a.titular],
      ),
    ).not.toHaveLength(0);
  });
});

describe("desativar para a área", () => {
  it("recusa os comandos, sem recibo, e continua deixando ler", async () => {
    const criado = a.envelope("criarHabito", habito("Caminhar"));
    expect((await a.enviar(criado)).corpo.receipt.result).toBe("applied");
    await escolher(a, "habitos", "disabled", true);

    const recusado = await a.comando("criarHabito", habito("Ler"));

    expect([recusado.status, recusado.corpo.error?.code]).toEqual([409, "modulo_desativado"]);
    expect((await a.consulta("listaDeHabitos")).status).toBe(200);
  });

  it("guarda a marca que chega do Mac depois e a aceita quando a área volta", async () => {
    const criado = a.envelope("criarHabito", habito("Caminhar"));
    await a.enviar(criado);
    const pendente = a.envelope("marcarDia", marca(criado.entity_id as string));
    await escolher(a, "habitos", "disabled", true);

    const antes = await a.enviar(pendente);
    expect([antes.status, antes.corpo.error?.code]).toEqual([409, "modulo_desativado"]);
    expect(antes.corpo.receipt).toBeUndefined();

    await escolher(a, "habitos", "disabled", false);
    expect((await a.enviar(pendente)).corpo.receipt.result).toBe("applied");
  });

  it("mostra o que para, cancela o que estava na fila e nada mais sai para o serviço", async () => {
    expect(await area(a, "simulado")).toMatchObject({
      desativavel: true,
      para: { conexoes: ["Serviço simulado"], trabalhos: ["Envio ao serviço simulado"] },
    });
    const naFila = await trabalhoSimulado(a);
    const deOutra = await trabalhoSimulado(b);

    await escolher(a, "simulado", "disabled", true);
    expect(await situacaoDoTrabalho(naFila)).toEqual({
      status: "canceled",
      error_code: "modulo_desativado",
    });
    // Um que entre depois confere a escolha antes do efeito.
    const depois = await trabalhoSimulado(a);
    await criarExecutor(ambiente.fontes).executar();

    expect(enviados).toEqual([deOutra]);
    expect(await situacaoDoTrabalho(depois)).toMatchObject({ status: "canceled" });
  });

  it("reativar chama a retomada e devolve os dados como estavam", async () => {
    const criado = a.envelope("criarHabito", habito("Caminhar"));
    await a.enviar(criado);
    await a.comando("marcarDia", marca(criado.entity_id as string));
    const antes = (await a.consulta("listaDeHabitos")).corpo.data;

    await escolher(a, "habitos", "disabled", true);
    await escolher(a, "habitos", "disabled", false);
    await escolher(a, "simulado", "disabled", true);
    await escolher(a, "simulado", "disabled", false);

    expect((await a.consulta("listaDeHabitos")).corpo.data).toEqual(antes);
    expect(retomadas).toEqual([a.titular]);
  });

  it("os avisos cancelados voltam para a fila quando a área volta", async () => {
    await a.comando("criarContaAPagar", {
      changes: {
        name: { next: "Água sintética" },
        amount_cents: { next: 9800 },
        due_on: { next: "2026-03-18" },
        alert_time: { next: "09:00" },
      },
    });
    const executor = criarExecutor(ambiente.fontes);
    await executor.executar();
    const marcados = () =>
      ambiente.comoAdmin(
        "SELECT 1 FROM public.jobs WHERE owner_id = $1 AND kind = 'avisos' AND status = 'pending' AND run_at > $2",
        [a.titular, ambiente.relogio.agora()],
      );
    expect(await marcados()).not.toHaveLength(0);

    const previstos = async () => (await a.consulta("centralDeAvisos")).corpo.data.proximos;
    await escolher(a, "avisos", "disabled", true);
    expect(await marcados()).toHaveLength(0);
    expect(await previstos()).toEqual([]);
    await escolher(a, "avisos", "disabled", false);

    expect(await marcados()).not.toHaveLength(0);
    expect(await previstos()).not.toEqual([]);
  });
});

describe("o que não se desativa, e de quem é a escolha", () => {
  it.each(["tarefas", "conta", "painel"])("%s não se desativa, e a tela diz por quê", async (m) => {
    const antes = await area(a, m);
    expect(antes).toMatchObject({ desativavel: false, desativado: false });
    expect(antes?.motivo).toBeTruthy();
    if (m === "painel") return;

    const corpo = await escolher(a, m, "disabled", true);

    expect(corpo.receipt).toMatchObject({ result: "rejected", code: "nao_desativavel" });
    expect((await area(a, m))?.desativado).toBe(false);
  });

  it("A desativa e B não muda, nem enxerga nem altera a escolha de A", async () => {
    await escolher(a, "habitos", "disabled", true);
    const deA = await area(a, "habitos");

    expect((await b.comando("criarHabito", habito("Ler"))).corpo.receipt.result).toBe("applied");
    expect(await area(b, "habitos")).toMatchObject({ id: null, desativado: false });
    const alheia = await b.comando("mudarEscolhaDeModulo", {
      entity_id: deA?.id,
      observed_version: deA?.version,
      changes: { disabled: { seen: true, next: false } },
    });
    expect(alheia.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
    expect((await area(a, "habitos"))?.desativado).toBe(true);
  });

  it("todo módulo do registro declara o que acontece ao desativar", () => {
    const semDeclaracao = MODULOS.filter((modulo) => !modulo.desativacao).map(({ id }) => id);
    const ficam = MODULOS.filter((modulo) => !modulo.desativacao?.desativavel).map(({ id }) => id);

    expect(semDeclaracao).toEqual([]);
    // A busca é parte do aplicativo; `operacoes` segue conferindo o que a pessoa confirmou.
    expect(ficam.sort()).toEqual([
      "busca",
      "conta",
      "exportacao",
      "modulos",
      "operacoes",
      "painel",
      "tarefas",
    ]);
  });
});

describe("o que continua de pé e o que se cala com outra área desativada", () => {
  const novos = (campos: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
  async function aplicar(comando: string, dados: Record<string, unknown>) {
    const resposta = await a.comando(comando, dados);
    expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
  }

  it("a tarefa ligada a um projeto continua funcionando com Projetos desativado", async () => {
    const projeto = ambiente.novoId();
    const tarefa = ambiente.novoId();
    await aplicar("criarProjeto", { entity_id: projeto, changes: novos({ name: "Aurora" }) });
    await aplicar("criarTarefa", {
      entity_id: tarefa,
      changes: novos({ title: "Etapa", description: "", due_on: null }),
    });
    const vinculo = async () => (await a.consulta("projetoDaTarefa", { id: tarefa })).corpo.data;
    await aplicar("vincularTarefa", {
      entity_id: tarefa,
      observed_version: (await vinculo()).version,
      changes: { project: { seen: null, next: projeto } },
    });
    await escolher(a, "projetos", "disabled", true);

    await aplicar("editarTarefa", {
      entity_id: tarefa,
      observed_version: 1,
      changes: { title: { seen: "Etapa", next: "Etapa revista" } },
    });
    await aplicar("concluirTarefa", {
      entity_id: tarefa,
      observed_version: 2,
      changes: { status: { seen: "open", next: "done" } },
    });
    const recusado = await a.comando("vincularTarefa", {
      entity_id: tarefa,
      observed_version: (await vinculo()).version,
      changes: { project: { seen: projeto, next: null } },
    });
    expect(recusado.corpo.error?.code).toBe("modulo_desativado");

    await escolher(a, "projetos", "disabled", false);
    expect((await vinculo()).projeto).toBe(projeto);
  });

  it("a Agenda desativada cala o aviso do compromisso, e reativada ele volta", async () => {
    const executor = criarExecutor(ambiente.fontes);
    await aplicar("criarPreferenciaDeAviso", {
      changes: novos({ item_type: "compromisso", enabled: true, lead: "10_minutos" }),
    });
    await aplicar("criarEvento", {
      changes: novos({
        title: "Revisão sintética",
        category: "work",
        location: "",
        description: "",
        quando: {
          schedule: {
            date: "2026-03-17",
            time: "10:00",
            time_zone: "America/Sao_Paulo",
            duration_minutes: 60,
          },
          recurrence: null,
        },
      }),
    });
    await executor.executar();
    const previstos = async () =>
      (await a.consulta("centralDeAvisos")).corpo.data.proximos.map(
        ({ horario }: { horario: string }) => horario,
      );
    expect(await previstos()).toEqual(["2026-03-17T12:50:00.000Z"]);

    await escolher(a, "agenda", "disabled", true);
    await executor.executar();
    expect(await previstos()).toEqual([]);

    await escolher(a, "agenda", "disabled", false);
    await executor.executar();
    expect(await previstos()).toEqual(["2026-03-17T12:50:00.000Z"]);
  });
});
