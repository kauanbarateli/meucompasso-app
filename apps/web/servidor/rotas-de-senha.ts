import {
  conferirRecuperacao,
  novaSenha,
  pedirRecuperacao,
  trocaDeSenha,
} from "@app/conta/contrato";
import { mudarSenha, solicitarRecuperacao } from "@app/conta/servidor";
import { recusarPorVersao } from "@app/servidor/api";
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

function rota(tratar: Tratar, emFalha?: () => Response) {
  return async (pedido: Request) => {
    const antigo = recusarPorVersao(pedido, VERSOES_MINIMAS);
    if (antigo) return antigo;
    const inicio = performance.now();
    try {
      const servico = montagem();
      if (pedido.headers.get("origin") !== servico.origem)
        return recusar(403, "sem_permissao", "Este pedido precisa ser feito no aplicativo.");
      if (!/^application\/json\b/i.test(pedido.headers.get("content-type") ?? ""))
        return invalido();
      const corpo: unknown = await pedido.json().catch(() => null);
      return await tratar(pedido, corpo, servico);
    } catch {
      console.error(
        JSON.stringify({
          tipo: "senha",
          duracao: Math.round(performance.now() - inicio),
          codigo: "indisponivel",
          contagem: 1,
        }),
      );
      return emFalha?.() ?? recusar(503, "indisponivel", "Sem resposta. Tente de novo.");
    }
  };
}

export const recuperar = rota(
  async (_pedido, corpo, { identidade, enviarEmail, origem, relogio }) => {
    const entrada = pedirRecuperacao.safeParse(corpo);
    if (!entrada.success) return invalido();
    if (enviarEmail) {
      await solicitarRecuperacao(
        {
          identidade,
          origem,
          agora: relogio.agora(),
          enviar: enviarEmail,
        },
        entrada.data.email,
      );
    }
    return recebido();
  },
  recebido,
);

export const conferir = rota(async (_pedido, corpo, { identidade, relogio }) => {
  const entrada = conferirRecuperacao.safeParse(corpo);
  if (!entrada.success) return expirou();
  const valido = await identidade.senhas.conferirRecuperacao(entrada.data.token, relogio.agora());
  return valido ? responder(200, { data: { ok: true } }) : expirou();
});

function respostaDaTroca(resultado: Awaited<ReturnType<typeof mudarSenha>>) {
  switch (resultado.situacao) {
    case "trocada":
      return responder(200, { data: { ok: true } });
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

export const redefinir = rota(async (_pedido, corpo, { identidade, relogio, enviarEmail }) => {
  const entrada = novaSenha.safeParse(corpo);
  if (!entrada.success) return invalido();
  return respostaDaTroca(
    await mudarSenha(
      {
        identidade,
        agora: relogio.agora(),
        enviar: enviarEmail,
      },
      entrada.data,
    ),
  );
});

export const trocar = rota(async (pedido, corpo, { identidade, relogio, enviarEmail }) => {
  const entrada = trocaDeSenha.safeParse(corpo);
  if (!entrada.success) return invalido();
  return respostaDaTroca(
    await mudarSenha(
      {
        identidade,
        agora: relogio.agora(),
        enviar: enviarEmail,
      },
      { ...entrada.data, pedido },
    ),
  );
});
