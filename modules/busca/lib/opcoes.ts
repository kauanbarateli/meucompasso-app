/** O que a janela mostra como uma lista só, para as setas atravessarem os grupos. */
import type { RespostaDaBusca, RespostaDosRecentes } from "../contrato.ts";
import type { Parte } from "../dominio.ts";

export type Destino = { tela: string; parametro: string };

export type Opcao =
  | {
      tipo: "item";
      chave: string;
      registro: { tipo: string; id: string };
      destino: Destino;
      titulo: readonly Parte[];
      trecho: readonly Parte[];
      origem: string | null;
    }
  | { tipo: "mais"; chave: string; grupo: string; rotulo: string };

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
        titulo: [{ texto: item.titulo, destaque: false }],
        trecho: [],
        origem: item.grupo,
      })),
    },
  ];
}
