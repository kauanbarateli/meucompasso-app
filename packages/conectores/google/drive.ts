/** Leitura de metadados do Drive: a credencial só entra no transporte recebido. */
export const ESCOPO_DE_ARQUIVOS_SELECIONADOS = "https://www.googleapis.com/auth/drive.file";
export const ESCOPO_DE_DRIVE_INTEIRO = "https://www.googleapis.com/auth/drive.readonly";
export type ModoDoDrive = "selecionados" | "amplo";
export interface ArquivoDoGoogle {
  id: string;
  nome: string;
  tipo: string;
  pasta: boolean;
  link: string;
}
export interface UnidadeDoGoogle {
  id: string;
  nome: string;
}
interface Pedido {
  acesso: string;
  sinal: AbortSignal;
  transportar: (pedido: Request) => Promise<Response>;
}
interface Listagem extends Pedido {
  modo: ModoDoDrive;
  pagina?: string | null;
}

export class CredencialDoDriveRejeitada extends Error {
  constructor() {
    super("A autorização do Google Drive precisa ser renovada.");
  }
}

/** Limite de chamadas: o arquivo continua lá, e quem perguntou tenta de novo depois. */
export class EsperaPedidaPeloDrive extends Error {
  constructor() {
    super("O Google Drive pediu para esperar.");
  }
}
const ORIGEM = "https://www.googleapis.com/drive/v3/";
/** Leva ao arquivo no Google, que confere o acesso de quem abre. */
export const linkDoArquivoDoGoogle = (id: string) =>
  `https://drive.google.com/open?id=${encodeURIComponent(id)}`;
const identificador = (valor: string) => /^[A-Za-z0-9_-]{1,200}$/.test(valor);
function objeto(valor: unknown): Record<string, unknown> {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) throw new Error();
  return valor as Record<string, unknown>;
}
function proxima(valor: unknown): string | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== "string" || !valor || valor.length > 2000) throw new Error();
  return valor;
}
function arquivo(valor: unknown): ArquivoDoGoogle {
  const dado = objeto(valor);
  if (
    typeof dado.id !== "string" ||
    !identificador(dado.id) ||
    typeof dado.name !== "string" ||
    !dado.name.trim() ||
    dado.name.length > 1024 ||
    typeof dado.mimeType !== "string" ||
    !dado.mimeType ||
    dado.mimeType.length > 255
  )
    throw new Error();
  // O endereço é construído pelo aplicativo, sem confiar em URLs arbitrárias da origem.
  return {
    id: dado.id,
    nome: dado.name,
    tipo: dado.mimeType,
    pasta: dado.mimeType === "application/vnd.google-apps.folder",
    link: linkDoArquivoDoGoogle(dado.id),
  };
}
function pagina(url: URL, valor: string | null | undefined) {
  if (valor !== undefined && valor !== null) {
    const seguro = proxima(valor);
    if (seguro) url.searchParams.set("pageToken", seguro);
  }
}
async function requisitar(url: URL, { acesso, sinal, transportar }: Pedido): Promise<Response> {
  sinal.throwIfAborted();
  const resposta = await transportar(
    new Request(url, {
      method: "GET",
      headers: { authorization: `Bearer ${acesso}` },
      redirect: "error",
      signal: sinal,
    }),
  );
  if (await limiteDeChamadas(resposta)) throw new EsperaPedidaPeloDrive();
  return resposta;
}
/** O Google usa 429 e também 403 com a razão: este 403 não é falta de acesso ao arquivo. */
async function limiteDeChamadas(resposta: Response) {
  if (resposta.status === 429) return true;
  if (resposta.status !== 403) return false;
  const corpo = (await resposta.json().catch(() => null)) as {
    error?: { errors?: { reason?: unknown }[] };
  } | null;
  const razoes = corpo?.error?.errors;
  return (
    Array.isArray(razoes) &&
    razoes.some(
      (um) => um?.reason === "rateLimitExceeded" || um?.reason === "userRateLimitExceeded",
    )
  );
}
function conferirResposta(resposta: Response) {
  if (resposta.status === 401) throw new CredencialDoDriveRejeitada();
  if (!resposta.ok) throw new Error();
}
function falhar(erro: unknown): never {
  if (erro instanceof CredencialDoDriveRejeitada || erro instanceof EsperaPedidaPeloDrive)
    throw erro;
  // A mensagem do transporte pode conter credencial, consulta ou nome de arquivo.
  throw new Error("Não foi possível consultar o Google Drive.");
}
const escapar = (valor: string) => valor.replaceAll("\\", "\\\\").replaceAll("'", "\\'");

/** O modo amplo só deve ser oferecido após a configuração e a concessão restrita. */
export async function listarArquivosDoGoogle({
  acesso,
  sinal,
  transportar,
  modo,
  pagina: token,
  pasta,
  nome,
  unidade,
}: Listagem & { pasta?: string | null; nome?: string | null; unidade?: string | null }): Promise<{
  arquivos: ArquivoDoGoogle[];
  proxima: string | null;
}> {
  try {
    if (
      modo !== "amplo" ||
      (pasta && !identificador(pasta)) ||
      (unidade && !identificador(unidade)) ||
      (nome && (nome.length > 200 || /[\p{Cc}]/u.test(nome)))
    )
      throw new Error();
    const url = new URL("files", ORIGEM);
    const filtros = ["trashed = false"];
    if (pasta) filtros.push(`'${escapar(pasta)}' in parents`);
    if (nome?.trim()) filtros.push(`name contains '${escapar(nome.trim())}'`);
    url.searchParams.set("q", filtros.join(" and "));
    url.searchParams.set("fields", "nextPageToken,incompleteSearch,files(id,name,mimeType)");
    url.searchParams.set("pageSize", "100");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    if (unidade) {
      url.searchParams.set("corpora", "drive");
      url.searchParams.set("driveId", unidade);
    } else url.searchParams.set("corpora", "user");
    pagina(url, token);
    const resposta = await requisitar(url, { acesso, sinal, transportar });
    conferirResposta(resposta);
    const dados = objeto(await resposta.json());
    sinal.throwIfAborted();
    if (dados.incompleteSearch === true || !Array.isArray(dados.files)) throw new Error();
    return { arquivos: dados.files.map(arquivo), proxima: proxima(dados.nextPageToken) };
  } catch (erro) {
    return falhar(erro);
  }
}

export async function listarUnidadesDoGoogle({
  acesso,
  sinal,
  transportar,
  modo,
  pagina: token,
}: Listagem): Promise<{ unidades: UnidadeDoGoogle[]; proxima: string | null }> {
  try {
    if (modo !== "amplo") throw new Error();
    const url = new URL("drives", ORIGEM);
    url.searchParams.set("fields", "nextPageToken,drives(id,name)");
    url.searchParams.set("pageSize", "100");
    pagina(url, token);
    const resposta = await requisitar(url, { acesso, sinal, transportar });
    conferirResposta(resposta);
    const dados = objeto(await resposta.json());
    sinal.throwIfAborted();
    if (!Array.isArray(dados.drives)) throw new Error();
    const unidades = dados.drives.map((item: unknown) => {
      const lido = objeto(item);
      if (
        typeof lido.id !== "string" ||
        !identificador(lido.id) ||
        typeof lido.name !== "string" ||
        !lido.name.trim() ||
        lido.name.length > 1024
      )
        throw new Error();
      return { id: lido.id, nome: lido.name };
    });
    return { unidades, proxima: proxima(dados.nextPageToken) };
  } catch (erro) {
    return falhar(erro);
  }
}

/** 403 e 404 não devolvem nome antigo; a conta correta deve ser reconectada ou autorizada. */
export async function consultarArquivoDoGoogle({
  acesso,
  sinal,
  transportar,
  id,
}: Pedido & { id: string }): Promise<
  { situacao: "disponivel"; arquivo: ArquivoDoGoogle } | { situacao: "indisponivel" }
> {
  try {
    if (!identificador(id)) throw new Error();
    const url = new URL(`files/${encodeURIComponent(id)}`, ORIGEM);
    url.searchParams.set("fields", "id,name,mimeType,trashed");
    url.searchParams.set("supportsAllDrives", "true");
    const resposta = await requisitar(url, { acesso, sinal, transportar });
    if (resposta.status === 403 || resposta.status === 404) return { situacao: "indisponivel" };
    conferirResposta(resposta);
    const dados = objeto(await resposta.json());
    sinal.throwIfAborted();
    if (dados.trashed === true) return { situacao: "indisponivel" };
    const lido = arquivo(dados);
    if (lido.id !== id) throw new Error();
    return { situacao: "disponivel", arquivo: lido };
  } catch (erro) {
    return falhar(erro);
  }
}

/**
 * O retorno do seletor só sugere identificadores. Cada arquivo é consultado novamente com a
 * credencial verificada da conexão; o seletor não é prova de que a conta escolhida é a mesma.
 * A sessão, o estado de uso único e a geração da conexão são conferidos por quem chama.
 */
export async function conferirSelecaoDoGoogle({
  acesso,
  sinal,
  transportar,
  ids,
  aposConsulta,
}: Pedido & { ids: readonly string[]; aposConsulta?: () => Promise<void> }): Promise<{
  aceitos: ArquivoDoGoogle[];
  recusados: string[];
}> {
  if (ids.length > 100 || ids.some((id) => !identificador(id)))
    throw new Error("Seleção de arquivos inválida.");
  const aceitos: ArquivoDoGoogle[] = [];
  const recusados: string[] = [];
  for (const id of new Set(ids)) {
    const lido = await consultarArquivoDoGoogle({ acesso, sinal, transportar, id });
    await aposConsulta?.();
    if (lido.situacao === "disponivel") aceitos.push(lido.arquivo);
    else recusados.push(id);
  }
  return { aceitos, recusados };
}

/**
 * O chamador deve persistir estado de uso único ligado à sessão, titular e conexão antes de
 * fornecer este endereço. O código recebido no retorno nunca vai à página do aplicativo.
 */
export function enderecoDoSeletorDoGoogle({
  cliente,
  retorno,
  estado,
  desafio,
}: {
  cliente: string;
  retorno: string;
  estado: string;
  desafio: string;
}): string {
  const redirecionamento = new URL(retorno);
  if (
    !cliente ||
    cliente.length > 500 ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(estado) ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(desafio) ||
    redirecionamento.username ||
    redirecionamento.password ||
    redirecionamento.hash ||
    (redirecionamento.protocol !== "https:" &&
      !(
        redirecionamento.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(redirecionamento.hostname)
      ))
  ) {
    throw new Error("Pedido ao seletor inválido.");
  }
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: cliente,
    redirect_uri: retorno,
    response_type: "code",
    scope: ESCOPO_DE_ARQUIVOS_SELECIONADOS,
    state: estado,
    code_challenge: desafio,
    code_challenge_method: "S256",
    access_type: "online",
    prompt: "consent",
    trigger_onepick: "true",
    allow_multiple: "true",
    include_granted_scopes: "false",
  }).toString();
  return url.href;
}

/** Troca no serviço o código do seletor; a credencial nova é descartada, nunca revogada. */
export async function concluirCodigoDoSeletor({
  cliente,
  segredo,
  retorno,
  codigo,
  verificador,
  sinal,
  transportar,
}: Omit<Pedido, "acesso"> & {
  cliente: string;
  segredo: string;
  retorno: string;
  codigo: string;
  verificador: string;
}): Promise<void> {
  try {
    if (
      !cliente ||
      !segredo ||
      !codigo ||
      codigo.length > 8000 ||
      !/^[A-Za-z0-9_-]{43,128}$/.test(verificador)
    )
      throw new Error();
    const resposta = await transportar(
      new Request("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cliente,
          client_secret: segredo,
          redirect_uri: retorno,
          grant_type: "authorization_code",
          code: codigo,
          code_verifier: verificador,
        }),
        redirect: "error",
        signal: sinal,
      }),
    );
    if (!resposta.ok) throw new Error();
    const dados = objeto(await resposta.json());
    if (typeof dados.access_token !== "string" || !dados.access_token) throw new Error();
    sinal.throwIfAborted();
  } catch {
    throw new Error("Não foi possível concluir a seleção no Google Drive.");
  }
}
