/**
 * Regressões da revisão do MC06-03. Só dado sintético, na API real com Postgres local.
 */
import { identificador } from "@app/base/identificadores";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { Campos, RespostaDeEnvio, RespostaDeRecebimento } from "@app/sync/protocolo";
import { catalogoLocalDeTarefas, leituraDasTarefasDoMotor } from "@app/tarefas/local";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";
import { criarEnvioNaTela } from "../pacote/envio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
});
afterAll(() => ambiente?.fechar());

type Coluna = "open" | "in_progress" | "done";
const movimento = (source_column: Coluna, column: Coluna, before_id: string | null = null) => ({
  board_move: { source_column, column, before_id },
});

async function cena() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const aplicar = async (comando: string, dados: Record<string, unknown>) => {
    const { corpo } = await pessoa.comando(comando, dados);
    expect(corpo.receipt?.result).toBe("applied");
  };
  const criar = async (title: string) => {
    const id = ambiente.novoId();
    await aplicar("criarTarefa", {
      entity_id: id,
      changes: { title: { next: title }, description: { next: "" }, due_on: { next: null } },
    });
    return id;
  };
  const id = await criar("Sintética");
  const vizinha = await criar("Vizinha");
  await aplicar("iniciarTarefa", {
    entity_id: vizinha,
    observed_version: 1,
    changes: { status: { seen: "open", next: "in_progress" } },
  });
  const motor = criarMotor({
    catalogo: catalogoLocalDeTarefas,
    armazem: armazemEmMemoria(pessoa.titular),
    ids: { novo: ambiente.novoId },
    relogio: ambiente.relogio,
    transporte: {
      titular: pessoa.titular,
      async receber(pedido) {
        const resposta = await ambiente.api.tratar(
          new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
            method: "POST",
            headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
            body: JSON.stringify(pedido),
          }),
        );
        return (await resposta.json()) as RespostaDeRecebimento;
      },
      async enviar(pedido) {
        const results: Extract<RespostaDeEnvio, { results: unknown }>["results"] = [];
        for (const comando of pedido.commands) {
          const { corpo } = await pessoa.enviar(comando);
          results.push(
            corpo.receipt
              ? { operation_id: comando.operation_id, receipt: corpo.receipt }
              : { operation_id: comando.operation_id, error: corpo.error },
          );
        }
        return {
          contract: pedido.contract,
          epoch: pedido.epoch,
          request_id: pedido.request_id,
          server_time: ambiente.relogio.agora(),
          results,
        };
      },
    },
  });
  await motor.sincronizar();
  /** O mesmo que `alterarLocal` manda ao motor: a situação vista é a que o Quadro projeta. */
  const agir = async (command: string, changes: Campos = {}) => {
    const visao = await motor.visao();
    const vista = visao.registros.find((r) => r.type === "tarefa" && r.entity_id === id);
    const projetada = await leituraDasTarefasDoMotor(visao).procurar(identificador(id));
    if (!vista || !projetada) throw new Error("A tarefa não está na tela do Mac.");
    await motor.registrar({
      command,
      entityId: id,
      visto: {
        ...vista,
        fields: {
          ...vista.fields,
          status: projetada.status,
          ...(command === "moverTarefa" ? { board_move: null } : {}),
        },
      },
      changes,
    });
  };
  const envio = criarEnvioNaTela(
    {
      visao: motor.visao,
      registrar: motor.registrar,
      resolver: motor.resolver,
      retomar: async () => {},
      emCurso: () => false,
      proximaTentativa: () => null,
      ultimaLeitura: async () => null,
    },
    () => false,
  );
  const resumo = async () => {
    await envio.atualizar();
    const lido = envio.resumo();
    if (!lido) throw new Error("Sem resumo do envio.");
    return lido;
  };
  const escolher = async (campo: string, lado: "meu" | "outro") => {
    const conflito = (await resumo()).conflitos.find((item) => item.id === id);
    if (!conflito) throw new Error("Era para haver conflito.");
    await envio.resolverConflito(conflito, { [campo]: lado });
    await motor.sincronizar();
  };
  const noServico = async () => {
    const { corpo } = await pessoa.consulta("listaDeTarefas");
    return corpo.data.tarefas.find((tarefa: { id: string }) => tarefa.id === id);
  };
  const tituloNoNavegador = () =>
    aplicar("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { title: { seen: "Sintética", next: "Do navegador" } },
    });
  const situacaoNoNavegador = (comando: string, next: string) =>
    aplicar(comando, {
      entity_id: id,
      observed_version: 1,
      changes: { status: { seen: "open", next } },
    });
  return {
    id,
    vizinha,
    motor,
    agir,
    resumo,
    escolher,
    noServico,
    tituloNoNavegador,
    situacaoNoNavegador,
  };
}

it.each(["meu", "outro"] as const)(
  "1. escolher o título (%s) não devolve a A fazer o cartão movido e reordenado",
  async (lado) => {
    const c = await cena();
    await c.agir("editarTarefa", { title: "Do Mac" });
    await c.agir("moverTarefa", movimento("open", "in_progress"));
    await c.agir("moverTarefa", movimento("in_progress", "in_progress", c.vizinha));
    await c.tituloNoNavegador();
    await c.motor.sincronizar();
    await c.escolher("title", lado);
    expect((await c.noServico()).status).toBe("in_progress");
  },
);

it("2. escolher o título não conclui a tarefa que a pessoa reabriu", async () => {
  const c = await cena();
  await c.agir("editarTarefa", { title: "Do Mac" });
  await c.agir("moverTarefa", movimento("open", "done"));
  await c.agir("reabrirTarefa", { status: "open" });
  await c.tituloNoNavegador();
  await c.motor.sincronizar();
  await c.escolher("title", "meu");
  expect((await c.noServico()).status).toBe("open");
});

it("3. escolher o título não cria conflito de situação entre duas ações do próprio Mac", async () => {
  const c = await cena();
  await c.agir("editarTarefa", { title: "Do Mac" });
  await c.agir("moverTarefa", movimento("open", "in_progress"));
  await c.agir("concluirTarefa", { status: "done" });
  await c.tituloNoNavegador();
  await c.motor.sincronizar();
  await c.escolher("title", "meu");
  expect((await c.resumo()).conflitos).toEqual([]);
  expect((await c.noServico()).status).toBe("done");
});

it("4. excluir no Mac o que mudou no navegador abre uma escolha", async () => {
  const c = await cena();
  await c.agir("excluirTarefa");
  await c.tituloNoNavegador();
  await c.motor.sincronizar();
  const resumo = await c.resumo();
  expect(resumo.situacao).toBe("precisa_de_voce");
  // Hoje a frase manda à lista de Tarefas, e a tarefa não está nela.
  expect(resumo.conflitos.map(({ id }) => id)).toEqual([c.id]);
  const conflito = resumo.conflitos[0];
  if (!conflito) throw new Error("Faltou a escolha da exclusão.");
  expect(conflito.acaoDaFila).toBe("exclusao");
});

it.each(["meu", "outro"] as const)(
  "a pessoa decide o destino da exclusão em conflito (%s)",
  async (lado) => {
    const c = await cena();
    await c.agir("excluirTarefa");
    await c.tituloNoNavegador();
    await c.motor.sincronizar();
    await c.escolher("acao", lado);
    if (lado === "outro") expect((await c.noServico()).title).toBe("Do navegador");
    else expect(await c.noServico()).toBeUndefined();
  },
);

it("5. mover no Mac o que o navegador cancelou deixa uma saída", async () => {
  const c = await cena();
  await c.agir("moverTarefa", movimento("open", "in_progress"));
  await c.agir("editarTarefa", { description: "Escrita depois" });
  await c.situacaoNoNavegador("cancelarTarefa", "cancelled");
  await c.motor.sincronizar();
  const { paradas, conflitos, rascunhos } = await c.resumo();
  // A lista só oferece botão para `conferir` e para a criação recusada (tarefas-do-motor.ts:105).
  expect({ paradas, saidas: conflitos.length + rascunhos.length }).toEqual({
    paradas: 0,
    saidas: 1,
  });
  const conflito = conflitos[0];
  if (!conflito) throw new Error("Faltou a saída da ação recusada.");
  expect(conflito.acaoDaFila).toBe("recusa");
  await c.escolher("acao", "outro");
  expect((await c.noServico()).description).toBe("Escrita depois");
});

it("6. a escolha oferecida no conflito de situação pode ser cumprida", async () => {
  const c = await cena();
  await c.agir("iniciarTarefa", { status: "in_progress" });
  await c.situacaoNoNavegador("concluirTarefa", "done");
  await c.motor.sincronizar();
  const conflito = (await c.resumo()).conflitos.find((item) => item.id === c.id);
  expect(conflito?.campos.find(({ campo }) => campo === "status")?.meuIndisponivel).toBe(true);
  await c.escolher("status", "outro");
  expect((await c.motor.visao()).pendencias.map(({ estado }) => estado)).not.toContain("corrigir");
});

it("7. decisão: mover sem rede não reabre em silêncio o que o navegador concluiu", async () => {
  const c = await cena();
  await c.agir("moverTarefa", movimento("open", "in_progress"));
  await c.situacaoNoNavegador("concluirTarefa", "done");
  await c.motor.sincronizar();
  expect((await c.noServico()).status).toBe("done");
  expect((await c.motor.visao()).pendencias[0]?.estado).toBe("conflito");
});
