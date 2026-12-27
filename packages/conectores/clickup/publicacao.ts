/** Uma só chamada para publicar ou criar; uma resposta perdida nunca prova nem autoriza repetição. */
import type { Conferencia, PedidoExterno, RespostaExterna } from "../operacao.ts";
import type { TransporteClickUp } from "./tarefas.ts";

const API = "https://api.clickup.com/api/v2";
const identificador = /^[A-Za-z0-9_-]{1,100}$/;

function camposDoPedido(pedido: PedidoExterno): Map<string, string> {
  const campos = new Map<string, string>();
  if (!identificador.test(pedido.alvo)) throw new Error("Destino inválido.");
  for (const mudanca of pedido.mudancas) {
    if (mudanca.antes !== null || mudanca.depois === null || campos.has(mudanca.campo))
      throw new Error("Publicação inválida.");
    campos.set(mudanca.campo, mudanca.depois);
  }
  return campos;
}

function corpoDaPublicacao(pedido: PedidoExterno) {
  const campos = camposDoPedido(pedido);
  const apenas = (nomes: readonly string[]) =>
    [...campos.keys()].every((nome) => nomes.includes(nome));
  if (pedido.tipo === "comentario.criar") {
    const comentario = campos.get("comentario");
    const notificar = campos.get("notificar");
    if (
      !apenas(["comentario", "notificar", "avisados"]) ||
      !comentario ||
      comentario.length > 50_000 ||
      !["true", "false"].includes(notificar ?? "")
    )
      throw new Error("Comentário inválido.");
    return {
      caminho: `task/${encodeURIComponent(pedido.alvo)}/comment`,
      corpo: { comment_text: comentario, notify_all: notificar === "true" },
    };
  }
  if (
    pedido.tipo !== "tarefa.criar" ||
    !apenas(["titulo", "descricao", "responsaveis", "prazo", "campos", "rotulos", "avisados"])
  )
    throw new Error("Criação inválida.");
  const titulo = campos.get("titulo");
  const descricao = campos.get("descricao");
  const responsaveis = JSON.parse(campos.get("responsaveis") ?? "null") as unknown;
  const adicionais = JSON.parse(campos.get("campos") ?? "[]") as unknown;
  const prazo = campos.get("prazo");
  if (
    !titulo?.trim() ||
    titulo.length > 200 ||
    descricao === undefined ||
    descricao.length > 50_000 ||
    !Array.isArray(responsaveis) ||
    responsaveis.length > 100 ||
    !responsaveis.every(
      (id) =>
        typeof id === "string" && /^[1-9][0-9]{0,14}$/.test(id) && Number.isSafeInteger(Number(id)),
    ) ||
    !Array.isArray(adicionais) ||
    adicionais.length > 100 ||
    !adicionais.every(
      (campo) =>
        campo &&
        typeof campo === "object" &&
        !Array.isArray(campo) &&
        Object.keys(campo).every((nome) => nome === "id" || nome === "value") &&
        typeof campo.id === "string" &&
        identificador.test(campo.id) &&
        Object.hasOwn(campo, "value"),
    ) ||
    (prazo !== undefined && (!/^[0-9]{1,15}$/.test(prazo) || !Number.isSafeInteger(Number(prazo))))
  )
    throw new Error("Criação inválida.");
  return {
    caminho: `list/${encodeURIComponent(pedido.alvo)}/task`,
    corpo: {
      name: titulo,
      markdown_content: descricao,
      assignees: responsaveis.map(Number),
      ...(prazo === undefined ? {} : { due_date: Number(prazo) }),
      custom_fields: adicionais,
    },
  };
}

export async function executarPublicacaoClickUp({
  acesso,
  pedido,
  sinal,
  transportar,
}: {
  acesso: string;
  pedido: PedidoExterno;
  sinal: AbortSignal;
  transportar: TransporteClickUp;
}): Promise<RespostaExterna> {
  const { caminho, corpo } = corpoDaPublicacao(pedido);
  if (pedido.tipo === "tarefa.criar") {
    const configuracao = await lerConfiguracaoDaListaClickUp({
      acesso,
      lista: pedido.alvo,
      sinal,
      transportar,
    });
    const valores = (corpo as { custom_fields: { id: string; value: unknown }[] }).custom_fields;
    const responsaveis = (corpo as { assignees: number[] }).assignees;
    const rotulos = JSON.parse(camposDoPedido(pedido).get("rotulos") ?? "[]") as unknown;
    if (
      !Array.isArray(rotulos) ||
      rotulos.length !== responsaveis.length ||
      !rotulos.every((item) => typeof item === "string")
    )
      throw new Error("Confira os responsáveis no ClickUp.");
    const vazio = (valor: unknown) => valor === null || valor === undefined || valor === "";
    const valido = (campo: CampoParaCriacaoClickUp, valor: unknown) => {
      switch (campo.tipo) {
        case "short_text":
        case "text":
        case "phone":
          return typeof valor === "string" && valor.trim().length > 0 && valor.length <= 10_000;
        case "email":
          return typeof valor === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor);
        case "url":
          return (
            typeof valor === "string" &&
            URL.canParse(valor) &&
            ["http:", "https:"].includes(new URL(valor).protocol)
          );
        case "number":
          return typeof valor === "number" && Number.isFinite(valor);
        case "currency":
          return (
            typeof valor === "number" &&
            Number.isFinite(valor) &&
            Number.isSafeInteger(Math.round(valor * 100)) &&
            Math.abs(valor * 100 - Math.round(valor * 100)) < 1e-7
          );
        case "date":
          return typeof valor === "number" && Number.isSafeInteger(valor);
        case "checkbox":
          return typeof valor === "boolean";
        case "drop_down":
          return typeof valor === "number" && campo.opcoes.some((o) => o.ordem === valor);
        case "labels":
          return (
            Array.isArray(valor) &&
            valor.length > 0 &&
            valor.length <= 100 &&
            valor.every((id) => typeof id === "string" && campo.opcoes.some((o) => o.id === id)) &&
            new Set(valor).size === valor.length
          );
        default:
          return false;
      }
    };
    if (
      configuracao.campos.some(
        (campo) =>
          campo.obrigatorio &&
          !valores.some((valor) => valor.id === campo.id && !vazio(valor.value)),
      ) ||
      valores.some((item) => {
        const campo = configuracao.campos.find((c) => c.id === item.id);
        return !campo || !valido(campo, item.value);
      }) ||
      new Set(valores.map((item) => item.id)).size !== valores.length ||
      responsaveis.some(
        (id, indice) =>
          !configuracao.membros.some(
            (membro) => membro.id === String(id) && membro.nome === rotulos[indice],
          ),
      )
    )
      throw new Error("A lista mudou. Confira os campos e responsáveis no ClickUp.");
  }
  const resposta = await transportar(
    new Request(`${API}/${caminho}`, {
      method: "POST",
      headers: { authorization: acesso, "content-type": "application/json" },
      body: JSON.stringify(corpo),
      redirect: "error",
      signal: sinal,
    }),
  );
  if ([401, 403, 404].includes(resposta.status)) return { situacao: "sem_permissao" };
  if (!resposta.ok) throw new Error("Resposta da publicação desconhecida.");
  const dados: unknown = await resposta.json();
  if (
    !dados ||
    typeof dados !== "object" ||
    !("id" in dados) ||
    !["string", "number"].includes(typeof dados.id) ||
    !identificador.test(String(dados.id))
  )
    throw new Error("Resposta da publicação desconhecida.");
  return { situacao: "feito" };
}

/** Mesmo comentário e horário não provam qual dos comentários foi enviado. */
export async function conferirPublicacaoClickUp(): Promise<Conferencia> {
  return { situacao: "nao_da_para_provar" };
}

export interface OpcaoDoCampoClickUp {
  id: string;
  nome: string;
  ordem: number | null;
}
export interface CampoParaCriacaoClickUp {
  id: string;
  nome: string;
  tipo: string;
  obrigatorio: boolean;
  opcoes: OpcaoDoCampoClickUp[];
}
export interface MembroParaCriacaoClickUp {
  id: string;
  nome: string;
}

/** Só consulta; os identificadores e os nomes não são registrados em diagnóstico. */
export async function lerConfiguracaoDaListaClickUp({
  acesso,
  lista,
  sinal,
  transportar,
}: {
  acesso: string;
  lista: string;
  sinal: AbortSignal;
  transportar: TransporteClickUp;
}): Promise<{
  campos: CampoParaCriacaoClickUp[];
  membros: MembroParaCriacaoClickUp[];
  acompanhantes: string[] | null;
  responsaveisDaLista: string[] | null;
}> {
  if (!identificador.test(lista)) throw new Error("Lista indisponível.");
  async function obter(recurso: string) {
    const resposta = await transportar(
      new Request(`${API}/list/${encodeURIComponent(lista)}${recurso ? `/${recurso}` : ""}`, {
        headers: { authorization: acesso },
        redirect: "error",
        signal: sinal,
      }),
    );
    if (!resposta.ok) throw new Error("Não foi possível conferir a lista no ClickUp.");
    const dados: unknown = await resposta.json();
    if (!dados || typeof dados !== "object" || Array.isArray(dados))
      throw new Error("Lista indisponível.");
    return dados as Record<string, unknown>;
  }
  const configuracao = await obter("field");
  const pessoas = await obter("member");
  const listaLida = await obter("");
  if (
    !Array.isArray(configuracao.fields) ||
    configuracao.fields.length > 100 ||
    !Array.isArray(pessoas.members) ||
    pessoas.members.length > 500
  )
    throw new Error("Lista indisponível.");
  const campos = configuracao.fields.map((campo: unknown) => {
    if (!campo || typeof campo !== "object" || Array.isArray(campo))
      throw new Error("Lista indisponível.");
    const valor = campo as Record<string, unknown>;
    if (
      typeof valor.id !== "string" ||
      !identificador.test(valor.id) ||
      typeof valor.name !== "string" ||
      !valor.name ||
      valor.name.length > 200 ||
      typeof valor.type !== "string" ||
      valor.type.length > 40 ||
      typeof valor.required !== "boolean"
    )
      throw new Error("Lista indisponível.");
    const configuracao =
      valor.type_config &&
      typeof valor.type_config === "object" &&
      !Array.isArray(valor.type_config)
        ? (valor.type_config as Record<string, unknown>)
        : {};
    const opcoes = Array.isArray(configuracao.options)
      ? configuracao.options.map((opcao: unknown) => {
          if (!opcao || typeof opcao !== "object" || Array.isArray(opcao))
            throw new Error("Lista indisponível.");
          const item = opcao as Record<string, unknown>;
          const nome = item.name ?? item.label;
          if (
            typeof item.id !== "string" ||
            !identificador.test(item.id) ||
            typeof nome !== "string" ||
            !nome ||
            nome.length > 200 ||
            (item.orderindex !== undefined &&
              (!Number.isSafeInteger(item.orderindex) || Number(item.orderindex) < 0))
          )
            throw new Error("Lista indisponível.");
          return {
            id: item.id,
            nome,
            ordem: item.orderindex === undefined ? null : Number(item.orderindex),
          };
        })
      : [];
    return {
      id: valor.id,
      nome: valor.name,
      tipo: valor.type,
      obrigatorio: valor.required,
      opcoes,
    };
  });
  const membros = pessoas.members.map((membro: unknown) => {
    if (!membro || typeof membro !== "object" || Array.isArray(membro))
      throw new Error("Lista indisponível.");
    const valor = membro as Record<string, unknown>;
    const id = String(valor.id ?? "");
    if (
      !/^[1-9][0-9]{0,14}$/.test(id) ||
      !Number.isSafeInteger(Number(id)) ||
      typeof valor.username !== "string" ||
      !valor.username ||
      valor.username.length > 200
    )
      throw new Error("Lista indisponível.");
    return { id, nome: valor.username };
  });
  return {
    campos,
    membros,
    acompanhantes: nomesDaOrigem(listaLida.watchers),
    responsaveisDaLista: nomesDaOrigem(
      listaLida.assignees ??
        (listaLida.assignee === null ? [] : listaLida.assignee ? [listaLida.assignee] : undefined),
    ),
  };
}

/** Ausência do campo não prova ausência de pessoas. Nenhum nome vai a diagnóstico. */
function nomesDaOrigem(valor: unknown): string[] | null {
  if (!Array.isArray(valor) || valor.length > 100) return null;
  const nomes: string[] = [];
  for (const item of valor) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const nome = (item as Record<string, unknown>).username;
    if (typeof nome !== "string" || !nome || nome.length > 200) return null;
    nomes.push(nome);
  }
  return [...new Set(nomes)];
}
export async function lerPessoasDaTarefaClickUp({
  acesso,
  tarefa,
  sinal,
  transportar,
}: {
  acesso: string;
  tarefa: string;
  sinal: AbortSignal;
  transportar: TransporteClickUp;
}): Promise<{ responsaveis: string[] | null; acompanhantes: string[] | null }> {
  if (!identificador.test(tarefa)) throw new Error("Tarefa indisponível.");
  const resposta = await transportar(
    new Request(`${API}/task/${encodeURIComponent(tarefa)}`, {
      headers: { authorization: acesso },
      redirect: "error",
      signal: sinal,
    }),
  );
  if (!resposta.ok) throw new Error("Não foi possível consultar a tarefa no ClickUp.");
  const dados: unknown = await resposta.json();
  if (!dados || typeof dados !== "object" || Array.isArray(dados))
    throw new Error("Tarefa indisponível.");
  const item = dados as Record<string, unknown>;
  return {
    responsaveis: nomesDaOrigem(item.assignees),
    acompanhantes: nomesDaOrigem(item.watchers),
  };
}
