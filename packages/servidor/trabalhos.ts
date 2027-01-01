/**
 * A fila: executa o que as mudanças deixaram em `jobs` e apaga o que passou do prazo. Quem
 * dispara é o aplicativo, depois de cada resposta, e o agendador da hospedagem.
 */
import { createHash } from "node:crypto";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import type { Instante } from "@app/base/tempo";
import type { ArmazenamentoDeArquivos } from "@app/conectores/armazenamento";
import type { RegistroDeExclusoes } from "@app/conectores/exclusoes";
import { sql } from "kysely";
import { calcularPessoasAtivas, type DefinicaoDeAtividade, definirAtividade } from "./atividade.ts";
import { type Banco, SemExclusaoAberta, transacaoDaExclusao } from "./banco.ts";
import { criarEliminacao, type MotivoDaExclusao } from "./eliminacao.ts";
import {
  anotarPrevisoesVencidas,
  Desativado,
  Desligado,
  exigirModuloLigado,
  type Interruptores,
  modulosDesligados,
} from "./interruptores.ts";
import { horaDaLimpeza, recusaDoAgendador } from "./lib/agendador.ts";
import { executarComando } from "./lib/comando.ts";
import type { TrabalhoComCompensacao, TrabalhoComDesistencia } from "./lib/desistencia.ts";
import {
  catalogoDeDiagnostico,
  descreverFalha,
  type MetadadosDoDiagnostico,
  protegerRegistro,
  type RegistrarDiagnostico,
  TRABALHOS_DO_SERVICO,
} from "./lib/diagnostico.ts";
import {
  cancelarDesativado,
  concluir,
  devolver,
  falhar,
  limitarDuracao,
  type Posse,
  tomar,
  travar,
} from "./lib/fila.ts";
import { LIMITES } from "./lib/limites.ts";
import {
  apagarVencidos,
  cortes,
  DA_IDENTIDADE,
  listarFalhas,
  reabrirFalha,
  titulares,
} from "./lib/limpeza.ts";
import type { RecebeAPosse } from "./lib/posse.ts";
import { Recusa } from "./lib/recusa.ts";
import {
  type AlertaDeOperacao,
  type EnviarAlerta,
  enviarComRepeticao,
} from "./lib/regras-diagnostico.ts";
import {
  type Acoes,
  type Alvo,
  anotarNoDiario,
  type Contexto,
  EsperarAntes,
  type Excluidos,
  type LeitorDeConta,
  type Ler,
  type ModuloNoServidor,
  type Trabalho,
  type Transacao,
} from "./modulo.ts";

export type { Falha } from "./lib/limpeza.ts";

/**
 * Depois disso, contado do início do passo, nenhum trabalho novo é tomado. A rota que atende
 * o agendador vive 15 s além (`maxDuration`): os dois mudam juntos.
 */
export const TETO_DA_TOMADA_MS = LIMITES.reposicaoMs;

export interface FontesDoExecutor {
  banco: Banco;
  conta: LeitorDeConta;
  modulos: readonly ModuloNoServidor[];
  relogio: Relogio;
  ids: GeradorDeIds;
  /** A mesma chave dos recibos da API. */
  chave: string;
  registrar: RegistrarDiagnostico;
  diagnostico?: MetadadosDoDiagnostico;
  /** Para onde vão os alertas de operação. Sem destino, fica só o registro. */
  enviarAlerta?: EnviarAlerta;
  manterDiagnostico?: (limpar: boolean) => void;
  diagnosticoDaFila?: {
    conferir(banco: Transacao, agora: Instante): Promise<AlertaDeOperacao | null>;
    avisar(alerta: AlertaDeOperacao | null): void;
  };
  armazenamento?: Pick<ArmazenamentoDeArquivos, "remover">;
  /** Falso cancela o trabalho, sem efeito. */
  moduloAtivo?: (contexto: Contexto, modulo: string) => Promise<boolean>;
  /** Módulo desligado pela operação não é tomado: os trabalhos dele esperam (ADR 0076). */
  interruptores?: Interruptores;
  /** Onde a exclusão de uma conta é anotada antes de apagar. Sem ele, nada é apagado. */
  registroDeExclusoes?: RegistroDeExclusoes;
}

export interface Executor {
  /** Exclui sem os sete dias: a conta separada há trinta (MC03-03). */
  excluirAgora(titular: Id, motivo: MotivoDaExclusao): Promise<void>;
  /** Um passo: cuida de tudo o que venceu e couber nele. Só lança se a fila não responder. */
  executar(): Promise<void>;
  /** O passo de depois de uma resposta: nunca rejeita, para não atrapalhar quem o chamou. */
  disparar(): Promise<void>;
  /** A chamada do agendador: confere o segredo, executa e, uma vez por dia, limpa. */
  atender(
    pedido: Request,
    segredo: string | undefined,
    despacharCorreio?: () => Promise<void>,
  ): Promise<Response>;
  /** Apaga o que passou do prazo. Repetir não faz mal. */
  limpar(): Promise<void>;
}

/** Falhas definitivas, para quem opera. Sem conteúdo e sem titular. */
export const falhas = (banco: Banco) => banco.comoExecutor(listarFalhas);

/** Devolve à fila com as tentativas zeradas. Falso: não há falha definitiva com esse número. */
export const reprocessar = (banco: Banco, numero: string) =>
  banco.comoExecutor((transacao) => reabrirFalha(transacao, numero));

type Desfecho = "ok" | "cancelado" | "repetir" | "falha_definitiva" | "posse_perdida" | "desligado";

/** Quanto espera um trabalho que achou o alvo desligado depois de tomado. */
const ESPERA_DO_DESLIGADO_MS = 60_000;

class PossePerdida extends Error {}

/** Antes de preparar, o trabalho já não era permitido: não há o que gravar. */
const CANCELADO = Symbol();

/** O mesmo trabalho produz sempre as mesmas operações: é o recibo dele. */
function operacaoDoTrabalho(trabalho: Id, ordem: number): Id {
  const bytes = createHash("sha256").update(`trabalho:${trabalho}:${ordem}`).digest();
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex").slice(0, 32);
  return identificador(hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-"));
}

export function criarExecutor(fontes: FontesDoExecutor): Executor {
  const { banco, conta, relogio } = fontes;
  const registrar = protegerRegistro(
    fontes.registrar,
    catalogoDeDiagnostico(fontes.modulos),
    fontes.diagnostico,
  );
  const definicaoDeAtividade = definirAtividade(fontes.modulos);
  const eliminacao = criarEliminacao({ ...fontes, registrar });
  const revogacoes = fontes.modulos.flatMap(({ id, revogacoes }) =>
    (revogacoes?.trabalhos ?? []).map((tipo) => `${id}:${tipo}`),
  );
  /** Os trabalhos de uma conta em exclusão rodam na transação dela, sem a guarda da suspensão. */
  const bancoDaExclusao: Banco = {
    ...banco,
    comoPessoa: (titular, trabalho) => transacaoDaExclusao(banco, titular, "app_person", trabalho),
    lerComoPessoa: (titular, trabalho) =>
      transacaoDaExclusao(banco, titular, "app_person", trabalho, { travar: false }),
  };
  const bancoDe = (posse: Posse) => (posse.naExclusao ? bancoDaExclusao : banco);
  const modulos = new Map(
    fontes.modulos.filter((modulo) => modulo.trabalho).map((modulo) => [modulo.id, modulo]),
  );

  function anotar(
    nome: string,
    codigo: Desfecho,
    tentativa: number,
    inicio: number,
    falha?: ReturnType<typeof descreverFalha>,
    titular?: Id,
  ) {
    registrar(
      {
        evento: "trabalho",
        arquivo: "trabalhos.ts",
        modulo: nome,
        nome,
        canal: "trabalho",
        codigo,
        duracao_ms: Math.round(performance.now() - inicio),
        contagem: tentativa,
        request_id: fontes.ids.novo(),
        ...(falha && { falha }),
      },
      titular,
    );
  }

  function acoes(modulo: ModuloNoServidor, posse: Posse, contexto: Contexto): Acoes {
    let ordem = 0;
    return {
      async comandar(nome, { entityId, observedVersion = null, changes = {} }) {
        const comando = Object.hasOwn(modulo.comandos, nome) ? modulo.comandos[nome] : undefined;
        if (!comando) throw new Recusa("invalido");
        const envelope = {
          contract: "sync/v1" as const,
          command: nome,
          operation_id: operacaoDoTrabalho(posse.id, ordem++),
          entity_id: identificador(entityId),
          observed_version: observedVersion,
          after: null,
          changes,
          created_at: posse.criadoEm.toISOString(),
        };
        return executarComando(
          { envelope, comando, contexto, canal: "trabalho", cliente: "trabalho" },
          fontes,
        );
      },
    };
  }

  const trabalhoDe = (posse: Posse) => modulos.get(posse.modulo)?.trabalho as Trabalho;
  const alvoDe = (posse: Posse): Alvo => ({ tipo: posse.tipo, id: posse.entidade });

  async function contextoDe(transacao: Transacao, titular: Id): Promise<Contexto | null> {
    const dados = await conta.ler(transacao, titular);
    return dados && { banco: transacao, titular, fuso: dados.fuso, agora: relogio.agora() };
  }

  /** A trava que o módulo quer antes da linha do trabalho. Sem a conta, não há o que travar. */
  async function antesDaPosse(transacao: Transacao, posse: Posse) {
    const trabalho = trabalhoDe(posse);
    const contexto = trabalho.antesDaPosse && (await contextoDe(transacao, posse.titular));
    if (contexto) await trabalho.antesDaPosse?.(contexto);
  }

  /**
   * O contexto, se a conta existe, o módulo está ligado e o trabalho ainda é permitido. Lança
   * `Desligado` ou `Desativado`.
   */
  async function liberado(transacao: Transacao, posse: Posse): Promise<Contexto | null> {
    const modulo = modulos.get(posse.modulo) as ModuloNoServidor;
    await fontes.interruptores?.exigirModulo(modulo);
    const contexto = await contextoDe(transacao, posse.titular);
    if (contexto) await exigirModuloLigado(fontes.interruptores, modulo, contexto, alvoDe(posse));
    const pode =
      contexto !== null &&
      // O módulo que a pessoa desligou ainda revoga o que ela tinha ligado.
      (posse.naExclusao || (await (fontes.moduloAtivo?.(contexto, posse.modulo) ?? true))) &&
      (await (trabalhoDe(posse).permitido?.(contexto, alvoDe(posse)) ?? true));
    return pode ? contexto : null;
  }

  /** A parte demorada, sem transação aberta. O que ela lê pode mudar antes de gravar. */
  async function preparar(posse: Posse): Promise<unknown> {
    const trabalho = trabalhoDe(posse) as Omit<Trabalho, "preparar"> & RecebeAPosse<unknown>;
    if (!trabalho.preparar) return undefined;
    const doTrabalho = bancoDe(posse);
    const ler: Ler = (consulta) =>
      doTrabalho.lerComoPessoa(posse.titular, async (transacao) => {
        const contexto = await contextoDe(transacao, posse.titular);
        if (!contexto) throw new Recusa("nao_encontrado");
        return consulta(contexto);
      });
    const antes = await doTrabalho.lerComoPessoa(posse.titular, (transacao) =>
      liberado(transacao, posse),
    );
    const { titular, id, versao, venceEm } = posse;
    const minha = { titular, id, versao, venceEm: venceEm.toISOString() as Instante };
    return antes ? trabalho.preparar(alvoDe(posse), ler, minha) : CANCELADO;
  }

  /** Efeito e conclusão na mesma transação, curta: os dois valem, ou nenhum. */
  async function efetivar(
    transacao: Transacao,
    posse: Posse,
    preparado: unknown,
    inicio: number,
  ): Promise<Desfecho> {
    await limitarDuracao(transacao);
    await antesDaPosse(transacao, posse);
    if (!(await travar(transacao, posse, relogio.agora()))) throw new PossePerdida();
    const contexto = preparado === CANCELADO ? null : await liberado(transacao, posse);
    if (contexto) {
      const modulo = modulos.get(posse.modulo) as ModuloNoServidor;
      const comandos = acoes(modulo, posse, contexto);
      await trabalhoDe(posse).gravar(contexto, alvoDe(posse), comandos, preparado);
    }

    const noPrazo = await concluir(transacao, posse, {
      status: contexto ? "done" : "canceled",
      agora: relogio.agora(),
      duracaoMs: Math.round(performance.now() - inicio),
    });
    // O efeito passou do prazo da posse: desfazer tudo, para outro refazer.
    if (!noPrazo) throw new PossePerdida();
    return contexto ? "ok" : "cancelado";
  }

  /** O que o módulo tem de deixar certo quando não haverá outra tentativa. */
  async function desistir(transacao: Transacao, posse: Posse) {
    const trabalho = trabalhoDe(posse) as TrabalhoComDesistencia;
    const contexto = trabalho.desistir && (await contextoDe(transacao, posse.titular));
    if (contexto) await trabalho.desistir?.(contexto, alvoDe(posse));
  }

  async function compensarPreparacao(posse: Posse, preparado: unknown) {
    if (preparado === CANCELADO || preparado === undefined) return;
    const trabalho = trabalhoDe(posse) as TrabalhoComCompensacao;
    await trabalho.compensarPreparacao?.(
      { banco: bancoDe(posse), conta, titular: posse.titular, agora: relogio.agora() },
      preparado,
    );
  }

  /** Nunca rejeita: cada desfecho fica no trabalho e no diagnóstico. */
  async function rodar(posse: Posse): Promise<void> {
    const inicio = performance.now();
    let preparado: unknown;
    const doTrabalho = bancoDe(posse);
    try {
      preparado = await preparar(posse);
      const codigo = await doTrabalho.comoPessoa(
        posse.titular,
        (transacao) => efetivar(transacao, posse, preparado, inicio),
        { prazoFila: true },
      );
      if (codigo === "cancelado") await compensarPreparacao(posse, preparado).catch(() => {});
      anotar(posse.modulo, codigo, posse.tentativas, inicio, undefined, posse.titular);
    } catch (erro) {
      // A exclusão passou desta etapa, ou a conta já saiu: o trabalho sai com ela.
      if (erro instanceof SemExclusaoAberta) return;
      if (erro instanceof Recusa && erro.codigo === "conta_suspensa") {
        // A suspensão não consome tentativa nem cancela a preparação; a fila retoma ao desistir.
        await banco.comoExecutor(async (transacao) => {
          await sql`SELECT public.conta_ativa_para_limpeza(${posse.titular})`.execute(transacao);
          await sql`UPDATE jobs SET status = 'pending', lease_until = NULL,
            attempts = greatest(attempts - 1, 0), version = version + 1
            WHERE owner_id = ${posse.titular} AND id = ${posse.id}
              AND version = ${posse.versao} AND status = 'running'`.execute(transacao);
        });
        return;
      }
      await compensarPreparacao(posse, preparado).catch(() => {});
      if (erro instanceof PossePerdida) {
        anotar(posse.modulo, "posse_perdida", posse.tentativas, inicio, undefined, posse.titular);
        return;
      }
      {
        const pausada = await banco
          .comoExecutor(async (transacao) => {
            const { rows } = await sql<{
              bloqueada: boolean;
            }>`SELECT recovery.write_blocked() AS bloqueada`.execute(transacao);
            if (!rows[0]?.bloqueada) return false;
            await devolver(transacao, posse, relogio.agora(), null, true);
            return true;
          })
          .catch(() => false);
        if (pausada) {
          anotar(posse.modulo, "desligado", posse.tentativas, inicio, undefined, posse.titular);
          return;
        }
      }
      if (erro instanceof Desativado) {
        // Sem resposta do banco, a posse vence e o trabalho volta: a pergunta se repete.
        await banco
          .comoPessoa(posse.titular, (transacao) =>
            cancelarDesativado(transacao, posse, relogio.agora()),
          )
          .catch(() => {});
        anotar(posse.modulo, "cancelado", posse.tentativas, inicio, undefined, posse.titular);
        return;
      }
      if (erro instanceof Desligado) {
        // Sem resposta do banco, a posse vence e o trabalho volta do mesmo jeito.
        await doTrabalho
          .comoPessoa(posse.titular, (transacao) =>
            devolver(transacao, posse, relogio.agora(), ESPERA_DO_DESLIGADO_MS),
          )
          .catch(() => {});
        anotar(posse.modulo, "desligado", posse.tentativas, inicio, undefined, posse.titular);
        return;
      }
      // A fila precisa do SQLSTATE completo para guardar o desfecho do trabalho.
      const estado = (erro as { code?: unknown } | null)?.code;
      const codigoDoBanco =
        typeof estado === "string" && estado.length === 5 && /^[0-9A-Z]{5}$/.test(estado)
          ? estado
          : null;
      let codigo: Desfecho = "repetir";
      try {
        codigo = await doTrabalho.comoPessoa(posse.titular, async (transacao) => {
          await antesDaPosse(transacao, posse);
          const desfecho = await falhar(transacao, posse, {
            agora: relogio.agora(),
            esperaMs: erro instanceof EsperarAntes ? erro.segundos * 1000 : 0,
            tipo: erro instanceof Error ? erro.constructor.name : typeof erro,
            codigo: erro instanceof Recusa ? erro.codigo : codigoDoBanco,
            duracaoMs: Math.round(performance.now() - inicio),
          });
          if (desfecho === "falha_definitiva") await desistir(transacao, posse);
          return desfecho;
        });
      } catch {
        // Sem registrar a falha, a posse vence e o trabalho volta sozinho.
      }
      anotar(posse.modulo, codigo, posse.tentativas, inicio, descreverFalha(erro), posse.titular);
    }
  }

  /** O processo caiu na última tentativa: a falha e a desistência entram juntas. */
  async function encerrar(posse: Posse): Promise<void> {
    const inicio = performance.now();
    try {
      await banco.comoPessoa(posse.titular, async (transacao) => {
        await antesDaPosse(transacao, posse);
        const desfecho = await falhar(transacao, posse, {
          agora: relogio.agora(),
          esperaMs: 0,
          tipo: "PosseVencida",
          codigo: null,
          duracaoMs: 0,
        });
        if (desfecho === "falha_definitiva") await desistir(transacao, posse);
      });
      anotar(posse.modulo, "falha_definitiva", posse.tentativas, inicio, undefined, posse.titular);
    } catch (erro) {
      // A posse renovada vence e uma tomada adiante tenta de novo.
      const falha = descreverFalha(erro);
      anotar(posse.modulo, "repetir", posse.tentativas, inicio, falha, posse.titular);
    }
  }

  type Vencidas = Awaited<ReturnType<typeof anotarPrevisoesVencidas>>;

  /**
   * Os interruptores só são lidos quando a tomada traz trabalho, na mesma transação: com a fila
   * vazia, a visita do agendador não consulta nada a mais, e o banco não fica acordado. `parados`
   * guarda, no passo, o que já se viu desligado, para não ser tomado de novo.
   */
  async function reivindicar(parados: Set<string>, doAgendador: Verificacoes) {
    const inicio = performance.now();
    const { recuperadas, aEncerrar, posses, correio, exclusoes, vencidas, alertas, alertaFila } =
      await banco.comoExecutor(async (transacao) => {
        const alvos = [...modulos.keys()].filter((id) => !parados.has(id));
        const tomada = await tomar(transacao, alvos, relogio.agora(), {
          ...doAgendador,
          revogacoes,
          porPessoa: alvos.filter((id) => modulos.get(id)?.trabalho?.dividePorPessoa),
          comDesistencia: [...modulos.keys()].filter(
            (id) => "desistir" in (modulos.get(id)?.trabalho ?? {}),
          ),
          conferirFila: fontes.diagnosticoDaFila?.conferir,
        });
        const nada: Vencidas = [];
        if (!fontes.interruptores || !tomada.posses.length) return { ...tomada, vencidas: nada };
        for (const id of await modulosDesligados(transacao)) {
          if (!modulos.get(id)?.nuncaDesliga) parados.add(id);
        }
        const ligadas: Posse[] = [];
        for (const posse of tomada.posses) {
          if (parados.has(posse.modulo)) await devolver(transacao, posse, relogio.agora(), null);
          else ligadas.push(posse);
        }
        return {
          recuperadas: tomada.recuperadas,
          aEncerrar: tomada.aEncerrar,
          posses: ligadas,
          correio: tomada.correio,
          exclusoes: tomada.exclusoes,
          alertas: tomada.alertas,
          alertaFila: tomada.alertaFila,
          vencidas: await anotarPrevisoesVencidas(transacao, relogio.agora()),
        };
      });
    try {
      fontes.diagnosticoDaFila?.avisar(alertaFila);
    } catch {
      // O destino de alerta não pode impedir a execução da fila.
    }
    for (const { modulo, status, tentativas } of recuperadas) {
      if (status === "failed") anotar(modulo, "falha_definitiva", tentativas, performance.now());
    }
    await registrarVencidas(vencidas, inicio);
    if (fontes.enviarAlerta) {
      for (const alerta of alertas) await enviarComRepeticao(fontes.enviarAlerta, alerta, () => {});
    }
    return { aEncerrar, posses, correio, exclusoes };
  }

  /** Passada a previsão, quem opera é avisado uma vez, e o alvo continua desligado. */
  async function registrarVencidas(vencidas: Vencidas, inicio: number) {
    const anotarAlvo = (nome: string | null, codigo: string) =>
      registrar({
        evento: "interruptor",
        arquivo: "trabalhos.ts",
        nome,
        canal: "trabalho",
        codigo,
        duracao_ms: Math.round(performance.now() - inicio),
        request_id: fontes.ids.novo(),
      });
    for (const { alvo } of vencidas) anotarAlvo(alvo, "previsao_vencida");
    if (!vencidas.length || !fontes.enviarAlerta) return;
    // O alerta não leva o alvo: quem recebe confere com `interruptor listar`.
    await enviarComRepeticao(
      fontes.enviarAlerta,
      { codigo: "previsao_vencida", contagem: vencidas.length, horario: relogio.agora() },
      () => anotarAlvo(null, "sem_resposta"),
    );
  }

  /** Cada titular na própria transação: a falha de um não prende os outros. */
  async function apagarExcluidos() {
    const comExcluidos = fontes.modulos.filter((modulo) => modulo.excluidos);
    if (!comExcluidos.length) return;
    for (const titular of await banco.comoExecutor(titulares)) {
      for (const modulo of comExcluidos) {
        const inicio = performance.now();
        const { prazoEmDias, apagarAnteriores } = modulo.excluidos as Excluidos;
        try {
          await banco.comoPessoa(titular, async (transacao) => {
            const dados = await conta.ler(transacao, titular);
            if (!dados) return;
            const agora = relogio.agora();
            const contexto = { banco: transacao, titular, fuso: dados.fuso, agora };
            const limite = (await cortes(transacao, agora))(prazoEmDias);
            // Antes do dono, quem guarda algo preso ao que vai sair.
            for (const outro of fontes.modulos)
              await outro.antesDeApagar?.[modulo.id]?.(contexto, limite);
            const mudancas = (await apagarAnteriores(contexto, limite)) ?? [];
            if (mudancas.length) {
              await anotarNoDiario(contexto, mudancas);
              const trabalhos = fontes.modulos.flatMap((destino) =>
                mudancas
                  .filter(({ tipo }) => destino.acompanha?.includes(tipo))
                  .map(({ tipo, id }) => ({
                    owner_id: titular,
                    id: fontes.ids.novo(),
                    kind: destino.id,
                    entity_type: tipo,
                    entity_id: id,
                    created_at: agora,
                  })),
              );
              for (let inicio = 0; inicio < trabalhos.length; inicio += 500)
                await transacao
                  .insertInto("jobs")
                  .values(trabalhos.slice(inicio, inicio + 500))
                  .execute();
            }
          });
        } catch (erro) {
          anotarLimpeza(modulo.id, "indisponivel", inicio, { falha: descreverFalha(erro) });
        }
      }
    }
  }

  function anotarLimpeza(
    nome: string | null,
    codigo: string,
    inicio: number,
    resto: { contagem?: number; falha?: ReturnType<typeof descreverFalha> },
  ) {
    registrar({
      evento: "limpeza",
      arquivo: "trabalhos.ts",
      nome,
      canal: "trabalho",
      codigo,
      duracao_ms: Math.round(performance.now() - inicio),
      request_id: fontes.ids.novo(),
      ...resto,
    });
  }

  /** Cada lote na própria transação, e a falha de uma tabela não prende as outras. */
  async function apagarDaIdentidade() {
    for (const { tabela, apagar } of DA_IDENTIDADE) {
      const inicio = performance.now();
      let contagem = 0;
      try {
        let apagadas: number;
        do {
          apagadas = await banco.comoExecutor(async (transacao) => {
            const corte = await cortes(transacao, relogio.agora());
            return apagar(transacao, corte(0), LIMITES.loteDaLimpeza);
          });
          contagem += apagadas;
        } while (apagadas === LIMITES.loteDaLimpeza);
        anotarLimpeza(tabela, "ok", inicio, { contagem });
      } catch (erro) {
        anotarLimpeza(tabela, "indisponivel", inicio, { contagem, falha: descreverFalha(erro) });
      }
    }
  }

  /** As contas separadas há trinta dias saem sem os sete (MC03-03). Uma falha não prende outra. */
  async function excluirSeparadas() {
    if (!fontes.registroDeExclusoes) return;
    const inicio = performance.now();
    let contagem = 0;
    try {
      const { rows } = await banco.comoExecutor((transacao) =>
        sql<{ titular: Id }>`
          SELECT identity.separadas_vencidas(${relogio.agora()}::timestamptz, ${LIMITES.loteDaLimpeza})
            AS titular
        `.execute(transacao),
      );
      for (const { titular } of rows) {
        try {
          await eliminacao.excluirAgora(titular, "separacao");
          contagem++;
        } catch (erro) {
          anotarLimpeza("identity.separated_access", "indisponivel", inicio, {
            falha: descreverFalha(erro),
          });
        }
      }
      anotarLimpeza("identity.separated_access", "ok", inicio, { contagem });
    } catch (erro) {
      anotarLimpeza("identity.separated_access", "indisponivel", inicio, {
        contagem,
        falha: descreverFalha(erro),
      });
    }
  }

  async function apagarLoteDeChavesSemTitular(
    armazenamento: Pick<ArmazenamentoDeArquivos, "remover">,
    ate: number,
  ) {
    const tamanhoDoLote = 50;
    const inicio = performance.now();
    let contagem = 0;
    let tomadas = 0;
    let falha: ReturnType<typeof descreverFalha> | undefined;
    try {
      while (tomadas < tamanhoDoLote && performance.now() < ate) {
        const candidata = await banco.comoExecutor(
          async (transacao) =>
            (
              await sql<{ storage_key: string; posse: string }>`
            SELECT * FROM storage_private.reclamar_remocao_sem_titular()
          `.execute(transacao)
            ).rows[0],
        );
        if (!candidata) break;
        tomadas++;
        try {
          await armazenamento.remover(candidata.storage_key);
        } catch (erro) {
          falha = descreverFalha(erro);
          await banco.comoExecutor((transacao) =>
            sql`
              SELECT storage_private.adiar_remocao_sem_titular(
                ${candidata.storage_key}::uuid, ${candidata.posse}::timestamptz
              )
            `.execute(transacao),
          );
          continue;
        }
        await banco.comoExecutor((transacao) =>
          sql`
          SELECT storage_private.confirmar_remocao_sem_titular(
            ${candidata.storage_key}::uuid, ${candidata.posse}::timestamptz
          )
        `.execute(transacao),
        );
        contagem++;
      }
    } catch (erro) {
      falha = descreverFalha(erro);
      tomadas = 0;
    }
    if (tomadas || falha) {
      anotarLimpeza("arquivos_sem_titular", falha ? "indisponivel" : "ok", inicio, {
        contagem,
        ...(falha && { falha }),
      });
    }
    return tomadas === tamanhoDoLote;
  }

  async function apagarChavesSemTitular() {
    const armazenamento = fontes.armazenamento;
    if (!armazenamento) return;
    const ate = performance.now() + 15_000;
    // O lote cheio dá lugar ao seguinte. Se o passo acabar, o agendador retoma na próxima chamada.
    while (performance.now() < ate && (await apagarLoteDeChavesSemTitular(armazenamento, ate))) {}
  }

  async function limpar() {
    await apagarDaIdentidade();
    await excluirSeparadas();
    const inicio = performance.now();
    let apagadas = 0;
    let lote: number;
    do {
      lote = await banco.comoExecutor((transacao) => apagarVencidos(transacao, relogio.agora()));
      apagadas += lote;
    } while (lote >= LIMITES.loteDaLimpeza);
    await apagarExcluidos();
    await apagarChavesSemTitular();
    anotarLimpeza(null, "ok", inicio, { contagem: apagadas });
  }

  /** O que só a visita do agendador pergunta, na consulta que ela já faz. */
  type Verificacoes = { verificarCorreio?: boolean; verificarExclusoes?: boolean };

  /** Devolve o que a visita achou vencido fora da fila. */
  async function executar(
    doAgendador: Verificacoes = {},
    /** Quando a visita começou: a janela da tomada conta daqui, também num segundo passo. */
    inicio = Date.parse(relogio.agora()),
  ) {
    const vencido = { correio: false, exclusoes: false };
    const emCurso = new Set<Promise<void>>();
    const parados = new Set<string>();
    // Uma vaga que este passo abriu e nenhuma tomada ainda olhou.
    let vagaAberta = false;
    try {
      for (;;) {
        // Toma de novo a cada trabalho que termina: um módulo lento não segura os outros.
        vagaAberta = false;
        const noTeto = Date.parse(relogio.agora()) - inicio < LIMITES.reposicaoMs;
        const tomada = noTeto
          ? await reivindicar(parados, doAgendador)
          : { aEncerrar: [], posses: [], correio: false, exclusoes: false };
        vencido.correio ||= tomada.correio;
        vencido.exclusoes ||= tomada.exclusoes;
        const acompanhar = (trabalho: Promise<void>) => {
          const execucao: Promise<void> = trabalho.then(() => {
            emCurso.delete(execucao);
            vagaAberta = true;
          });
          emCurso.add(execucao);
        };
        for (const posse of tomada.aEncerrar) acompanhar(encerrar(posse));
        for (const posse of tomada.posses) acompanhar(rodar(posse));
        // A vaga que abriu durante a tomada não espera o próximo trabalho terminar.
        if (vagaAberta) continue;
        if (!emCurso.size) return vencido;
        await Promise.race(emCurso);
      }
    } finally {
      await Promise.all(emCurso);
    }
  }

  async function calcularAtividade({ versao, comandos }: DefinicaoDeAtividade, agora: Instante) {
    const inicio = performance.now();
    const total = await calcularPessoasAtivas(banco, versao, agora, comandos);
    registrar({
      evento: "trabalho",
      nome: TRABALHOS_DO_SERVICO.pessoasAtivas,
      canal: "trabalho",
      codigo: "ok",
      duracao_ms: Math.round(performance.now() - inicio),
      contagem: total.ativos,
      request_id: fontes.ids.novo(),
    });
  }

  /** Com a fila vazia, a conferência pega carona na visita da limpeza diária. */
  async function avisarPrevisoesVencidas() {
    if (!fontes.interruptores) return;
    const inicio = performance.now();
    const vencidas = await banco.comoExecutor((transacao) =>
      anotarPrevisoesVencidas(transacao, relogio.agora()),
    );
    await registrarVencidas(vencidas, inicio);
  }

  const anotarFila = (erro: unknown, inicio: number) =>
    registrar({
      evento: "fila",
      arquivo: "trabalhos.ts",
      nome: null,
      canal: "trabalho",
      codigo: "indisponivel",
      duracao_ms: Math.round(performance.now() - inicio),
      request_id: fontes.ids.novo(),
      falha: descreverFalha(erro),
    });

  return {
    async executar() {
      await executar();
    },
    excluirAgora: (titular, motivo) => eliminacao.excluirAgora(titular, motivo),
    limpar,
    async disparar() {
      const inicio = performance.now();
      try {
        await executar();
      } catch (erro) {
        anotarFila(erro, inicio);
      }
    },
    async atender(pedido, segredo, despacharCorreio) {
      const inicio = performance.now();
      const cabecalhos = { "cache-control": "no-store" };
      // A resposta não diz nada sobre contas nem trabalhos: só o código.
      let status: number = recusaDoAgendador(pedido, segredo) ?? 204;
      if (status === 204) {
        const limparHoje = horaDaLimpeza(relogio.agora());
        try {
          fontes.manterDiagnostico?.(limparHoje);
        } catch {
          // O agendador atende mesmo se o diagnóstico não puder ser agendado.
        }
        try {
          const comecou = Date.parse(relogio.agora());
          const vencido = await executar(
            { verificarCorreio: Boolean(despacharCorreio), verificarExclusoes: true },
            comecou,
          );
          if (vencido.exclusoes) {
            await eliminacao.executar();
            // As revogações que a exclusão acabou de planejar saem na mesma visita, se couberem
            // na janela dela.
            await executar({}, comecou);
          }
          const agora = relogio.agora();
          if (horaDaLimpeza(agora)) {
            await avisarPrevisoesVencidas();
            try {
              if (definicaoDeAtividade) await calcularAtividade(definicaoDeAtividade, agora);
            } finally {
              await limpar();
            }
          } else await apagarChavesSemTitular();
          if (vencido.correio) await despacharCorreio?.();
        } catch (erro) {
          anotarFila(erro, inicio);
          status = 503;
        }
      }
      return new Response(null, { status, headers: cabecalhos });
    },
  };
}
