import type { EnviarEmail } from "@app/conectores/email";
import {
  conferirRecuperacao,
  novaSenha,
  pedirRecuperacao,
  trocaDeSenha,
} from "@app/conta/contrato";
import { mudarSenha, solicitarRecuperacao } from "@app/conta/servidor";
import { contaComAceite, Recusa, recusarPorVersao } from "@app/servidor/api";
import { temCookieDeSessao } from "@app/servidor/identidade";
import { lerCorpo, temCorpoJson } from "./corpo-json.ts";
import { responder } from "./entrada.ts";
import { montagem, VERSOES_MINIMAS } from "./montagem.ts";

type Montagem = ReturnType<typeof montagem>;
type Tratar = (pedido: Request, corpo: unknown, servico: Montagem) => Promise<Response>;
const mensagem = "Se houver uma conta com este e-mail, o link chega em alguns minutos.";
const linkInvalido = "Este link não vale mais. Peça outro para definir uma nova senha.";
const recusar = (status: number, code: string, message: string) =>
  responder(status, { error: { code, message } });
const invalido = () => recusar(400, "invalido", "Confira os campos e tente de novo.");
const recebido = () => responder(200, { data: { message: mensagem } });
const expirou = () => recusar(410, "link_invalido", linkInvalido);

function rota(
  tipo: string,
  tratar: Tratar,
  { emFalha, privada }: { emFalha?: () => Response; privada?: boolean } = {},
) {
  return async (pedido: Request) => {
    const antigo = recusarPorVersao(pedido, VERSOES_MINIMAS);
    if (antigo) return antigo;
    const inicio = performance.now();
    try {
      const servico = montagem();
      if (pedido.headers.get("origin") !== servico.origem)
        return recusar(403, "sem_permissao", "Este pedido precisa ser feito no aplicativo.");
      if (privada) await conferirConta(pedido, servico);
      if (!temCorpoJson(pedido)) return invalido();
      const corpo = await lerCorpo(pedido);
      const resposta = await tratar(pedido, corpo, servico);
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
}

export const recuperar = rota(
  "pedir_recuperacao",
  async (_pedido, corpo, { identidade, enviarEmail, origem, relogio }) => {
    const entrada = pedirRecuperacao.safeParse(corpo);
    if (!entrada.success) return invalido();
    if (enviarEmail) {
      await solicitarRecuperacao(
        {
          identidade,
          origem,
          agora: relogio.agora(),
          enviar: (para, link) =>
            enviarEmail({
              tipo: "recuperacao",
              para,
              assunto: "Recupere a senha da sua conta",
              texto:
                "Use o link em até uma hora. Se você não pediu a recuperação, pode ignorar esta mensagem.",
              link,
            }),
        },
        entrada.data.email,
      );
    }
    if (enviarEmail) {
      const email = entrada.data.email.trim().toLowerCase();
      const token = await identidade.disputa.emitir(email, relogio.agora());
      if (token) {
        const link = new URL("/recuperar-conta", origem);
        link.hash = token;
        await enviarEmail({
          tipo: "disputa",
          para: email,
          link: link.href,
          assunto: "Recuperação do endereço",
          texto: "Abra o link para escolher como continuar. Ele vale por uma hora.",
        });
      }
    }
    return recebido();
  },
  { emFalha: recebido },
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
  return (para: string) =>
    enviarEmail({
      tipo: "senha_trocada",
      para,
      assunto: "A senha da sua conta foi trocada",
      texto:
        "Outras sessões foram encerradas. Se você não reconhece esta troca, peça uma recuperação.",
    });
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
);

export const trocar = rota(
  "trocar_senha",
  async (pedido, corpo, { identidade, relogio, enviarEmail }) => {
    const entrada = trocaDeSenha.safeParse(corpo);
    if (!entrada.success) return invalido();
    return respostaDaTroca(
      await mudarSenha(
        {
          identidade,
          agora: relogio.agora(),
          enviar: avisoDaTroca(enviarEmail),
        },
        { ...entrada.data, pedido },
      ),
    );
  },
  { privada: true },
);
