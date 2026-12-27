/**
 * Escrever sem rede no Mac: o motor, o armazém e a porta das notas são os de verdade; o serviço
 * é um simulador que aplica na ordem em que recebe.
 */
import { FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import {
  respostaCadernos,
  respostaNota,
  respostaNotas,
  respostaVersoes,
} from "@app/notas/contrato";
import { documentoDoTexto } from "@app/notas/dominio";
import { catalogoLocalDeNotas } from "@app/notas/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { expect, it, vi } from "vitest";
import { ligarNotasAoMotor } from "../pacote/notas-do-motor.ts";

const TITULAR = "conta-sintetica";
const AGORA = "2026-03-16T12:00:00.000Z";
let contador = 0;
const novoId = () => `00000000-0000-4000-8000-${String(++contador).padStart(12, "0")}`;

// biome-ignore lint/suspicious/noExplicitAny: envelopes sintéticos do simulador.
type Qualquer = any;

/** `ids`: notas que já existem no serviço e na cópia deste Mac, na versão 1. */
function mac(...ids: string[]) {
  const rede = { fora: false, perdeAResposta: false };
  const recebidos: Qualquer[] = [];
  const notas = new Map<string, { version: number; content: string }>(
    ids.map((id) => [id, { version: 1, content: documentoDoTexto("Antes") }]),
  );
  const recibos = new Map<string, Qualquer>();
  const tratar = (op: Qualquer) => {
    const guardado = recibos.get(op.operation_id);
    if (guardado) return guardado;
    recebidos.push(op);
    const atual = notas.get(op.entity_id);
    const observada = op.after ? recibos.get(op.after)?.version : op.observed_version;
    const entra = !atual || atual.version === observada;
    const version = atual ? atual.version + (entra ? 1 : 0) : (op.observed_version ?? 0) + 1;
    const content = op.changes.content?.next ?? atual?.content;
    if (entra && content !== undefined) notas.set(op.entity_id, { version, content });
    const recibo = {
      contract: "sync/v1",
      operation_id: op.operation_id,
      entity_id: op.entity_id,
      result: entra ? "applied" : "conflict",
      code: entra ? null : "versao_antiga",
      message: null,
      version,
      change_number: null,
      recorded_at: AGORA,
      conflicts: [],
      last_change: null,
    } as Qualquer;
    recibos.set(op.operation_id, recibo);
    return recibo;
  };
  const cair = () => {
    if (rede.fora) throw new FalhaDeDados("sem_internet", "Sem internet.");
  };
  const primeiraCarga = ids.map((id) => ({
    type: "nota",
    entity_id: id,
    version: 1,
    operation: "upsert",
    fields: {
      title: "",
      content: documentoDoTexto("Antes"),
      first_line: "Antes",
      notebook_id: null,
      archived: false,
      created_at: AGORA,
      changed_at: AGORA,
    },
  }));
  const motor = criarMotor({
    catalogo: catalogoLocalDeNotas,
    armazem: armazemEmMemoria(TITULAR),
    ids: { novo: novoId } as Qualquer,
    relogio: { agora: () => AGORA } as Qualquer,
    transporte: {
      titular: TITULAR,
      async receber(pedido: Qualquer) {
        cair();
        return {
          contract: pedido.contract,
          request_id: pedido.request_id,
          status: "ok",
          server_time: AGORA,
          epoch: "epoca-1",
          snapshot: false,
          changes: pedido.cursor === null ? primeiraCarga : [],
          cursor: "c1",
          has_more: false,
        } as Qualquer;
      },
      async enviar(pedido: Qualquer) {
        cair();
        return {
          contract: pedido.contract,
          request_id: pedido.request_id,
          epoch: pedido.epoch,
          server_time: AGORA,
          results: pedido.commands.map((c: Qualquer) => ({
            operation_id: c.operation_id,
            receipt: tratar(c),
          })),
        } as Qualquer;
      },
    },
  });
  const porta = ligarNotasAoMotor(
    {
      conta: TITULAR,
      async consultar() {
        cair();
        return { items: [], mais: false };
      },
      async enviar(operacao: Qualquer) {
        cair();
        const recibo = tratar(operacao);
        if (rede.perdeAResposta) throw new FalhaDeDados("sem_resposta", "Sem resposta.");
        return recibo;
      },
    } as Qualquer,
    // O ciclo de sincronização é chamado pelo teste.
    {
      ...motor,
      // Por fora, para o teste poder fazer a soltura falhar.
      resolver: (...pedido: Parameters<typeof motor.resolver>) => motor.resolver(...pedido),
      retomar: () => {},
      temLeituraConferida: async () => true,
    },
    () => true,
    () => rede.fora,
  );
  /** O que o app faz ao voltar a rede: solta o que ficou e roda a fila. */
  const voltarARede = async () => {
    rede.fora = false;
    rede.perdeAResposta = false;
    await porta.retomar().catch(() => {});
    await motor.sincronizar();
  };
  return { porta, motor, rede, recebidos, notas, voltarARede };
}

/** O Mac com a primeira leitura feita: as notas de `ids` estão na cópia. */
async function macComNotasNaCopia(...ids: string[]) {
  const aparelho = mac(...ids);
  await aparelho.motor.sincronizar();
  expect((await aparelho.motor.visao()).registros).toHaveLength(ids.length);
  return aparelho;
}

const operacao = (command: string, entity_id: string, changes: Record<string, unknown>) =>
  ({
    contract: "sync/v1",
    command,
    operation_id: novoId(),
    entity_id,
    observed_version: null,
    after: null,
    changes: Object.fromEntries(Object.entries(changes).map(([campo, next]) => [campo, { next }])),
    created_at: AGORA,
  }) as Qualquer;

it("sem rede, o caderno e a nota ficam guardados, legíveis, e saem na ordem", async () => {
  const { porta, motor, rede, recebidos } = mac();
  const caderno = novoId();
  const nota = novoId();
  rede.fora = true;

  await expect(
    porta.enviar(operacao("criarCaderno", caderno, { name: "Viagem" })),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  await expect(
    porta.enviar(
      operacao("criarNota", nota, {
        title: "Roteiro",
        content: documentoDoTexto("Escrito no avião"),
        notebook_id: caderno,
      }),
    ),
  ).rejects.toBeInstanceOf(FalhaGuardadaNaFila);

  expect(respostaCadernos.parse(await porta.consultar("cadernos"))).toMatchObject({
    items: [{ id: caderno, name: "Viagem", total: 1 }],
  });
  expect(respostaNotas.parse(await porta.consultar("notas")).items).toMatchObject([
    { id: nota, title: "Roteiro", notebook_name: "Viagem" },
  ]);
  expect(respostaNota.parse(await porta.consultar("nota", { id: nota }))).toMatchObject({
    content: documentoDoTexto("Escrito no avião"),
  });

  rede.fora = false;
  await motor.sincronizar();
  await vi.waitFor(() =>
    expect(recebidos.map(({ command }) => command)).toEqual(["criarCaderno", "criarNota"]),
  );
});

const salvar = (id: string, texto: string): Qualquer => ({
  ...operacao("salvarNota", id, {}),
  observed_version: 1,
  changes: { content: { seen: null, next: documentoDoTexto(texto) } },
});

it("a nota que já existia, editada sem internet, chega ao serviço quando a rede volta", async () => {
  const id = novoId();
  const { porta, motor, rede, notas, voltarARede } = await macComNotasNaCopia(id);
  rede.fora = true;
  await expect(porta.enviar(salvar(id, "Escrito no avião"))).rejects.toBeInstanceOf(
    FalhaGuardadaNaFila,
  );

  // Reaberta, a nota diz que há algo dela na fila.
  expect(respostaNota.parse(await porta.consultar("nota", { id })).fila).toMatchObject({
    parada: false,
  });

  await voltarARede();

  expect(notas.get(id)?.content).toBe(documentoDoTexto("Escrito no avião"));
  expect((await motor.visao()).pendencias.filter((p) => p.estado === "conferir")).toEqual([]);
});

it("uma resposta perdida não para o envio das outras notas", async () => {
  const uma = novoId();
  const outra = novoId();
  const { porta, rede, notas, voltarARede } = await macComNotasNaCopia(uma, outra);
  rede.perdeAResposta = true;
  await porta.enviar(salvar(uma, "Primeira")).catch(() => {});
  rede.perdeAResposta = false;

  // Com internet, em outra nota.
  await porta.enviar(salvar(outra, "Segunda")).catch(() => {});
  await voltarARede();

  expect(notas.get(outra)?.content).toBe(documentoDoTexto("Segunda"));
});

it("a fila que não solta aparece como erro, e não como guardada", async () => {
  const id = novoId();
  const { porta, motor, rede } = await macComNotasNaCopia(id);
  vi.spyOn(motor, "resolver").mockRejectedValue(new Error("O registro mudou."));
  rede.fora = true;

  await expect(porta.enviar(salvar(id, "Escrito no avião"))).rejects.toMatchObject({
    codigo: "envio_parado",
  });
});

/** A mesma nota mudada no navegador enquanto este Mac ainda partia da versão 1. */
const mudarNoNavegador = (notas: ReturnType<typeof mac>["notas"], id: string) =>
  notas.set(id, { version: 2, content: documentoDoTexto("No navegador") });

const guardadas = (recebidos: readonly Qualquer[]) =>
  recebidos.filter(({ command }) => command === "guardarVersaoDaNota");

it("recusada com internet, o texto vira outra versão na fila antes de a edição sair dela", async () => {
  const id = novoId();
  const { porta, motor, rede, recebidos, notas, voltarARede } = await macComNotasNaCopia(id);
  mudarNoNavegador(notas, id);

  await expect(porta.enviar(salvar(id, "No Mac"))).resolves.toMatchObject({
    result: "conflict",
    code: "guardada_a_parte",
  });

  // O app fecha antes de o segundo comando sair: ele está na fila, e a edição recusada, não.
  expect((await motor.visao()).pendencias.map(({ command }) => command)).toEqual([
    "guardarVersaoDaNota",
  ]);
  rede.fora = true;
  expect(respostaVersoes.parse(await porta.consultar("versoesDaNota", { id })).items).toMatchObject(
    [{ content: documentoDoTexto("No Mac") }],
  );
  expect(respostaNotas.parse(await porta.consultar("notas")).items).toMatchObject([
    { id, versoes: 1 },
  ]);

  await voltarARede();

  expect(guardadas(recebidos)).toMatchObject([
    { changes: { note_id: { next: id }, content: { next: documentoDoTexto("No Mac") } } },
  ]);
  expect(notas.get(id)?.content).toBe(documentoDoTexto("No navegador"));
});

it("editada sem internet e mudada no navegador, as duas chegam ao serviço", async () => {
  const id = novoId();
  const { porta, motor, rede, recebidos, notas, voltarARede } = await macComNotasNaCopia(id);
  rede.fora = true;
  await porta.enviar(salvar(id, "No Mac")).catch(() => {});
  mudarNoNavegador(notas, id);

  await voltarARede();
  // O que o app faz quando a rodada termina.
  await porta.retomar();
  await motor.sincronizar();

  expect(guardadas(recebidos)).toMatchObject([
    { changes: { content: { next: documentoDoTexto("No Mac") } } },
  ]);
  expect(notas.get(id)?.content).toBe(documentoDoTexto("No navegador"));
});

it("queda no meio da conversão não perde o texto nem cria duas versões", async () => {
  const id = novoId();
  const { porta, motor, rede, recebidos, notas, voltarARede } = await macComNotasNaCopia(id);
  rede.fora = true;
  await porta.enviar(salvar(id, "No Mac")).catch(() => {});
  mudarNoNavegador(notas, id);
  await voltarARede();

  // A versão entra na fila, e a saída da edição recusada falha.
  vi.spyOn(motor, "resolver").mockRejectedValueOnce(new Error("O app fechou."));
  await porta.retomar();
  await motor.sincronizar();
  await porta.retomar();
  await motor.sincronizar();

  expect(guardadas(recebidos)).toHaveLength(1);
  expect((await motor.visao()).pendencias.filter((p) => p.command === "salvarNota")).toEqual([]);
});

it("desfazer a organização sem rede espera o recibo da primeira operação", async () => {
  const id = novoId();
  const { porta, motor, rede, recebidos, voltarARede } = await macComNotasNaCopia(id);
  rede.fora = true;
  const arquivar = {
    ...operacao("organizarNota", id, {}),
    observed_version: 1,
    changes: { archived: { seen: false, next: true } },
  };
  const desfazer = {
    ...operacao("organizarNota", id, {}),
    observed_version: 1,
    after: arquivar.operation_id,
    changes: { archived: { seen: true, next: false } },
  };
  await expect(porta.enviar(arquivar)).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  await expect(porta.enviar(desfazer)).rejects.toBeInstanceOf(FalhaGuardadaNaFila);
  expect((await motor.visao()).pendencias.map(({ operationId }) => operationId)).toEqual([
    arquivar.operation_id,
    desfazer.operation_id,
  ]);
  await voltarARede();
  await motor.sincronizar();
  expect(recebidos.map(({ operation_id }) => operation_id)).toEqual([
    arquivar.operation_id,
    desfazer.operation_id,
  ]);
  expect(recebidos[1]?.after).toBe(arquivar.operation_id);
});
