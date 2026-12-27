import type { EmailSintetico, TransporteDeEnvioGmail } from "./envio-gmail.ts";

type RegistroSintetico = Pick<
  EmailSintetico,
  "messageId" | "conversa" | "referencia" | "referencias"
>;

type Proximo = "responder" | "gravou_sem_resposta" | "nao_gravou_sem_resposta" | "sem_permissao";
/** O simulador não deduplica: uma segunda chamada resultaria em outra mensagem. */
export function criarEnvioGmailSimulado() {
  const caixas = new Map<string, RegistroSintetico[]>();
  const identidades = new Map<string, string>();
  const conversas = new Map<string, readonly { conversa: string; messageId: string }[]>();
  const caixaDe = (acesso: string) => caixas.get(identidades.get(acesso) ?? "");
  const proximos: Proximo[] = [];
  const falhasDaConferencia: boolean[] = [];
  let observar: ((mensagem: EmailSintetico) => void) | undefined;
  const contagem = { chamadas: 0, enviadas: 0, conferencias: 0 };
  const transporte: TransporteDeEnvioGmail = {
    async enviar(acesso, mensagem, sinal) {
      sinal.throwIfAborted();
      contagem.chamadas++;
      const caixa = caixaDe(acesso);
      const acao = proximos.shift() ?? "responder";
      if (!caixa || acao === "sem_permissao") return "sem_permissao";
      if (
        mensagem.conversa &&
        !conversas
          .get(identidades.get(acesso) ?? "")
          ?.some(
            (original) =>
              original.conversa === mensagem.conversa && original.messageId === mensagem.referencia,
          )
      )
        return "sem_permissao";
      if (acao !== "nao_gravou_sem_resposta") {
        observar?.(mensagem);
        caixa.push({
          messageId: mensagem.messageId,
          conversa: mensagem.conversa,
          referencia: mensagem.referencia,
          referencias: [...mensagem.referencias],
        });
        contagem.enviadas++;
      }
      if (acao !== "responder") throw new Error("Resposta sintética perdida.");
      return "feito";
    },
    async procurarEnviada(acesso, messageId, sinal) {
      sinal.throwIfAborted();
      contagem.conferencias++;
      if (falhasDaConferencia.shift()) throw new Error("Conferência sintética indisponível.");
      const caixa = caixaDe(acesso);
      if (!caixa) throw new Error("Conta sintética indisponível.");
      return caixa.some((item) => item.messageId === messageId);
    },
  };
  return {
    transporte,
    registrar: (
      acesso: string,
      identidade = acesso,
      originais: readonly { conversa: string; messageId: string }[] = [
        { conversa: "conversa-sintetica", messageId: "<anterior@exemplo.invalid>" },
      ],
    ) => {
      identidades.set(acesso, identidade);
      if (!caixas.has(identidade)) caixas.set(identidade, []);
      conversas.set(identidade, structuredClone(originais));
    },
    programar: (acao: Proximo) => proximos.push(acao),
    programarConferencia: (...falhas: boolean[]) => falhasDaConferencia.push(...falhas),
    aoEnviar: (funcao: (mensagem: EmailSintetico) => void) => {
      observar = funcao;
    },
    enviadas: (acesso: string) => structuredClone(caixaDe(acesso) ?? []),
    contagens: () => ({ ...contagem }),
  };
}
