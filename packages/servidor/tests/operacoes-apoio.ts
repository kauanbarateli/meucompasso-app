/** Ambiente das suítes de operação externa: a API de sempre, com o relógio que o teste move. */
import { criarSimulador, type Simulador } from "../../conectores/simulador.ts";
import { type Ambiente, abrirAmbiente, type Pessoa } from "../../testes/ambiente.ts";
import { criarOperacoes, type Operacoes, type Proposta } from "../operacoes.ts";
import { criarExecutor } from "../trabalhos.ts";
import { contaDeTeste } from "./apoio.ts";

export interface Cena {
  ambiente: Ambiente;
  operacoes: Operacoes;
  /** Trocado a cada teste: conta só as chamadas dele. */
  simulador: Simulador;
  /** Um passo da fila: cuida de tudo o que venceu. */
  executar(): Promise<void>;
  novoSimulador(opcoes?: Parameters<typeof criarSimulador>[0]): Simulador;
}

export async function abrirOperacoes({
  depoisDeGravar,
  ...opcoes
}: {
  prazoDaChamadaMs?: number;
  /** Roda depois de cada transação curta da execução, com o que ela devolveu. */
  depoisDeGravar?: (devolvido: unknown) => Promise<void>;
} = {}): Promise<Cena> {
  let ambiente: Ambiente | null = null;
  const aberto = () => ambiente as Ambiente;
  let simulador = criarSimulador();
  const operacoes = criarOperacoes({
    ...opcoes,
    banco: {
      async comoPessoa(titular, trabalho) {
        const devolvido = await aberto().banco.comoPessoa(titular, trabalho);
        await depoisDeGravar?.(devolvido);
        return devolvido;
      },
    },
    conectores: [
      {
        provedor: "simulador",
        get gravaAteMs() {
          return simulador.gravaAteMs;
        },
        executar: (pedido, sinal) => simulador.executar(pedido, sinal),
        conferir: (pedido, sinal) => simulador.conferir(pedido, sinal),
      },
    ],
    chave: "chave-de-teste",
    ids: { novo: () => aberto().novoId() },
    relogio: async () => aberto().relogio.agora(),
  });
  ambiente = await abrirAmbiente({ modulos: [operacoes.modulo], conta: contaDeTeste });
  return {
    ambiente,
    operacoes,
    get simulador() {
      return simulador;
    },
    executar: () => criarExecutor(aberto().fontes).executar(),
    novoSimulador(dados) {
      simulador = criarSimulador(dados);
      return simulador;
    },
  };
}

export const CONTEUDO = {
  service: "Simulador",
  title: "Revisar o texto sintético",
  action: "Concluir",
  account: "conta.sintetica@exemplo.invalid",
  target: "tarefa-externa-1",
  destination: "Tarefa sintética, lista Exemplo",
  changes: [{ field: "Status", before: "Aberta", after: "Concluída" }],
  consequence: "Quem acompanha a tarefa é avisado.",
  undoable: false,
  observed_version: "1",
} satisfies Proposta["conteudo"];

export async function propor(
  { ambiente, operacoes }: Cena,
  pessoa: Pessoa,
  outros: Partial<Proposta> = {},
) {
  const proposta: Proposta = {
    id: ambiente.novoId(),
    tipo: "tarefa.alterar",
    provedor: "simulador",
    conta: ambiente.novoId(),
    conteudo: CONTEUDO,
    ...outros,
  };
  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    operacoes.propor(
      { banco, titular: pessoa.titular, fuso: "UTC" as never, agora: ambiente.relogio.agora() },
      proposta,
    ),
  );
  return proposta.id;
}

export const detalhe = async (pessoa: Pessoa, id: string) =>
  (await pessoa.consulta("detalheDaOperacao", { id })).corpo.data;

export type Visto = { version: number; seal: string | null };

/** O que a janela manda: o identificador e o resumo do que a pessoa conferiu. */
export const envelopeDeConfirmacao = (pessoa: Pessoa, id: string, visto: Visto) =>
  pessoa.envelope("confirmarOperacao", {
    entity_id: id,
    observed_version: visto.version,
    changes: {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: visto.seal, next: visto.seal },
      expired: { seen: false, next: false },
    },
  });

export async function confirmar(pessoa: Pessoa, id: string, visto?: Visto) {
  const conferido = visto ?? (await detalhe(pessoa, id));
  return pessoa.enviar(envelopeDeConfirmacao(pessoa, id, conferido));
}

/** Um comando que só leva a situação. */
export async function mudarSituacao(
  pessoa: Pessoa,
  id: string,
  comando: "cancelarOperacao" | "encerrarOperacao" | "reproporOperacao",
  next: "canceled" | "done" | "proposed",
) {
  const { version, status } = await detalhe(pessoa, id);
  return pessoa.comando(comando, {
    entity_id: id,
    observed_version: version,
    changes: { status: { seen: status, next } },
  });
}

export const renovar = async (pessoa: Pessoa, id: string) =>
  pessoa.comando("conferirOperacaoDeNovo", {
    entity_id: id,
    observed_version: (await detalhe(pessoa, id)).version,
    changes: { expired: { seen: true, next: false } },
  });

export const trabalhosDe = (cena: Cena, id: string) =>
  cena.ambiente.comoAdmin<{ status: string; connection_id: string | null }>(
    "SELECT status, connection_id FROM jobs WHERE entity_id = $1 ORDER BY seq",
    [id],
  );

/** Proposta confirmada, com o trabalho na fila. */
export async function confirmada(cena: Cena, pessoa: Pessoa, outros: Partial<Proposta> = {}) {
  const id = await propor(cena, pessoa, outros);
  const resposta = await confirmar(pessoa, id);
  if (resposta.corpo.receipt?.result !== "applied") throw new Error("Não confirmou.");
  return id;
}
