import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import {
  type Alvo,
  type Contexto,
  type Ler,
  reabrirCancelados,
  type Trabalho,
} from "@app/servidor/modulo";
import { LIMITES } from "../contrato.ts";
import {
  aceitaResultado,
  apagarConteudoEm,
  type Passagem,
  passar,
  precisaRenovar,
} from "../dominio.ts";
import {
  apagarCalendariosDoGoogle,
  apagarNomesDeCalendariosDoGoogle,
  type ListaPreparada,
  planejarListaDoGoogle,
  prepararListaDoGoogle,
  publicarCalendariosDoGoogle,
} from "./calendarios-google.ts";
import { soltarArquivosDoGoogle, travarDiario } from "./diario-google.ts";
import {
  desistirDosEventos,
  type EventosPreparados,
  gravarEventos,
  planejarEventos,
  prepararEventos,
  SINCRONIZAR_EVENTOS,
} from "./eventos-google.ts";
import { em, planejar, temTrabalhoVivo } from "./fila.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { GOOGLE, LISTAR_CALENDARIOS } from "./google-constantes.ts";
import { ESPERAS_MINUTOS, MINUTO_MS, PRAZO_DE_REVOGACAO_NA_EXCLUSAO_DIAS } from "./limites.ts";
import { gravarConexao, type LinhaDeConexao, lerConexao, listarConexoes } from "./linhas.ts";
import { type Credencial, chamar, lerCredencial, respostaDaRenovacao } from "./provedor.ts";
import {
  gravarRetencao,
  prepararRetencao,
  type RetencaoPreparada,
  VERIFICAR_RETENCAO_SERIE,
} from "./retencao-google.ts";
import {
  anotarRevogacaoIncerta,
  type ContextoDaCompensacao,
  compensarCredencial,
  confirmarRevogacao,
  destinarCredencial,
  exclusaoDesde,
  gravarRevogacao,
  prepararRevogacao,
  REVOGAR_CONCESSAO,
  type RevogacaoPreparada,
} from "./revogacoes.ts";

export const RENOVAR = "renovarConexao";
const REVOGAR = "revogarConexao";
const APAGAR_COPIA = "apagarCopiaDeConexao";
/** O que a fila continua fazendo numa conta em exclusão. */
export const TRABALHOS_DE_REVOGACAO = [REVOGAR, REVOGAR_CONCESSAO] as const;
const FOLGA_MS = 60_000;
type Tipo = typeof RENOVAR | typeof REVOGAR | typeof APAGAR_COPIA | typeof LISTAR_CALENDARIOS;

export async function garantirRevogacao(fontes: FontesDoModulo, contexto: Contexto, id: Id) {
  if (!(await temTrabalhoVivo(contexto, id, REVOGAR))) {
    await planejar(fontes, contexto, REVOGAR, id);
  }
}

export function comValidade(
  credencial: Pick<Credencial, "acesso" | "renovacao">,
  agora: Instante,
  validadeSegundos: number | null,
): Credencial {
  const duracao = validadeSegundos === null ? null : validadeSegundos * 1000;
  return {
    acesso: credencial.acesso,
    renovacao: credencial.renovacao,
    venceEm: duracao === null ? null : em(agora, duracao),
    renovarEm: duracao === null ? null : em(agora, duracao - Math.min(FOLGA_MS, duracao / 10)),
  };
}

/** Atualiza a hora de uma renovação à espera. Uma em curso conserva sua posse. */
export async function planejarRenovacao(
  fontes: FontesDoModulo,
  contexto: Contexto,
  id: Id,
  credencial: Credencial,
) {
  const { banco, titular, agora } = contexto;
  const pendente = banco
    .updateTable("jobs")
    .where("owner_id", "=", titular)
    .where("kind", "=", "conexoes")
    .where("entity_type", "=", RENOVAR)
    .where("connection_id", "=", id)
    .where("status", "=", "pending");
  if (!credencial.renovarEm) {
    await pendente.set({ status: "canceled", finished_at: agora }).execute();
    return;
  }
  const { numUpdatedRows } = await pendente
    .set({ run_at: credencial.renovarEm })
    .executeTakeFirst();
  if (!numUpdatedRows && !(await temTrabalhoVivo(contexto, id, RENOVAR))) {
    await planejar(fontes, contexto, RENOVAR, id, credencial.renovarEm);
  }
}

async function renovarNaHora(
  fontes: FontesDoModulo,
  contexto: Contexto,
  id: Id,
  credencial: Credencial,
) {
  if (credencial.renovarEm) await planejar(fontes, contexto, RENOVAR, id, credencial.renovarEm);
}

async function renovarCredencialAtual(fontes: FontesDoModulo, contexto: Contexto, id: Id) {
  const credencial = await lerCredencial(fontes.segredos, contexto, id);
  if (credencial) await renovarNaHora(fontes, contexto, id, credencial);
}

/**
 * A origem recusou o acesso antes da hora. A mesma credencial volta ao cofre pelo destino, como
 * qualquer outra, agora marcada para renovar já.
 */
async function renovarCredencialRecusada(
  fontes: FontesDoModulo,
  contexto: Contexto,
  { id, servico, identidade }: LinhaDeConexao,
  credencial: Credencial,
) {
  const imediata = { ...credencial, renovarEm: contexto.agora };
  await destinarCredencial(fontes, contexto, { servico, identidade }, imediata, {
    tipo: "usar",
    conexao: id,
  });
  await planejarRenovacao(fontes, contexto, id, imediata);
}

/**
 * A origem recusou um acesso numa chamada fora da transação. Como na Agenda, a conta segue ligada
 * e a renovação é pedida: só a recusa dela pede reconexão. Trocado o acesso no meio do caminho, a
 * recusa era do antigo e nada muda.
 */
export async function pedirRenovacao(
  fontes: FontesDoModulo,
  contexto: Contexto,
  id: Id,
  usado: { geracao: number; acesso: string },
) {
  await travarDiario(contexto);
  const conexao = await lerConexao(contexto, id, "escrita");
  if (!conexao || !aceitaResultado(conexao, usado.geracao)) return;
  const credencial = await lerCredencial(fontes.segredos, contexto, id);
  if (credencial?.acesso !== usado.acesso) return;
  await renovarCredencialRecusada(fontes, contexto, conexao, credencial);
}

/**
 * O acesso vencido é renovado antes de uma chamada feita fora da transação, pelo mesmo caminho da
 * fila e sem esperar por ela. Falha passageira não grava nada: fica com a fila.
 */
export async function renovarSeVenceu(fontes: FontesDoModulo, ler: Ler, gravar: Ler, id: Id) {
  const vencida = await ler(async (contexto) => {
    const conexao = await lerConexao(contexto, id);
    if (conexao?.situacao !== "ativa") return null;
    const credencial = await lerCredencial(fontes.segredos, contexto, id);
    return credencial?.venceEm && credencial.venceEm <= contexto.agora ? credencial : null;
  });
  if (!vencida) return;
  const preparada = await trabalhoDasConexoes(fontes).preparar?.({ tipo: RENOVAR, id }, ler);
  if (preparada?.tipo !== RENOVAR || !preparada.resposta) return;
  await gravar(async (contexto) => {
    await travarDiario(contexto);
    const conexao = await lerConexao(contexto, id, "escrita");
    // Renovada por outro caminho durante a chamada: esta resposta não muda nada.
    if (conexao?.situacao === "ativa") {
      const atual = await lerCredencial(fontes.segredos, contexto, id);
      if (atual?.acesso !== vencida.acesso) return;
    }
    await aplicarRenovacao(fontes, contexto, conexao, preparada, planejarRenovacao);
  });
}

type Renovacao = ReturnType<typeof respostaDaRenovacao.parse>;
type Preparado =
  | {
      tipo: typeof RENOVAR;
      geracao: number;
      conta: { servico: string; identidade: string };
      renovacaoAnterior: string | null;
      resposta: Renovacao | null;
    }
  | { tipo: typeof REVOGAR; geracao: number; confirmada: boolean }
  | RevogacaoPreparada
  | ListaPreparada
  | EventosPreparados
  | RetencaoPreparada
  | null;

export type OcorrenciaDoConector = Extract<
  Passagem,
  { tipo: "perdeu_autorizacao" | "falhou_por_enquanto" }
>;

async function aplicarOcorrencia(
  fontes: FontesDoModulo,
  contexto: Contexto,
  conexao: LinhaDeConexao,
  ocorrencia: OcorrenciaDoConector,
) {
  const mudou = passar(conexao, ocorrencia, contexto.agora);
  if (!mudou) return false;
  const perdeu = ocorrencia.tipo === "perdeu_autorizacao";
  await gravarConexao(contexto, conexao.id, mudou, "trabalho", perdeu ? { retry_count: 0 } : {});
  const para = apagarConteudoEm(mudou, LIMITES.copiaDias);
  if (para && !(await temTrabalhoVivo(contexto, conexao.id, APAGAR_COPIA))) {
    await planejar(fontes, contexto, APAGAR_COPIA, conexao.id, para);
  }
  return true;
}

export async function informarOcorrencia(
  fontes: FontesDoModulo,
  contexto: Contexto,
  id: Id,
  geracao: number,
  ocorrencia: OcorrenciaDoConector,
) {
  const conexao = await lerConexao(contexto, id, "escrita");
  if (!conexao || !aceitaResultado(conexao, geracao)) return false;
  return aplicarOcorrencia(fontes, contexto, conexao, ocorrencia);
}

function prazoDaExclusao(conexao: LinhaDeConexao) {
  return conexao.exclusaoDesde
    ? em(conexao.exclusaoDesde, PRAZO_DE_REVOGACAO_NA_EXCLUSAO_DIAS * 24 * 60 * MINUTO_MS)
    : null;
}

export const acabouPrazoDaExclusao = (conexao: LinhaDeConexao, agora: Instante) => {
  const prazo = prazoDaExclusao(conexao);
  return prazo !== null && prazo <= agora;
};

export async function encerrarRevogacao(
  fontes: FontesDoModulo,
  contexto: Contexto,
  conexao: LinhaDeConexao,
  confirmada: boolean,
) {
  const { banco, titular } = contexto;
  await fontes.segredos.apagar(banco, titular, conexao.id);
  if (conexao.servico === GOOGLE) {
    await apagarCalendariosDoGoogle(contexto, conexao.id);
    await soltarArquivosDoGoogle(contexto, conexao, fontes.chaveDosResumos);
  }
  // Um retorno já em curso ainda precisa dar destino à credencial que o provedor emitir.
  await banco
    .updateTable("connection_requests")
    .set({ connection_id: null })
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao.id)
    .execute();
  await banco
    .deleteFrom("connection_permissions")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao.id)
    .execute();
  await banco
    .deleteFrom("connections")
    .where("owner_id", "=", titular)
    .where("id", "=", conexao.id)
    .execute();
  if (!confirmada) anotarRevogacaoIncerta(fontes, conexao.servico);
}

async function reagendar(
  fontes: FontesDoModulo,
  contexto: Contexto,
  conexao: LinhaDeConexao,
  tipo: Tipo,
) {
  const tentativas = Math.min(conexao.tentativas + 1, ESPERAS_MINUTOS.length);
  const minutos = ESPERAS_MINUTOS[tentativas - 1] ?? 360;
  const proposta = em(contexto.agora, minutos * MINUTO_MS);
  const prazo = tipo === REVOGAR ? prazoDaExclusao(conexao) : null;
  await contexto.banco
    .updateTable("connections")
    .set({ retry_count: tentativas })
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", conexao.id)
    .execute();
  await planejar(fontes, contexto, tipo, conexao.id, prazo && prazo < proposta ? prazo : proposta);
}

function aindaApaga(conexao: LinhaDeConexao, agora: Instante) {
  const para = apagarConteudoEm(conexao, LIMITES.copiaDias);
  return para !== null && para <= agora && !conexao.copiaApagadaEm;
}

async function apagarCopia(fontes: FontesDoModulo, contexto: Contexto, conexao: LinhaDeConexao) {
  if (!aindaApaga(conexao, contexto.agora)) {
    const para = apagarConteudoEm(conexao, LIMITES.copiaDias);
    if (!conexao.copiaApagadaEm && para && para > contexto.agora)
      await planejar(fontes, contexto, APAGAR_COPIA, conexao.id, para);
    return;
  }
  const provedor = fontes.provedores.get(conexao.servico);
  if (!provedor && conexao.servico !== GOOGLE)
    return reagendar(fontes, contexto, conexao, APAGAR_COPIA);
  if (conexao.servico === GOOGLE)
    await apagarNomesDeCalendariosDoGoogle(fontes, contexto, conexao.id);
  await provedor?.apagarConteudo?.(contexto, { conexao: conexao.id, permissoes: null });
  await gravarConexao(contexto, conexao.id, { ...conexao, atualizadaEm: null }, "trabalho", {
    content_deleted_at: contexto.agora,
    retry_count: 0,
  });
}

async function aplicarRenovacao(
  fontes: FontesDoModulo,
  contexto: Contexto,
  conexao: LinhaDeConexao | null,
  preparada: Extract<Preparado, { tipo: typeof RENOVAR }>,
  /** Quem não é a fila reagenda a renovação à espera, em vez de planejar outra. */
  agendarProxima = renovarNaHora,
) {
  const { conta, geracao, resposta } = preparada;
  const nova = credencialRenovada(preparada, contexto.agora);
  if (!conexao) {
    if (nova) {
      await destinarCredencial(fontes, contexto, conta, nova, {
        tipo: "revogar",
        motivo: "renovacao_preterida",
      });
    }
    return;
  }
  const ativa = aceitaResultado(conexao, geracao);
  if (ativa && !resposta) {
    await aplicarOcorrencia(fontes, contexto, conexao, { tipo: "falhou_por_enquanto" });
    await reagendar(fontes, contexto, conexao, RENOVAR);
    return;
  }
  if (resposta?.situacao === "precisa_reconectar") {
    if (ativa) {
      await aplicarOcorrencia(fontes, contexto, conexao, {
        tipo: "perdeu_autorizacao",
        motivo: resposta.motivo,
      });
    } else if (conexao.situacao === "ativa") {
      await renovarCredencialAtual(fontes, contexto, conexao.id);
    }
    return;
  }
  if (!resposta) {
    if (conexao.situacao === "ativa") await renovarCredencialAtual(fontes, contexto, conexao.id);
    return;
  }

  if (!nova) return;
  const soParaRevogar = conexao.situacao === "desconectada" && conexao.geracao === geracao + 1;
  if (!ativa && !soParaRevogar) {
    await destinarCredencial(fontes, contexto, conta, nova, {
      tipo: "revogar",
      motivo: "renovacao_preterida",
    });
    if (conexao.situacao === "ativa") await renovarCredencialAtual(fontes, contexto, conexao.id);
    return;
  }
  // Uma renovação que ainda tinha a vez ao desconectar atualiza apenas o segredo a revogar.
  await destinarCredencial(fontes, contexto, conta, nova, {
    tipo: ativa ? "usar" : "revogar_na_conexao",
    conexao: conexao.id,
  });
  if (!ativa) return;
  if (conexao.falhouEm || conexao.tentativas) {
    await gravarConexao(contexto, conexao.id, { ...conexao, falhouEm: null }, "trabalho", {
      retry_count: 0,
    });
  }
  await agendarProxima(fontes, contexto, conexao.id, nova);
  if (conexao.servico === GOOGLE) await planejarListaDoGoogle(fontes, contexto, conexao.id);
}

function credencialRenovada(
  { resposta, renovacaoAnterior }: Extract<Preparado, { tipo: typeof RENOVAR }>,
  agora: Instante,
) {
  if (resposta?.situacao !== "renovado") return null;
  return comValidade(
    { acesso: resposta.acesso, renovacao: resposta.renovacao ?? renovacaoAnterior },
    agora,
    resposta.validadeSegundos,
  );
}

export function trabalhoDasConexoes(fontes: FontesDoModulo): Trabalho<Preparado> & {
  desistir(contexto: Contexto, alvo: Alvo): Promise<void>;
  compensarPreparacao(dados: ContextoDaCompensacao, preparado: Preparado): Promise<void>;
} {
  return {
    // Sincronizar, renovar e revogar chamam o serviço conectado, e ele pode emudecer.
    dividePorPessoa: true,
    async preparar({ tipo, id }, ler) {
      if (tipo === REVOGAR_CONCESSAO) return prepararRevogacao(fontes, id, ler);
      if (tipo === LISTAR_CALENDARIOS) return prepararListaDoGoogle(fontes, id, ler);
      if (tipo === SINCRONIZAR_EVENTOS) return prepararEventos(fontes, id, ler);
      if (tipo === VERIFICAR_RETENCAO_SERIE) return prepararRetencao(fontes, id, ler);
      if (tipo !== RENOVAR && tipo !== REVOGAR) return null;
      const alvo = await ler(async (contexto) => {
        const conexao = await lerConexao(contexto, id);
        if (conexao?.situacao !== (tipo === REVOGAR ? "desconectada" : "ativa")) return null;
        if (tipo === REVOGAR && acabouPrazoDaExclusao(conexao, contexto.agora)) {
          return { contexto, conexao, credencial: null, vencida: true };
        }
        const credencial = await lerCredencial(fontes.segredos, contexto, id);
        const conferida = await lerConexao(contexto, id);
        return conferida?.geracao === conexao.geracao && conferida.situacao === conexao.situacao
          ? { contexto, conexao, credencial, vencida: false }
          : null;
      });
      if (!alvo) return null;
      const { contexto, conexao, credencial, vencida } = alvo;
      const { geracao } = conexao;
      if (tipo === REVOGAR && vencida) return { tipo, geracao, confirmada: false };
      if (!credencial) throw new Error("Credencial da conexão indisponível.");
      const provedor = fontes.provedores.get(conexao.servico);
      if (tipo === REVOGAR) {
        const confirmada = provedor && (await confirmarRevogacao(fontes, provedor, credencial));
        return { tipo, geracao, confirmada: Boolean(confirmada) };
      }

      const naHora = credencial.renovarEm
        ? credencial.renovarEm <= contexto.agora
        : precisaRenovar(credencial.venceEm, contexto.agora, FOLGA_MS);
      if (!naHora) return null;
      const { renovacao } = credencial;
      const resposta = !renovacao
        ? ({ situacao: "precisa_reconectar", motivo: "expirada" } as const)
        : provedor
          ? await chamar(
              provedor,
              "renovar",
              fontes,
              (sinal) => provedor.autorizador.renovar(renovacao, sinal),
              respostaDaRenovacao,
            )
          : null;
      return {
        tipo,
        geracao,
        conta: { servico: conexao.servico, identidade: conexao.identidade },
        renovacaoAnterior: renovacao,
        resposta,
      };
    },
    // O comando trava o contador e depois a fila: o trabalho segue a mesma ordem.
    antesDaPosse: travarDiario,
    async gravar(contexto, { id, tipo }, _acoes, preparado) {
      if (preparado?.tipo === REVOGAR_CONCESSAO)
        return gravarRevogacao(fontes, contexto, id, preparado);
      if (preparado?.tipo === VERIFICAR_RETENCAO_SERIE)
        return gravarRetencao(contexto, id, preparado);
      if (preparado?.tipo === SINCRONIZAR_EVENTOS) {
        const acao = await gravarEventos(fontes, contexto, id, preparado);
        if (acao === "renovar") {
          const credencial = await lerCredencial(fontes.segredos, contexto, preparado.conexao);
          const conexao = await lerConexao(contexto, preparado.conexao, "escrita");
          if (credencial && conexao && aceitaResultado(conexao, preparado.geracao))
            await renovarCredencialRecusada(fontes, contexto, conexao, credencial);
        }
        return;
      }
      const conexao = await lerConexao(contexto, id, "escrita");
      if (preparado?.tipo === RENOVAR)
        return aplicarRenovacao(fontes, contexto, conexao, preparado);
      if (!conexao) return;
      if (tipo === RENOVAR && !preparado && conexao.situacao === "ativa")
        return renovarCredencialAtual(fontes, contexto, id);
      if (tipo === APAGAR_COPIA) return apagarCopia(fontes, contexto, conexao);
      if (preparado?.tipo === LISTAR_CALENDARIOS) {
        if (conexao.servico !== GOOGLE || !aceitaResultado(conexao, preparado.geracao)) return;
        if (preparado.lista) {
          await publicarCalendariosDoGoogle(
            fontes.ids,
            contexto,
            id,
            preparado.geracao,
            preparado.lista,
          );
          const escolhidos = await contexto.banco
            .selectFrom("google_calendars")
            .select("id")
            .where("owner_id", "=", contexto.titular)
            .where("connection_id", "=", id)
            .execute();
          for (const escolhido of escolhidos)
            await planejarEventos(fontes, contexto, escolhido.id as Id);
          await contexto.banco
            .updateTable("connections")
            .set({ retry_count: 0 })
            .where("owner_id", "=", contexto.titular)
            .where("id", "=", id)
            .execute();
        } else if (preparado.credencialRejeitada) {
          const credencial = await lerCredencial(fontes.segredos, contexto, id);
          if (credencial) {
            await renovarCredencialRecusada(fontes, contexto, conexao, credencial);
          } else {
            await aplicarOcorrencia(fontes, contexto, conexao, { tipo: "falhou_por_enquanto" });
            await reagendar(fontes, contexto, conexao, LISTAR_CALENDARIOS);
          }
        } else {
          await aplicarOcorrencia(fontes, contexto, conexao, { tipo: "falhou_por_enquanto" });
          await reagendar(fontes, contexto, conexao, LISTAR_CALENDARIOS);
        }
        return;
      }
      if (
        preparado?.tipo !== REVOGAR ||
        conexao.geracao !== preparado.geracao ||
        conexao.situacao !== "desconectada"
      )
        return;
      if (preparado.confirmada || acabouPrazoDaExclusao(conexao, contexto.agora)) {
        await encerrarRevogacao(fontes, contexto, conexao, preparado.confirmada);
      } else {
        await reagendar(fontes, contexto, conexao, REVOGAR);
      }
    },
    async compensarPreparacao(dados, preparado) {
      if (preparado?.tipo !== RENOVAR) return;
      const credencial = credencialRenovada(preparado, dados.agora);
      if (credencial) await compensarCredencial(fontes, dados, preparado.conta, credencial);
    },
    async desistir(contexto, { id, tipo }) {
      if (tipo === REVOGAR_CONCESSAO) {
        return gravarRevogacao(fontes, contexto, id, { tipo, resultado: "incerta" });
      }
      if (tipo === SINCRONIZAR_EVENTOS) return desistirDosEventos(fontes, contexto, id);
      if (tipo !== APAGAR_COPIA) return;
      const conexao = await lerConexao(contexto, id, "escrita");
      if (!conexao || !aindaApaga(conexao, contexto.agora)) return;
      if (await temTrabalhoVivo(contexto, id, APAGAR_COPIA)) return;
      // O erro real fica na fila. A cópia ainda vencida recebe outro trabalho com nova posse.
      await planejar(fontes, contexto, APAGAR_COPIA, id, em(contexto.agora, 360 * MINUTO_MS));
    },
  };
}

/**
 * Conexões reativadas pela pessoa (ADR 0095): o que foi cancelado volta, e cada conta ativa tem a
 * renovação e a lista de calendários marcadas outra vez, mesmo com a fila já limpa.
 */
export async function retomarConexoes(fontes: FontesDoModulo, contexto: Contexto) {
  await reabrirCancelados(contexto, "conexoes");
  for (const conexao of await listarConexoes(contexto)) {
    if (conexao.situacao !== "ativa") continue;
    if (!(await temTrabalhoVivo(contexto, conexao.id, RENOVAR)))
      await renovarCredencialAtual(fontes, contexto, conexao.id);
    if (conexao.servico === GOOGLE) await planejarListaDoGoogle(fontes, contexto, conexao.id);
  }
}

/** Com Conexões desativadas seguem a cópia vencida a apagar e o que a exclusão da conta pede. */
export async function segueDesativado(contexto: Pick<Contexto, "banco" | "titular">, alvo: Alvo) {
  return alvo.tipo === APAGAR_COPIA || (await exclusaoDesde(contexto)) !== null;
}
