/**
 * O salvamento automático de uma nota, sem tela: um envio por vez, o que se digita durante o
 * envio vai no seguinte, e versão antiga nunca grava por cima. Recusado o texto, o que se escreve
 * depois grava na mesma outra versão. O controlador vive na memória da conta, e por isso sair da
 * nota ou da tela não leva o texto.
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
  fila?: FilaDaNota | undefined;
}

export type Situacao = "salvo" | "salvando" | "neste_mac" | "nao_salvo" | "sem_confirmacao";

export interface Problema {
  /** `excluida` e `parada` não se resolvem tentando de novo. */
  tipo: "sem_resposta" | "recusado" | "mudou" | "grande" | "excluida" | "parada";
  mensagem: string;
  /** O pedido pode ter chegado: a tela não afirma que não salvou. */
  semConfirmacao?: boolean;
}

const FALHAS_SEM_RESPOSTA = [
  "sem_resposta",
  "sem_internet",
  "indisponivel",
  "copia_trancada_sem_confirmacao",
];
const podeTerChegado = (erro: unknown) =>
  !(erro instanceof FalhaDeDados) || FALHAS_SEM_RESPOSTA.includes(erro.codigo);

const MENSAGEM_GRANDE =
  "A nota passou do limite. Copie o texto ou divida em mais de uma nota para guardar.";
const MENSAGEM_MUDOU = "A nota mudou em outro lugar. O seu texto continua aqui.";
const MENSAGEM_EXCLUIDA = "Esta nota foi excluída em outro lugar. Copie o texto antes de sair.";
const MENSAGEM_NAO_GUARDOU =
  "A nota mudou em outro lugar, e o seu texto ainda não foi guardado. Não feche antes de tentar de novo.";
/** O Mac já guardou o texto recusado como outra versão antes de responder. */
export const GUARDADA_A_PARTE = "guardada_a_parte";
const MENSAGEM_PARADA =
  "Há um envio desta nota esperando você em Envio deste Mac. Resolva lá primeiro.";

/** O que desta nota ainda está na fila deste aparelho, quando ela é aberta. */
export interface FilaDaNota {
  /** A última operação por sair: o que for escrito agora sai depois dela. */
  ultima: string;
  /** Alguma foi recusada ou não sai sozinha. */
  parada: boolean;
}

export function criarSalvamento({
  nota,
  operar,
  enviar,
  novaVersao,
  aoMudar,
}: {
  nota: NotaEmEdicao;
  /** Monta o envelope uma vez: o reenvio sem resposta repete a mesma operação. */
  operar: (comando: Comando, depoisDe: string | null) => Operacao;
  enviar: (operacao: Operacao) => Promise<Recibo>;
  /** O identificador da versão que guarda o texto recusado. */
  novaVersao: () => string;
  aoMudar: () => void;
}) {
  let salvo: Rascunho = { title: nota.title, content: nota.content };
  let atual = salvo;
  let versao = nota.version;
  /** A versão foi contada aqui, com o envio ainda na fila: não se compara com a do serviço. */
  let estimada = false;
  /** A outra versão que este aparelho guardou e ainda espera escolha: uma por nota. */
  let outraVersao: string | null = null;
  /** O texto que está indo agora. */
  let indo: Rascunho | null = null;
  let caderno = nota.notebook_id;
  let depoisDe: string | null = nota.fila?.ultima ?? null;
  let semResposta: { operacao: Operacao; rascunho: Rascunho } | null = null;
  /** Mover ou arquivar sem resposta: a mesma operação sai de novo antes de qualquer texto. */
  let organizacao: { operacao: Operacao; aplicar: () => void } | null = null;
  let problema: Problema | null = nota.fila?.parada
    ? { tipo: "parada", mensagem: MENSAGEM_PARADA }
    : null;
  let naFila = nota.fila !== undefined;
  /** O segundo comando, guardado antes do envio: repetir leva o mesmo identificador. */
  let recusada: { operacao: Operacao; rascunho: Rascunho } | null = null;
  /** O texto recusado já está guardado como outra versão: a tela passa à comparação. */
  let aParte = false;
  let envio: Promise<void> | null = null;
  let parado: ReturnType<typeof setTimeout> | undefined;
  let semPausa: ReturnType<typeof setTimeout> | undefined;

  const vazia = ({ title, content }: Rascunho) => {
    if (title.trim()) return false;
    const lido = lerDocumento(content);
    return "documento" in lido && documentoVazio(lido.documento);
  };
  const textoPendente = () =>
    semResposta !== null ||
    (versao === null
      ? !vazia(atual)
      : atual.title !== salvo.title || atual.content !== salvo.content);
  /** Nota nova que ficou vazia não é guardada. */
  const pendente = () => organizacao !== null || textoPendente();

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

  /** Devolve o motivo quando não entra. Sem resposta, a operação fica para a vez seguinte. */
  async function concluirOrganizacao(): Promise<string | null> {
    if (!organizacao) return null;
    const { operacao, aplicar } = organizacao;
    try {
      const recibo = await enviar(operacao);
      organizacao = null;
      if (recibo.result !== "applied") {
        // A resposta chegou: não há mais o que tentar de novo.
        problema = null;
        return recibo.message ?? MENSAGEM_MUDOU;
      }
      versao = recibo.version ?? (versao ?? 0) + 1;
      estimada = false;
      // A próxima parte desta versão, e não da operação que veio antes da organização.
      depoisDe = null;
      problema = null;
      aplicar();
      return null;
    } catch (erro) {
      const mensagem = erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar.";
      if (erro instanceof FalhaGuardadaNaFila) {
        organizacao = null;
        versao = (versao ?? 0) + 1;
        estimada = true;
        depoisDe = operacao.operation_id;
        naFila = true;
        aplicar();
        return null;
      }
      problema = { tipo: "sem_resposta", mensagem, semConfirmacao: podeTerChegado(erro) };
      return mensagem;
    }
  }

  /**
   * Quem chegou primeiro fica na nota; o texto desta tela vai à parte, num comando próprio. Até
   * o recibo dele, o texto continua pendente, e a tela segura quem quer sair (ADR 0093).
   */
  async function guardarAParte(): Promise<void> {
    if (!recusada) {
      const rascunho = atual;
      const comando: Comando = {
        command: "guardarVersaoDaNota",
        entity_id: outraVersao ?? novaVersao(),
        observed_version: null,
        changes: {
          note_id: { next: nota.id },
          title: { next: rascunho.title },
          content: { next: rascunho.content },
        },
      };
      recusada = { operacao: operar(comando, null), rascunho };
    }
    const { operacao, rascunho } = recusada;
    const guardada = () => {
      recusada = null;
      salvo = rascunho;
      outraVersao = operacao.entity_id;
      aParte = true;
      problema = { tipo: "mudou", mensagem: MENSAGEM_MUDOU };
    };
    try {
      const recibo = await enviar(operacao);
      if (recibo.result === "applied") {
        guardada();
        return;
      }
      // Recusado, o mesmo pedido teria a mesma resposta: a próxima tentativa é outra.
      recusada = null;
      // Escolhida a versão em que se gravava, o texto novo é outra, com outro identificador.
      if (recibo.code === "versao_antiga" && outraVersao) {
        outraVersao = null;
        return guardarAParte();
      }
      problema = { tipo: "mudou", mensagem: recibo.message ?? MENSAGEM_NAO_GUARDOU };
    } catch (erro) {
      if (erro instanceof FalhaGuardadaNaFila) {
        naFila = true;
        guardada();
      } else problema = { tipo: "mudou", mensagem: MENSAGEM_NAO_GUARDOU };
    }
  }

  /** O texto recusado está guardado, e há texto novo por cima dele. */
  const restoAGuardar = () => problema?.mensagem === MENSAGEM_MUDOU && !!outraVersao;

  async function enviarPendencia() {
    // Sem nada a organizar, o texto sai na mesma hora: ao fechar, não há passo seguinte garantido.
    if (organizacao) await concluirOrganizacao();
    if (organizacao || !textoPendente()) return;
    const pedido = semResposta ?? montar();
    if (!pedido) return;
    indo = pedido.rascunho;
    try {
      const recibo = await enviar(pedido.operacao);
      semResposta = null;
      if (recibo.result === "applied") {
        salvo = pedido.rascunho;
        // Sem nada gravado, a versão devolvida pode ter texto que esta tela nunca viu: adotá-la
        // deixaria o envio seguinte gravar por cima dele. A nota nova adota de todo jeito: sem
        // versão, ela seria criada de novo sem fim.
        if (recibo.change_number !== null || versao === null) {
          versao = recibo.version ?? (versao ?? 0) + 1;
          estimada = false;
        }
        depoisDe = null;
        naFila = false;
        problema = null;
      } else if (recibo.result === "conflict") {
        problema = { tipo: "mudou", mensagem: MENSAGEM_MUDOU };
        if (recibo.code === GUARDADA_A_PARTE) {
          salvo = pedido.rascunho;
          aParte = true;
        }
        // O que foi digitado enquanto a resposta vinha vai junto. Já havendo a outra versão,
        // ele sai na pausa, como qualquer texto.
        if (textoPendente() && !restoAGuardar()) await guardarAParte();
      } else if (recibo.code === "nao_encontrado") {
        problema = { tipo: "excluida", mensagem: MENSAGEM_EXCLUIDA };
      } else {
        problema = { tipo: "recusado", mensagem: recibo.message ?? "Não foi possível salvar." };
      }
    } catch (erro) {
      if (erro instanceof FalhaGuardadaNaFila) {
        semResposta = null;
        salvo = pedido.rascunho;
        versao = (versao ?? 0) + 1;
        estimada = true;
        depoisDe = pedido.operacao.operation_id;
        naFila = true;
        problema = null;
      } else {
        semResposta = pedido;
        const mensagem = erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar.";
        problema = { tipo: "sem_resposta", mensagem, semConfirmacao: podeTerChegado(erro) };
      }
    } finally {
      indo = null;
    }
  }

  function disparar(): Promise<void> {
    desarmar();
    if (envio) return envio;
    if (problema?.tipo === "parada" || !pendente()) return Promise.resolve();
    // Depois da recusa, o que falta é só guardar o texto à parte.
    const trabalho = problema?.tipo === "mudou" ? guardarAParte() : enviarPendencia();
    envio = trabalho.finally(() => {
      envio = null;
      // O tempo de um texto novo venceu durante o envio: ele vai agora.
      if (!problema && !parado && pendente()) void disparar();
      // Depois da recusa não há reenvio imediato: o resto sai na pausa.
      if (restoAGuardar() && !parado && textoPendente()) armar();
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
    organizacao = {
      operacao: operar(
        { command: "organizarNota", entity_id: nota.id, observed_version: versao, changes },
        depoisDe,
      ),
      aplicar,
    };
    let motivo: string | null = null;
    envio = concluirOrganizacao()
      .then((recusa) => {
        motivo = recusa;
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
    estimada: () => estimada,
    caderno: () => caderno,
    problema: () => problema,
    aParte: () => aParte,
    pendente,
    situacao(): Situacao {
      if (envio) return "salvando";
      if (problema) return problema.semConfirmacao ? "sem_confirmacao" : "nao_salvo";
      if (pendente()) return "salvando";
      return naFila ? "neste_mac" : "salvo";
    },
    digitar(novo: Rascunho) {
      atual = novo;
      if (problema?.tipo !== "mudou" && problema?.tipo !== "parada") {
        // Texto mudado é outra tentativa; sem resposta, a operação anterior sai antes.
        if (problema && problema.tipo !== "sem_resposta") problema = null;
        if (pendente()) armar();
        else desarmar();
      } else if (restoAGuardar()) {
        if (textoPendente()) armar();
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
    /**
     * Texto guardado de antes, escrito sobre uma versão que a nota já deixou: sai como se a tela
     * ainda a visse, e o serviço o recusa em vez de gravar por cima.
     */
    retomar(texto: Rascunho, versaoVista: number): Promise<void> {
      versao = versaoVista;
      this.digitar(texto);
      return this.salvarJa();
    },
    /**
     * O aparelho guardou como outra versão o texto recusado que a fila levava. Vale só para quem
     * escreveu esse texto: uma edição aberta depois mostra outro, e gravaria por cima dele.
     */
    guardadaPelaFila(versaoGuardada: string, texto: Rascunho) {
      const meu = indo ?? salvo;
      if (meu.title !== texto.title || meu.content !== texto.content) return;
      outraVersao = versaoGuardada;
      naFila = true;
      // Indo agora, a resposta do envio conta o resto.
      if (indo) return;
      // O envio que ficou sem resposta levava um texto que agora vai para a outra versão: guardado,
      // ele continuaria pendente, e a mesma versão seria regravada sem fim.
      semResposta = null;
      salvo = texto;
      aParte = true;
      problema = { tipo: "mudou", mensagem: MENSAGEM_MUDOU };
      if (textoPendente()) armar();
      else desarmar();
      aoMudar();
    },
    /** Ao sair da nota, da tela ou do app, e no "Tentar de novo". */
    async salvarJa() {
      await disparar();
      while (!problema && pendente()) await disparar();
      // Depois da recusa, o que se digitou durante o envio também sai antes de a nota fechar.
      if (restoAGuardar() && textoPendente()) await disparar();
    },
  };
}

export type Salvamento = ReturnType<typeof criarSalvamento>;
