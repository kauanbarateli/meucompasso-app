/**
 * Uma tarefa do ClickUp e a escrita dela, para a operação externa confirmada (ADR 0109). O ClickUp
 * não tem escrita condicional nem chave contra pedido repetido: antes de gravar, o conector lê; e a
 * prova de que gravou é o estado pedido estar lá, porque pôr o mesmo valor de novo não duplica nada.
 */
import type { Conector, Conferencia, PedidoExterno, RespostaExterna } from "../operacao.ts";
import {
  conferirPublicacaoClickUp,
  executarPublicacaoClickUp,
  sinalDaLeitura,
} from "./publicacao.ts";
import type { TransporteClickUp } from "./tarefas.ts";

const API = "https://api.clickup.com/api/v2";
/** Espera sugerida quando a leitura de antes falhou: nada foi gravado. */
const ESPERA_DA_LEITURA = 60;
/** A leitura de antes do envio falhou sem pedido de espera: adia igual, com outro motivo. */
const SEM_RESPOSTA = {
  situacao: "limite_de_uso",
  esperarSegundos: ESPERA_DA_LEITURA,
  semResposta: true,
} as const;

/** Os campos que a alteração leva. Prazo é o instante em milissegundos, como a origem o escreve. */
export type CampoDaAlteracao = "situacao" | "prazo" | "descricao" | "responsaveis";

export interface TarefaAgora {
  id: string;
  titulo: string;
  responsaveis: readonly string[];
  lista: string;
  situacao: string;
  tipo: string;
  prazo: string | null;
  fechadaEm: string | null;
  /** O texto corrido, como a lista o mostra. */
  descricao: string;
  /** A descrição com a formatação: é o que se edita e o que se grava. */
  markdown: string;
  /** Muda a cada alteração na origem. */
  atualizadaEm: string | null;
}

export interface SituacaoDaLista {
  nome: string;
  tipo: string;
}

export type Leitura<T> =
  | { situacao: "ok"; dados: T }
  | { situacao: "sem_acesso" }
  | { situacao: "limite"; esperarSegundos: number };

interface Chamada {
  acesso: string;
  sinal: AbortSignal;
  transportar: TransporteClickUp;
}

const objeto = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
  return v as Record<string, unknown>;
};
const texto = (v: unknown) => {
  if (typeof v !== "string" || !v) throw new Error();
  return v;
};
const opcional = (v: unknown) => (typeof v === "string" && v ? v : null);

const segundosDeEspera = (resposta: Response) => {
  const valor = resposta.headers.get("retry-after");
  return valor && /^\d{1,6}$/.test(valor) ? Number(valor) : ESPERA_DA_LEITURA;
};

async function ler<T>(
  { acesso, sinal, transportar }: Chamada,
  caminho: string,
  interpretar: (valor: Record<string, unknown>) => T,
): Promise<Leitura<T>> {
  try {
    const resposta = await transportar(
      new Request(`${API}/${caminho}`, {
        headers: { authorization: acesso },
        redirect: "error",
        signal: sinal,
      }),
    );
    // Apagada ou fora do alcance da conta: a resposta é a mesma, e nada se grava.
    if ([401, 403, 404].includes(resposta.status)) return { situacao: "sem_acesso" };
    if (resposta.status === 429) {
      return { situacao: "limite", esperarSegundos: segundosDeEspera(resposta) };
    }
    if (!resposta.ok) throw new Error();
    return { situacao: "ok", dados: interpretar(objeto(await resposta.json())) };
  } catch {
    // O provedor pode repetir credencial e conteúdo particular no erro.
    throw new Error("Não foi possível consultar o serviço de tarefas.");
  }
}

export function lerTarefaClickUp(chamada: Chamada & { tarefa: string }) {
  const caminho = `task/${encodeURIComponent(chamada.tarefa)}?include_markdown_description=true`;
  return ler(chamada, caminho, (linha): TarefaAgora => {
    const estado = objeto(linha.status);
    const descricao = typeof linha.description === "string" ? linha.description : "";
    if (!Array.isArray(linha.assignees)) throw new Error();
    const responsaveis = linha.assignees.map((item) => {
      const id = objeto(item).id;
      if ((typeof id !== "number" && typeof id !== "string") || !String(id)) throw new Error();
      return String(id);
    });
    return {
      id: texto(linha.id),
      titulo: texto(linha.name),
      responsaveis: responsaveis.sort(),
      lista: texto(objeto(linha.list).id),
      // O esquema da tarefa não marca a situação como obrigatória.
      situacao: opcional(estado.status) ?? "Sem situação",
      tipo: typeof estado.type === "string" ? estado.type : "unknown",
      prazo: opcional(linha.due_date),
      fechadaEm: opcional(linha.date_closed),
      descricao,
      markdown:
        typeof linha.markdown_description === "string" ? linha.markdown_description : descricao,
      atualizadaEm: opcional(linha.date_updated),
    };
  });
}

/** Os membros do espaço e a identidade pertencem à conexão usada para esta leitura. */
export async function lerPessoasClickUp(chamada: Chamada & { workspace: string }) {
  const identidade = await ler(chamada, "user", (resposta) => String(objeto(resposta.user).id));
  if (identidade.situacao !== "ok") return identidade;
  const equipes = await ler(chamada, "team", (resposta) => {
    if (!Array.isArray(resposta.teams)) throw new Error();
    const equipe = resposta.teams.map(objeto).find((item) => String(item.id) === chamada.workspace);
    if (!equipe || !Array.isArray(equipe.members)) throw new Error();
    return equipe.members.flatMap((item) => {
      const usuario = objeto(objeto(item).user);
      // Sem número, a pessoa não serve de responsável; a especificação não o promete.
      if (usuario.id === undefined) return [];
      const id = String(usuario.id);
      if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id))) throw new Error();
      return {
        id,
        nome:
          typeof usuario.username === "string" && usuario.username
            ? usuario.username
            : `Pessoa ${id}`,
      };
    });
  });
  if (equipes.situacao !== "ok") return equipes;
  return {
    situacao: "ok" as const,
    dados: { identidade: identidade.dados, pessoas: equipes.dados },
  };
}

/** As situações que a lista da tarefa aceita, na ordem em que a origem as mostra. */
export function listarSituacoesClickUp(chamada: Chamada & { lista: string }) {
  return ler(chamada, `list/${encodeURIComponent(chamada.lista)}`, (linha): SituacaoDaLista[] => {
    // O esquema da lista não promete as situações.
    if (linha.statuses === undefined) return [];
    if (!Array.isArray(linha.statuses)) throw new Error();
    return linha.statuses.map((item) => {
      const estado = objeto(item);
      return {
        nome: texto(estado.status),
        tipo: typeof estado.type === "string" ? estado.type : "unknown",
      };
    });
  });
}

const valorDe = (tarefa: TarefaAgora, campo: string) => {
  if (campo === "responsaveis") return JSON.stringify([...tarefa.responsaveis].sort());
  if (campo === "situacao") return tarefa.situacao;
  if (campo === "prazo") return tarefa.prazo;
  if (campo === "descricao") return tarefa.markdown;
  throw new Error("Campo sem escrita.");
};

/** Só o que a pessoa mudou: quem muda o prazo não toca na descrição. */
function corpoDaEscrita(mudancas: PedidoExterno["mudancas"]) {
  const corpo: Record<string, unknown> = {};
  for (const { campo, antes, depois } of mudancas) {
    if (antes === depois) continue;
    if (campo === "responsaveis") {
      const interpretar = (valor: string | null): string[] => {
        const lido: unknown = JSON.parse(valor ?? "null");
        if (
          !Array.isArray(lido) ||
          !lido.every(
            (id) => typeof id === "string" && /^\d+$/.test(id) && Number.isSafeInteger(Number(id)),
          )
        )
          throw new Error("Responsáveis inválidos.");
        return lido;
      };
      const anteriores = interpretar(antes);
      const valor: unknown = JSON.parse(depois ?? "null");
      if (Array.isArray(valor)) {
        const posteriores = interpretar(depois);
        corpo.assignees = {
          add: posteriores.filter((id) => !anteriores.includes(id)).map(Number),
          rem: anteriores.filter((id) => !posteriores.includes(id)).map(Number),
        };
      } else {
        const delta = objeto(valor);
        const adicionar = interpretar(JSON.stringify(delta.add));
        const remover = interpretar(JSON.stringify(delta.rem));
        corpo.assignees = {
          add: adicionar.filter((id) => !anteriores.includes(id)).map(Number),
          rem: remover.filter((id) => anteriores.includes(id)).map(Number),
        };
      }
    } else if (campo === "situacao") corpo.status = depois;
    else if (campo === "prazo") corpo.due_date = depois === null ? null : Number(depois);
    else if (campo === "descricao") corpo.markdown_content = depois ?? "";
    else throw new Error("Campo sem escrita.");
  }
  return corpo;
}

export function criarConectorClickUp(portas: {
  transportar: TransporteClickUp;
  /** Falso: sem conexão ativa ou sem a permissão de alterar, e nada é chamado. */
  comAcesso(
    titular: string,
    conexao: string,
    usar: (acesso: string) => Promise<void>,
  ): Promise<boolean>;
}): Conector {
  const { transportar, comAcesso } = portas;

  async function gravar(chamada: Chamada, pedido: PedidoExterno): Promise<RespostaExterna> {
    const corpo = corpoDaEscrita(pedido.mudancas);
    // Quem revisou e viu que já está como queria não faz nada ser enviado.
    if (!Object.keys(corpo).length) return { situacao: "feito" };
    const resposta = await chamada.transportar(
      new Request(`${API}/task/${encodeURIComponent(pedido.alvo)}`, {
        method: "PUT",
        headers: { authorization: chamada.acesso, "content-type": "application/json" },
        body: JSON.stringify(corpo),
        redirect: "error",
        signal: chamada.sinal,
      }),
    );
    if (resposta.ok) return { situacao: "feito" };
    if ([401, 403, 404].includes(resposta.status)) return { situacao: "sem_permissao" };
    if (resposta.status === 429) {
      return { situacao: "limite_de_uso", esperarSegundos: segundosDeEspera(resposta) };
    }
    // Sem saber se gravou: quem decide é a conferência.
    throw new Error("Escrita sem resposta conhecida.");
  }

  return {
    provedor: "clickup",
    // O ClickUp não diz até quando um pedido sem resposta ainda pode gravar, e isto não foi medido.
    gravaAteMs: null,
    async executar(pedido, sinal) {
      let resposta: RespostaExterna = { situacao: "sem_permissao" };
      await comAcesso(pedido.titular, pedido.conta, async (acesso) => {
        const chamada = { acesso, sinal, transportar };
        if (pedido.tipo === "comentario.criar" || pedido.tipo === "tarefa.criar") {
          resposta = await executarPublicacaoClickUp({ ...chamada, pedido });
          return;
        }
        if (pedido.tipo !== "tarefa.alterar") throw new Error("Operação indisponível.");
        const responsaveis = pedido.mudancas.find(({ campo }) => campo === "responsaveis");
        const depois: unknown = responsaveis ? JSON.parse(responsaveis.depois ?? "null") : null;
        if (
          depois &&
          !Array.isArray(depois) &&
          typeof depois === "object" &&
          objeto(depois).retorno === true
        ) {
          const delta = objeto(depois);
          const identidade = await ler(
            { ...chamada, sinal: sinalDaLeitura(sinal) },
            "user",
            (dados) => String(objeto(dados.user).id),
          ).catch(() => null);
          if (!identidade) {
            resposta = SEM_RESPOSTA;
            return;
          }
          if (identidade.situacao === "limite") {
            resposta = { situacao: "limite_de_uso", esperarSegundos: identidade.esperarSegundos };
            return;
          }
          if (
            identidade.situacao !== "ok" ||
            !Array.isArray(delta.add) ||
            delta.add.length !== 1 ||
            delta.add[0] !== identidade.dados ||
            !Array.isArray(delta.rem) ||
            delta.rem.length
          )
            return;
        }
        const lida = await lerTarefaClickUp({
          ...chamada,
          sinal: sinalDaLeitura(sinal),
          tarefa: pedido.alvo,
        }).catch(() => null);
        if (!lida) {
          resposta = SEM_RESPOSTA;
          return;
        }
        if (lida.situacao === "sem_acesso") return;
        if (lida.situacao === "limite") {
          resposta = { situacao: "limite_de_uso", esperarSegundos: lida.esperarSegundos };
          return;
        }
        const tarefa = lida.dados;
        const mudou =
          (!!pedido.versaoObservada && tarefa.atualizadaEm !== pedido.versaoObservada) ||
          pedido.mudancas.some(({ campo, antes }) => valorDe(tarefa, campo) !== antes);
        resposta = mudou
          ? {
              situacao: "versao_mudou",
              versao: tarefa.atualizadaEm ?? "",
              atual: Object.fromEntries(
                pedido.mudancas.map(({ campo }) => [campo, valorDe(tarefa, campo)]),
              ),
            }
          : await gravar(chamada, pedido);
      });
      return resposta;
    },
    async revalidar(pedido, sinal) {
      let resultado: RespostaExterna = { situacao: "sem_permissao" };
      await comAcesso(pedido.titular, pedido.conta, async (acesso) => {
        resultado = await executarPublicacaoClickUp({
          acesso,
          pedido,
          sinal,
          transportar,
          somenteConferir: true,
        });
      });
      return resultado;
    },
    async conferir(pedido, sinal) {
      if (pedido.tipo === "comentario.criar" || pedido.tipo === "tarefa.criar") {
        let resultado: Conferencia = { situacao: "nao_da_para_provar" };
        await comAcesso(pedido.titular, pedido.conta, async (acesso) => {
          resultado = await conferirPublicacaoClickUp({ acesso, pedido, sinal, transportar });
        });
        return resultado;
      }
      if (pedido.tipo !== "tarefa.alterar") return { situacao: "nao_da_para_provar" };
      let conferencia: Conferencia = { situacao: "nao_da_para_provar" };
      await comAcesso(pedido.titular, pedido.conta, async (acesso) => {
        const lida = await lerTarefaClickUp({ acesso, sinal, transportar, tarefa: pedido.alvo });
        if (lida.situacao !== "ok") return;
        const tarefa = lida.dados;
        const igualA = (lado: "antes" | "depois") =>
          pedido.mudancas.every((mudanca) => {
            if (lado === "depois" && mudanca.campo === "responsaveis") {
              const alvo: unknown = JSON.parse(mudanca.depois ?? "null");
              if (!Array.isArray(alvo) && alvo && typeof alvo === "object") {
                const delta = objeto(alvo);
                if (!Array.isArray(delta.add) || !Array.isArray(delta.rem)) return false;
                return (
                  delta.add.every((id) => tarefa.responsaveis.includes(id)) &&
                  delta.rem.every((id) => !tarefa.responsaveis.includes(id))
                );
              }
            }
            return valorDe(tarefa, mudanca.campo) === mudanca[lado];
          });
        if (igualA("depois")) conferencia = { situacao: "encontrado" };
        else if (
          igualA("antes") &&
          (!pedido.versaoObservada || tarefa.atualizadaEm === pedido.versaoObservada)
        ) {
          conferencia = { situacao: "nada_mudou" };
        }
      });
      return conferencia;
    },
  };
}
