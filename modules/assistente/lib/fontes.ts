import type { Id } from "@app/base/identificadores";
import { conexoesParaIa } from "@app/conexoes/servidor";
import type { AcessoDaOperacao, Contexto } from "@app/servidor/modulo";
import { chaveDaFonte, type Fonte } from "../dominio.ts";
import type { PoliticaDaIa, ResultadoDaProcura } from "./politica.ts";

export interface FonteDisponivel {
  fonte: Fonte;
  titulo: string;
  dados: string;
  geracao: number | null;
  modulo?: string;
  acesso?: AcessoDaOperacao;
  ler?: (
    contexto: Contexto,
    registros: readonly Id[],
    pergunta?: string,
  ) => Promise<string | readonly string[] | null>;
  procurar?: (contexto: Contexto, pergunta: string) => Promise<ResultadoDaProcura>;
  referenciar?: (
    contexto: Contexto,
    registro: Id,
  ) => Promise<{ titulo: string; destino: string } | null>;
}

export async function fontesDisponiveis(
  politica: PoliticaDaIa,
  contexto: Contexto,
  travar = false,
): Promise<FonteDisponivel[]> {
  const contas = await conexoesParaIa(contexto, travar);
  return [
    ...politica.fontes.map(({ modulo, titulo, dados, acesso, ler, procurar, referenciar }) => ({
      fonte: { modulo },
      titulo,
      dados,
      geracao: null,
      modulo,
      ...(acesso && { acesso }),
      ...(ler && { ler }),
      ...(procurar && { procurar }),
      ...(referenciar && { referenciar }),
    })),
    ...contas.map(({ id, servico, rotulo, geracao, permissoes }) => {
      const conector = politica.conexoes.find((item) => item.servico === servico);
      return {
        fonte: { conexao: id },
        titulo: rotulo,
        dados: conector?.dados ?? "Conteúdo disponibilizado por esta conexão.",
        geracao,
        ...(conector?.modulo && { modulo: conector.modulo }),
        ...(conector?.acesso && { acesso: conector.acesso }),
        ...(conector &&
          permissoes.includes(conector.permissao) && {
            ler: (ctx: Contexto, registros: readonly Id[]) =>
              conector.ler(ctx, { conexao: id, registros }),
            ...(conector.referenciar && {
              referenciar: (ctx: Contexto, registro: Id) =>
                conector.referenciar?.(ctx, { conexao: id, registro }) ?? Promise.resolve(null),
            }),
            ...(conector.procurar && {
              procurar: (ctx: Contexto, pergunta: string) =>
                conector.procurar?.(ctx, { conexao: id, pergunta }) ?? Promise.resolve([]),
            }),
          }),
      };
    }),
  ];
}

export type Permissao = {
  id: Id;
  source_module: string | null;
  connection_id: string | null;
  connection_generation: number | null;
  policy: string;
  enabled: boolean;
  version: number;
};

export async function permissoesDaIa({ banco, titular }: Contexto, travar = false) {
  let consulta = banco
    .selectFrom("ai_permissions")
    .selectAll()
    .where("owner_id", "=", titular)
    .orderBy("id");
  if (travar) consulta = consulta.forShare();
  return (await consulta.execute()) as Permissao[];
}

export function corresponde(permissao: Permissao, { fonte }: FonteDisponivel): boolean {
  return "modulo" in fonte
    ? permissao.source_module === fonte.modulo
    : permissao.connection_id === fonte.conexao;
}

export function fonteEstaAutorizada(
  permissao: Permissao | undefined,
  disponivel: FonteDisponivel,
  politica?: string,
): permissao is Permissao {
  return Boolean(
    disponivel.ler &&
      permissao?.enabled &&
      permissao.policy === politica &&
      permissao.connection_generation === disponivel.geracao,
  );
}

export function porFonte(fontes: readonly FonteDisponivel[]) {
  return new Map(fontes.map((disponivel) => [chaveDaFonte(disponivel.fonte), disponivel]));
}
