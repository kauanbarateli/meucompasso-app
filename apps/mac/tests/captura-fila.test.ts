/**
 * A fila de capturas do Mac quando o serviço recusa, o armazém falha ou a rede volta. O motor, o
 * armazém e o adaptador são os de verdade; o serviço é um simulador com as recusas do de verdade.
 */

import { type CapturaPresa, catalogoLocalDeCaptura, presasDoMotor } from "@app/captura/local";
import { FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ligarCapturaAoMotor } from "../pacote/captura-do-motor.ts";
import { CapturaPresaNaFila } from "../pacote/captura-presa.tsx";
import { capturasNoServico } from "../pacote/capturas-no-envio.ts";
import { criarEnvioNaTela } from "../pacote/envio.ts";

const TITULAR = "conta-sintetica";
const AGORA = "2026-03-16T12:00:00.000Z";
let contador = 0;
const novoId = () => `00000000-0000-4000-8000-${String(++contador).padStart(12, "0")}`;

// biome-ignore lint/suspicious/noExplicitAny: envelopes sintéticos do simulador.
type Qualquer = any;

/** Captura e recibo como no serviço: versão observada, conflito de campo e recibo que se repete. */
function servico() {
  const capturas = new Map<string, Qualquer>();
  const recibos = new Map<string, Qualquer>();
  const recebidos: Qualquer[] = [];
  let numero = 0;
  const tratar = (op: Qualquer) => {
    const antes = recibos.get(op.operation_id);
    if (antes) return antes;
    recebidos.push(op);
    const atual = capturas.get(op.entity_id);
    const recibo = (
      result: string,
      version: number | null,
      code: string | null = null,
      gravou = result === "applied",
    ) => {
      const feito = {
        contract: "sync/v1",
        operation_id: op.operation_id,
        entity_id: op.entity_id,
        result,
        code,
        message: code && "Recusado pelo serviço.",
        version,
        // Como no serviço: só quem grava ganha número de mudança.
        change_number: gravou ? ++numero : null,
        recorded_at: AGORA,
        conflicts: result === "conflict" ? [{ field: "text" }] : [],
        last_change: null,
      };
      recibos.set(op.operation_id, feito);
      return feito;
    };
    if (op.command === "criarCaptura") {
      capturas.set(op.entity_id, { version: 1, text: op.changes.text.next, destino: null });
      return recibo("applied", 1);
    }
    if (!atual) return recibo("rejected", null, "nao_encontrado");
    if (op.command === "excluirCaptura") {
      capturas.delete(op.entity_id);
      return recibo("applied", atual.version + 1);
    }
    if (op.command === "converterCaptura") {
      // Já convertida: vale o primeiro destino, e nada é gravado.
      if (atual.destino) return recibo("applied", atual.version, null, false);
      const { initial_page = null, page_count = null } = JSON.parse(
        op.changes.destination_fields.next,
      );
      // impedirNovoLivro, em modules/biblioteca/lib/validacao.ts.
      if (page_count !== null && initial_page > page_count) {
        return recibo("rejected", null, "pagina_acima_do_total");
      }
      atual.destino = op.changes.destination_type.next;
    }
    if (op.command === "editarCaptura" && op.changes.text) {
      if (atual.text !== op.changes.text.seen) return recibo("conflict", atual.version);
      atual.text = op.changes.text.next;
    }
    atual.version += 1;
    return recibo("applied", atual.version);
  };
  return { capturas, recebidos, tratar };
}

function mac({ armazemFalha = () => false }: { armazemFalha?: () => boolean } = {}) {
  const api = servico();
  /** `perde`: o próximo envio é aplicado e a resposta não volta. */
  const rede = { estado: "no_ar" as "no_ar" | "fora" | "so_leitura" | "perde" };
  const perder = (aplicar: () => void) => {
    if (rede.estado !== "perde") return;
    rede.estado = "no_ar";
    aplicar();
    throw new FalhaDeDados("sem_resposta", "O serviço não respondeu.");
  };
  const guardado = armazemEmMemoria(TITULAR);
  const armazem = {
    titular: TITULAR,
    async transacao(trabalho: Qualquer) {
      // O que CopiaNoMac.atenderMotor responde sem chave, com ela recusada ou sem espaço.
      if (armazemFalha()) {
        throw new FalhaDeDados("falha_local", "Não foi possível guardar a alteração neste Mac.");
      }
      return guardado.transacao(trabalho);
    },
  };
  const cair = () => {
    if (rede.estado === "fora") throw new FalhaDeDados("sem_internet", "Sem internet.");
  };
  const abrir = () => {
    const motor = criarMotor({
      catalogo: catalogoLocalDeCaptura,
      armazem: armazem as Qualquer,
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
            changes: [],
            cursor: "c1",
            has_more: false,
          } as Qualquer;
        },
        async enviar(pedido: Qualquer) {
          cair();
          perder(() => pedido.commands.forEach(api.tratar));
          const indisponivel = { code: "indisponivel", message: "Tente de novo." };
          return {
            contract: pedido.contract,
            request_id: pedido.request_id,
            epoch: pedido.epoch,
            server_time: AGORA,
            results: pedido.commands.map((c: Qualquer) =>
              rede.estado === "so_leitura"
                ? { operation_id: c.operation_id, error: indisponivel }
                : { operation_id: c.operation_id, receipt: api.tratar(c) },
            ),
          } as Qualquer;
        },
      },
    });
    const servico = {
      conta: TITULAR,
      async consultar(nome: string) {
        cair();
        const pendentes = [...api.capturas]
          .filter(([, captura]) => !captura.destino)
          .map(([id, { version, text }]) => ({ id, version, text, created_at: AGORA }));
        return nome === "contagemDeCapturas"
          ? { pendentes: pendentes.length }
          : { pendentes, arquivadas: [], convertidas: [], mais: false };
      },
      async enviar(operacao: Qualquer) {
        cair();
        perder(() => api.tratar(operacao));
        if (rede.estado === "so_leitura") {
          throw new FalhaDeDados("indisponivel", "Tente de novo.");
        }
        return api.tratar(operacao);
      },
    } as Qualquer;
    const porta = ligarCapturaAoMotor(
      servico,
      { ...motor, retomar: () => {} },
      () => true,
      () => rede.estado === "fora",
    );
    return { motor, porta, servico };
  };
  return { api, rede, abrir };
}

const operacao = (command: string, entity_id: string, changes: object, mais: object = {}) =>
  ({
    contract: "sync/v1",
    command,
    operation_id: novoId(),
    entity_id,
    observed_version: null,
    after: null,
    changes,
    created_at: AGORA,
    ...mais,
  }) as Qualquer;
const criar = (id: string, text: string) => operacao("criarCaptura", id, { text: { next: text } });
const converter = (id: string, tipo: string, campos: object, mais: object = {}) =>
  operacao(
    "converterCaptura",
    id,
    {
      destination_type: { seen: null, next: tipo },
      destination_id: { seen: null, next: novoId() },
      destination_fields: { seen: null, next: JSON.stringify(campos) },
    },
    { observed_version: 1, ...mais },
  );
const livroImpossivel = {
  title: "Livro sintético",
  author: "Autora sintética",
  edition: null,
  page_count: 100,
  initial_page: 200,
};

async function naFila(envio: Promise<unknown>) {
  const erro = await envio.then(
    () => null,
    (falha: unknown) => falha,
  );
  expect(erro instanceof FalhaGuardadaNaFila).toBe(true);
}

/** Sem internet: capturar com destino Livro e página acima do total. A tela aceita e diz que salvou. */
async function comConversaoRecusadaDepois() {
  const aparelho = mac();
  aparelho.rede.estado = "fora";
  const { motor, porta } = aparelho.abrir();
  const id = novoId();
  const criacao = criar(id, "Livro sintético");
  await naFila(porta.enviar(criacao));
  await naFila(
    porta.enviar(converter(id, "livro", livroImpossivel, { after: criacao.operation_id })),
  );
  aparelho.rede.estado = "no_ar";
  await motor.sincronizar();
  expect((await motor.visao()).pendencias.map((p) => p.estado)).toEqual(["corrigir"]);
  return { ...aparelho, motor, porta, id };
}

const contaAPagar = { name: "Conta de luz", amount_cents: 14_850, due_on: "2026-04-10" };

/** Sem rede, pede a conta; o envio chega e a resposta se perde, e o motor manda de novo. */
async function contaPedidaSemRede({ viraTarefaEmOutroAparelho = false } = {}) {
  const aparelho = mac();
  const { motor, porta } = aparelho.abrir();
  const id = novoId();
  await porta.enviar(criar(id, "Conta de luz"));
  aparelho.rede.estado = "fora";
  await naFila(porta.enviar(converter(id, "contaapagar", contaAPagar)));
  if (viraTarefaEmOutroAparelho) {
    Object.assign(aparelho.api.capturas.get(id), { destino: "tarefa", version: 2 });
  }
  aparelho.rede.estado = "perde";
  await motor.sincronizar();
  await motor.sincronizar();
  return { ...aparelho, motor, id };
}

it("a resposta perdida do envio da fila não acusa a conta que foi gravada", async () => {
  const { api, motor, id } = await contaPedidaSemRede();
  expect(api.capturas.get(id)?.destino).toBe("contaapagar");
  expect(presasDoMotor(await motor.visao())).toEqual([]);
});

it("a conta de uma captura que já virou outra coisa fica à vista, com o que foi digitado", async () => {
  const { api, motor, id } = await contaPedidaSemRede({ viraTarefaEmOutroAparelho: true });
  expect(api.capturas.get(id)?.destino).toBe("tarefa");
  const [presa] = presasDoMotor(await motor.visao());
  expect(presa).toMatchObject({
    id,
    naoGravada: true,
    motivo: expect.stringContaining("já tinha sido convertida"),
    destino: { tipo: "contaapagar", campos: contaAPagar },
  });
  const tela = renderToStaticMarkup(
    createElement(CapturaPresaNaFila, {
      presa: presa as CapturaPresa,
      ocupado: false,
      aoDescartar: () => {},
      aoVoltar: () => {},
    }),
  );
  expect(tela).toContain("Conta a pagar: nada foi criado");
  expect(tela).toMatch(/R\$\s148,50/);
  expect(tela).toContain("10/04/2026");
});

it("depois de uma conversão recusada na fila, converter de novo com rede chega ao serviço", async () => {
  const { api, motor, porta, id } = await comConversaoRecusadaDepois();
  await porta.enviar(converter(id, "tarefa", {})).catch(() => {});
  await motor.sincronizar();
  expect(api.capturas.get(id)?.destino).toBe("tarefa");
});

it("depois de uma conversão recusada na fila, excluir com rede exclui", async () => {
  const { api, motor, porta, id } = await comConversaoRecusadaDepois();
  await porta.enviar(operacao("excluirCaptura", id, {}, { observed_version: 1 })).catch(() => {});
  await motor.sincronizar();
  expect(api.capturas.has(id)).toBe(false);
});

it("com um texto recusado esperando, o pedido novo é recusado com aviso, e o texto fica", async () => {
  const aparelho = mac();
  const { api, rede, abrir } = aparelho;
  const { motor, porta } = abrir();
  const id = novoId();
  await porta.enviar(criar(id, "Primeira versão"));
  rede.estado = "fora";
  await naFila(
    porta.enviar(
      operacao(
        "editarCaptura",
        id,
        { text: { seen: "Primeira versão", next: "Escrito sem rede" } },
        { observed_version: 1 },
      ),
    ),
  );
  Object.assign(api.capturas.get(id), { text: "Do outro aparelho", version: 2 });
  rede.estado = "no_ar";
  await motor.sincronizar();

  const erro = await porta.enviar(operacao("excluirCaptura", id, {}, { observed_version: 2 })).then(
    () => null,
    (falha: unknown) => falha,
  );

  expect(erro).toBeInstanceOf(FalhaDeDados);
  expect((erro as FalhaDeDados).codigo).toBe("envio_parado");
  expect(api.capturas.has(id)).toBe(true);
  expect(JSON.stringify((await motor.visao()).pendencias)).toContain("Escrito sem rede");
});

/** Editar sem rede enquanto outro aparelho edita: o que sobra ao voltar é um conflito de texto. */
async function comTextoEmConflito() {
  const aparelho = mac();
  const { motor, porta, servico: doServico } = aparelho.abrir();
  const id = novoId();
  await porta.enviar(criar(id, "Primeira versão"));
  aparelho.rede.estado = "fora";
  await naFila(
    porta.enviar(
      operacao(
        "editarCaptura",
        id,
        { text: { seen: "Primeira versão", next: "Parágrafo escrito no avião" } },
        { observed_version: 1 },
      ),
    ),
  );
  Object.assign(aparelho.api.capturas.get(id), { text: "Do outro aparelho", version: 2 });
  aparelho.rede.estado = "no_ar";
  await motor.sincronizar();
  const envio = criarEnvioNaTela(
    {
      visao: motor.visao,
      registrar: motor.registrar,
      resolver: motor.resolver,
      retomar: (() => {}) as Qualquer,
      emCurso: () => false,
      proximaTentativa: () => null,
      ultimaLeitura: async () => null,
      capturas: capturasNoServico(doServico, {
        ids: { novo: novoId },
        relogio: { agora: () => AGORA },
      } as Qualquer),
    },
    () => aparelho.rede.estado === "fora",
  );
  return { ...aparelho, motor, porta, envio, id };
}

it("o texto editado sem rede continua visível depois do conflito", async () => {
  const { rede, porta } = await comTextoEmConflito();
  rede.estado = "fora";

  const lista = JSON.stringify(await porta.consultar("capturas"));

  expect(lista).toContain("Parágrafo escrito no avião");
});

it("o conflito de texto aparece com os dois lados, e o escolhido chega ao serviço", async () => {
  const { api, motor, envio, id } = await comTextoEmConflito();
  await envio.atualizar();
  const resumo = envio.resumo();
  const [conflito] = resumo?.conflitos ?? [];

  expect(conflito?.campos).toMatchObject([
    { campo: "text", meu: "Parágrafo escrito no avião", outro: "Do outro aparelho" },
  ]);
  // Não é tarefa: não conta como parada de Tarefas nem como tarefa excluída.
  expect(resumo).toMatchObject({ paradas: 0, rascunhos: [], capturas: [] });

  if (!conflito) return;
  await envio.resolverConflito(conflito, { text: "meu" });

  expect(api.capturas.get(id)?.text).toBe("Parágrafo escrito no avião");
  expect((await motor.visao()).pendencias.filter((p) => p.estado !== "recebido")).toEqual([]);
});

it("sem o serviço, o texto em conflito fica nas capturas presas, à vista", async () => {
  const { rede, envio } = await comTextoEmConflito();
  rede.estado = "fora";

  await envio.atualizar();

  expect(envio.resumo()).toMatchObject({
    situacao: "precisa_de_voce",
    conflitos: [],
    capturas: [{ texto: "Parágrafo escrito no avião" }],
  });
});

it("com rede e a gravação fora do ar, a captura guardada entra na lista e no número", async () => {
  const { rede, abrir } = mac();
  const { porta } = abrir();
  rede.estado = "so_leitura";

  await naFila(porta.enviar(criar(novoId(), "Ideia guardada")));

  expect(JSON.stringify(await porta.consultar("capturas"))).toContain("Ideia guardada");
  expect(await porta.consultar("contagemDeCapturas")).toEqual({ pendentes: 1 });
});

it("o que já chegou e perdeu o recibo não conta duas vezes", async () => {
  const { api, rede, abrir } = mac();
  const { porta } = abrir();
  const criacao = criar(novoId(), "Uma vez só");
  api.tratar(criacao);
  rede.estado = "so_leitura";

  await naFila(porta.enviar(criacao));

  expect(await porta.consultar("contagemDeCapturas")).toEqual({ pendentes: 1 });
  expect(await porta.consultar("capturas")).toMatchObject({
    pendentes: [{ text: "Uma vez só", version: 1 }],
  });
});

it("excluir e arquivar por enviar já saem da lista de pendentes e do número", async () => {
  const { rede, abrir } = mac();
  const { porta } = abrir();
  const [some, guarda] = [novoId(), novoId()];
  await porta.enviar(criar(some, "Para excluir"));
  await porta.enviar(criar(guarda, "Para arquivar"));
  rede.estado = "so_leitura";

  await naFila(porta.enviar(operacao("excluirCaptura", some, {}, { observed_version: 1 })));
  await naFila(
    porta.enviar(
      operacao(
        "editarCaptura",
        guarda,
        { archived: { seen: false, next: true } },
        { observed_version: 1 },
      ),
    ),
  );

  expect(await porta.consultar("capturas")).toMatchObject({
    pendentes: [],
    arquivadas: [{ text: "Para arquivar" }],
  });
  expect(await porta.consultar("contagemDeCapturas")).toEqual({ pendentes: 0 });
});

it("com rede e o armazém deste Mac fechado, a captura ainda chega ao serviço", async () => {
  const { api, abrir } = mac({ armazemFalha: () => true });
  const { porta } = abrir();
  const id = novoId();

  await porta.enviar(criar(id, "Com internet"));

  expect(api.capturas.get(id)?.text).toBe("Com internet");
});

it("sem rede e sem armazém, a recusa diz o motivo e o texto fica com quem escreveu", async () => {
  const { api, rede, abrir } = mac({ armazemFalha: () => true });
  const { porta } = abrir();
  rede.estado = "fora";

  const erro = await porta.enviar(criar(novoId(), "Sem onde guardar")).then(
    () => null,
    (falha: unknown) => falha,
  );

  expect((erro as FalhaDeDados).codigo).toBe("sem_armazem");
  expect((erro as Error).message).toContain("Copie o texto");
  expect(api.capturas.size).toBe(0);
});

it("a captura guardada sai quando o armazém volta, sem reabrir o app", async () => {
  let fechado = false;
  const { api, abrir } = mac({ armazemFalha: () => fechado });
  const id = novoId();
  // O app fechou entre guardar e enviar.
  const antes = abrir();
  await antes.motor.adotar(TITULAR, criar(id, "Fechou no meio"));
  antes.motor.encerrar();
  // Reabre com a chave ainda fechada, e ela abre logo depois.
  fechado = true;
  const { motor, porta } = abrir();
  await new Promise((pronto) => setTimeout(pronto, 5));
  fechado = false;

  await porta.consultar("capturas");
  await motor.sincronizar();

  expect(api.capturas.get(id)?.text).toBe("Fechou no meio");
});
