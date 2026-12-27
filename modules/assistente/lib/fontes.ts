import type { Id } from "@app/base/identificadores";
import { conexoesParaIa } from "@app/conexoes/servidor";
import type { Contexto } from "@app/servidor/modulo";
import { chaveDaFonte, type Fonte } from "../dominio.ts";
import type { PoliticaDaIa } from "./politica.ts";

export interface FonteDisponivel {
  fonte: Fonte;
  titulo: string;
  dados: string;
  geracao: number | null;
  ler?: (
    contexto: Contexto,
    registros: readonly Id[],
  ) => Promise<string | readonly string[] | null>;
}

export async function fontesDisponiveis(
  politica: PoliticaDaIa,
  contexto: Contexto,
  travar = false,
): Promise<FonteDisponivel[]> {
  const contas = await conexoesParaIa(contexto, travar);
  return [
    ...politica.fontes.map(({ modulo, titulo, dados, ler }) => ({
      fonte: { modulo },
      titulo,
      dados,
      geracao: null,
      ...(ler && { ler }),
    })),
    ...contas.map(({ id, servico, rotulo, geracao, permissoes }) => {
      const conector = politica.conexoes.find((item) => item.servico === servico);
      return {
        fonte: { conexao: id },
        titulo: rotulo,
        dados: conector?.dados ?? "Conteúdo disponibilizado por esta conexão.",
        geracao,
        ...(conector &&
          permissoes.includes(conector.permissao) && {
            ler: (ctx: Contexto, registros: readonly Id[]) =>
              conector.ler(ctx, { conexao: id, registros }),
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
