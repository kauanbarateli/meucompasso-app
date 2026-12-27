import type { Motor, Resultado } from "./motor.ts";

const EM_USO = 5 * 60_000;
const EM_REPOUSO = 60 * 60_000;
const EM_SEGUNDO_PLANO = 60 * 60_000;
const REPETIR = new Set(["indisponivel", "limite", "muitas_tentativas", "sem_resposta"]);

export interface CicloDeSincronizacao {
  registrar: Motor["registrar"];
  retomar(): Promise<void>;
  segundoPlano(ativo: boolean): void;
  encerrar(): void;
  /** Há uma rodada no ar. */
  emCurso(): boolean;
  /** Quando a próxima rodada sai sozinha, em milissegundos; nulo sem nenhuma marcada. */
  proximaTentativa(): number | null;
}

/** O que a tela usa para saber que o estado do ciclo mudou. Nada aqui muda quando ele roda. */
export interface AvisosDoCiclo {
  agora?: () => number;
  aoMudar?: () => void;
}

/** Abre a rodada com a sessão e volta a pedir quando o app muda de situação. */
export function criarCicloDeSincronizacao(
  motor: Motor,
  aoTerminar: (resultado: Resultado) => void = () => {},
  { agora = Date.now, aoMudar = () => {} }: AvisosDoCiclo = {},
): CicloDeSincronizacao {
  let proxima: number | null = null;
  let encerrado = false;
  let pausado = false;
  let fundo = false;
  let espera = 0;
  let gravou = false;
  let repetida = false;
  let retomadaSolicitada = false;
  let agendada: ReturnType<typeof setTimeout> | undefined;
  let rodada: Promise<void> | undefined;

  function agendar() {
    clearTimeout(agendada);
    proxima = null;
    if (encerrado || pausado || rodada) return;
    const intervalo =
      fundo && !gravou
        ? EM_SEGUNDO_PLANO
        : espera || (fundo ? EM_SEGUNDO_PLANO : gravou ? EM_USO : EM_REPOUSO);
    proxima = agora() + intervalo;
    agendada = setTimeout(() => void pedir(), intervalo);
  }

  async function executar() {
    do {
      repetida = false;
      retomadaSolicitada = false;
      let resultado: Resultado;
      try {
        resultado = await motor.sincronizar();
      } catch {
        // O armazém falhou antes de confirmar a transação. A próxima abertura pode recuperá-lo.
        resultado = { situacao: "pausado", codigo: "falha_local" };
      }
      if (encerrado) return;
      pausado = resultado.situacao === "pausado";
      if (resultado.situacao === "em_dia") gravou = false;
      const transitoria =
        resultado.situacao === "sem_rede" ||
        (resultado.situacao === "adiado" && REPETIR.has(resultado.codigo));
      espera = transitoria ? Math.min(espera ? espera * 2 : 2_000, 60_000) : 0;
      aoTerminar(resultado);
    } while (repetida && !encerrado && !pausado && (espera === 0 || retomadaSolicitada));
  }

  function pedir(): Promise<void> {
    clearTimeout(agendada);
    if (encerrado || pausado) return Promise.resolve();
    if (rodada) {
      repetida = true;
      return rodada;
    }
    rodada = executar().finally(() => {
      rodada = undefined;
      agendar();
      if (!encerrado) aoMudar();
    });
    proxima = null;
    aoMudar();
    return rodada;
  }

  void pedir();
  return {
    async registrar(acontecimento) {
      const registrada = await motor.registrar(acontecimento);
      if (registrada.operationId) {
        gravou = true;
        if (espera === 0) void pedir();
      }
      return registrada;
    },
    retomar() {
      pausado = false;
      if (rodada) retomadaSolicitada = true;
      return pedir();
    },
    segundoPlano(ativo) {
      if (fundo === ativo) return;
      fundo = ativo;
      agendar();
      aoMudar();
    },
    encerrar() {
      encerrado = true;
      clearTimeout(agendada);
      proxima = null;
      motor.encerrar();
    },
    emCurso: () => rodada !== undefined,
    proximaTentativa: () => proxima,
  };
}
