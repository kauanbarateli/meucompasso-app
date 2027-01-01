import type { EnviarEmail, MensagemDeEmail } from "@app/conectores/email";
import {
  conferirRecuperacao,
  novaSenha,
  pedirRecuperacao,
  trocaDeSenha,
} from "@app/conta/contrato";
import { mudarSenha, solicitarRecuperacao } from "@app/conta/servidor";
import { contaComAceite, Recusa, recusarPorVersao } from "@app/servidor/api";
import { comPrazoDaCopia } from "@app/servidor/banco";
import { modeloDeEmail } from "@app/servidor/email";
import { lerComSessao, temCookieDeSessao } from "@app/servidor/identidade";
import { contarRecuperacaoDaRede, obterChaveDeRede } from "@app/servidor/limites-de-abuso";
import { lerCorpo, temCorpoJson } from "./corpo-json.ts";
import { conferirDesafio } from "./desafio.ts";
import { responder } from "./entrada.ts";
import { limitarTrocasDaConta } from "./limite-de-senha.ts";
import { montagem, VERSOES_MINIMAS } from "./montagem.ts";
import { origemDeRede, resumoDaOrigemDesconhecida } from "./origem-de-rede.ts";

type Montagem = ReturnType<typeof montagem>;
type Tratar = (pedido: Request, corpo: unknown, servico: Montagem) => Promise<Response>;
const mensagem = "Se houver uma conta com este e-mail, o link chega em alguns minutos.";
const semEnvio =
  "Ainda não enviamos e-mail, então não há como receber um link de nova senha. Se precisar de ajuda, escreva para o contato da política de privacidade.";
const linkInvalido = "Este link não vale mais. Peça outro para definir uma nova senha.";
const recusar = (status: number, code: string, message: string) =>
  responder(status, { error: { code, message } });
const invalido = () => recusar(400, "invalido", "Confira os campos e tente de novo.");
const recebido = () => responder(200, { data: { message: mensagem } });
const expirou = () => recusar(410, "link_invalido", linkInvalido);

function rota(
  tipo: string,
  tratar: Tratar,
  {
    emFalha,
    privada,
    protegeCopia,
  }: { emFalha?: () => Response; privada?: boolean; protegeCopia?: boolean } = {},
) {
  return async (pedido: Request) => {
    const antigo = recusarPorVersao(pedido, VERSOES_MINIMAS);
    if (antigo) return antigo;
    const inicio = performance.now();
    try {
      const servico = montagem();
      if (pedido.headers.get("origin") !== servico.origem)
        return recusar(403, "sem_permissao", "Este pedido precisa ser feito no aplicativo.");
      const inicioDaSessao = servico.relogio.agora();
      const sessao = privada ? await conferirConta(pedido, servico) : null;
      if (!temCorpoJson(pedido)) return invalido();
      const corpo = sessao
        ? (
            await lerComSessao(
              sessao,
              servico.relogio,
              () => lerCorpo(pedido),
              (agora) => servico.identidade.sessaoDe(pedido, agora, { renovar: false }),
              inicioDaSessao,
            )
          ).corpo
        : await lerCorpo(pedido);
      const resposta = protegeCopia
        ? await comPrazoDaCopia(servico.banco, () => tratar(pedido, corpo, servico))
        : await tratar(pedido, corpo, servico);
      if (resposta.ok) {
        console.log(
          JSON.stringify({
            evento: "senha",
            tipo,
            duracao_ms: Math.round(performance.now() - inicio),
            codigo: "ok",
            contagem: 1,
          }),
        );
      }
      return resposta;
    } catch (erro) {
      if (erro instanceof Recusa) return recusar(erro.status, erro.codigo, erro.message);
      console.error(
        JSON.stringify({
          evento: "senha",
          tipo,
          duracao_ms: Math.round(performance.now() - inicio),
          codigo: "indisponivel",
          contagem: 1,
        }),
      );
      return emFalha?.() ?? recusar(503, "indisponivel", "Sem resposta. Tente de novo.");
    }
  };
}

async function conferirConta(pedido: Request, { identidade, banco, fontes, relogio }: Montagem) {
  if (!temCookieDeSessao(pedido.headers.get("cookie"))) throw new Recusa("sem_sessao");
  const sessao = await identidade.sessaoDe(pedido, relogio.agora(), { renovar: false });
  if (sessao?.canal !== "web" || sessao.titular !== pedido.headers.get("x-app-account"))
    throw new Recusa("sem_sessao");
  await banco.lerComoPessoa(sessao.titular, (transacao) =>
    contaComAceite(fontes, transacao, sessao.titular),
  );
  return sessao;
}

export const recuperar = rota(
  "pedir_recuperacao",
  async (
    pedido,
    corpo,
    { identidade, banco, entregarRecuperacao, depoisDaResposta, origem, relogio },
  ) => {
    const entrada = pedirRecuperacao.safeParse(corpo);
    if (!entrada.success) return invalido();
    // Antes de procurar a conta: a resposta é a mesma para qualquer endereço.
    if (!entregarRecuperacao) return recusar(503, "sem_envio", semEnvio);
    if (process.env.ABUSO_LIMITES_ATIVOS === "sim") {
      try {
        const limiteRede = Number(process.env.LIMITE_RECUPERACAO_REDE_HORA ?? "10");
        const limiteGeral = Number(process.env.LIMITE_RECUPERACAO_GERAL_HORA ?? "1000");
        let contagem: Awaited<ReturnType<typeof contarRecuperacaoDaRede>> = "dia_mudou";
        let rede: string | null = null;
        let redeDoDesafio: string | null = null;
        for (let tentativa = 0; tentativa < 2 && contagem === "dia_mudou"; tentativa++) {
          const { dia, chave } = await obterChaveDeRede(banco.conexoes);
          rede = origemDeRede(pedido.headers, process.env.CABECALHO_DE_REDE, chave, dia);
          redeDoDesafio = rede ?? resumoDaOrigemDesconhecida(chave, dia);
          contagem = await contarRecuperacaoDaRede(
            banco.conexoes,
            dia,
            rede,
            limiteRede,
            limiteGeral,
          );
        }
        if (contagem === "dia_mudou") throw new Error("Contagem indisponível.");
        if (contagem === "desafio") {
          const tentativa =
            corpo && typeof corpo === "object" ? (corpo as Record<string, unknown>).desafio : null;
          const desafio = await conferirDesafio(
            banco.conexoes,
            "recuperacao",
            redeDoDesafio,
            tentativa,
          );
          if (!desafio.aceito) {
            return responder(429, {
              error: {
                code: "desafio_necessario",
                message: "Resolva o desafio para continuar.",
                desafio: desafio.desafio,
              },
            });
          }
        }
      } catch {
        return recusar(
          503,
          "indisponivel",
          "Não foi possível verificar o pedido. Tente mais tarde.",
        );
      }
    }
    const agora = relogio.agora();
    // A resposta sai antes de saber se a conta existe: a procura acontece no trabalho.
    const preparar = async () => {
      let mensagem: MensagemDeEmail | undefined;
      const enviar = (para: string, link: string) => {
        mensagem = { tipo: "recuperacao", para, link, ...modeloDeEmail("recuperacao") };
      };
      await comPrazoDaCopia(banco, () =>
        solicitarRecuperacao({ identidade, origem, agora, enviar }, entrada.data.email),
      );
      if (mensagem) return mensagem;
      const email = entrada.data.email.trim().toLowerCase();
      const token = await identidade.disputa.emitir(email, agora);
      if (!token) return undefined;
      const link = new URL("/recuperar-conta", origem);
      link.hash = token;
      return {
        tipo: "disputa" as const,
        para: email,
        link: link.href,
        ...modeloDeEmail("disputa"),
      };
    };
    depoisDaResposta(() => entregarRecuperacao(preparar));
    return recebido();
  },
  { emFalha: recebido, protegeCopia: true },
);

export const conferir = rota(
  "conferir_recuperacao",
  async (_pedido, corpo, { identidade, relogio }) => {
    const entrada = conferirRecuperacao.safeParse(corpo);
    if (!entrada.success) return expirou();
    const valido = await identidade.senhas.conferirRecuperacao(entrada.data.token, relogio.agora());
    return valido ? responder(200, { data: { ok: true } }) : expirou();
  },
);

function avisoDaTroca(enviarEmail?: EnviarEmail) {
  if (!enviarEmail) return;
  return (para: string, conta: string) =>
    enviarEmail({ tipo: "senha_trocada", para, conta, ...modeloDeEmail("senha_trocada") });
}

function respostaDaTroca(resultado: Awaited<ReturnType<typeof mudarSenha>>) {
  switch (resultado.situacao) {
    case "trocada": {
      const cabecalhos = new Headers();
      if (resultado.cookie) cabecalhos.set("set-cookie", resultado.cookie);
      return responder(200, { data: { ok: true } }, cabecalhos);
    }
    case "link_invalido":
      return expirou();
    case "sem_sessao":
      return recusar(401, "sem_sessao", "Entre novamente para trocar a senha.");
    case "limite":
      return recusar(429, "limite", "Muitas tentativas. Aguarde e tente novamente.");
    case "senha_atual_incorreta":
      return recusar(403, "senha_atual_incorreta", "A senha atual está incorreta.");
    case "senha_recusada":
      return recusar(400, "senha_recusada", resultado.motivo);
  }
}

export const redefinir = rota(
  "redefinir_senha",
  async (_pedido, corpo, { identidade, relogio, enviarEmail }) => {
    const entrada = novaSenha.safeParse(corpo);
    if (!entrada.success) return invalido();
    return respostaDaTroca(
      await mudarSenha(
        {
          identidade,
          agora: relogio.agora(),
          enviar: avisoDaTroca(enviarEmail),
        },
        entrada.data,
      ),
    );
  },
  { protegeCopia: true },
);

export const trocar = rota(
  "trocar_senha",
  async (pedido, corpo, { identidade, banco, relogio, enviarEmail }) => {
    const entrada = trocaDeSenha.safeParse(corpo);
    if (!entrada.success) return invalido();
    const conta = pedido.headers.get("x-app-account");
    if (!conta) return recusar(401, "sem_sessao", "Entre novamente para trocar a senha.");
    const reserva = await limitarTrocasDaConta(banco.conexoes, conta);
    if (!reserva)
      return recusar(429, "limite", "Muitas trocas de senha. Aguarde e tente novamente.");
    const resultado = await mudarSenha(
      { identidade, agora: relogio.agora(), enviar: avisoDaTroca(enviarEmail) },
      { ...entrada.data, pedido },
    );
    await reserva.concluir(resultado.situacao === "trocada");
    return respostaDaTroca(resultado);
  },
  { privada: true, protegeCopia: true },
);
