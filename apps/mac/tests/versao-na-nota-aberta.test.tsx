/**
 * A fila do Mac leva uma edição que o serviço recusa, com a nota aberta. Motor, armazém em
 * memória, porta das notas e memória das notas abertas são os de verdade; o serviço é um
 * simulador que recusa versão antiga e quem cita operação recusada. Só dados sintéticos.
 */
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { documentoDoTexto } from "@app/notas/dominio";
import { useEdicoes } from "@app/notas/interface";
import { catalogoLocalDeNotas } from "@app/notas/local";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ligarNotasAoMotor } from "../pacote/notas-do-motor.ts";

const TITULAR = "conta-sintetica";
const AGORA = "2026-03-16T12:00:00.000Z";
const ANTES = documentoDoTexto("Antes");
const NO_NAVEGADOR = documentoDoTexto("No navegador");
let contador = 0;
const novoId = () => `00000000-0000-4000-8000-${String(++contador).padStart(12, "0")}`;

// biome-ignore lint/suspicious/noExplicitAny: envelopes sintéticos da sonda.
type Qualquer = any;

/** Entrega ao teste a memória das notas abertas, como a tela a recebe. */
function Memoria({ aoMontar }: { aoMontar: (edicoes: ReturnType<typeof useEdicoes>) => void }) {
  aoMontar(useEdicoes());
  return null;
}

/** Um Mac com a nota na cópia, na versão 1, e ela aberta na tela. */
async function macComANotaAberta() {
  const id = novoId();
  const rede = { fora: false };
  const recebidos: Qualquer[] = [];
  const recibos = new Map<string, Qualquer>();
  const servico = { version: 1, content: ANTES };
  /** As versões que já foram escolhidas: não recebem mais texto. */
  const escolhidas = new Set<string>();
  const tratar = (op: Qualquer) => {
    const guardado = recibos.get(op.operation_id);
    if (guardado) return guardado;
    recebidos.push(op);
    let [result, code, version]: [string, string | null, number] = ["applied", null, 1];
    if (escolhidas.has(op.entity_id)) {
      [result, code] = ["conflict", "versao_antiga"];
    } else if (op.entity_id === id) {
      const previa = op.after ? recibos.get(op.after) : null;
      const observada = previa ? previa.version : op.observed_version;
      if (previa && previa.result !== "applied") {
        [result, code] = ["conflict", "operacao_anterior_sem_efeito"];
      } else if (observada !== servico.version) {
        [result, code] = ["conflict", "versao_antiga"];
      } else {
        servico.version += 1;
        if (op.changes.content) servico.content = op.changes.content.next;
      }
      version = servico.version;
    }
    const recibo = {
      contract: "sync/v1",
      operation_id: op.operation_id,
      entity_id: op.entity_id,
      result,
      code,
      message: null,
      version,
      change_number: result === "applied" ? recebidos.length : null,
      recorded_at: AGORA,
      conflicts: [],
      last_change: null,
    };
    recibos.set(op.operation_id, recibo);
    return recibo;
  };
  const cair = () => {
    if (rede.fora) throw new FalhaDeDados("sem_internet", "Sem internet.");
  };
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
          changes: [
            {
              type: "nota",
              entity_id: id,
              version: servico.version,
              operation: "upsert",
              fields: {
                title: "",
                content: servico.content,
                first_line: "",
                notebook_id: null,
                archived: false,
                created_at: AGORA,
                changed_at: AGORA,
              },
            },
          ],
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
  await motor.sincronizar();
  const porta = ligarNotasAoMotor(
    {
      conta: TITULAR,
      async consultar() {
        cair();
        return { items: [], mais: false };
      },
      async enviar(operacao: Qualquer) {
        cair();
        return tratar(operacao);
      },
    } as Qualquer,
    { ...motor, retomar: () => {}, temLeituraConferida: async () => true } as Qualquer,
    () => true,
    () => rede.fora,
  );

  let edicoes!: ReturnType<typeof useEdicoes>;
  renderToStaticMarkup(
    <ProvedorDoCliente
      dados={porta as PortaDeDados}
      navegacao={{ endereco: "/notas", irPara: () => {} } as Qualquer}
      relogio={{ agora: () => AGORA } as Qualquer}
      ids={{ novo: novoId } as Qualquer}
    >
      <Memoria
        aoMontar={(lida) => {
          edicoes = lida;
        }}
      />
    </ProvedorDoCliente>,
  );
  /** O que `abrir` da tela faz depois de ler a nota no serviço. */
  const reabrir = () =>
    edicoes.abrir({ id, title: "", notebook_id: null, ...servico }, AGORA).salvamento;

  return {
    motor,
    reabrir,
    guardadas: () => recebidos.filter(({ command }) => command === "guardarVersaoDaNota"),
    organizadas: () => recebidos.filter(({ command }) => command === "organizarNota"),
    escolherNoNavegador() {
      for (const { command, entity_id } of recebidos) {
        if (command === "guardarVersaoDaNota") escolhidas.add(entity_id);
      }
    },
    async escrever(texto: string) {
      const { salvamento } = edicoes.notas.get(id) ?? { salvamento: reabrir() };
      salvamento.digitar({ title: "", content: documentoDoTexto(texto) });
      await salvamento.salvarJa();
    },
    async mover(destino: string) {
      await edicoes.notas.get(id)?.salvamento.mover(destino);
    },
    mudarNoNavegador() {
      servico.version += 1;
      servico.content = NO_NAVEGADOR;
    },
    cairARede() {
      rede.fora = true;
    },
    /** O que o app faz: tenta a fila, roda o motor e, ao fim da rodada, converte as recusadas. */
    async voltarARede() {
      rede.fora = false;
      await porta.retomar().catch(() => {});
      await motor.sincronizar();
      await porta.retomar().catch(() => {});
      await motor.sincronizar();
    },
  };
}

/** Editada sem internet com a janela aberta, e mudada uma vez no navegador nesse meio. */
async function recusadaPelaFila() {
  const mac = await macComANotaAberta();
  mac.reabrir();
  mac.cairARede();
  await mac.escrever("No Mac");
  mac.mudarNoNavegador();
  await mac.voltarARede();
  return mac;
}

it("a edição recusada pela fila vira uma versão", async () => {
  const { guardadas } = await recusadaPelaFila();

  expect(guardadas()).toMatchObject([
    { changes: { content: { next: documentoDoTexto("No Mac") } } },
  ]);
});

it("depois da escolha, a nota reaberta mostra o texto que ficou nela", async () => {
  const { reabrir } = await recusadaPelaFila();

  // "Ficar com a da nota" não muda a nota: ela continua na versão 2, com o texto do navegador.
  expect(reabrir().rascunho().content).toBe(NO_NAVEGADOR);
});

it("escrever depois da escolha, num aparelho só, não abre outra comparação", async () => {
  const { reabrir, escrever, guardadas } = await recusadaPelaFila();
  reabrir();

  await escrever("Continuo depois de escolher");

  expect(guardadas()).toHaveLength(1);
});

it("a rede cai de novo com a nota aberta, e o texto novo também vira versão", async () => {
  const { motor, escrever, cairARede, voltarARede, guardadas } = await recusadaPelaFila();
  cairARede();
  await escrever("No Mac, mais um parágrafo");
  await voltarARede();

  expect(guardadas().at(-1)?.changes.content.next).toBe(
    documentoDoTexto("No Mac, mais um parágrafo"),
  );
  expect((await motor.visao()).pendencias.filter((p) => p.estado === "conflito")).toEqual([]);
});

it("editar e mover a nota sem internet também leva à comparação", async () => {
  const { reabrir, escrever, mover, cairARede, mudarNoNavegador, voltarARede, guardadas } =
    await macComANotaAberta();
  reabrir();
  cairARede();
  await escrever("No Mac");
  await mover(novoId());
  mudarNoNavegador();
  await voltarARede();

  expect(guardadas()).toHaveLength(1);
});

it("o que se moveu junto do texto recusado sai depois, e a nota muda de caderno", async () => {
  const { motor, reabrir, escrever, mover, cairARede, mudarNoNavegador, voltarARede, organizadas } =
    await macComANotaAberta();
  reabrir();
  cairARede();
  await escrever("No Mac");
  const caderno = novoId();
  await mover(caderno);
  mudarNoNavegador();
  await voltarARede();
  await voltarARede();

  expect(organizadas().at(-1)?.changes.notebook_id.next).toBe(caderno);
  expect((await motor.visao()).pendencias.filter((p) => p.estado === "conflito")).toEqual([]);
});

it("a outra versão já escolhida não recebe o texto: ele ganha uma nova", async () => {
  const { motor, escrever, cairARede, voltarARede, guardadas, escolherNoNavegador } =
    await recusadaPelaFila();
  escolherNoNavegador();
  cairARede();
  await escrever("No Mac, depois da escolha");
  await voltarARede();
  await voltarARede();

  const [primeira, , nova] = guardadas();
  expect(nova?.entity_id).not.toBe(primeira?.entity_id);
  expect(nova?.changes.content.next).toBe(documentoDoTexto("No Mac, depois da escolha"));
  expect((await motor.visao()).pendencias.filter((p) => p.estado === "conflito")).toEqual([]);
});
