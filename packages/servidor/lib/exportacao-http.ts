import { type Id, identificador } from "@app/base/identificadores";
import type { FontesDaApi } from "../api.ts";
import { type Identidade, RecusaDaConfirmacaoDeSenha } from "../identidade.ts";
import type { Contexto, Transacao } from "../modulo.ts";
import { Recusa } from "./recusa.ts";

interface SituacaoDaExportacao {
  id: Id;
  status: "preparing" | "ready" | "expired" | "failed";
  requested_at: Date;
  expires_at: Date | null;
  last_part: number;
}

interface PortaDaExportacao {
  disponivel: boolean;
  exclusoes: readonly string[];
  pedir(contexto: Contexto): Promise<SituacaoDaExportacao | undefined>;
  ver(contexto: Contexto): Promise<SituacaoDaExportacao | undefined>;
  baixar(contexto: Contexto, id: Id, parte: number): Promise<{ id: Id; size: number } | null>;
  lerArquivo(chave: Id): Promise<ReadableStream<Uint8Array> | null>;
}

const CAMINHO = "/api/v1/exportacao";
const PARTE = /^\/api\/v1\/exportacao\/([a-z0-9-]+)\/([1-9]\d{0,8})$/i;

class ArmazenamentoIndisponivel extends Error {
  constructor() {
    super("Baixar seus dados está indisponível neste momento. Tente novamente mais tarde.");
  }
}

async function senhaDoPedido(pedido: Request) {
  if (!/^application\/json\b/i.test(pedido.headers.get("content-type") ?? ""))
    throw new Recusa("invalido");
  const partes: Uint8Array[] = [];
  let tamanho = 0;
  for await (const parte of pedido.body ?? []) {
    tamanho += parte.byteLength;
    if (tamanho > 8_192) throw new Recusa("invalido");
    partes.push(parte);
  }
  try {
    const dados = JSON.parse(Buffer.concat(partes).toString("utf8")) as { password?: unknown };
    if (typeof dados?.password === "string") return dados.password;
  } catch {
    throw new Recusa("invalido");
  }
  throw new Recusa("invalido");
}

export function criarApiDeExportacao(
  fontes: FontesDaApi,
  identidade: Pick<Identidade, "confirmarSenha">,
  exportacao: PortaDaExportacao,
) {
  return async (pedido: Request): Promise<Response> => {
    const headers = new Headers({
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
      "referrer-policy": "no-referrer",
    });
    const json = (corpo: object, status = 200) => Response.json(corpo, { headers, status });
    const caminho = new URL(pedido.url).pathname;
    const parte = pedido.method === "GET" ? PARTE.exec(caminho) : null;
    const pedir = pedido.method === "POST" && caminho === CAMINHO;
    const consultar = pedido.method === "GET" && caminho === CAMINHO;
    const inicio = performance.now();
    let codigo = "ok";

    try {
      if (!parte && !pedir && !consultar) throw new Recusa("nao_encontrado");
      const agora = fontes.relogio.agora();
      const sessao = await fontes.sessoes.sessaoDe(pedido, agora, { renovar: false });
      if (!sessao) throw new Recusa("sem_sessao");
      if (sessao.canal !== "web") throw new Recusa("sem_permissao");
      if (!parte && pedido.headers.get("x-app-account") !== sessao.titular)
        throw new Recusa("sem_sessao");
      if (pedir && pedido.headers.get("origin") !== fontes.origem)
        throw new Recusa("sem_permissao");
      const { titular } = sessao;
      const contexto = async (banco: Transacao): Promise<Contexto> => {
        // O direito à cópia continua disponível durante o aceite de textos novos.
        const conta = await fontes.conta.ler(banco, titular);
        if (!conta) throw new Recusa("sem_permissao");
        return { banco, titular, agora, fuso: conta.fuso };
      };

      if (parte) {
        let id: Id;
        try {
          id = identificador(parte[1] ?? "");
        } catch {
          throw new Recusa("nao_encontrado");
        }
        const numero = Number(parte[2]);
        const arquivo = await fontes.banco.lerComoPessoa(titular, async (banco) => {
          const leitura = await contexto(banco);
          return exportacao.baixar(leitura, id, numero);
        });
        if (!arquivo) throw new Recusa("nao_encontrado");
        const corpo = await exportacao.lerArquivo(arquivo.id);
        if (!corpo) throw new Recusa("indisponivel");
        headers.set("content-type", "application/x-tar");
        headers.set("content-length", String(arquivo.size));
        headers.set("content-disposition", `attachment; filename="meus-dados-parte-${numero}.tar"`);
        headers.set("content-security-policy", "sandbox; default-src 'none'");
        return new Response(corpo, { headers });
      }

      const ver = async (banco: Transacao) => exportacao.ver(await contexto(banco));
      if (pedir) {
        await fontes.banco.lerComoPessoa(titular, contexto);
        if (!exportacao.disponivel) throw new ArmazenamentoIndisponivel();
        const senha = await senhaDoPedido(pedido);
        if (!(await identidade.confirmarSenha(pedido, senha))) {
          codigo = "senha_incorreta";
          return json({ error: { code: codigo, message: "A senha está incorreta." } }, 400);
        }
      }

      const encontrado = pedir
        ? await fontes.banco.comoPessoa(titular, async (banco) =>
            exportacao.pedir(await contexto(banco)),
          )
        : await fontes.banco.lerComoPessoa(titular, ver);
      fontes.gatilho?.();
      if (!exportacao.disponivel) throw new ArmazenamentoIndisponivel();
      const vence = encontrado?.expires_at ?? null;
      const status =
        vence && Number(vence) <= Date.parse(agora) ? "expired" : (encontrado?.status ?? "empty");
      const partes =
        encontrado && status === "ready"
          ? Array.from({ length: encontrado.last_part }, (_, i) => ({
              number: i + 1,
              url: `${CAMINHO}/${encontrado.id}/${i + 1}`,
            }))
          : [];
      return json({
        data: {
          status,
          requested_at: encontrado?.requested_at ?? null,
          expires_at: vence,
          parts: partes,
          exclusions: exportacao.exclusoes,
        },
      });
    } catch (erro) {
      if (erro instanceof RecusaDaConfirmacaoDeSenha) {
        codigo = erro.codigo;
        const status =
          codigo === "sem_sessao"
            ? 401
            : codigo === "canal_nao_permitido"
              ? 403
              : codigo === "senha_longa"
                ? 400
                : codigo === "limite"
                  ? 429
                  : 503;
        return json({ error: { code: codigo, message: erro.message } }, status);
      }
      if (erro instanceof ArmazenamentoIndisponivel) {
        codigo = "armazenamento_indisponivel";
        return json({ error: { code: codigo, message: erro.message } }, 503);
      }
      const recusa = erro instanceof Recusa ? erro : new Recusa("indisponivel");
      codigo = recusa.codigo;
      return json({ error: { code: codigo, message: recusa.message } }, recusa.status);
    } finally {
      fontes.registrar({
        evento: pedir ? "comando" : "consulta",
        nome: "exportacao",
        canal: "web",
        codigo,
        duracao_ms: Math.round(performance.now() - inicio),
        request_id: fontes.ids.novo(),
      });
    }
  };
}
