/** O que a tela de Contas e conexões lê. Nenhuma credencial passa por aqui. */
import type { Consulta, Contexto } from "@app/servidor/modulo";
import type { Contas } from "../contrato.ts";
import { semEntrada } from "../contrato.ts";
import { acessoConcedido, situacaoNaTela } from "../dominio.ts";
import { calendariosAtrasados } from "./eventos-google.ts";
import { GOOGLE } from "./google-constantes.ts";
import { type LinhaDeConexao, listarConexoes } from "./linhas.ts";
import type { Provedor } from "./provedor.ts";

interface Linhas {
  conexoes: LinhaDeConexao[];
  permissoes: {
    connection_id: string;
    permission: string;
    disabled_at: Date | null;
    granted: boolean;
  }[];
  abertos: { service: string; connection_id: string | null }[];
  atrasados: Awaited<ReturnType<typeof calendariosAtrasados>>;
}

export async function carregarContas(contexto: Contexto): Promise<Linhas> {
  const { banco, titular, agora } = contexto;
  const permissoes = await banco
    .selectFrom("connection_permissions")
    .select(["connection_id", "permission", "disabled_at", "granted"])
    .where("owner_id", "=", titular)
    .execute();
  const abertos = await banco
    .selectFrom("connection_requests")
    .select(["service", "connection_id"])
    .where("owner_id", "=", titular)
    .where("expires_at", ">", agora)
    .execute();
  return {
    conexoes: await listarConexoes({ banco, titular, agora }),
    permissoes: permissoes as Linhas["permissoes"],
    abertos: abertos as Linhas["abertos"],
    atrasados: await calendariosAtrasados(contexto),
  };
}

export function montarContas(
  provedores: ReadonlyMap<string, Provedor>,
  { conexoes, permissoes, abertos, atrasados }: Linhas,
): Contas {
  const apresentar = (servico: string) => {
    const provedor = provedores.get(servico);
    return {
      servico,
      nome: provedor?.nome ?? servico,
      descricao: provedor?.descricao ?? "",
      ...(provedor?.icone && { icone: provedor.icone }),
    };
  };
  const novos = new Set(abertos.filter((a) => !a.connection_id).map((a) => a.service));
  return {
    servicos: [...provedores.values()].map((provedor) => ({
      ...apresentar(provedor.servico),
      entrada: provedor.porChave ? ("chave" as const) : ("autorizacao" as const),
      ...(provedor.porChave && {
        permissoes: provedor.permissoes.map(({ id, nome }) => ({ id, nome })),
      }),
    })),
    conexoes: conexoes.map((conexao) => {
      const doProvedor = provedores.get(conexao.servico)?.permissoes ?? [];
      const concedidas = permissoes
        .filter((linha) => linha.connection_id === conexao.id && linha.granted)
        .map((linha) => linha.permission);
      const lista = doProvedor.map(({ id, nome }) => ({
        id,
        nome,
        concedida: concedidas.includes(id),
        ...(permissoes.some(
          (linha) =>
            linha.connection_id === conexao.id &&
            linha.permission === id &&
            linha.disabled_at !== null,
        ) && { desligada: true }),
      }));
      const situacao = situacaoNaTela(conexao, {
        // Fechar o navegador durante a reconexão preserva a indicação da perda.
        autorizando:
          conexao.situacao !== "precisa_reconectar" &&
          abertos.some((a) => a.connection_id === conexao.id),
        faltando: lista.filter(
          (permissao) =>
            !permissao.concedida &&
            !permissao.desligada &&
            !doProvedor.find((p) => p.id === permissao.id)?.opcional,
        ).length,
      });
      // Conta parada já diz por quê; os calendários dela não se repetem embaixo.
      const emAtraso =
        situacao === "precisa_reconectar" || situacao === "desconectando"
          ? []
          : atrasados.flatMap(({ conexao: dona, nome, desde }) =>
              dona === conexao.id && nome !== null ? [{ nome, desde }] : [],
            );
      return {
        id: conexao.id,
        version: conexao.versao,
        ...apresentar(conexao.servico),
        ...(provedores.get(conexao.servico)?.simulado && { envio_simulado: true }),
        rotulo: conexao.rotulo,
        situacao,
        motivo: conexao.servico === GOOGLE ? null : conexao.motivo,
        acesso: acessoConcedido(
          doProvedor,
          lista
            .filter((permissao) => permissao.concedida && !permissao.desligada)
            .map((permissao) => permissao.id),
        ),
        permissoes: lista,
        conectadaEm: conexao.conectadaEm,
        atualizadaEm: conexao.atualizadaEm,
        ...(emAtraso.length && { calendariosAtrasados: emAtraso }),
      };
    }),
    conectando: [...novos].map(apresentar),
  };
}

export const consultaDeContas = (
  provedores: ReadonlyMap<string, Provedor>,
): Consulta<object, Linhas> => ({
  // Quais serviços a pessoa ligou é assunto dela: cliente de fora não lê.
  soNoAplicativo: true,
  entrada: semEntrada,
  carregar: carregarContas,
  montar: (linhas) => montarContas(provedores, linhas),
});
