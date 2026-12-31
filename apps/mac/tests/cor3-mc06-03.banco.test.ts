/** Regressões da segunda revisão do Quadro, com API real e dados sintéticos. */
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
    envio,
    agir,
    resumo,
    escolher,
    noServico,
    navegador: (
      comando: string,
      observed_version: number,
      changes: Record<string, { seen: unknown; next: unknown }>,
    ) => aplicar(comando, { entity_id: id, observed_version, changes }),
    adotar: (
      command: string,
      changes: Record<string, { seen: string | null; next: string | null }>,
    ) =>
      motor.adotar(pessoa.titular, {
        contract: "sync/v1",
        operation_id: ambiente.novoId(),
        entity_id: id,
        command,
        created_at: ambiente.relogio.agora(),
        observed_version: 1,
        after: null,
        changes,
      }),
    escolherTudo: async (lado: "meu" | "outro") => {
      const conflito = (await resumo()).conflitos.find((item) => item.id === id);
      if (!conflito) throw new Error("Era para haver conflito.");
      const campos = conflito.acaoDaFila ? ["acao"] : conflito.campos.map(({ campo }) => campo);
      await envio.resolverConflito(conflito, Object.fromEntries(campos.map((c) => [c, lado])));
      await motor.sincronizar();
    },
    situacaoNoNavegador,
  };
}

const EDICAO_DO_NAVEGADOR = {
  title: { seen: "Sintética", next: "Do navegador" },
  description: { seen: "", next: "Descrição do navegador" },
};

it("A. escolher o título não grava por cima da descrição que a tela não mostrou", async () => {
  const c = await cena();
  await c.agir("editarTarefa", { title: "Do Mac" });
  await c.agir("editarTarefa", { description: "Descrição do Mac" });
  await c.navegador("editarTarefa", 1, EDICAO_DO_NAVEGADOR);
  await c.motor.sincronizar();
  // "No outro aparelho" em tudo o que a tela mostrar.
  await c.escolherTudo("outro");
  expect((await c.noServico()).description).toBe("Descrição do navegador");
});

it("B. descartar a ação recusada não grava por cima do que o navegador escreveu", async () => {
  const c = await cena();
  await c.agir("moverTarefa", movimento("open", "in_progress"));
  await c.agir("editarTarefa", { description: "Descrição do Mac" });
  await c.navegador("editarTarefa", 1, EDICAO_DO_NAVEGADOR);
  await c.navegador("cancelarTarefa", 2, { status: { seen: "open", next: "cancelled" } });
  await c.motor.sincronizar();
  await c.escolherTudo("outro");
  expect((await c.noServico()).description).toBe("Descrição do navegador");
});

it("C. ficar com o título do outro aparelho não exclui a tarefa", async () => {
  const c = await cena();
  await c.agir("editarTarefa", { title: "Do Mac" });
  await c.agir("excluirTarefa");
  await c.navegador("editarTarefa", 1, EDICAO_DO_NAVEGADOR);
  await c.motor.sincronizar();
  await c.escolherTudo("outro");
  expect((await c.noServico())?.title).toBe("Do navegador");
});

it("D. 'Neste Mac' vale para o cartão movido e depois reordenado", async () => {
  const c = await cena();
  await c.agir("moverTarefa", movimento("open", "in_progress"));
  await c.agir("moverTarefa", movimento("in_progress", "in_progress", c.vizinha));
  await c.navegador("concluirTarefa", 1, { status: { seen: "open", next: "done" } });
  await c.motor.sincronizar();
  await c.escolherTudo("meu");
  expect((await c.resumo()).conflitos).toEqual([]);
  expect((await c.noServico()).status).toBe("in_progress");
});

it("E. excluir depois de uma edição sem resposta deixa uma saída", async () => {
  const c = await cena();
  // O que `dados.enviar` faz quando a rede cai no meio de Salvar.
  await c.adotar("editarTarefa", { title: { seen: "Sintética", next: "Do Mac" } });
  await c.agir("excluirTarefa");
  await c.motor.sincronizar();
  const { situacao, conflitos, rascunhos } = await c.resumo();
  expect(situacao).toBe("precisa_de_voce");
  // A frase manda à lista de Tarefas, onde a tarefa não está.
  expect([...conflitos, ...rascunhos].map(({ id }) => id)).toEqual([c.id]);
});

it("exclusão após edição parada por 60 dias deixa a escolha sem recriar o envelope", async () => {
  const c = await cena();
  await c.agir("editarTarefa", { title: "Texto guardado" });
  await c.agir("excluirTarefa");
  const original = (await c.motor.visao()).pendencias[0]?.operationId;
  if (!original) throw new Error("Faltou a edição guardada.");
  ambiente.relogio.avancar(61 * 86_400_000);
  await c.motor.sincronizar();
  const conflito = (await c.resumo()).conflitos.find((item) => item.id === c.id);
  if (!conflito) throw new Error("Faltou a escolha da exclusão.");
  expect(conflito.acaoDaFila).toBe("exclusao");
  await c.escolherTudo("outro");
  const restantes = (await c.motor.visao()).pendencias;
  expect(restantes.some((p) => p.command === "excluirTarefa")).toBe(false);
  expect(restantes.find((p) => p.operationId === original)?.estado).toBe("conferir");
  expect((await c.noServico())?.title).toBe("Sintética");
});

it("exclusão após criação parada por 60 dias oferece escolha", async () => {
  const c = await cena();
  const criada = await c.motor.registrar({
    command: "criarTarefa",
    changes: {
      title: "Criação guardada",
      description: "",
      due_on: null,
    },
  });
  const vista = (await c.motor.visao()).registros.find((r) => r.entity_id === criada.entityId);
  if (!vista) throw new Error("Faltou a criação guardada.");
  await c.motor.registrar({
    command: "excluirTarefa",
    entityId: criada.entityId,
    visto: vista,
    changes: {},
  });
  ambiente.relogio.avancar(61 * 86_400_000);
  await c.motor.sincronizar();
  const conflito = (await c.resumo()).conflitos.find((item) => item.id === criada.entityId);
  if (!conflito) throw new Error("Faltou a escolha da criação seguida de exclusão.");
  expect(conflito.acaoDaFila).toBe("exclusao");
  await c.envio.resolverConflito(conflito, { acao: "outro" });
  const restantes = (await c.motor.visao()).pendencias.filter(
    (p) => p.entityId === criada.entityId,
  );
  expect(restantes.map((p) => p.command)).toEqual(["criarTarefa"]);
  expect(restantes[0]?.operationId).toBe(criada.operationId);
});

it("COR4: movimento e reabertura próprios não criam conflito falso de situação", async () => {
  const c = await cena();
  await c.agir("editarTarefa", { title: "Do Mac" });
  await c.agir("moverTarefa", movimento("open", "done"));
  await c.agir("reabrirTarefa", { status: "open" });
  await c.navegador("editarTarefa", 1, { title: { seen: "Sintética", next: "Do navegador" } });
  await c.motor.sincronizar();
  await c.escolherTudo("meu");
  expect((await c.noServico()).status).toBe("open");
});

it("COR4: escolher a situação do navegador descarta movimento e conclusão juntos", async () => {
  const c = await cena();
  await c.navegador("concluirTarefa", 1, { status: { seen: "open", next: "done" } });
  await c.motor.sincronizar();
  await c.agir("editarTarefa", { title: "Do Mac" });
  await c.agir("moverTarefa", movimento("done", "in_progress"));
  await c.agir("concluirTarefa", { status: "done" });
  await c.navegador("reabrirTarefa", 2, { status: { seen: "done", next: "open" } });
  await c.navegador("editarTarefa", 3, { title: { seen: "Sintética", next: "Do navegador" } });
  await c.motor.sincronizar();
  await c.escolherTudo("outro");
  expect((await c.noServico()).status).toBe("open");
});

it("COR4: movimento e conclusão continuam concluídos quando o navegador também concluiu", async () => {
  const c = await cena();
  await c.agir("moverTarefa", movimento("open", "in_progress"));
  await c.agir("concluirTarefa", { status: "done" });
  await c.navegador("concluirTarefa", 1, { status: { seen: "open", next: "done" } });
  await c.motor.sincronizar();
  await c.escolherTudo("meu");
  expect((await c.noServico()).status).toBe("done");
  expect((await c.resumo()).conflitos).toEqual([]);
});

it("QUEDAS-106: escolher o outro lado não refaz movimento nem conclusão dispensáveis", async () => {
  const c = await cena();
  await c.agir("moverTarefa", movimento("open", "in_progress"));
  await c.agir("concluirTarefa", { status: "done" });
  await c.navegador("concluirTarefa", 1, { status: { seen: "open", next: "done" } });
  await c.motor.sincronizar();
  const antes = await c.noServico();
  await c.escolherTudo("outro");
  expect(await c.noServico()).toMatchObject({ status: "done", version: antes.version });
  expect((await c.resumo()).conflitos).toEqual([]);
});

it("COR5: conflito de título preserva conclusão depois do movimento quando a web também concluiu", async () => {
  const c = await cena();
  await c.agir("editarTarefa", { title: "Do Mac" });
  await c.agir("moverTarefa", movimento("open", "in_progress"));
  await c.agir("concluirTarefa", { status: "done" });
  await c.navegador("editarTarefa", 1, { title: { seen: "Sintética", next: "Do navegador" } });
  await c.navegador("concluirTarefa", 2, { status: { seen: "open", next: "done" } });
  await c.motor.sincronizar();
  await c.escolherTudo("meu");
  expect(await c.noServico()).toMatchObject({ title: "Do Mac", status: "done" });
  expect((await c.resumo()).conflitos).toEqual([]);
});

it("COR5: o cartão apresenta a situação final depois da última ação e do movimento", async () => {
  const c = await cena();
  await c.agir("iniciarTarefa", { status: "in_progress" });
  await c.agir("moverTarefa", movimento("in_progress", "done"));
  await c.navegador("iniciarTarefa", 1, { status: { seen: "open", next: "in_progress" } });
  await c.navegador("pausarTarefa", 2, { status: { seen: "in_progress", next: "paused" } });
  await c.motor.sincronizar();
  const conflito = (await c.resumo()).conflitos.find((item) => item.id === c.id);
  expect(conflito?.campos.find(({ campo }) => campo === "status")).toMatchObject({
    meu: "in_progress",
    textos: { meu: "Concluída", outro: "Pausada" },
  });
  await c.escolherTudo("meu");
  expect((await c.noServico()).status).toBe("done");
});
