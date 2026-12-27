/**
 * O que a tela do Mac sabe do envio: em que pé a fila está e o que espera uma escolha. Lê a visão
 * do motor e devolve a escolha como comando novo; nada se descarta antes dela.
 */
import type { RascunhoNaFila } from "@app/cliente/envio";
import { marcasNaFila } from "@app/habitos/local";
import type { CicloDeSincronizacao } from "@app/sync/ciclo";
import type { Motor, Resultado, Visao } from "@app/sync/motor";
import { type ConflitoParaResolver, escolhasDaFila } from "./escolhas-da-fila.ts";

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
}

export type CamposDaNovaTarefa = { title: string; description: string; due_on: string | null };

export interface EnvioNaTela {
  /** Nulo antes da primeira leitura da fila. O mesmo objeto enquanto nada muda. */
  resumo(): ResumoDoEnvio | null;
  observar(ouvir: () => void): () => void;
  tentarAgora(): void;
  resolverConflito(
    conflito: ConflitoParaResolver,
    escolhas: Record<string, "meu" | "outro">,
  ): Promise<void>;
  descartarRascunho(id: string): Promise<void>;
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

  async function atualizar() {
    const meu = ++pedido;
    const [visao, ultimaLeitura] = await Promise.all([fonte.visao(), fonte.ultimaLeitura()]);
    // A leitura que começou antes não cobre a que começou depois.
    if (meu !== pedido) return;
    for (const { entity_id, fields } of visao.registros) {
      if (typeof fields.title === "string") titulos.set(entity_id, fields.title);
    }
    const { conflitos, rascunhos } = escolhasDaFila(visao);
    const emConflito = new Set(conflitos.map(({ id }) => id));
    const marcas = marcasNaFila(visao);
    const marcasParadas = marcas.filter(({ presa }) => presa).length;
    const deMarca = new Set(marcas.map(({ operacao }) => operacao));
    const presas = new Set(
      visao.pendencias
        .filter(({ estado, operationId }) => PARADAS.has(estado) && !deMarca.has(operationId))
        .map(({ entityId }) => entityId),
    );
    const esperando = visao.pendencias.filter(
      ({ estado, entityId }) => estado === "pendente" && !presas.has(entityId),
    ).length;
    // Descartar um rascunho leva o que estiver preso no mesmo registro: o conflito vem antes.
    const soltos = rascunhos.filter(({ id }) => !emConflito.has(id));
    const paradas = [...presas].filter((id) => !emConflito.has(id)).length;
    const semInternet = semRede() || ultimo === "sem_rede";
    const situacao: SituacaoDoEnvio =
      presas.size || soltos.length || marcasParadas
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
      const correcoes = Object.fromEntries(
        conflito.campos.map(({ campo, meu, outro }) => {
          const lado = escolhas[campo];
          if (!lado) throw new Error("Escolha todos os campos antes de salvar.");
          return [campo, lado === "meu" ? meu : outro];
        }),
      );
      await fonte.resolver(conflito.id, {
        tipo: "enviar",
        operacao: conflito.operacao,
        visto: conflito.visto,
        correcoes,
      });
      await depoisDeEscolher();
    },
    async descartarRascunho(id) {
      await fonte.resolver(id, { tipo: "descartar" });
      await depoisDeEscolher();
    },
    async criarDeNovo(id, campos) {
      // Primeiro a tarefa nova: se algo falhar no meio, o texto continua guardado.
      await fonte.registrar({ command: "criarTarefa", changes: { ...campos } });
      await fonte.resolver(id, { tipo: "descartar" });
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
