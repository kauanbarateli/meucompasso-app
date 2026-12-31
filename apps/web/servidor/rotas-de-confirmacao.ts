import { confirmarEmail, trocarEmail } from "@app/conta/contrato";
import { solicitarConfirmacao } from "@app/conta/servidor";
import { contaComAceite, Recusa, recusarPorVersao } from "@app/servidor/api";
import { comPrazoDaCopia } from "@app/servidor/banco";
import { lerComSessao } from "@app/servidor/identidade";
import { lerCorpo, temCorpoJson } from "./corpo-json.ts";
import { responder } from "./entrada.ts";
import { limitarCodigoDaConta, limitarSenha } from "./limite-de-senha.ts";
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
  if (sessao.capacidades !== "todas" && !sessao.capacidades.has("conta.escrever")) return null;
  await servico.banco.lerComoPessoa(sessao.titular, (tx) =>
    contaComAceite(servico.fontes, tx, sessao.titular),
  );
  return sessao;
}

const semEnvio = () =>
  responder(503, {
    error: {
      code: "sem_envio",
      message: "Ainda não enviamos e-mail: não há como confirmar nem trocar o endereço por aqui.",
    },
  });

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
      enviar: (para, link, codigo, tipo) =>
        enviarEmail({
          tipo,
          conta,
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

async function tratar(pedido: Request, tipo: "confirmar" | "reenviar" | "trocar") {
  const antiga = recusarPorVersao(pedido, VERSOES_MINIMAS);
  if (antiga) return antiga;
  try {
    const servico = montagem();
    if (pedido.headers.get("origin") !== servico.origem || !temCorpoJson(pedido)) return recusa();
    const inicioDaSessao = servico.relogio.agora();
    const sessaoInicial = await titular(pedido, servico);
    if (!sessaoInicial) return recusa();
    const conta = sessaoInicial.titular;
    const lido = await lerComSessao(
      sessaoInicial,
      servico.relogio,
      () => lerCorpo(pedido),
      (agora) => servico.identidade.sessaoDe(pedido, agora, { renovar: false }),
      inicioDaSessao,
    );
    const sessao = lido.sessao;
    if (
      !sessao.doAplicativo ||
      (sessao.capacidades !== "todas" && !sessao.capacidades.has("conta.escrever"))
    )
      return recusa();
    const corpo = lido.corpo;
    // Trocar sem poder mandar o código deixaria a troca pendente para sempre.
    if (tipo !== "confirmar" && !servico.enviarEmail) return semEnvio();
    return await comPrazoDaCopia(servico.banco, async () => {
      if (tipo === "trocar") {
        const dados = trocarEmail.safeParse(corpo);
        if (!dados.success) return recusa();
        const credencial = sessao.idDaSessao ?? sessao.sessao;
        if (!credencial) return recusa();
        const reserva = await limitarSenha(servico.banco.conexoes, null, { credencial });
        if (reserva.situacao !== "permitido")
          return responder(429, {
            error: { code: "limite", message: "Muitas tentativas. Aguarde e tente novamente." },
          });
        const aceita = await servico.identidade.trocarEmail(
          conta,
          dados.data.email,
          dados.data.senhaAtual,
          servico.relogio.agora(),
        );
        await reserva.concluir(aceita !== "senha_incorreta");
        if (aceita === "senha_incorreta")
          return responder(403, {
            error: { code: "senha_atual_incorreta", message: "A senha atual está incorreta." },
          });
        if (aceita === "mudou")
          return responder(409, {
            error: { code: "conflito", message: "Os dados mudaram. Tente novamente." },
          });
        servico.depoisDaResposta(async () => {
          await comPrazoDaCopia(servico.banco, () => enviarConfirmacao(servico, conta));
        });
        return responder(200, { data: { ok: true } });
      }
      if (tipo === "reenviar") {
        await enviarConfirmacao(servico, conta);
        return responder(200, { data: { ok: true } });
      }
      const prova = confirmarEmail.safeParse(corpo);
      if (!prova.success) return recusa();
      const reserva =
        "codigo" in prova.data
          ? await limitarCodigoDaConta(servico.banco.conexoes, conta)
          : undefined;
      if (reserva === null)
        return responder(429, {
          error: { code: "limite", message: "Muitas tentativas. Aguarde e tente novamente." },
        });
      const confirmado = await servico.identidade.confirmacaoDeEmail.confirmar(
        conta,
        prova.data,
        servico.relogio.agora(),
        (para) =>
          servico.enviarEmail?.({
            tipo: "email_trocado",
            conta,
            para,
            assunto: "O e-mail da sua conta mudou",
            texto:
              "O endereço da sua conta foi alterado. Se não reconhece esta alteração, procure atendimento.",
          }),
      );
      await reserva?.concluir(confirmado);
      return confirmado ? responder(200, { data: { ok: true } }) : recusa();
    });
  } catch (erro) {
    if (erro instanceof Recusa && erro.codigo !== "indisponivel") return recusa();
    return responder(503, {
      error: { code: "indisponivel", message: "Não foi possível concluir agora. Tente novamente." },
    });
  }
}
export const confirmar = (pedido: Request) => tratar(pedido, "confirmar");
export const reenviar = (pedido: Request) => tratar(pedido, "reenviar");

export const trocar = (pedido: Request) => tratar(pedido, "trocar");
