/** Uma só chamada para publicar ou criar; uma resposta perdida nunca prova nem autoriza repetição. */
import type { Conferencia, PedidoExterno, RespostaExterna } from "../operacao.ts";
import type { TransporteClickUp } from "./tarefas.ts";

const API = "https://api.clickup.com/api/v2";
const identificador = /^[A-Za-z0-9_-]{1,100}$/;
function esperaSugerida(resposta: Response) {
  const valor = resposta.headers.get("retry-after");
  return valor && /^\d{1,6}$/.test(valor) ? Number(valor) : 60;
}
class LeituraRecusada extends Error {
  readonly status: number;
  readonly esperarSegundos: number;
  constructor(resposta: Response) {
    super("Leitura indisponível.");
    this.status = resposta.status;
    this.esperarSegundos = esperaSugerida(resposta);
  }
}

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
        Object.keys(campo).every((nome) => ["id", "value", "name", "label"].includes(nome)) &&
        typeof campo.id === "string" &&
        identificador.test(campo.id) &&
        typeof campo.name === "string" &&
        campo.name.length > 0 &&
        campo.name.length <= 200 &&
        (campo.label === undefined ||
          (typeof campo.label === "string" &&
            campo.label.length > 0 &&
            campo.label.length <= 200) ||
          (Array.isArray(campo.label) &&
            campo.label.length <= 100 &&
            campo.label.every(
              (label: unknown) =>
                typeof label === "string" && label.length > 0 && label.length <= 200,
            ))) &&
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
      // Por padrão a API ignora os obrigatórios, e a lista de campos não diz quais são.
      check_required_custom_fields: true,
    },
  };
}

type PessoasAvisadas = {
  responsaveis: string[] | null;
  acompanhantes: string[] | null;
  responsaveis_da_lista_conhecidos?: boolean;
};
function pessoasIguais(a: PessoasAvisadas, b: PessoasAvisadas) {
  const ordenar = (v: string[] | null) => (v === null ? null : [...v].sort());
  return (
    JSON.stringify([
      ordenar(a.responsaveis),
      ordenar(a.acompanhantes),
      a.responsaveis_da_lista_conhecidos ?? null,
    ]) ===
    JSON.stringify([
      ordenar(b.responsaveis),
      ordenar(b.acompanhantes),
      b.responsaveis_da_lista_conhecidos ?? null,
    ])
  );
}
function avisadosDoPedido(pedido: PedidoExterno): PessoasAvisadas | null {
  const texto = camposDoPedido(pedido).get("avisados");
  if (!texto) return null;
  const valor: unknown = JSON.parse(texto);
  if (!valor || typeof valor !== "object" || Array.isArray(valor))
    throw new Error("Avisados inválidos.");
  const item = valor as Record<string, unknown>;
  const nomes = (v: unknown) =>
    v === null ||
    (Array.isArray(v) &&
      v.length <= 100 &&
      v.every((n) => typeof n === "string" && n.length > 0 && n.length <= 200));
  if (
    !nomes(item.responsaveis) ||
    !nomes(item.acompanhantes) ||
    (item.responsaveis_da_lista_conhecidos !== undefined &&
      typeof item.responsaveis_da_lista_conhecidos !== "boolean")
  )
    throw new Error("Avisados inválidos.");
  return item as PessoasAvisadas;
}
function mudouAviso(pedido: PedidoExterno, novos: PessoasAvisadas): RespostaExterna | null {
  const antes = avisadosDoPedido(pedido);
  if (!antes || pessoasIguais(antes, novos)) return null;
  return {
    situacao: "versao_mudou",
    versao: pedido.versaoObservada ?? "",
    atual: { avisados: JSON.stringify(novos) },
  };
}

const PRAZO_DA_LEITURA_MS = 10_000;

/**
 * As leituras antes do envio têm prazo próprio, menor que o da chamada: origem muda na leitura é
 * espera, e só o envio pode ficar sem resposta conhecida.
 */
export const sinalDaLeitura = (sinal: AbortSignal) =>
  AbortSignal.any([sinal, AbortSignal.timeout(PRAZO_DA_LEITURA_MS)]);

export async function executarPublicacaoClickUp({
  acesso,
  pedido,
  sinal,
  transportar,
  somenteConferir = false,
}: {
  acesso: string;
  pedido: PedidoExterno;
  sinal: AbortSignal;
  transportar: TransporteClickUp;
  somenteConferir?: boolean;
}): Promise<RespostaExterna> {
  let destino: ReturnType<typeof corpoDaPublicacao>;
  try {
    destino = corpoDaPublicacao(pedido);
  } catch {
    return { situacao: "recusado", motivo: "rejected" };
  }
  const { caminho, corpo } = destino;
  if (pedido.tipo === "tarefa.criar") {
    let configuracao: Awaited<ReturnType<typeof lerConfiguracaoDaListaClickUp>>;
    try {
      configuracao = await lerConfiguracaoDaListaClickUp({
        acesso,
        lista: pedido.alvo,
        sinal: sinalDaLeitura(sinal),
        transportar,
      });
    } catch (erro) {
      if (erro instanceof LeituraRecusada && [401, 403].includes(erro.status))
        return { situacao: "sem_permissao" };
      if (erro instanceof LeituraRecusada && erro.status === 404)
        return { situacao: "recusado", motivo: "list_changed" };
      if (
        erro instanceof LeituraRecusada &&
        erro.status >= 400 &&
        erro.status < 500 &&
        erro.status !== 429
      )
        return { situacao: "recusado", motivo: "rejected" };
      return erro instanceof LeituraRecusada && erro.status === 429
        ? { situacao: "limite_de_uso", esperarSegundos: erro.esperarSegundos }
        : { situacao: "limite_de_uso", esperarSegundos: 60, semResposta: true };
    }
    const valores = (
      corpo as {
        custom_fields: { id: string; value: unknown; name: string; label?: string | string[] }[];
      }
    ).custom_fields;
    const responsaveis = (corpo as { assignees: number[] }).assignees;
    let rotulos: unknown;
    try {
      rotulos = JSON.parse(camposDoPedido(pedido).get("rotulos") ?? "[]") as unknown;
    } catch {
      return { situacao: "recusado", motivo: "rejected" };
    }
    if (
      !Array.isArray(rotulos) ||
      rotulos.length !== responsaveis.length ||
      !rotulos.every((item) => typeof item === "string")
    )
      return { situacao: "recusado", motivo: "list_changed" };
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
          return typeof valor === "string" && campo.opcoes.some((o) => o.id === valor);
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
    const selecionadosAtuais = responsaveis.map(
      (id) => configuracao.membros.find((membro) => membro.id === String(id))?.nome,
    );
    if (selecionadosAtuais.some((nome) => nome === undefined))
      return { situacao: "recusado", motivo: "list_changed" };
    let avisados: RespostaExterna | null;
    try {
      const atuais: PessoasAvisadas = {
        responsaveis: [
          ...new Set([
            ...(selecionadosAtuais as string[]),
            ...(configuracao.responsaveisDaLista ?? []),
          ]),
        ],
        responsaveis_da_lista_conhecidos: configuracao.responsaveisDaLista !== null,
        acompanhantes: configuracao.acompanhantes,
      };
      avisados = mudouAviso(pedido, atuais);
    } catch {
      return { situacao: "recusado", motivo: "rejected" };
    }
    if (avisados?.situacao === "versao_mudou") {
      if (JSON.stringify(rotulos) !== JSON.stringify(selecionadosAtuais))
        avisados.atual.rotulos = JSON.stringify(selecionadosAtuais);
      return avisados;
    }
    if (avisados) return avisados;
    if (
      configuracao.campos.some(
        (campo) =>
          campo.obrigatorio &&
          !valores.some((valor) => valor.id === campo.id && !vazio(valor.value)),
      ) ||
      valores.some((item) => {
        const campo = configuracao.campos.find((c) => c.id === item.id);
        if (!campo || campo.nome !== item.name || !valido(campo, item.value)) return true;
        if (campo.tipo === "drop_down")
          return campo.opcoes.find((o) => o.id === item.value)?.nome !== item.label;
        if (campo.tipo === "labels") {
          if (
            !Array.isArray(item.value) ||
            !Array.isArray(item.label) ||
            item.value.length !== item.label.length
          )
            return true;
          return item.value.some(
            (id, indice) =>
              campo.opcoes.find((o) => o.id === id)?.nome !== (item.label as string[])[indice],
          );
        }
        return item.label !== undefined;
      }) ||
      new Set(valores.map((item) => item.id)).size !== valores.length ||
      responsaveis.some(
        (id, indice) =>
          !configuracao.membros.some(
            (membro) => membro.id === String(id) && membro.nome === rotulos[indice],
          ),
      )
    )
      return { situacao: "recusado", motivo: "list_changed" };
  }
  if (pedido.tipo === "comentario.criar") {
    let pessoas: Awaited<ReturnType<typeof lerPessoasDaTarefaClickUp>>;
    try {
      pessoas = await lerPessoasDaTarefaClickUp({
        acesso,
        tarefa: pedido.alvo,
        sinal: sinalDaLeitura(sinal),
        transportar,
      });
    } catch (erro) {
      if (erro instanceof LeituraRecusada && [401, 403, 404].includes(erro.status))
        return { situacao: "sem_permissao" };
      if (
        erro instanceof LeituraRecusada &&
        erro.status >= 400 &&
        erro.status < 500 &&
        erro.status !== 429
      )
        return { situacao: "recusado", motivo: "rejected" };
      return erro instanceof LeituraRecusada && erro.status === 429
        ? { situacao: "limite_de_uso", esperarSegundos: erro.esperarSegundos }
        : { situacao: "limite_de_uso", esperarSegundos: 60, semResposta: true };
    }
    try {
      const alteracao = mudouAviso(pedido, pessoas);
      if (alteracao) return alteracao;
    } catch {
      return { situacao: "recusado", motivo: "rejected" };
    }
  }
  if (pedido.tipo === "tarefa.criar") {
    const criacao = corpo as { custom_fields: { id: string; value: unknown }[] };
    criacao.custom_fields = criacao.custom_fields.map(({ id, value }) => ({ id, value }));
  }
  if (somenteConferir) return { situacao: "feito" };
  if (sinal.aborted) return { situacao: "limite_de_uso", esperarSegundos: 60, semResposta: true };
  const resposta = await transportar(
    new Request(`${API}/${caminho}`, {
      method: "POST",
      headers: { authorization: acesso, "content-type": "application/json" },
      body: JSON.stringify(corpo),
      redirect: "error",
      signal: sinal,
    }),
  );
  if ([401, 403].includes(resposta.status)) return { situacao: "sem_permissao" };
  if (resposta.status === 404)
    return pedido.tipo === "tarefa.criar"
      ? { situacao: "recusado", motivo: "list_changed" }
      : { situacao: "sem_permissao" };
  if (resposta.status === 429)
    return { situacao: "limite_de_uso", esperarSegundos: esperaSugerida(resposta) };
  if (resposta.status >= 400 && resposta.status < 500)
    return { situacao: "recusado", motivo: "rejected" };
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

/** Só prova quando a página está completa e há uma única correspondência posterior, da própria conta. */
export async function conferirPublicacaoClickUp(chamada?: {
  acesso: string;
  pedido: PedidoExterno;
  sinal: AbortSignal;
  transportar: TransporteClickUp;
}): Promise<Conferencia> {
  const duvida: Conferencia = { situacao: "nao_da_para_provar" };
  const depois = Date.parse(chamada?.pedido.chamadoEm ?? "");
  // Sem o registro de quando saiu, nada na origem prova que foi este pedido.
  if (!chamada || !Number.isFinite(depois)) return duvida;
  const { acesso, pedido, sinal, transportar } = chamada;
  try {
    const campos = camposDoPedido(pedido);
    const valor = campos.get(pedido.tipo === "comentario.criar" ? "comentario" : "titulo");
    if (!valor) return duvida;
    async function ler(caminho: string) {
      const resposta = await transportar(
        new Request(`${API}/${caminho}`, {
          headers: { authorization: acesso },
          redirect: "error",
          signal: sinal,
        }),
      );
      if (!resposta.ok) throw new Error("Consulta indisponível.");
      const json: unknown = await resposta.json();
      if (!json || typeof json !== "object" || Array.isArray(json))
        throw new Error("Consulta indisponível.");
      return json as Record<string, unknown>;
    }
    const identidade = await ler("user");
    const user = identidade.user as { id?: unknown } | undefined;
    const id = user && ["string", "number"].includes(typeof user.id) ? String(user.id) : "";
    if (!identificador.test(id)) return duvida;
    const comentario = pedido.tipo === "comentario.criar";
    if (!comentario && pedido.tipo !== "tarefa.criar") return duvida;
    const pagina = await ler(
      comentario
        ? `task/${encodeURIComponent(pedido.alvo)}/comment`
        : `list/${encodeURIComponent(pedido.alvo)}/task?include_closed=true&subtasks=true&page=0`,
    );
    const registros = comentario ? pagina.comments : pagina.tasks;
    if (
      !Array.isArray(registros) ||
      (comentario ? registros.length >= 25 : (pagina.last_page ?? registros.length < 100) !== true)
    )
      return duvida;
    let iguais = 0;
    for (const registro of registros) {
      if (!registro || typeof registro !== "object" || Array.isArray(registro)) return duvida;
      const linha = registro as Record<string, unknown>;
      const texto = comentario ? linha.comment_text : linha.name;
      if (typeof texto !== "string") return duvida;
      if (texto !== valor) continue;
      const autor = (comentario ? linha.user : linha.creator) as { id?: unknown } | undefined;
      const instante = Number(comentario ? linha.date : linha.date_created);
      if (
        !autor ||
        !["string", "number"].includes(typeof autor.id) ||
        !Number.isFinite(instante) ||
        instante <= 0
      )
        return duvida;
      if (String(autor.id) === id && instante > depois) iguais++;
    }
    return iguais === 1 ? { situacao: "encontrado" } : duvida;
  } catch {
    return duvida;
  }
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
    if (!resposta.ok) throw new LeituraRecusada(resposta);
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
      // A especificação dos campos não traz `required`: ausente ou nulo, quem cobra é a criação.
      (valor.required != null && typeof valor.required !== "boolean")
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
      obrigatorio: valor.required === true,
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
  if (!resposta.ok) throw new LeituraRecusada(resposta);
  const dados: unknown = await resposta.json();
  if (!dados || typeof dados !== "object" || Array.isArray(dados))
    throw new Error("Tarefa indisponível.");
  const item = dados as Record<string, unknown>;
  return {
    responsaveis: nomesDaOrigem(item.assignees),
    acompanhantes: nomesDaOrigem(item.watchers),
  };
}
