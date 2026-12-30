/** O que a janela mostra como uma lista só, para as setas atravessarem os grupos. */
import type { ComandoDeTeclado } from "@app/cliente/comandos";
import type { RespostaDaBusca, RespostaDosRecentes } from "../contrato.ts";
import { casa, type Parte, palavrasDoTermo } from "../dominio.ts";

export type Destino = { tela: string; parametro: string };

export type Opcao =
  | {
      tipo: "item";
      chave: string;
      registro: { tipo: string; id: string };
      destino: Destino;
      documento?: string;
      endereco?: string;
      periodo?: string;
      titulo: readonly Parte[];
      trecho: readonly Parte[];
      origem: string | null;
    }
  | { tipo: "mais"; chave: string; grupo: string; rotulo: string }
  | { tipo: "comando"; chave: string; comando: ComandoDeTeclado; atalho: string | null };

export type Grupo = { chave: string; titulo: string; opcoes: readonly Opcao[] };

export function gruposDosResultados(resposta: RespostaDaBusca, ampliado: boolean): Grupo[] {
  return resposta.grupos.map((grupo) => ({
    chave: grupo.tipo,
    titulo: grupo.nome,
    opcoes: [
      ...grupo.itens.map(
        (item): Opcao => ({
          tipo: "item",
          chave: `${grupo.tipo}-${item.id}`,
          registro: { tipo: grupo.tipo, id: item.id },
          destino: grupo.destino,
          ...(item.documento ? { documento: item.documento } : {}),
          ...(item.endereco ? { endereco: item.endereco } : {}),
          ...(item.periodo ? { periodo: item.periodo } : {}),
          titulo: item.titulo,
          trecho: item.trecho,
          origem: item.origem,
        }),
      ),
      ...(grupo.mais && !ampliado
        ? [
            {
              tipo: "mais" as const,
              chave: `${grupo.tipo}-mais`,
              grupo: grupo.tipo,
              rotulo: `Ver mais em ${grupo.nome}`,
            },
          ]
        : []),
    ],
  }));
}

export function grupoDosRecentes(resposta: RespostaDosRecentes): Grupo[] {
  if (!resposta.itens.length) return [];
  return [
    {
      chave: "recentes",
      titulo: "Acessados recentemente",
      opcoes: resposta.itens.map((item) => ({
        tipo: "item",
        chave: `recente-${item.tipo}-${item.id}`,
        registro: { tipo: item.tipo, id: item.id },
        destino: item.destino,
        ...(item.documento ? { documento: item.documento } : {}),
        ...(item.endereco ? { endereco: item.endereco } : {}),
        ...(item.periodo ? { periodo: item.periodo } : {}),
        titulo: [{ texto: item.titulo, destaque: false }],
        trecho: [],
        origem: item.grupo,
      })),
    },
  ];
}

/** Os comandos, todos sem texto escrito; com texto, os de nome que casa. */
export function grupoDosComandos(
  comandos: readonly ComandoDeTeclado[],
  atalhos: ReadonlyMap<string, string | null>,
  termo: string,
): Grupo[] {
  const termos = palavrasDoTermo(termo);
  const opcoes = comandos
    .filter((comando) => !termo || casa(termos, comando.nome))
    .map(
      (comando): Opcao => ({
        tipo: "comando",
        chave: `comando-${comando.id}`,
        comando,
        atalho: atalhos.get(comando.id) ?? null,
      }),
    );
  return opcoes.length ? [{ chave: "comandos", titulo: "Comandos", opcoes }] : [];
}
