/** Leitura de uma cópia do Drive. O chamador mantém a credencial e a conexão fora do endereço. */
import { CredencialDoDriveRejeitada } from "./drive.ts";

export type FormatoDeCopia = "pdf" | "editavel";
export interface MetadadosParaCopia {
  id: string;
  conta: string;
  nome: string;
  tipo: string;
  tamanho: number | null;
  versao: string;
  podeBaixar: boolean;
  organizacao: "sim" | "desconhecida";
}
export interface PedidoDoDrive {
  acesso: string;
  sinal: AbortSignal;
  transportar: (pedido: Request) => Promise<Response>;
}

type CodigoDaFalha =
  | "indisponivel"
  | "download_proibido"
  | "formato_indisponivel"
  | "arquivo_grande"
  | "exportacao_grande"
  | "sem_acesso"
  | "nome_longo";

export class FalhaDaCopiaGoogle extends Error {
  readonly codigo: CodigoDaFalha;

  constructor(codigo: CodigoDaFalha) {
    super(
      {
        indisponivel: "Não foi possível copiar este arquivo do Google Drive.",
        download_proibido: "O dono não permite baixar este arquivo.",
        formato_indisponivel: "Este formato não está disponível para cópia.",
        arquivo_grande: "O arquivo ultrapassa o limite permitido.",
        exportacao_grande:
          "A exportação do Google ultrapassa 10 MB. Você pode vincular o original.",
        sem_acesso: "A conta não tem acesso a este arquivo no Google Drive.",
        nome_longo: "O nome deste arquivo passa de 255 caracteres.",
      }[codigo],
    );
    this.codigo = codigo;
  }
}

const ORIGEM = "https://www.googleapis.com/drive/v3/";
const EXPORTACAO_MAXIMA = 10_000_000;
const PRAZO_MS = 120_000;
const ID = /^[A-Za-z0-9_-]{1,200}$/;
const EDITAVEIS: Readonly<Record<string, { tipo: string; extensao: string }>> = {
  "application/vnd.google-apps.document": {
    tipo: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extensao: ".docx",
  },
  "application/vnd.google-apps.spreadsheet": {
    tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extensao: ".xlsx",
  },
  "application/vnd.google-apps.presentation": {
    tipo: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    extensao: ".pptx",
  },
};

function validarId(id: string) {
  if (!ID.test(id)) throw new FalhaDaCopiaGoogle("indisponivel");
}
function objeto(valor: unknown): Record<string, unknown> {
  if (!valor || typeof valor !== "object" || Array.isArray(valor))
    throw new FalhaDaCopiaGoogle("indisponivel");
  return valor as Record<string, unknown>;
}
function falhar(erro: unknown): never {
  // O 401 sobe como é: quem chama pede a renovação do acesso.
  if (erro instanceof FalhaDaCopiaGoogle || erro instanceof CredencialDoDriveRejeitada) throw erro;
  throw new FalhaDaCopiaGoogle("indisponivel");
}
async function comPrazo<T>(promessa: Promise<T>, sinal: AbortSignal): Promise<T> {
  sinal.throwIfAborted();
  let abortar: (() => void) | undefined;
  try {
    const parada = new Promise<never>((_, rejeitar) => {
      abortar = () => rejeitar(new FalhaDaCopiaGoogle("indisponivel"));
      sinal.addEventListener("abort", abortar, { once: true });
    });
    return await Promise.race([promessa, parada]);
  } finally {
    if (abortar) sinal.removeEventListener("abort", abortar);
  }
}

async function pedir(url: URL, { acesso, sinal, transportar }: PedidoDoDrive) {
  sinal.throwIfAborted();
  const prazo = AbortSignal.any([sinal, AbortSignal.timeout(PRAZO_MS)]);
  const pedido = new Request(url, {
    method: "GET",
    headers: { authorization: `Bearer ${acesso}` },
    redirect: "error",
    signal: prazo,
  });
  return comPrazo(transportar(pedido), prazo);
}

/** Não aceita uma resposta de metadados ou erro de tamanho ilimitado. */
async function jsonLimitado(resposta: Response, sinalDaChamada: AbortSignal): Promise<unknown> {
  if (!resposta.body) throw new FalhaDaCopiaGoogle("indisponivel");
  const leitor = resposta.body.getReader();
  const sinal = AbortSignal.any([sinalDaChamada, AbortSignal.timeout(PRAZO_MS)]);
  const partes: Uint8Array[] = [];
  let tamanho = 0;
  try {
    for (;;) {
      const { value, done } = await comPrazo(leitor.read(), sinal);
      if (done) break;
      tamanho += value.byteLength;
      if (tamanho > 65_536) {
        await leitor.cancel();
        throw new FalhaDaCopiaGoogle("indisponivel");
      }
      partes.push(value);
    }
    const bytes = new Uint8Array(tamanho);
    let posicao = 0;
    for (const parte of partes) {
      bytes.set(parte, posicao);
      posicao += parte.byteLength;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch (erro) {
    void leitor.cancel().catch(() => {});
    throw erro;
  } finally {
    leitor.releaseLock();
  }
}

/** O Google usa o 403 também para pedir que se espere: este não é falta de acesso. */
const ESPERAR = ["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"];
const NAO_BAIXAVEL = ["cannotDownloadFile", "cannotDownloadAbusiveFile", "fileNotDownloadable"];

/**
 * O que a recusa do Google quer dizer. Só o que passa com o tempo sobe como indisponível, e a
 * fila repete; o acesso vencido pede renovação; o resto recusa de uma vez.
 */
async function recusar(resposta: Response, sinal: AbortSignal): Promise<never> {
  if (resposta.status === 401) throw new CredencialDoDriveRejeitada();
  if (resposta.status === 404) throw new FalhaDaCopiaGoogle("sem_acesso");
  if (resposta.status !== 403) throw new FalhaDaCopiaGoogle("indisponivel");
  const dado = (await jsonLimitado(resposta, sinal).catch(() => null)) as {
    error?: { errors?: { reason?: unknown }[] };
  } | null;
  const erros = dado?.error?.errors;
  const razoes = Array.isArray(erros) ? erros.map((um) => String(um?.reason)) : [];
  const veio = (nomes: readonly string[]) => razoes.some((razao) => nomes.includes(razao));
  if (veio(ESPERAR)) throw new FalhaDaCopiaGoogle("indisponivel");
  if (veio(["exportSizeLimitExceeded"])) throw new FalhaDaCopiaGoogle("exportacao_grande");
  if (veio(NAO_BAIXAVEL)) throw new FalhaDaCopiaGoogle("download_proibido");
  throw new FalhaDaCopiaGoogle("sem_acesso");
}

/** A conta vem da conexão conferida; nunca é deduzida do e-mail ou de um arquivo. */
export async function metadadosParaCopia(
  pedido: PedidoDoDrive & { id: string; conta: string; identidadeGoogle: string },
): Promise<MetadadosParaCopia> {
  try {
    validarId(pedido.id);
    if (!pedido.conta || !pedido.identidadeGoogle || pedido.identidadeGoogle.length > 255)
      throw new FalhaDaCopiaGoogle("indisponivel");
    const url = new URL(`files/${encodeURIComponent(pedido.id)}`, ORIGEM);
    url.searchParams.set(
      "fields",
      "id,name,mimeType,size,version,trashed,capabilities(canDownload)",
    );
    url.searchParams.set("supportsAllDrives", "true");
    const resposta = await pedir(url, pedido);
    if (!resposta.ok) await recusar(resposta, pedido.sinal);
    const dados = objeto(await jsonLimitado(resposta, pedido.sinal));
    const capacidades = objeto(dados.capabilities);
    if (
      dados.size !== undefined &&
      (typeof dados.size !== "string" || !/^\d{1,16}$/.test(dados.size))
    )
      throw new FalhaDaCopiaGoogle("indisponivel");
    const tamanho = dados.size === undefined ? null : Number(dados.size);
    if (typeof dados.name === "string" && dados.name.length > 255)
      throw new FalhaDaCopiaGoogle("nome_longo");
    if (
      dados.id !== pedido.id ||
      dados.trashed === true ||
      typeof dados.name !== "string" ||
      !dados.name.trim() ||
      typeof dados.mimeType !== "string" ||
      !dados.mimeType ||
      typeof dados.version !== "string" ||
      !/^\d{1,30}$/.test(dados.version) ||
      typeof capacidades.canDownload !== "boolean" ||
      (tamanho !== null && (!Number.isSafeInteger(tamanho) || tamanho < 0))
    )
      throw new FalhaDaCopiaGoogle("indisponivel");
    pedido.sinal.throwIfAborted();
    // Ausência de hd ou falha no userinfo não autoriza supor conta pessoal.
    let organizacao: MetadadosParaCopia["organizacao"] = "desconhecida";
    let identidade: unknown;
    try {
      const respostaDaConta = await pedir(
        new URL("https://openidconnect.googleapis.com/v1/userinfo"),
        pedido,
      );
      if (respostaDaConta.ok) identidade = await jsonLimitado(respostaDaConta, pedido.sinal);
    } catch {
      pedido.sinal.throwIfAborted();
    }
    if (identidade && typeof identidade === "object" && !Array.isArray(identidade)) {
      const conta = identidade as Record<string, unknown>;
      if (typeof conta.sub === "string" && conta.sub !== pedido.identidadeGoogle)
        throw new FalhaDaCopiaGoogle("indisponivel");
      if (
        conta.sub === pedido.identidadeGoogle &&
        typeof conta.hd === "string" &&
        conta.hd.length > 0 &&
        conta.hd.length <= 255
      )
        organizacao = "sim";
    }
    pedido.sinal.throwIfAborted();
    return {
      id: pedido.id,
      conta: pedido.conta,
      organizacao,
      nome: dados.name,
      tipo: dados.mimeType,
      tamanho,
      versao: dados.version,
      podeBaixar: capacidades.canDownload,
    };
  } catch (erro) {
    return falhar(erro);
  }
}

function fluxoLimitado(
  resposta: Response,
  limite: number,
  codigo: "arquivo_grande" | "exportacao_grande",
  sinalDaChamada: AbortSignal,
) {
  const declarado = resposta.headers.get("content-length");
  if (declarado !== null && (!/^\d+$/.test(declarado) || Number(declarado) > limite)) {
    void resposta.body?.cancel().catch(() => {});
    throw new FalhaDaCopiaGoogle(codigo);
  }
  if (!resposta.body) throw new FalhaDaCopiaGoogle("indisponivel");
  const leitor = resposta.body.getReader();
  const sinal = AbortSignal.any([sinalDaChamada, AbortSignal.timeout(PRAZO_MS)]);
  let total = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controle) {
      let aoAbortar: (() => void) | undefined;
      try {
        sinal.throwIfAborted();
        const interrupcao = new Promise<never>((_, rejeitar) => {
          aoAbortar = () => rejeitar(new FalhaDaCopiaGoogle("indisponivel"));
          sinal.addEventListener("abort", aoAbortar, { once: true });
        });
        const resultado = await Promise.race([leitor.read(), interrupcao]);
        if (resultado.done) {
          leitor.releaseLock();
          controle.close();
          return;
        }
        total += resultado.value.byteLength;
        if (total > limite) throw new FalhaDaCopiaGoogle(codigo);
        controle.enqueue(resultado.value);
      } catch (erro) {
        void leitor.cancel().catch(() => {});
        controle.error(
          erro instanceof FalhaDaCopiaGoogle ? erro : new FalhaDaCopiaGoogle("indisponivel"),
        );
      } finally {
        if (aoAbortar) sinal.removeEventListener("abort", aoAbortar);
      }
    },
    async cancel() {
      await leitor.cancel();
    },
  });
}

/** O limite é imposto enquanto o corpo é consumido, mesmo sem Content-Length. */
export async function baixarCopiaDoGoogle(
  pedido: PedidoDoDrive & { arquivo: MetadadosParaCopia; limite: number },
) {
  try {
    validarId(pedido.arquivo.id);
    if (!pedido.arquivo.podeBaixar) throw new FalhaDaCopiaGoogle("download_proibido");
    if (!Number.isSafeInteger(pedido.limite) || pedido.limite < 1 || pedido.limite > 50_000_000)
      throw new FalhaDaCopiaGoogle("arquivo_grande");
    if (pedido.arquivo.tipo.startsWith("application/vnd.google-apps."))
      throw new FalhaDaCopiaGoogle("formato_indisponivel");
    if (pedido.arquivo.tamanho !== null && pedido.arquivo.tamanho > pedido.limite)
      throw new FalhaDaCopiaGoogle("arquivo_grande");
    const url = new URL(`files/${encodeURIComponent(pedido.arquivo.id)}`, ORIGEM);
    url.searchParams.set("alt", "media");
    url.searchParams.set("supportsAllDrives", "true");
    const resposta = await pedir(url, pedido);
    if (!resposta.ok) await recusar(resposta, pedido.sinal);
    return {
      bytes: fluxoLimitado(resposta, pedido.limite, "arquivo_grande", pedido.sinal),
      tipo: pedido.arquivo.tipo,
    };
  } catch (erro) {
    return falhar(erro);
  }
}

/** A exportação do Google tem teto próprio de 10 MB, além do teto do destino. */
export async function exportarCopiaDoGoogle(
  pedido: PedidoDoDrive & { arquivo: MetadadosParaCopia; formato: FormatoDeCopia },
) {
  try {
    validarId(pedido.arquivo.id);
    if (!pedido.arquivo.podeBaixar) throw new FalhaDaCopiaGoogle("download_proibido");
    const editavel = EDITAVEIS[pedido.arquivo.tipo];
    const saida =
      pedido.formato === "pdf" &&
      (editavel || pedido.arquivo.tipo === "application/vnd.google-apps.drawing")
        ? { tipo: "application/pdf", extensao: ".pdf" }
        : pedido.formato === "editavel"
          ? editavel
          : undefined;
    if (!saida) throw new FalhaDaCopiaGoogle("formato_indisponivel");
    const url = new URL(`files/${encodeURIComponent(pedido.arquivo.id)}/export`, ORIGEM);
    url.searchParams.set("mimeType", saida.tipo);
    const resposta = await pedir(url, pedido);
    if (!resposta.ok) await recusar(resposta, pedido.sinal);
    return {
      bytes: fluxoLimitado(resposta, EXPORTACAO_MAXIMA, "exportacao_grande", pedido.sinal),
      ...saida,
    };
  } catch (erro) {
    return falhar(erro);
  }
}
