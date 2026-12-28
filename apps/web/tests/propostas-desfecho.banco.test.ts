/**
 * A proposta externa quando o pedido já saiu, o acesso do agente venceu ou a limpeza largou a
 * operação (ADR 0127). Operações e fila de verdade; a ação e o provedor são sintéticos, e o
 * provedor nunca é chamado.
 */
import { randomFillSync } from "node:crypto";
import { criarPropostas, moduloDoAssistente } from "@app/assistente/servidor";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { contaNoServidor } from "@app/conta/servidor";
import type { Contexto, ModuloDeclarado } from "@app/servidor/modulo";
import { criarOperacoes, type Operacoes } from "@app/servidor/operacoes";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";

const DIA = 24 * 60 * 60_000;
const ACESSO = "a".repeat(43);

let ambiente: Ambiente;
let operacoes: Operacoes;
let assistente: ModuloDeclarado;
let propostas: ReturnType<typeof criarPropostas>;
let chamadas = 0;

beforeAll(async () => {
  const relogio = { agora: () => ambiente.relogio.agora() };
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const semResposta = async () => {
    chamadas++;
    throw new Error("O provedor não devia ser chamado.");
  };
  operacoes = criarOperacoes({
    banco: { comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho) },
    conectores: [
      { provedor: "exemplo", gravaAteMs: 0, executar: semResposta, conferir: semResposta },
    ],
    chave: "chave-sintetica",
    ids,
    relogio: async () => ambiente.relogio.agora(),
  });
  const opcoes = {
    modulos: [
      {
        ...contaNoServidor,
        id: "exemplo",
        acoes: [
          {
            nome: "exemplo.avisar",
            risco: "externa" as const,
            capacidadeDeAgente: "externo.propor",
            descricao: "Avisar um serviço sintético.",
            entrada: z.strictObject({ assunto: z.string().min(1) }),
            conferir: async (_: Contexto, { assunto }: { assunto: string }) => ({
              chave: `exemplo.avisar:${assunto.trim()}`,
              resumo: {
                titulo: "Avisar",
                destino: "Exemplo",
                consequencia: "Nada real.",
                campos: [],
              },
            }),
            comando: async () => {
              throw new Error("Não usado.");
            },
          },
        ],
      },
    ],
    ids,
    operacoes,
  };
  propostas = criarPropostas(opcoes);
  assistente = moduloDoAssistente({ fontes: [], conexoes: [] }, opcoes);
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, assistente, operacoes.modulo],
    conta: contaNoServidor,
  });
});
afterAll(() => ambiente?.fechar());

const naPessoa = <T>(p: Pessoa, fazer: (contexto: Contexto) => Promise<T>) =>
  ambiente.banco.comoPessoa(p.titular, (banco) =>
    fazer({
      banco,
      titular: p.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: ambiente.relogio.agora(),
      temCapacidade: () => true,
    }),
  );

/** A proposta com a operação preparada, como a deixa a janela da origem. */
async function preparada(
  p: Pessoa,
  origem: Parameters<typeof propostas.propor>[1]["origem"] = { tipo: "assistente" },
) {
  const id = ambiente.novoId();
  const operacao = ambiente.novoId() as Id;
  const feita = await naPessoa(p, (contexto) =>
    propostas.propor(contexto, {
      id,
      origem,
      acao: "exemplo.avisar",
      entrada: { assunto: `Assunto ${id}` },
    }),
  );
  expect(feita).toMatchObject({ estado: "pendente" });
  await naPessoa(p, (contexto) =>
    operacoes.propor(contexto, {
      id: operacao,
      tipo: "exemplo.avisar",
      provedor: "exemplo",
      conta: ambiente.novoId() as Id,
      conteudo: {
        service: "Exemplo",
        title: "Avisar",
        action: "Avisar",
        account: "Conta sintética",
        target: "alvo",
        destination: "Destino sintético",
        changes: [{ field: "Assunto", before: null, after: "Sintético" }],
        consequence: "Nada real.",
        undoable: false,
        observed_version: null,
      },
    }),
  );
  await ambiente.comoAdmin(
    "UPDATE assistant_proposals SET operation_id = $3 WHERE owner_id = $1 AND id = $2",
    [p.titular, id, operacao],
  );
  return { id, operacao };
}

async function confirmarNaJanela(p: Pessoa, operacao: string) {
  const { version, seal } = (await p.consulta("detalheDaOperacao", { id: operacao })).corpo.data;
  const resposta = await p.comando("confirmarOperacao", {
    entity_id: operacao,
    observed_version: version,
    changes: {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: seal, next: seal },
      expired: { seen: false, next: false },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
}

const gravada = async (p: Pessoa, id: string) =>
  (
    await ambiente.comoAdmin<{ state: string }>(
      "SELECT state FROM assistant_proposals WHERE owner_id = $1 AND id = $2",
      [p.titular, id],
    )
  )[0]?.state;
const daOperacao = async (p: Pessoa, id: string) =>
  (
    await ambiente.comoAdmin<{ status: string }>(
      "SELECT status FROM external_operations WHERE owner_id = $1 AND id = $2",
      [p.titular, id],
    )
  )[0]?.status;
/** A fila que desistiu sem gravar o salto. */
const largar = (p: Pessoa) =>
  ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1", [p.titular]);
const fila = (modulos: ModuloDeclarado[]) => criarExecutor({ ...ambiente.fontes, modulos });

/** Confirmada na janela, e a conversa apagada com ela "Enviando". */
async function enviandoSemPedido() {
  const p = await ambiente.pessoa();
  const conversa = ambiente.novoId() as Id;
  const feita = await preparada(p, { tipo: "assistente", conversa });
  await confirmarNaJanela(p, feita.operacao);
  expect(await gravada(p, feita.id)).toBe("enviando");
  await naPessoa(p, (contexto) => propostas.apagarPropostasDaConversa(contexto, conversa));
  return { p, ...feita };
}

async function listada(p: Pessoa, id: string) {
  const { status, corpo } = await p.consulta("propostasDoAssistente");
  expect(status).toBe(200);
  return corpo.data.proposals.find((item: { id: string }) => item.id === id);
}

it("a operação que volta sem o pedido encerra a proposta, e a lista continua abrindo", async () => {
  const { p, id, operacao } = await enviandoSemPedido();
  // A confirmação vence antes de a fila chegar: a operação volta a proposta, sem chamada.
  ambiente.relogio.avancar(11 * 60_000);
  await fila([operacoes.modulo]).executar();

  expect(await gravada(p, id)).toBe("cancelada");
  expect(await daOperacao(p, operacao)).toBe("canceled");
  expect(await listada(p, id)).toMatchObject({ state: "cancelada", seal: null, summary: null });
  expect(chamadas).toBe(0);
});

it("sem o aviso da volta, a lista também não confere o pedido vazio", async () => {
  const { p, id } = await enviandoSemPedido();
  await largar(p);

  expect(await listada(p, id)).toMatchObject({ state: "cancelada", seal: null, summary: null });
});

it("a limpeza que larga a operação avisa a proposta: confirmada não fica enviando", async () => {
  const p = await ambiente.pessoa();
  const confirmada = await preparada(p);
  const esperando = await preparada(p);
  await confirmarNaJanela(p, confirmada.operacao);
  await largar(p);
  // Os 30 da proposta e o dia de folga da limpeza. O corte é estrito: com 31 não a alcança.
  ambiente.relogio.avancar(32 * DIA);

  await fila([operacoes.modulo]).limpar();

  expect(await daOperacao(p, confirmada.operacao)).toBe("canceled");
  expect(await gravada(p, confirmada.id)).toBe("nao_feita");
  // A que ninguém confirmou segue como estava.
  expect(await gravada(p, esperando.id)).toBe("pendente");
  expect(chamadas).toBe(0);
});

it("o acesso vencido cancela a preparada e desiste da operação, mas não a confirmada", async () => {
  const p = await ambiente.pessoa();
  await ambiente.comoAdmin(
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
     VALUES ($1, 'agente-codex', $2, 'Codex', 'mcp', $3)`,
    [p.titular, ACESSO, ambiente.relogio.agora()],
  );
  const agente = { tipo: "agente" as const, acesso: ACESSO, cliente: "agente-codex" as const };
  const esperando = await preparada(p, agente);
  const confirmada = await preparada(p, agente);
  await confirmarNaJanela(p, confirmada.operacao);
  // Como se o desfecho não tivesse sido gravado: a limpeza pergunta à operação.
  await ambiente.comoAdmin(
    "UPDATE assistant_proposals SET state = 'pendente' WHERE owner_id = $1 AND id = $2",
    [p.titular, confirmada.id],
  );
  ambiente.relogio.avancar(31 * DIA);

  // Só a limpeza do assistente: a das operações, que também vence aos 30 dias, não entra.
  await fila([assistente]).limpar();

  expect(await gravada(p, esperando.id)).toBe("cancelada");
  expect(await daOperacao(p, esperando.operacao)).toBe("canceled");
  expect(await gravada(p, confirmada.id)).not.toBe("cancelada");
  expect(await daOperacao(p, confirmada.operacao)).toBe("confirmed");
});
