/**
 * O salvamento automático de uma nota, sem tela: um envio por vez, o que se digita durante o
 * envio vai no seguinte, e versão antiga nunca grava por cima. O controlador vive na memória da
 * conta, e por isso sair da nota ou da tela não leva o texto.
 */
import {
  type Comando,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
  type Recibo,
} from "@app/cliente/dados";
import { documentoVazio, lerDocumento } from "../dominio.ts";

export const ESPERA = { parado: 5_000, semPausa: 30_000 } as const;

export interface Rascunho {
  title: string;
  content: string;
}

export interface NotaEmEdicao extends Rascunho {
  id: string;
  /** Nula enquanto a nota não foi criada no serviço. */
  version: number | null;
  notebook_id: string | null;
}

export type Situacao = "salvo" | "salvando" | "neste_mac" | "nao_salvo";

export interface Problema {
  tipo: "sem_resposta" | "recusado" | "mudou" | "grande";
  mensagem: string;
}

const MENSAGEM_GRANDE =
  "A nota passou do limite. Copie o texto ou divida em mais de uma nota para guardar.";
const MENSAGEM_MUDOU = "A nota mudou em outro lugar. O seu texto continua aqui.";

export function criarSalvamento({
  nota,
  operar,
  enviar,
  aoMudar,
}: {
  nota: NotaEmEdicao;
  /** Monta o envelope uma vez: o reenvio sem resposta repete a mesma operação. */
  operar: (comando: Comando, depoisDe: string | null) => Operacao;
  enviar: (operacao: Operacao) => Promise<Recibo>;
  aoMudar: () => void;
}) {
  let salvo: Rascunho = { title: nota.title, content: nota.content };
  let atual = salvo;
  let versao = nota.version;
  let caderno = nota.notebook_id;
  let depoisDe: string | null = null;
  let semResposta: { operacao: Operacao; rascunho: Rascunho } | null = null;
  let problema: Problema | null = null;
  let naFila = false;
  let envio: Promise<void> | null = null;
  let parado: ReturnType<typeof setTimeout> | undefined;
  let semPausa: ReturnType<typeof setTimeout> | undefined;

  const vazia = ({ title, content }: Rascunho) => {
    if (title.trim()) return false;
    const lido = lerDocumento(content);
    return "documento" in lido && documentoVazio(lido.documento);
  };
  /** Nota nova que ficou vazia não é guardada. */
  const pendente = () =>
    semResposta !== null ||
    (versao === null
      ? !vazia(atual)
      : atual.title !== salvo.title || atual.content !== salvo.content);

  function desarmar() {
    clearTimeout(parado);
    clearTimeout(semPausa);
    parado = undefined;
    semPausa = undefined;
  }

  function armar() {
    clearTimeout(parado);
    parado = setTimeout(() => void disparar(), ESPERA.parado);
    semPausa ??= setTimeout(() => void disparar(), ESPERA.semPausa);
  }

  function montar(): { operacao: Operacao; rascunho: Rascunho } | null {
    const rascunho = atual;
    const lido = lerDocumento(rascunho.content);
    if ("motivo" in lido && lido.motivo === "grande") {
      problema = { tipo: "grande", mensagem: MENSAGEM_GRANDE };
      return null;
    }
    const comando: Comando =
      versao === null
        ? {
            command: "criarNota",
            entity_id: nota.id,
            observed_version: null,
            changes: {
              title: { next: rascunho.title },
              content: { next: rascunho.content },
              notebook_id: { next: caderno },
            },
          }
        : {
            command: "salvarNota",
            entity_id: nota.id,
            observed_version: versao,
            // O serviço decide pela versão: o texto antigo não precisa viajar de volta.
            changes: {
              ...(rascunho.title !== salvo.title && {
                title: { seen: null, next: rascunho.title },
              }),
              ...(rascunho.content !== salvo.content && {
                content: { seen: null, next: rascunho.content },
              }),
            },
          };
    return { operacao: operar(comando, depoisDe), rascunho };
  }

  async function enviarPendencia() {
    const pedido = semResposta ?? montar();
    if (!pedido) return;
    try {
      const recibo = await enviar(pedido.operacao);
      semResposta = null;
      if (recibo.result === "applied") {
        salvo = pedido.rascunho;
        versao = recibo.version ?? (versao ?? 0) + 1;
        depoisDe = null;
        naFila = false;
        problema = null;
      } else if (recibo.result === "conflict") {
        problema = { tipo: "mudou", mensagem: MENSAGEM_MUDOU };
      } else {
        problema = { tipo: "recusado", mensagem: recibo.message ?? "Não foi possível salvar." };
      }
    } catch (erro) {
      if (erro instanceof FalhaGuardadaNaFila) {
        semResposta = null;
        salvo = pedido.rascunho;
        versao = (versao ?? 0) + 1;
        depoisDe = pedido.operacao.operation_id;
        naFila = true;
        problema = null;
      } else {
        semResposta = pedido;
        const mensagem = erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar.";
        problema = { tipo: "sem_resposta", mensagem };
      }
    }
  }

  function disparar(): Promise<void> {
    desarmar();
    if (envio) return envio;
    if (problema?.tipo === "mudou" || !pendente()) return Promise.resolve();
    envio = enviarPendencia().finally(() => {
      envio = null;
      // O tempo de um texto novo venceu durante o envio: ele vai agora.
      if (!problema && !parado && pendente()) void disparar();
      aoMudar();
    });
    aoMudar();
    return envio;
  }

  /**
   * Mover e arquivar sobem a versão: saem depois do texto e seguram o salvamento até a
   * resposta, para este aparelho não entrar em conflito consigo mesmo. Devolve o motivo quando
   * não entram.
   */
  async function organizar(
    changes: Comando["changes"],
    aplicar: () => void,
    antesDeSalvar: string,
  ): Promise<string | null> {
    await disparar();
    while (!problema && pendente()) await disparar();
    if (versao === null) {
      aplicar();
      aoMudar();
      return null;
    }
    if (problema) return antesDeSalvar;
    let motivo: string | null = null;
    const operacao = operar(
      { command: "organizarNota", entity_id: nota.id, observed_version: versao, changes },
      depoisDe,
    );
    envio = enviar(operacao)
      .then((recibo) => {
        if (recibo.result === "applied") {
          versao = recibo.version ?? (versao ?? 0) + 1;
          aplicar();
        } else motivo = recibo.message ?? MENSAGEM_MUDOU;
      })
      .catch((erro) => {
        if (erro instanceof FalhaGuardadaNaFila) {
          versao = (versao ?? 0) + 1;
          depoisDe = operacao.operation_id;
          naFila = true;
          aplicar();
        } else motivo = erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar.";
      })
      .finally(() => {
        envio = null;
        if (!problema && !parado && pendente()) void disparar();
        aoMudar();
      });
    aoMudar();
    await envio;
    return motivo;
  }

  return {
    id: nota.id,
    rascunho: () => atual,
    versao: () => versao,
    caderno: () => caderno,
    problema: () => problema,
    pendente,
    situacao(): Situacao {
      if (envio) return "salvando";
      if (problema) return "nao_salvo";
      if (pendente()) return "salvando";
      return naFila ? "neste_mac" : "salvo";
    },
    digitar(novo: Rascunho) {
      atual = novo;
      if (problema?.tipo !== "mudou") {
        // Texto mudado é outra tentativa; sem resposta, a operação anterior sai antes.
        if (problema && problema.tipo !== "sem_resposta") problema = null;
        if (pendente()) armar();
        else desarmar();
      }
      aoMudar();
    },
    mover(destino: string | null) {
      return organizar(
        { notebook_id: { seen: caderno, next: destino } },
        () => {
          caderno = destino;
        },
        "Salve a nota antes de mudar o caderno.",
      );
    },
    arquivar(arquivada: boolean) {
      return organizar(
        { archived: { seen: !arquivada, next: arquivada } },
        () => {},
        "Salve a nota antes de arquivar.",
      );
    },
    /** Ao sair da nota, da tela ou do app, e no "Tentar de novo". */
    async salvarJa() {
      await disparar();
      while (!problema && pendente()) await disparar();
    },
  };
}

export type Salvamento = ReturnType<typeof criarSalvamento>;
