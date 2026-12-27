/**
 * O servidor MCP dos agentes de fora (MC26-01, ADR 0125): Streamable HTTP sem estado. Há dois
 * tipos de ferramenta. A de consulta é uma consulta que um módulo declarou, feita pelo mesmo
 * caminho da API, com a sessão do agente: a capacidade, o aceite, o módulo desligado e o titular
 * são conferidos onde sempre foram. A de propor entrega o pedido à porta das ações propostas (ADR
 * 0127); nada se executa nem se confirma por aqui.
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Instante, Relogio } from "@app/base/tempo";
import { instante } from "@app/base/tempo";
import { z } from "zod";
import type { Api } from "./api.ts";
import type { Banco } from "./banco.ts";
import type { Sessao } from "./identidade.ts";
import { exigirModuloLigado, type Interruptores } from "./interruptores.ts";
import { contaComAceite, type ExigenciaDaConta } from "./lib/aceite.ts";
import { podeAlcancar } from "./lib/acesso.ts";
import { agente } from "./lib/aplicativos.ts";
import { contarChamada } from "./lib/limite-de-agente.ts";
import { Recusa } from "./lib/recusa.ts";
import type { Contexto, ModuloNoServidor } from "./modulo.ts";

/** O que o servidor MCP usa da porta das ações propostas; quem a monta entrega a do Assistente. */
export interface PropostasDosAgentes {
  acoesDisponiveis(contexto: Contexto): Promise<
    readonly {
      nome: string;
      capacidade: string | null;
      descricao: string;
      esquema: object;
    }[]
  >;
  propor(
    contexto: Contexto,
    pedido: {
      id: string;
      origem: { tipo: "agente"; acesso: string; cliente: "agente-claude-code" | "agente-codex" };
      acao: string;
      entrada: Record<string, unknown>;
    },
  ): Promise<{ id: Id; estado: string } | { recusa: { code: string; message: string } }>;
}

export interface FontesDosAgentes extends ExigenciaDaConta {
  propostas?: PropostasDosAgentes | undefined;
  ids: GeradorDeIds;
  /** Faz o trabalho gravado rodar já, como depois de um comando. */
  gatilho?: (() => void) | undefined;
  origem: string;
  modulos: readonly ModuloNoServidor[];
  banco: Banco;
  relogio: Relogio;
  interruptores?: Pick<Interruptores, "exigirModulo"> | undefined;
  identidade: {
    sessaoDe(pedido: Request, agora: Instante, opcoes: { deAgente: true }): Promise<Sessao | null>;
  };
  apiDaSessao(sessao: Sessao): Pick<Api, "tratar">;
  /** Módulos sem os quais nenhuma ferramenta aparece: a pessoa desligou o uso por IA. */
  exige?: readonly ModuloNoServidor[];
}

const VERSOES = ["2025-11-25", "2025-06-18", "2025-03-26"];
const CORPO_MAXIMO = 32 * 1024;

interface Ferramenta {
  nome: string;
  descricao: string;
  consulta: string;
  modulo: ModuloNoServidor;
}

/** Ferramenta só de consulta delegável: a reservada ao aplicativo nunca sai por aqui. */
function ferramentasDeclaradas(modulos: readonly ModuloNoServidor[]) {
  const nomes = new Set<string>();
  return modulos.flatMap((modulo) =>
    (modulo.ferramentas ?? []).map((ferramenta) => {
      const consulta = modulo.consultas[ferramenta.consulta];
      if (!consulta?.capacidade || consulta.entradaNoCorpo || nomes.has(ferramenta.nome))
        throw new Error(`Ferramenta de agente inválida: ${ferramenta.nome}.`);
      nomes.add(ferramenta.nome);
      return { ...ferramenta, modulo };
    }),
  );
}

export function criarServidorDeAgentes(
  fontes: FontesDosAgentes,
): (pedido: Request) => Promise<Response> {
  const ferramentas = ferramentasDeclaradas(fontes.modulos);
  const metadados = `${fontes.origem}/.well-known/oauth-protected-resource`;

  const resposta = (corpo: unknown, status = 200, cabecalhos: Record<string, string> = {}) =>
    corpo === null
      ? new Response(null, { status, headers: { "cache-control": "no-store", ...cabecalhos } })
      : Response.json(corpo, {
          status,
          headers: { "cache-control": "no-store", ...cabecalhos },
        });
  const erro = (id: unknown, code: number, message: string) => ({
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message },
  });
  const resultado = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });

  async function ligado(sessao: Sessao, modulo: ModuloNoServidor) {
    try {
      await fontes.banco.lerComoPessoa(sessao.titular, (banco) =>
        exigirModuloLigado(fontes.interruptores, modulo, { banco, titular: sessao.titular }),
      );
      return true;
    } catch (falha) {
      if (falha instanceof Recusa) return false;
      throw falha;
    }
  }

  /** A transação da pessoa, com o mesmo contexto que a API monta, e as capacidades do agente. */
  async function naPessoa<T>(
    sessao: Sessao,
    escreve: boolean,
    trabalho: (contexto: Contexto) => Promise<T>,
  ) {
    const { capacidades } = sessao;
    const naTransacao = async (banco: Contexto["banco"]) => {
      const dados = await contaComAceite(fontes, banco, sessao.titular);
      return trabalho({
        banco,
        titular: sessao.titular,
        fuso: dados.fuso,
        cadastro: dados.cadastro,
        agora: instante(fontes.relogio.agora()),
        ...(sessao.sessao && { sessao: sessao.sessao }),
        doAplicativo: false,
        temCapacidade: (nome) => capacidades !== "todas" && capacidades.has(nome),
        alcanca: (acesso) => podeAlcancar(sessao, acesso),
      });
    };
    return escreve
      ? fontes.banco.comoPessoa(sessao.titular, naTransacao)
      : fontes.banco.lerComoPessoa(sessao.titular, naTransacao);
  }

  const nomeDaProposta = (acao: string) => `propor_${acao.replaceAll(".", "_")}`;

  /** As ações que este agente pode propor: só as que declaram capacidade, e ele a tem. */
  async function propostasDisponiveis(sessao: Sessao) {
    const { capacidades } = sessao;
    if (!fontes.propostas || capacidades === "todas") return [];
    for (const modulo of fontes.exige ?? []) if (!(await ligado(sessao, modulo))) return [];
    const acoes = await naPessoa(sessao, false, (contexto) =>
      (fontes.propostas as PropostasDosAgentes).acoesDisponiveis(contexto),
    );
    return acoes.filter(({ capacidade }) => capacidade !== null && capacidades.has(capacidade));
  }

  const texto = (id: unknown, conteudo: string, falhou = false) =>
    resultado(id, { content: [{ type: "text", text: conteudo }], isError: falhou });

  async function propor(sessao: Sessao, id: unknown, acao: string, entrada: object) {
    const feita = await naPessoa(sessao, true, (contexto) =>
      (fontes.propostas as PropostasDosAgentes).propor(contexto, {
        id: fontes.ids.novo(),
        origem: {
          tipo: "agente",
          acesso: sessao.aparelho as string,
          cliente: sessao.cliente as "agente-claude-code" | "agente-codex",
        },
        acao,
        entrada: entrada as Record<string, unknown>,
      }),
    );
    if ("recusa" in feita) return texto(id, feita.recusa.message, true);
    fontes.gatilho?.();
    return texto(
      id,
      "Proposta registrada. Nada muda até a pessoa confirmar no aplicativo; você não tem como confirmar.",
    );
  }

  /** As ferramentas que este agente alcança agora. A mesma lista serve à chamada. */
  async function disponiveis(sessao: Sessao): Promise<Ferramenta[]> {
    for (const modulo of fontes.exige ?? []) if (!(await ligado(sessao, modulo))) return [];
    const alcancadas = ferramentas.filter(({ modulo, consulta }) => {
      const operacao = modulo.consultas[consulta];
      return operacao !== undefined && podeAlcancar(sessao, operacao);
    });
    const ligados = new Map<string, boolean>();
    for (const { modulo } of alcancadas)
      if (!ligados.has(modulo.id)) ligados.set(modulo.id, await ligado(sessao, modulo));
    return alcancadas.filter(({ modulo }) => ligados.get(modulo.id));
  }

  const descrever = ({ nome, descricao, consulta, modulo }: Ferramenta) => {
    const { $schema: _, ...inputSchema } = z.toJSONSchema(
      modulo.consultas[consulta]?.entrada as z.ZodType,
      { io: "input", unrepresentable: "any" },
    );
    return {
      name: nome,
      description: descricao,
      inputSchema: { type: "object", ...inputSchema },
      annotations: { readOnlyHint: true, openWorldHint: false },
    };
  };

  async function chamar(sessao: Sessao, id: unknown, parametros: Record<string, unknown>) {
    const argumentos = parametros.arguments ?? {};
    if (typeof argumentos !== "object" || argumentos === null || Array.isArray(argumentos))
      return erro(id, -32602, "Argumentos inválidos.");
    const ferramenta = (await disponiveis(sessao)).find((item) => item.nome === parametros.name);
    if (!ferramenta) {
      const acao = (await propostasDisponiveis(sessao)).find(
        ({ nome }) => nomeDaProposta(nome) === parametros.name,
      );
      // A que não se alcança responde como a que não existe.
      if (!acao) return erro(id, -32602, "Ferramenta desconhecida.");
      return propor(sessao, id, acao.nome, argumentos);
    }
    const url = new URL(`/api/v1/consultas/${ferramenta.consulta}`, fontes.origem);
    for (const [chave, valor] of Object.entries(argumentos)) {
      if (typeof valor !== "string") return erro(id, -32602, "Argumentos inválidos.");
      url.searchParams.set(chave, valor);
    }
    const lida = await fontes.apiDaSessao(sessao).tratar(new Request(url));
    const corpo = (await lida.json()) as { data?: unknown; error?: { message?: string } };
    if (!lida.ok) return texto(id, corpo.error?.message ?? "Não foi possível consultar.", true);
    return texto(id, JSON.stringify(corpo.data ?? null));
  }

  async function listar(sessao: Sessao) {
    const consultas = (await disponiveis(sessao)).map(descrever);
    const propostas = (await propostasDisponiveis(sessao)).map(({ nome, descricao, esquema }) => {
      const { $schema: _, ...inputSchema } = esquema as Record<string, unknown>;
      return {
        name: nomeDaProposta(nome),
        description: `${descricao} Só propõe: a pessoa confirma no aplicativo.`,
        inputSchema,
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      };
    });
    return [...consultas, ...propostas];
  }

  return async function tratar(pedido) {
    // Página aberta em outra origem não fala com o servidor (rebinding de DNS).
    const origem = pedido.headers.get("origin");
    if (origem !== null && origem !== fontes.origem) return resposta(null, 403);
    if (pedido.method !== "POST") return resposta(null, 405, { allow: "POST" });

    const agora = instante(fontes.relogio.agora());
    const sessao = await fontes.identidade.sessaoDe(pedido, agora, { deAgente: true });
    if (sessao?.canal !== "agente" || !agente(sessao.cliente) || !sessao.aparelho)
      return resposta(null, 401, { "www-authenticate": `Bearer resource_metadata="${metadados}"` });

    let mensagem: Record<string, unknown>;
    try {
      const texto = await pedido.text();
      if (texto.length > CORPO_MAXIMO)
        return resposta(erro(null, -32600, "Pedido grande demais."), 413);
      mensagem = JSON.parse(texto);
    } catch {
      return resposta(erro(null, -32700, "JSON inválido."), 400);
    }
    if (mensagem?.jsonrpc !== "2.0" || typeof mensagem.method !== "string")
      return resposta(erro(null, -32600, "Pedido inválido."), 400);
    const { id, method } = mensagem;
    // Notificação não tem resposta.
    if (id === undefined) return resposta(null, 202);
    const parametros = (mensagem.params ?? {}) as Record<string, unknown>;

    if (method === "initialize") {
      const pedida = parametros.protocolVersion;
      return resposta(
        resultado(id, {
          protocolVersion: VERSOES.includes(pedida as string) ? pedida : VERSOES[0],
          capabilities: { tools: {} },
          serverInfo: { name: "organizacao-pessoal", version: "1" },
        }),
      );
    }
    if (method === "ping") return resposta(resultado(id, {}));
    if (method !== "tools/list" && method !== "tools/call")
      return resposta(erro(id, -32601, "Método desconhecido."));

    const espera = await contarChamada(
      fontes.banco.conexoes,
      { titular: sessao.titular, cliente: sessao.cliente },
      agora,
    );
    if (espera !== null)
      return resposta(
        erro(id, -32000, `Muitas chamadas. Tente de novo em ${espera} segundos.`),
        429,
        { "retry-after": String(espera) },
      );
    if (method === "tools/call") return resposta(await chamar(sessao, id, parametros));
    return resposta(resultado(id, { tools: await listar(sessao) }));
  };
}
