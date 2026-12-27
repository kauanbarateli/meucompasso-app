import { createHash } from "node:crypto";
import { contatoUnico, fotoConferida, LIMITE_DE_FOTO } from "./fotos.ts";

/**
 * A foto vinda dos contatos da própria conta, pela People API. Não lê o diretório nem os "outros
 * contatos". A lista fica só na memória, por poucos minutos, para uma reunião não a ler uma vez
 * por participante.
 */
export const ESCOPO_DE_CONTATOS_GOOGLE = "https://www.googleapis.com/auth/contacts.readonly";

const API = "https://people.googleapis.com/v1/people/me/connections";
/** Acima disso não se prova que um nome é único, e nenhuma foto é associada. */
const PAGINAS = 5;
const VALE_MS = 5 * 60_000;
/** Depois de uma falha, não insiste a cada participante. */
const ESPERA_MS = 60_000;
const PRAZO_DA_LISTA_MS = 8_000;

interface Contato {
  nome: string | null;
  enderecos: string[];
  endereco: string | null;
}

type Registro = Record<string, unknown>;
const registro = (valor: unknown): Registro =>
  valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Registro) : {};
const lista = (valor: unknown): Registro[] => (Array.isArray(valor) ? valor.map(registro) : []);
const texto = (valor: unknown) => (typeof valor === "string" ? valor : "");
const principal = (itens: Registro[]) =>
  itens.find((item) => registro(item.metadata).primary === true) ?? itens[0];

function contato(pessoa: Registro): Contato {
  const foto = principal(lista(pessoa.photos));
  return {
    nome: texto(principal(lista(pessoa.names))?.displayName) || null,
    enderecos: [
      ...new Set(
        lista(pessoa.emailAddresses)
          .map((item) => texto(item.value).toLowerCase())
          .filter(Boolean),
      ),
    ],
    // A imagem padrão do Google não é foto de ninguém.
    endereco: foto && foto.default !== true ? texto(foto.url) || null : null,
  };
}

/** A foto só é buscada no servidor de imagens do Google, e sem a credencial. */
function enderecoDeImagem(endereco: string) {
  const url = URL.canParse(endereco) ? new URL(endereco) : null;
  return url?.protocol === "https:" && url.hostname.endsWith(".googleusercontent.com") ? url : null;
}

async function imagem(resposta: Response) {
  const tipo = resposta.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (!resposta.ok || !resposta.body || (tipo !== "image/png" && tipo !== "image/jpeg"))
    return null;
  const leitor = resposta.body.getReader();
  const partes: Uint8Array[] = [];
  let tamanho = 0;
  for (;;) {
    const { value, done } = await leitor.read();
    if (done) break;
    tamanho += value.byteLength;
    if (tamanho > LIMITE_DE_FOTO) {
      await leitor.cancel();
      return null;
    }
    partes.push(value);
  }
  const conferida = fotoConferida(tipo, Buffer.concat(partes));
  return conferida && { tipo: tipo as "image/png" | "image/jpeg", imagem: conferida };
}

export function fotosDosContatosDoGoogle(
  transportar: (pedido: Request) => Promise<Response>,
  agora: () => number = Date.now,
) {
  const lidas = new Map<string, { ate: number; contatos: Promise<readonly Contato[] | null> }>();

  async function ler(acesso: string): Promise<readonly Contato[] | null> {
    const sinal = AbortSignal.timeout(PRAZO_DA_LISTA_MS);
    const contatos: Contato[] = [];
    const url = new URL(API);
    url.searchParams.set("personFields", "names,emailAddresses,photos");
    url.searchParams.set("pageSize", "1000");
    for (let pagina = 0; pagina < PAGINAS; pagina++) {
      const resposta = await transportar(
        new Request(url, {
          headers: { authorization: `Bearer ${acesso}` },
          redirect: "error",
          signal: sinal,
        }),
      );
      if (!resposta.ok) throw new Error("Não foi possível ler os contatos.");
      const corpo = registro(await resposta.json());
      contatos.push(...lista(corpo.connections).map(contato));
      const proxima = texto(corpo.nextPageToken);
      if (!proxima) return contatos;
      url.searchParams.set("pageToken", proxima);
    }
    return null;
  }

  /** Uma leitura por credencial de cada vez, repartida entre quem pede junto. */
  function contatosDe(acesso: string) {
    const momento = agora();
    for (const [chave, item] of lidas) if (item.ate <= momento) lidas.delete(chave);
    const chave = createHash("sha256").update(acesso).digest("base64");
    const guardada = lidas.get(chave);
    if (guardada) return guardada.contatos;
    const item = { ate: momento + VALE_MS, contatos: ler(acesso) };
    lidas.set(chave, item);
    item.contatos.catch(() => {
      item.ate = agora() + ESPERA_MS;
    });
    return item.contatos;
  }

  return async (
    acesso: string,
    nome: string | null,
    endereco: string | null,
    sinal: AbortSignal,
  ) => {
    const contatos = await contatosDe(acesso);
    sinal.throwIfAborted();
    const escolhido = contatos && contatoUnico(endereco?.toLowerCase() ?? null, nome, contatos);
    const url = escolhido?.endereco ? enderecoDeImagem(escolhido.endereco) : null;
    if (!url) return null;
    return imagem(await transportar(new Request(url, { redirect: "error", signal: sinal })));
  };
}
