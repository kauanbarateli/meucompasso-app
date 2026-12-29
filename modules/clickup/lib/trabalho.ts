import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  lerIdentidadeClickUp,
  lerPaginaClickUp,
  type PaginaClickUp,
  type TransporteClickUp,
} from "@app/conectores/clickup/tarefas";
import { agendar, type Contexto, type Ler, type Trabalho } from "@app/servidor/modulo";
import {
  type AutorizarPersistencia,
  abandonarCarga,
  CONSULTAR_TAREFAS,
  gravarPaginaPersistida,
} from "./persistencia.ts";

export const CARREGAR = "carregarTarefasClickUp";
/** Entre uma lista publicada e a próxima carga que nós mesmos pedimos, na mesma conexão. */
export const INTERVALO_ENTRE_CARGAS_MS = 60_000;
export interface PortasDaCarga extends AutorizarPersistencia {
  comAcessoDoConector(
    ler: Ler,
    alvo: { conexao: Id; permissao: string },
    usar: (acesso: string, geracao: number) => Promise<void>,
  ): Promise<boolean>;
  informarRevogacao(contexto: Contexto, conexao: Id, geracao: number): Promise<boolean>;
}

type Preparo =
  | { situacao: "ignorar" }
  | { situacao: "aguardar"; conexao: Id; segundos: number }
  | { situacao: "revogada"; conexao: Id; geracao: number }
  | { situacao: "sem_acesso"; conexao: Id; geracao: number; workspace: string }
  | {
      situacao: "pagina";
      conexao: Id;
      geracao: number;
      workspace: string;
      pagina: number;
      responsavel: string;
      dados: PaginaClickUp;
    };

export function trabalhoDaCarga(
  portas: PortasDaCarga,
  ids: GeradorDeIds,
  transportar: TransporteClickUp,
): Trabalho<Preparo> & {
  desistir(contexto: Contexto, alvo: { tipo: string; id: Id }): Promise<void>;
} {
  return {
    async desistir(contexto, alvo) {
      if (alvo.tipo === CARREGAR) await abandonarCarga(contexto, alvo.id);
    },
    async preparar(alvo, ler) {
      if (alvo.tipo !== CARREGAR) return { situacao: "ignorar" };
      const carga = await ler(({ banco, titular }) =>
        banco
          .selectFrom("clickup_loads")
          .select(["connection_id", "workspace_id", "generation", "next_page", "closed_since"])
          .where("owner_id", "=", titular)
          .where("id", "=", alvo.id)
          .executeTakeFirst(),
      );
      if (!carga) return { situacao: "ignorar" };
      const conexao = carga.connection_id as Id;
      const resposta: { valor: Preparo; espera: number | null } = {
        valor: { situacao: "ignorar" },
        espera: null,
      };
      await portas.comAcessoDoConector(
        ler,
        { conexao, permissao: CONSULTAR_TAREFAS },
        async (acesso, geracao) => {
          if (geracao !== carga.generation) return;
          const pedido = { acesso, transportar, sinal: AbortSignal.timeout(10_000) };
          const identidade = await lerIdentidadeClickUp(pedido);
          if (identidade.situacao === "limite") {
            resposta.espera = identidade.esperarSegundos ?? 60;
            return;
          }
          if (identidade.situacao === "revogada") {
            resposta.valor = { situacao: "revogada", conexao, geracao };
            return;
          }
          const pagina = await lerPaginaClickUp({
            ...pedido,
            workspace: carga.workspace_id,
            responsavel: identidade.dados,
            pagina: carga.next_page,
            fechadasDesde: new Date(carga.closed_since).toISOString(),
          });
          if (pagina.situacao === "limite") {
            resposta.espera = pagina.esperarSegundos ?? 60;
            return;
          }
          if (pagina.situacao === "revogada") {
            // A chave acabou de responder quem é: a recusa é só deste espaço de trabalho.
            resposta.valor = {
              situacao: "sem_acesso",
              conexao,
              geracao,
              workspace: carga.workspace_id,
            };
            return;
          }
          resposta.valor = {
            situacao: "pagina",
            conexao,
            geracao,
            workspace: carga.workspace_id,
            pagina: carga.next_page,
            responsavel: identidade.dados,
            dados: pagina.dados,
          };
        },
      );
      if (resposta.espera !== null)
        return { situacao: "aguardar", conexao, segundos: resposta.espera };
      return resposta.valor;
    },
    async gravar(contexto, alvo, _acoes, preparado) {
      // Toda saída sem um próximo trabalho leva a carga junto: a geração mudou, o acesso acabou.
      if (preparado.situacao === "ignorar") return abandonarCarga(contexto, alvo.id);
      if (preparado.situacao === "aguardar") {
        await agendar(contexto, {
          id: ids.novo(),
          modulo: "clickup",
          tipo: CARREGAR,
          entidade: alvo.id,
          conta: preparado.conexao,
          para: instante(
            new Date(
              Date.parse(contexto.agora) + Math.max(1, preparado.segundos) * 1000,
            ).toISOString(),
          ),
        });
        return;
      }
      if (preparado.situacao === "revogada") {
        await abandonarCarga(contexto, alvo.id);
        await portas.informarRevogacao(contexto, preparado.conexao, preparado.geracao);
        return;
      }
      if (preparado.situacao === "sem_acesso") {
        await abandonarCarga(contexto, alvo.id);
        // Sem `publicarConteudo`: nada chegou, e a "Última atualização" não pode andar.
        const geracao = await portas.geracaoDoConteudo(contexto, {
          conexao: preparado.conexao,
          permissao: CONSULTAR_TAREFAS,
        });
        if (geracao === preparado.geracao)
          await contexto.banco
            .updateTable("clickup_catalog")
            .set({ no_access: true })
            .where("owner_id", "=", contexto.titular)
            .where("connection_id", "=", preparado.conexao)
            .where("workspace_id", "=", preparado.workspace)
            .where("kind", "=", "workspace")
            .execute();
        return;
      }
      const gravada = await gravarPaginaPersistida(
        contexto,
        portas,
        ids,
        { conexao: preparado.conexao, geracao: preparado.geracao, workspace: preparado.workspace },
        preparado.pagina,
        preparado.dados,
        alvo.id,
        preparado.responsavel,
      );
      if (!gravada) return abandonarCarga(contexto, alvo.id);
      if (preparado.dados.proxima !== null) {
        await agendar(contexto, {
          id: ids.novo(),
          modulo: "clickup",
          tipo: CARREGAR,
          entidade: alvo.id,
          conta: preparado.conexao,
        });
      }
    },
  };
}

export function agendarCarga(contexto: Contexto, ids: GeradorDeIds, carga: Id, conexao: Id) {
  return agendar(contexto, {
    id: ids.novo(),
    modulo: "clickup",
    tipo: CARREGAR,
    entidade: carga,
    conta: conexao,
  });
}
