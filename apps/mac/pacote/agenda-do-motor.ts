/**
 * A Agenda sobre o motor do Mac: a semana sai da cópia com a fila por cima, e o que a pessoa muda
 * sem rede entra na fila. Divide o motor com os outros módulos.
 */

import type { EscritaDaAgendaNoMac, EstadoDaAgendaNoMac } from "@app/agenda/interface";
import {
  AgendaForaDaCopia,
  agendaDoPainel,
  agendaDoSeuDia,
  catalogoLocalDaAgenda,
  comandoParaAFila,
  detalheDaReserva,
  detalheDoEvento,
  leituraDaAgendaDoMotor,
  mesDaAgenda,
  mudancasDaAgendaPresas,
  semanaDaAgenda,
  temAgendaNaCopia,
} from "@app/agenda/local";
import type { Relogio } from "@app/base/relogio";
import { FalhaDeDados, type PortaDeDados, type Recibo } from "@app/cliente/dados";
import type { Visao } from "@app/sync/motor";
import { avisoSemServico } from "@app/ui";
import type { criarSincronizacaoDoMac } from "./sincronizacao.ts";

const CONSULTAS_LOCAIS = new Set([
  "semanaDaAgenda",
  "mesDaAgenda",
  "agendaDoPainel",
  "agendaDoSeuDia",
  "detalheDoEvento",
  "detalheDaReserva",
]);

type Motor = Pick<
  ReturnType<typeof criarSincronizacaoDoMac>,
  "visao" | "registrar" | "resolver" | "retomar" | "ultimaLeitura" | "fuso"
>;

export function ligarAgendaAoMotor<Porta extends PortaDeDados>(
  base: Porta,
  motor: Motor,
  relogio: Relogio,
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
  observar: (ouvir: () => void) => () => void,
) {
  const ouvintes = new Set<() => void>();
  let estado: EstadoDaAgendaNoMac = { revisao: 0, copiadoEm: null, presas: [] };
  let escrito = "";
  let porEnviar = false;
  let encerrada = false;

  async function atualizar() {
    let visao: Visao;
    let copiadoEm: string | null;
    try {
      [visao, copiadoEm] = await Promise.all([motor.visao(), motor.ultimaLeitura()]);
    } catch {
      // A leitura da tela apresenta a falha se o armazém não tiver aberto.
      return;
    }
    if (encerrada) return;
    porEnviar = visao.pendencias.some(({ command }) =>
      Object.hasOwn(catalogoLocalDaAgenda, command),
    );
    const presas = mudancasDaAgendaPresas(visao);
    const agora = JSON.stringify([copiadoEm, presas]);
    if (agora === escrito) return;
    escrito = agora;
    estado = { revisao: estado.revisao + 1, copiadoEm, presas };
    for (const ouvir of ouvintes) ouvir();
  }

  const soltarVisao = observar(() => void atualizar());
  const primeiraLeitura = atualizar();

  async function lerLocal(nome: string, parametros?: Record<string, string>) {
    if (!aceitaDadosLocais()) return;
    const [visao, copiadoEm] = await Promise.all([motor.visao(), motor.ultimaLeitura()]);
    if (!temAgendaNaCopia(visao) || !aceitaDadosLocais()) return;
    const leitura = leituraDaAgendaDoMotor(visao);
    const quando = { agora: relogio.agora(), fuso: motor.fuso(), copiadoEm };
    if (nome === "semanaDaAgenda") return semanaDaAgenda(leitura, parametros ?? {}, quando);
    // Com internet, o mês que a cópia não guarda inteiro vem do serviço; sem ela, vem cortado.
    if (nome === "mesDaAgenda") return mesDaAgenda(leitura, parametros ?? {}, quando, !semRede());
    if (nome === "agendaDoPainel") return agendaDoPainel(leitura, quando);
    if (nome === "agendaDoSeuDia") return agendaDoSeuDia(leitura, quando);
    if (!parametros?.id) return null;
    return nome === "detalheDoEvento"
      ? detalheDoEvento(leitura, { id: parametros.id })
      : detalheDaReserva(leitura, { id: parametros.id });
  }

  async function lerSeDisponivel(nome: string, parametros?: Record<string, string>) {
    let leitura: Awaited<ReturnType<typeof lerLocal>>;
    try {
      leitura = await lerLocal(nome, parametros);
    } catch (erro) {
      if (erro instanceof AgendaForaDaCopia && semRede())
        throw new FalhaDeDados("sem_internet", avisoSemServico(erro.message));
      return;
    }
    if (aceitaDadosLocais()) return leitura;
  }

  const dados: Porta = {
    ...base,
    async consultar(nome, parametros, opcoes) {
      if (!CONSULTAS_LOCAIS.has(nome) || opcoes?.somenteServico)
        return base.consultar(nome, parametros, opcoes);
      await primeiraLeitura;
      if (aceitaDadosLocais() && (semRede() || porEnviar)) {
        const local = await lerSeDisponivel(nome, parametros);
        if (local !== undefined) return local;
      }
      try {
        const resposta = await base.consultar(nome, parametros);
        if (semRede()) return (await lerSeDisponivel(nome, parametros)) ?? resposta;
        return resposta;
      } catch (erro) {
        if (semRede()) {
          const local = await lerSeDisponivel(nome, parametros);
          if (local !== undefined) return local;
        }
        throw erro;
      }
    },
    async enviar(operacao) {
      if (!Object.hasOwn(catalogoLocalDaAgenda, operacao.command) || !aceitaDadosLocais())
        return base.enviar(operacao);
      // Com algo dele ainda por sair, mandar direto passaria na frente.
      const naFila = (await motor.visao()).pendencias.some(
        ({ entityId, command }) =>
          entityId === operacao.entity_id && Object.hasOwn(catalogoLocalDaAgenda, command),
      );
      if (!naFila) {
        try {
          const recibo = await base.enviar(operacao);
          if (recibo.result === "applied") void motor.retomar();
          return recibo;
        } catch (erro) {
          // Só o que com certeza não saiu entra na fila. Sem resposta, a tela repete a mesma
          // operação, e o serviço não a aplica duas vezes.
          if (!(erro instanceof FalhaDeDados) || erro.codigo !== "sem_internet") throw erro;
          if (!aceitaDadosLocais()) throw erro;
        }
      }
      const visao = await motor.visao();
      const local = comandoParaAFila(operacao, visao);
      if (!local) {
        if (naFila) return base.enviar(operacao);
        throw new FalhaDeDados(
          "sem_internet",
          avisoSemServico("Esta mudança precisa de internet."),
        );
      }
      await motor.registrar(local);
      await atualizar();
      void motor.retomar();
      // Guardado na fila: a tela fecha, e a semana já sai da cópia com a mudança por cima.
      return {
        operation_id: operacao.operation_id,
        entity_id: operacao.entity_id,
        result: "applied",
        code: null,
        message: null,
        version: (local.visto?.version ?? 0) + 1,
      } as Recibo;
    },
  };

  const escrita: EscritaDaAgendaNoMac = {
    estado: () => estado,
    observar(ouvir) {
      ouvintes.add(ouvir);
      return () => {
        ouvintes.delete(ouvir);
      };
    },
    async tentar(operacao) {
      const visao = await motor.visao();
      const presa = mudancasDaAgendaPresas(visao).find((outra) => outra.operacao === operacao);
      const pendencia = visao.pendencias.find((outra) => outra.operationId === operacao);
      if (!presa || !pendencia) throw new Error("A mudança já não está parada.");
      await motor.resolver(
        presa.id,
        { tipo: "enviar", operacao, visto: pendencia.atual },
        presa.tipo,
      );
      await atualizar();
      void motor.retomar();
    },
    async descartar(operacao) {
      const presa = mudancasDaAgendaPresas(await motor.visao()).find(
        (outra) => outra.operacao === operacao,
      );
      if (!presa) throw new Error("A mudança já não está parada.");
      await motor.resolver(presa.id, { tipo: "descartar", operacao }, presa.tipo);
      await atualizar();
      void motor.retomar();
    },
  };

  return {
    dados,
    escrita,
    encerrar() {
      encerrada = true;
      ouvintes.clear();
      soltarVisao();
    },
  };
}
