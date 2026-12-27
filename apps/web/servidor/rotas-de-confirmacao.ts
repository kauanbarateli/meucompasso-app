import { confirmarEmail } from "@app/conta/contrato";
import { solicitarConfirmacao } from "@app/conta/servidor";
import { contaComAceite, Recusa, recusarPorVersao } from "@app/servidor/api";
import { lerCorpo, temCorpoJson } from "./corpo-json.ts";
import { responder } from "./entrada.ts";
import { montagem, VERSOES_MINIMAS } from "./montagem.ts";

type Servico = ReturnType<typeof montagem>;
const recusa = () =>
  responder(400, {
    error: {
      code: "confirmacao_invalida",
      message:
        "Não foi possível confirmar. Abra o link no aparelho em que a conta está aberta ou digite o código nele.",
    },
  });

async function titular(pedido: Request, servico: Servico) {
  const sessao = await servico.identidade.sessaoDe(pedido, servico.relogio.agora(), {
    renovar: false,
  });
  const conta = pedido.headers.get("x-app-account");
  if (!sessao?.doAplicativo || (conta && conta !== sessao.titular)) return null;
  if (sessao.capacidades !== "todas" && !sessao.capacidades.has("conta.ler")) return null;
  await servico.banco.lerComoPessoa(sessao.titular, (tx) =>
    contaComAceite(servico.fontes, tx, sessao.titular),
  );
  return sessao.titular;
}

export async function enviarConfirmacao(
  servico: Servico,
  conta: import("@app/base/identificadores").Id,
) {
  const enviarEmail = servico.enviarEmail;
  if (!enviarEmail) return false;
  return solicitarConfirmacao(
    {
      identidade: servico.identidade,
      origem: servico.origem,
      agora: servico.relogio.agora(),
      enviar: (para, link, codigo) =>
        enviarEmail({
          tipo: "confirmacao",
          para,
          link,
          codigo,
          assunto: "Confirme seu e-mail",
          texto:
            "Abra o link ou digite o código no aparelho em que sua conta está aberta. O código vale por uma hora.",
        }),
    },
    conta,
  );
}

async function tratar(pedido: Request, tipo: "confirmar" | "reenviar") {
  const antiga = recusarPorVersao(pedido, VERSOES_MINIMAS);
  if (antiga) return antiga;
  try {
    const servico = montagem();
    if (pedido.headers.get("origin") !== servico.origem || !temCorpoJson(pedido)) return recusa();
    const conta = await titular(pedido, servico);
    if (!conta) return recusa();
    const corpo = await lerCorpo(pedido);
    if (tipo === "reenviar") {
      const enviado = await enviarConfirmacao(servico, conta);
      return enviado
        ? responder(200, { data: { ok: true } })
        : responder(429, {
            error: { code: "limite", message: "Aguarde antes de pedir outro código." },
          });
    }
    const prova = confirmarEmail.safeParse(corpo);
    if (!prova.success) return recusa();
    const confirmado = await servico.identidade.confirmacaoDeEmail.confirmar(
      conta,
      prova.data,
      servico.relogio.agora(),
    );
    return confirmado ? responder(200, { data: { ok: true } }) : recusa();
  } catch (erro) {
    if (erro instanceof Recusa) return recusa();
    return responder(503, {
      error: { code: "indisponivel", message: "Não foi possível concluir agora. Tente novamente." },
    });
  }
}
export const confirmar = (pedido: Request) => tratar(pedido, "confirmar");
export const reenviar = (pedido: Request) => tratar(pedido, "reenviar");
