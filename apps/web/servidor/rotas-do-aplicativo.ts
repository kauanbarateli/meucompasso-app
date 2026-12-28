/**
 * Entrar, criar conta e pedir a senha nova de dentro do aplicativo instalado (ADR 0141). Cada rota
 * chama por dentro a mesma da web, com o pedido refeito: limites, desafio, cota, senha vazada e
 * aceite são os de lá, sem segunda regra. O que muda é quem pode chamar e o que volta: um código
 * de uso único, e não o cookie.
 */
import { instante } from "@app/base/tempo";
import { aceitar } from "@app/conta/servidor";
import { Recusa, recusarPorVersao } from "@app/servidor/api";
import { comPrazoDaCopia } from "@app/servidor/banco";
import { LimiteDaBiblioteca } from "@app/servidor/identidade";
import { z } from "zod";
import { textosAtuais } from "../legal/textos.ts";
import { pendentes, regiaoEscolhida } from "./aceite.ts";
import {
  cadastroAberto,
  cadastroPausado,
  contaPodeNascer,
  criarContaPelaRota,
} from "./cadastro.ts";
import { lerCorpo, temCorpoJson } from "./corpo-json.ts";
import { entrar, responder } from "./entrada.ts";
import { montagem, VERSOES_MINIMAS } from "./montagem.ts";
import { recuperar } from "./rotas-de-senha.ts";
import { reservarCadastro } from "./teto-de-cadastro.ts";
import { enviaEmail } from "./uso-local.ts";

const CLIENTE = "app-mac";
/** Ninguém ouve neste endereço: o código volta no corpo da resposta, e a troca o repete. */
export const RETORNO_DO_APLICATIVO = "http://127.0.0.1:49152/retorno";

const RECUSAS = {
  invalido: [400, "Confira os campos e tente de novo."],
  senha_fraca: [400, "Escolha outra senha."],
  credenciais: [401, "E-mail ou senha incorretos."],
  sem_permissao: [403, "Este pedido precisa ser feito no aplicativo."],
  conta_suspensa: [403, "Esta conta pediu exclusão. Entre pelo navegador para desistir."],
  email_em_uso: [409, "Este e-mail já tem cadastro. Entre com a sua senha."],
  aceite: [409, "Leia e aceite os termos e a política de privacidade."],
  versao_antiga: [426, "Atualize o aplicativo para continuar."],
  limite: [429, "Muitas tentativas. Aguarde e tente novamente."],
  desafio_necessario: [429, "Resolva o desafio para continuar."],
  cadastro_fechado: [503, "A criação de contas não está disponível agora."],
  indisponivel: [503, "Não foi possível concluir agora. Tente de novo."],
} as const;
type Codigo = keyof typeof RECUSAS;

const textos = () =>
  Object.entries(textosAtuais()).map(([documento, versao]) => ({ documento, versao }));

function recusar(code: Codigo, extras: object = {}, mensagem?: string) {
  const [status, message] = RECUSAS[code];
  return responder(status, { error: { code, message: mensagem ?? message, ...extras } });
}

/**
 * O navegador manda `Origin` em todo POST e `Sec-Fetch-*` em todo pedido: com qualquer um, é
 * página. Um programa nativo pode imitar o app; contra ele valem a senha, o PKCE e os limites.
 */
function deFora(pedido: Request) {
  const cabecalhos = [...pedido.headers.keys()];
  return cabecalhos.some(
    (nome) =>
      nome === "origin" ||
      nome === "cookie" ||
      nome === "authorization" ||
      nome.startsWith("sec-fetch-"),
  );
}

function barrar(pedido: Request) {
  if (deFora(pedido)) return recusar("sem_permissao");
  if (!pedido.headers.has("x-app-version") || !pedido.headers.has("x-app-contract"))
    return recusar("invalido");
  const antigo = recusarPorVersao(pedido, VERSOES_MINIMAS);
  if (antigo) return recusar(antigo.status === 400 ? "invalido" : "versao_antiga");
  return null;
}

/** O mesmo pedido como a tela da web o faria. Os cabeçalhos de rede seguem, para os limites. */
function comoNaWeb(pedido: Request, corpo: unknown) {
  const cabecalhos = new Headers(pedido.headers);
  cabecalhos.set("origin", montagem().origem);
  cabecalhos.delete("content-length");
  return new Request(pedido.url, {
    method: "POST",
    headers: cabecalhos,
    body: JSON.stringify(corpo),
  });
}

type Falha = { code?: string; field?: string; message?: string; desafio?: unknown };

async function traduzir(resposta: Response) {
  const { error } = (await resposta.json().catch(() => ({}))) as { error?: Falha };
  const { code, field, message, desafio } = error ?? {};
  if (code === "desafio_necessario") return recusar(code, { desafio });
  if (code === "sem_sessao") return recusar("credenciais");
  if (code === "limite" || code === "email_em_uso") return recusar(code);
  if (code === "texto_mudou" || field === "aceite") return recusar("aceite", { textos: textos() });
  if (code === "invalido" && field === "senha") return recusar("senha_fraca", {}, message);
  if (code === "invalido") return recusar(code, field ? { campo: field } : {}, message);
  if (code === "cadastro_pausado" || code === "cadastro_teto" || code === "nao_encontrado")
    return recusar("cadastro_fechado");
  // O código não está no contrato do app; a frase do serviço é a que ele mostra.
  if (code === "sem_envio") return recusar("indisponivel", {}, message);
  return recusar("indisponivel");
}

const comuns = {
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  // Conferido antes de qualquer senha ou vaga de cadastro.
  fuso: z
    .string()
    .max(64)
    .transform((nome, contexto) => {
      const lida = regiaoEscolhida(nome);
      if (lida) return lida;
      contexto.addIssue({ code: "custom" });
      return z.NEVER;
    }),
  aceite: z.record(z.string().max(40), z.number().int().positive()).optional(),
};

/** A sessão que não virou código é encerrada: ela nunca saiu do serviço. */
async function encerrar(cookies: readonly string[]) {
  const { identidade, origem } = montagem();
  const cookie = cookies.map((valor) => valor.split(";", 1)[0]).join("; ");
  await identidade.sair(new Request(origem, { headers: { cookie } })).catch(() => {});
}

/** Aceite, conta suspensa e conta pela metade, como a tela de aceite da web; depois, o código. */
async function concluir(
  conta: Parameters<typeof pendentes>[0],
  cookies: readonly string[],
  dados: z.infer<z.ZodObject<typeof comuns>>,
  rede: Headers,
) {
  const servico = montagem();
  try {
    await servico.identidade.marcarEntradaDoAplicativo(cookies);
    const { semConta, faltam } = await pendentes(conta);
    if (faltam.length) {
      const atuais = textosAtuais();
      const marcou = faltam.every((documento) => dados.aceite?.[documento] === atuais[documento]);
      if (!marcou || (semConta && (cadastroPausado() || !(await contaPodeNascer(conta))))) {
        await encerrar(cookies);
        return marcou
          ? recusar("cadastro_fechado")
          : recusar("aceite", {
              textos: faltam.map((documento) => ({ documento, versao: atuais[documento] })),
            });
      }
      const gravados = await comPrazoDaCopia(servico.banco, async () => {
        const vaga = semConta ? await reservarCadastro(servico.banco.conexoes) : undefined;
        if (vaga === null) return null;
        const registros = await aceitar(
          servico.banco,
          conta,
          Object.fromEntries(faltam.map((documento) => [documento, atuais[documento] as number])),
          semConta ? { fuso: dados.fuso, agora: instante(servico.relogio.agora()) } : undefined,
        );
        await vaga?.concluir(conta);
        return registros;
      });
      if (!gravados) {
        await encerrar(cookies);
        return recusar("cadastro_fechado");
      }
    }
    const codigo = await comPrazoDaCopia(servico.banco, () =>
      servico.identidade.codigoDoAplicativo({
        cookies,
        cliente: CLIENTE,
        retorno: RETORNO_DO_APLICATIVO,
        desafioDoCodigo: dados.code_challenge,
        rede,
      }),
    );
    return responder(200, { data: { codigo, conta } });
  } catch (erro) {
    await encerrar(cookies);
    if (erro instanceof Recusa && erro.codigo === "conta_suspensa")
      return recusar("conta_suspensa");
    if (erro instanceof LimiteDaBiblioteca) return recusar("limite");
    // Só o nome da falha: nada do que foi digitado nem do código.
    console.error(
      JSON.stringify({
        evento: "entrada_do_aplicativo",
        codigo: "indisponivel",
        falha: erro instanceof Error ? erro.name : "desconhecida",
      }),
    );
    return recusar("indisponivel");
  }
}

function rotaComSenha<Entrada extends z.ZodRawShape>(
  daWeb: (pedido: Request) => Promise<Response>,
  campos: z.ZodObject<Entrada>,
) {
  return async (pedido: Request) => {
    const barrado = barrar(pedido);
    if (barrado) return barrado;
    const corpo = temCorpoJson(pedido) ? await lerCorpo(pedido).catch(() => null) : null;
    const lido = campos.safeParse(corpo);
    const proprios = z.object(comuns).safeParse(corpo);
    if (!lido.success || !proprios.success) {
      const caminho = (lido.error ?? proprios.error)?.issues[0]?.path[0];
      return recusar("invalido", typeof caminho === "string" ? { campo: caminho } : {});
    }
    const resposta = await daWeb(comoNaWeb(pedido, corpo));
    if (!resposta.ok) return traduzir(resposta);
    const { data } = (await resposta.json()) as {
      data: { conta: Parameters<typeof pendentes>[0] };
    };
    return concluir(data.conta, resposta.headers.getSetCookie(), proprios.data, pedido.headers);
  };
}

export const entrarPeloAplicativo = rotaComSenha(
  entrar,
  z.object({ email: z.string().min(1), senha: z.string().min(1) }),
);

export const criarContaPeloAplicativo = rotaComSenha(
  criarContaPelaRota,
  z.object({ nome: z.string(), email: z.string(), senha: z.string() }),
);

export async function recuperarPeloAplicativo(pedido: Request) {
  const barrado = barrar(pedido);
  if (barrado) return barrado;
  const corpo = temCorpoJson(pedido) ? await lerCorpo(pedido).catch(() => null) : null;
  if (!corpo) return recusar("invalido");
  const resposta = await recuperar(comoNaWeb(pedido, corpo));
  return resposta.ok ? responder(200, { data: {} }) : traduzir(resposta);
}

/** O que a tela precisa antes de qualquer senha: se dá para criar conta e os textos vigentes. */
export async function entradaDoAplicativo(pedido: Request) {
  const barrado = barrar(pedido);
  if (barrado) return barrado;
  return responder(200, {
    data: {
      cadastro: cadastroAberto() ? "aberto" : "fechado",
      textos: textos(),
      // Só sem envio: com ele, a resposta é a de sempre.
      ...(!enviaEmail() && { envio: "desligado" }),
    },
  });
}
