/**
 * O que a tela do Mac sabe do envio: em que pé a fila está e o que espera uma escolha. Lê a visão
 * do motor e devolve a escolha como comando novo; nada se descarta antes dela.
 */
import { catalogoLocalDaAgenda, mudancasDaAgendaPresas } from "@app/agenda/local";
import { type CapturaPresa, ehDeCaptura, presasDoMotor } from "@app/captura/local";
import type { RascunhoNaFila } from "@app/cliente/envio";
import { catalogoLocalDeHabitos, marcasNaFila } from "@app/habitos/local";
import { catalogoLocalDeNotas, ehDeNota, presasDeNotas } from "@app/notas/local";
import { catalogoLocalDeProjetos } from "@app/projetos/local";
import type { CicloDeSincronizacao } from "@app/sync/ciclo";
import { deCopiaRefeita, type Motor, type Resultado, type Visao } from "@app/sync/motor";
import { colunaDoQuadro, SITUACOES, type Situacao } from "@app/tarefas/dominio";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import type { CapturasNoServico, TextoNoServico } from "./capturas-no-envio.ts";
import {
  type ConflitoParaResolver,
  ehComandoDeProjeto,
  escolhasDaFila,
  escolhasDosProjetos,
  presasDeProjetos,
} from "./escolhas-da-fila.ts";

export type SituacaoDoEnvio =
  "em_dia" | "sem_internet" | "enviando" | "esperando" | "precisa_de_voce";

export interface ResumoDoEnvio {
  situacao: SituacaoDoEnvio;
  /** Mudanças guardadas neste Mac que só dependem do envio. */
  esperando: number;
  ultimaLeitura: string | null;
  proximaTentativa: number | null;
  conflitos: ConflitoParaResolver[];
  rascunhos: (RascunhoNaFila & { titulo: string | null })[];
  /** Tarefas paradas que se resolvem na própria lista. */
  paradas: number;
  /** Marcas de hábito paradas, que se resolvem na tela Hábitos. Ausente sem nenhuma. */
  marcasParadas?: number;
  /** Mudanças da Agenda paradas, que se resolvem na tela Agenda. Ausente sem nenhuma. */
  compromissosParados?: number;
  /** Capturas e notas que o serviço não levou e que não se resolvem escolhendo um lado. */
  capturas: PresaNaFila[];
}

/** Uma nota ou um projeto preso usa o cartão da captura, com o nome dele. */
type TipoDoProjeto = "projeto" | "projeto_da_tarefa" | "vinculo_de_projeto";
export type TipoDaFila = "tarefa" | "captura" | "nota" | "caderno" | TipoDoProjeto;
export type PresaNaFila = CapturaPresa & {
  sobre?: "nota" | "projeto";
  tipoDaFila?: "nota" | "caderno" | TipoDoProjeto;
};

export type CamposDaNovaTarefa = {
  title: string;
  description: string;
  due_on: string | null;
  due_time?: string | null;
};

export interface EnvioNaTela {
  /** Nulo antes da primeira leitura da fila. O mesmo objeto enquanto nada muda. */
  resumo(): ResumoDoEnvio | null;
  observar(ouvir: () => void): () => void;
  tentarAgora(): void;
  resolverConflito(
    conflito: ConflitoParaResolver,
    escolhas: Record<string, "meu" | "outro">,
  ): Promise<void>;
  descartarRascunho(id: string, tipo?: TipoDaFila): Promise<void>;
  criarDeNovo(id: string, campos: CamposDaNovaTarefa): Promise<void>;
}

export interface FonteDoEnvio {
  visao(): Promise<Visao>;
  registrar: Motor["registrar"];
  resolver: Motor["resolver"];
  retomar: CicloDeSincronizacao["retomar"];
  emCurso: CicloDeSincronizacao["emCurso"];
  proximaTentativa: CicloDeSincronizacao["proximaTentativa"];
  ultimaLeitura(): Promise<string | null>;
  capturas?: CapturasNoServico;
}

const PARADAS = new Set(["conflito", "corrigir", "atencao", "conferir", "defeito"]);

export function criarEnvioNaTela(
  fonte: FonteDoEnvio,
  semRede: () => boolean,
  aoEscolher: () => Promise<void> = async () => {},
) {
  const ouvintes = new Set<() => void>();
  // Só na memória: a tarefa excluída sai da cópia, e o rascunho ainda precisa dizer qual era.
  const titulos = new Map<string, string>();
  let resumo: ResumoDoEnvio | null = null;
  let escrito = "";
  let ultimo: Resultado["situacao"] | null = null;
  let pedido = 0;
  /** O outro texto de cada conflito de captura, lido uma vez por operação recusada. */
  const outros = new Map<string, TextoNoServico>();

  async function outroTexto(id: string, operacao: string) {
    const lido = outros.get(operacao);
    if (lido) return lido;
    // Sem o serviço, a captura fica na lista das presas, com o texto à vista.
    const novo = await fonte.capturas?.ler(id).catch(() => null);
    if (novo) outros.set(operacao, novo);
    return novo ?? null;
  }

  async function capturasDaFila(visao: Visao) {
    const conflitos: ConflitoParaResolver[] = [];
    const presas: CapturaPresa[] = [];
    for (const presa of presasDoMotor(visao)) {
      const { id, operacao, emConflito, texto, momento, outroMomento } = presa;
      const outro = emConflito && operacao ? await outroTexto(id, operacao) : null;
      if (!outro || !operacao || texto === null) {
        presas.push(presa);
        continue;
      }
      const depois = visao.pendencias.some(
        (p) => p.entityId === id && p.operationId !== operacao && p.command === "converterCaptura",
      );
      conflitos.push({
        id,
        titulo: "Captura",
        operacao,
        visto: null,
        captura: outro,
        ...(depois && { aviso: "A conversão pedida depois não saiu. Peça de novo." }),
        campos: [
          {
            campo: "text",
            rotulo: "Texto",
            meu: texto,
            meuMomento: momento,
            outro: outro.text,
            outroMomento,
          },
        ],
      });
    }
    return { conflitos, presas };
  }

  async function atualizar() {
    const meu = ++pedido;
    const [visao, ultimaLeitura] = await Promise.all([fonte.visao(), fonte.ultimaLeitura()]);
    const deCapturas = await capturasDaFila(visao);
    // A leitura que começou antes não cobre a que começou depois.
    if (meu !== pedido) return;
    for (const { type, entity_id, fields } of visao.registros) {
      if (type === "tarefa" && typeof fields.title === "string")
        titulos.set(entity_id, fields.title);
    }
    const { conflitos: deTarefas, rascunhos } = escolhasDaFila(visao);
    const conflitos = [...deTarefas, ...deCapturas.conflitos, ...escolhasDosProjetos(visao)];
    const emConflito = new Set(
      conflitos.map(({ id, captura, tipo }) => `${captura ? "captura" : (tipo ?? "tarefa")}~${id}`),
    );
    const deProjetos = presasDeProjetos(visao);
    const chave = ({ command, entityId }: Visao["pendencias"][number]) => {
      const tipo = ehDeCaptura(command)
        ? "captura"
        : ehDeNota(command)
          ? "nota"
          : Object.hasOwn(catalogoLocalDeHabitos, command)
            ? "habito"
            : Object.hasOwn(catalogoLocalDeTarefas, command)
              ? "tarefa"
              : (catalogoLocalDeProjetos[command]?.type ?? command);
      return `${tipo}~${entityId}`;
    };
    const marcas = marcasNaFila(visao);
    const marcasParadas = marcas.filter(({ presa }) => presa).length;
    const deMarca = new Set(marcas.map(({ operacao }) => operacao));
    const daAgenda = mudancasDaAgendaPresas(visao);
    const compromissosParados = new Set(daAgenda.map(({ id }) => id)).size;
    // Uma captura guardada e ainda não solta só espera o envio: a fila a solta sozinha. O vínculo
    // que espera a tarefa dele, também.
    const soEsperaEnvio = (pendencia: Visao["pendencias"][number]) =>
      pendencia.estado === "conferir" &&
      (ehDeCaptura(pendencia.command) ||
        ehDeNota(pendencia.command) ||
        ehComandoDeProjeto(pendencia.command) ||
        Object.hasOwn(catalogoLocalDaAgenda, pendencia.command)) &&
      !deCopiaRefeita(pendencia);
    const presas = new Set(
      visao.pendencias
        .filter((p) => PARADAS.has(p.estado) && !soEsperaEnvio(p) && !deMarca.has(p.operationId))
        // O que é da Agenda aparece na própria tela dela.
        .filter((p) => !Object.hasOwn(catalogoLocalDaAgenda, p.command))
        .map(chave),
    );
    const esperando = visao.pendencias.filter(
      (p) => (p.estado === "pendente" || soEsperaEnvio(p)) && !presas.has(chave(p)),
    ).length;
    // Descartar um rascunho leva o que estiver preso no mesmo registro: o conflito vem antes.
    const soltos = rascunhos.filter(({ id }) => !emConflito.has(`tarefa~${id}`));
    const notas: PresaNaFila[] = (["nota", "caderno"] as const).flatMap((tipoDaFila) =>
      presasDeNotas({
        ...visao,
        pendencias: visao.pendencias.filter(
          (pendencia) => catalogoLocalDeNotas[pendencia.command]?.type === tipoDaFila,
        ),
      }).map((presa) => ({
        ...presa,
        sobre: "nota" as const,
        tipoDaFila,
        emConflito: false,
        destino: null,
        outroMomento: null,
      })),
    );
    const capturas = new Set(
      visao.pendencias
        .filter(
          ({ command }) => ehDeCaptura(command) || ehDeNota(command) || ehComandoDeProjeto(command),
        )
        .map(chave),
    );
    const paradas = [...presas].filter((id) => !emConflito.has(id) && !capturas.has(id)).length;
    const semInternet = semRede() || ultimo === "sem_rede";
    const situacao: SituacaoDoEnvio =
      presas.size ||
      soltos.length ||
      deCapturas.presas.length ||
      notas.length ||
      deProjetos.length ||
      marcasParadas ||
      compromissosParados
        ? "precisa_de_voce"
        : semInternet
          ? "sem_internet"
          : !esperando
            ? "em_dia"
            : fonte.emCurso()
              ? "enviando"
              : "esperando";
    const novo: ResumoDoEnvio = {
      situacao,
      esperando,
      ultimaLeitura,
      proximaTentativa: fonte.proximaTentativa(),
      conflitos,
      rascunhos: soltos.map((rascunho) => ({
        ...rascunho,
        titulo: titulos.get(rascunho.id) ?? null,
      })),
      paradas,
      ...(marcasParadas && { marcasParadas }),
      ...(compromissosParados && { compromissosParados }),
      capturas: [...deCapturas.presas, ...notas, ...deProjetos],
    };
    const texto = JSON.stringify(novo);
    if (texto === escrito) return;
    escrito = texto;
    resumo = novo;
    for (const ouvir of ouvintes) ouvir();
  }

  async function depoisDeEscolher() {
    await aoEscolher();
    await atualizar();
    void fonte.retomar();
  }

  const envio: EnvioNaTela = {
    resumo: () => resumo,
    observar(ouvir) {
      ouvintes.add(ouvir);
      return () => {
        ouvintes.delete(ouvir);
      };
    },
    tentarAgora() {
      void fonte.retomar();
    },
    async resolverConflito(conflito, escolhas) {
      const { captura, tipo = "tarefa" } = conflito;
      if (captura) {
        const lado = escolhas.text;
        if (!lado) throw new Error("Escolha um dos textos antes de salvar.");
        const meu = conflito.campos[0]?.meu;
        // O texto deste Mac só sai da fila depois de o serviço o aceitar.
        if (lado === "meu") {
          const recibo = await fonte.capturas?.gravarTexto(conflito.id, captura, String(meu));
          if (recibo?.result !== "applied") {
            outros.delete(conflito.operacao);
            await atualizar();
            throw new Error("A captura mudou de novo. Confira os textos.");
          }
        }
        await fonte.resolver(conflito.id, { tipo: "descartar" }, "captura");
        await depoisDeEscolher();
        return;
      }
      if (conflito.acaoDaFila) {
        const escolha = escolhas.acao;
        if (!escolha) throw new Error("Escolha o que fazer antes de salvar.");
        if (conflito.acaoDaFila === "exclusao" && escolha === "meu") {
          await fonte.resolver(
            conflito.id,
            {
              tipo: "enviar",
              operacao: conflito.operacao,
              visto: conflito.visto,
            },
            tipo,
          );
        } else if (escolha === "outro") {
          const resolucao =
            conflito.acaoDaFila === "exclusao" && conflito.exclusaoOperacao
              ? {
                  tipo: "descartar_exclusao" as const,
                  operacao: conflito.operacao,
                  exclusao: conflito.exclusaoOperacao,
                  visto: conflito.visto,
                }
              : {
                  tipo: "descartar_primeira" as const,
                  operacao: conflito.operacao,
                  visto: conflito.visto,
                };
          await fonte.resolver(conflito.id, resolucao, tipo);
        } else {
          throw new Error("Essa alteração não pode ser enviada como está.");
        }
        await depoisDeEscolher();
        return;
      }
      const ladoDoMovimento = conflito.movimentoSituacao
        ? (escolhas.status ?? escolhas.board_move)
        : undefined;
      if (
        conflito.movimentoSituacao &&
        escolhas.status &&
        escolhas.board_move &&
        escolhas.status !== escolhas.board_move
      )
        throw new Error("Escolha situação e movimento do mesmo aparelho.");
      const temDia = conflito.campos.some(({ campo }) => campo === "due_on");
      const temHora = conflito.campos.some(({ campo }) => campo === "due_time");
      if (temDia && temHora && escolhas.due_on !== escolhas.due_time)
        throw new Error("Escolha dia e hora do mesmo aparelho.");
      const correcoes = Object.fromEntries(
        conflito.campos.map(({ campo, meu, outro, meuIndisponivel }) => {
          const lado =
            escolhas[campo] ??
            (campo === "status" || campo === "board_move" ? ladoDoMovimento : undefined);
          if (!lado) throw new Error("Escolha todos os campos antes de salvar.");
          if (lado === "meu" && meuIndisponivel)
            throw new Error("Escolha uma alteração que possa ser aplicada.");
          if (
            campo === "board_move" &&
            lado === "meu" &&
            meu &&
            typeof meu === "object" &&
            !Array.isArray(meu)
          ) {
            const status = conflito.visto?.fields.status;
            const origem =
              typeof status === "string" && (SITUACOES as readonly string[]).includes(status)
                ? colunaDoQuadro(status as Situacao)
                : null;
            if (!origem) throw new Error("Essa tarefa não pode ser movida.");
            return [campo, { ...meu, source_column: origem }];
          }
          return [campo, lado === "meu" ? meu : outro];
        }),
      );
      await fonte.resolver(
        conflito.id,
        {
          tipo: "enviar",
          operacao: conflito.operacao,
          visto: conflito.visto,
          correcoes,
        },
        tipo,
      );
      await depoisDeEscolher();
    },
    async descartarRascunho(id, tipo = "tarefa") {
      await fonte.resolver(id, { tipo: "descartar" }, tipo);
      await depoisDeEscolher();
    },
    async criarDeNovo(id, campos) {
      // Primeiro a tarefa nova: se algo falhar no meio, o texto continua guardado.
      await fonte.registrar({ command: "criarTarefa", changes: { ...campos } });
      await fonte.resolver(id, { tipo: "descartar" }, "tarefa");
      await depoisDeEscolher();
    },
  };

  return {
    ...envio,
    atualizar,
    terminou(resultado: Resultado) {
      ultimo = resultado.situacao;
    },
    encerrar() {
      pedido++;
      ouvintes.clear();
    },
  };
}
