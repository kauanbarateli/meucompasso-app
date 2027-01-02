import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  lerIdentidadeClickUp,
  listarEspacosClickUp,
  listarListasClickUp,
  listarPastasClickUp,
  listarWorkspacesClickUp,
  type ResultadoClickUp,
  type TransporteClickUp,
} from "@app/conectores/clickup/tarefas";
import { agendar, type Contexto, type Trabalho } from "@app/servidor/modulo";
import { sql } from "kysely";
import { CONSULTAR_TAREFAS } from "./persistencia.ts";
import type { PortasDaCarga } from "./trabalho.ts";

export const DESCOBRIR = "descobrirClickUp";
type Entrada = {
  workspace: string;
  tipo: "workspace" | "space" | "list";
  externo: string;
  espaco: string;
  nome: string;
  semAcesso?: boolean;
};
/** Um pedaço que falta ler: o espaço (pastas e listas soltas) ou uma pasta dele. */
type Unidade = { w: string; e: string; p?: string };
/** `fila` ausente: a busca ainda não começou. `trazer`: no fim, as tarefas vêm sozinhas. */
type Andamento = { fila?: Unidade[]; vistos?: string[]; trazer?: true };
/** O que fazer quando a busca pedida com `trazer` termina; vem de quem monta o módulo. */
export type AoTerminarABusca = (
  contexto: Contexto,
  alvo: { conexao: Id; geracao: number },
) => Promise<void>;

/** Uma busca por conexão: a nova toma o lugar da anterior, sem perder o que já se pediu. */
export async function anotarDescoberta(
  { banco, titular, agora }: Pick<Contexto, "banco" | "titular" | "agora">,
  {
    id,
    conexao,
    geracao,
    trazer,
  }: { id: Id; conexao: Id; geracao: number; trazer?: boolean | undefined },
) {
  const anteriores = await banco
    .deleteFrom("clickup_discoveries")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .returning("progress")
    .execute();
  const pedida = trazer || anteriores.some((linha) => (linha.progress as Andamento | null)?.trazer);
  await banco
    .insertInto("clickup_discoveries")
    .values({
      owner_id: titular,
      id,
      connection_id: conexao,
      generation: geracao,
      started_at: agora,
      ...(pedida && { progress: comoJson({ trazer: true }) }),
    })
    .execute();
}

const comoJson = (andamento: Andamento) => sql`${JSON.stringify(andamento)}::jsonb`;
/** Um espaço de trabalho, ou um espaço dele, que a chave não alcança. */
type Negado = { w: string; e: string };
type Preparo =
  | { situacao: "ignorar" }
  | { situacao: "aguardar"; conexao: Id; segundos: number }
  | { situacao: "revogada"; conexao: Id; geracao: number }
  | {
      situacao: "parte";
      conexao: Id;
      geracao: number;
      entradas: Entrada[];
      negados: Negado[];
      fila: Unidade[];
      esperar: number | null;
    };

/** O prazo é de cada execução; passada esta parte dele, não se começa outro pedaço. */
const PRAZO_MS = 30_000;
const COMECAR_ATE_MS = 20_000;

export function trabalhoDaDescoberta(
  portas: PortasDaCarga,
  ids: GeradorDeIds,
  transportar: TransporteClickUp,
  aoTerminar?: AoTerminarABusca,
): Trabalho<Preparo> & {
  desistir(contexto: Contexto, alvo: { tipo: string; id: Id }): Promise<void>;
} {
  /** Sem trabalho que a termine, a tela ficaria "descobrindo" para sempre. */
  async function abandonar({ banco, titular }: Contexto, id: Id) {
    await banco
      .deleteFrom("clickup_discoveries")
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
  }
  /**
   * A chave trocada no meio da busca muda a geração: a busca recomeça com a nova, em vez de
   * ficar pela metade. Falso: não há o que recomeçar.
   */
  async function recomecar(contexto: Contexto, id: Id) {
    const { banco, titular } = contexto;
    const registro = await banco
      .selectFrom("clickup_discoveries")
      .select(["connection_id", "generation", "progress"])
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .forUpdate()
      .executeTakeFirst();
    if (!registro) return false;
    const conexao = registro.connection_id as Id;
    const geracao = await portas.geracaoDoConteudo(contexto, {
      conexao,
      permissao: CONSULTAR_TAREFAS,
    });
    if (geracao === null || geracao === registro.generation) return false;
    if (!(await portas.servicoValido(contexto, conexao))) return false;
    const trazer = (registro.progress as Andamento | null)?.trazer;
    await banco
      .updateTable("clickup_discoveries")
      .set({ generation: geracao, progress: trazer ? comoJson({ trazer }) : null })
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
    await agendarDescoberta(contexto, ids, id, conexao);
    return true;
  }
  return {
    async desistir(contexto, alvo) {
      if (alvo.tipo === DESCOBRIR) await abandonar(contexto, alvo.id);
    },
    async preparar(alvo, ler) {
      if (alvo.tipo !== DESCOBRIR) return { situacao: "ignorar" };
      const descoberta = await ler(({ banco, titular }) =>
        banco
          .selectFrom("clickup_discoveries")
          .select(["connection_id", "generation", "progress"])
          .where("owner_id", "=", titular)
          .where("id", "=", alvo.id)
          .executeTakeFirst(),
      );
      if (!descoberta) return { situacao: "ignorar" };
      const conexao = descoberta.connection_id as Id;
      const andamento = descoberta.progress as Andamento | null;
      const resposta: { valor: Preparo } = { valor: { situacao: "ignorar" } };
      await portas.comAcessoDoConector(
        ler,
        { conexao, permissao: CONSULTAR_TAREFAS },
        async (acesso, geracao) => {
          if (geracao !== descoberta.generation) return;
          const inicio = performance.now();
          const pedido = { acesso, transportar, sinal: AbortSignal.timeout(PRAZO_MS) };
          const entradas: Entrada[] = [];
          const negados: Negado[] = [];
          let esperar: number | null = null;
          let revogada = false;
          const receber = <T>(resultado: ResultadoClickUp<T>): T | null => {
            if (resultado.situacao === "limite") esperar = resultado.esperarSegundos ?? 60;
            return resultado.situacao === "ok" ? resultado.dados : null;
          };
          /** A recusa num espaço não diz que a chave morreu: quem diz é a identidade. */
          async function negar<T>(resultado: ResultadoClickUp<T>, onde: Negado) {
            if (resultado.situacao !== "revogada") return false;
            const conferida = await lerIdentidadeClickUp(pedido);
            if (conferida.situacao === "revogada") revogada = true;
            // Sem a confirmação nada se conclui, e o pedaço continua na fila.
            if (receber(conferida) === null) return false;
            negados.push(onde);
            return true;
          }
          const acabou = () =>
            (resposta.valor = revogada
              ? { situacao: "revogada", conexao, geracao }
              : { situacao: "parte", conexao, geracao, entradas, negados, fila, esperar });
          let fila: Unidade[] = andamento?.fila ?? [];

          if (!andamento?.fila) {
            // O começo lê os nomes dos espaços, que já aparecem na tela.
            const lidos = await listarWorkspacesClickUp(pedido);
            if (lidos.situacao === "revogada") {
              resposta.valor = { situacao: "revogada", conexao, geracao };
              return;
            }
            for (const workspace of receber(lidos) ?? []) {
              entradas.push({
                workspace: workspace.id,
                tipo: "workspace",
                externo: workspace.id,
                espaco: "",
                nome: workspace.nome,
              });
              const espacos = await listarEspacosClickUp({ ...pedido, workspace: workspace.id });
              if (await negar(espacos, { w: workspace.id, e: "" })) continue;
              if (revogada) break;
              for (const espaco of receber(espacos) ?? []) {
                entradas.push({
                  workspace: workspace.id,
                  tipo: "space",
                  externo: espaco.id,
                  espaco: espaco.id,
                  nome: espaco.nome,
                });
                fila.push({ w: workspace.id, e: espaco.id });
              }
              if (esperar !== null) break;
            }
            // Sem os nomes inteiros, nada se guarda: a próxima vez começa daqui.
            if (esperar !== null && !revogada)
              resposta.valor = { situacao: "aguardar", conexao, segundos: esperar };
            else acabou();
            return;
          }

          // Um espaço por execução, pedaço a pedaço: o que se leu não se lê de novo.
          const atual = fila[0];
          while (atual && esperar === null && !revogada) {
            const unidade = fila[0];
            if (!unidade || unidade.w !== atual.w || unidade.e !== atual.e) break;
            if (performance.now() - inicio > COMECAR_ATE_MS) break;
            const { w, e, p } = unidade;
            const pastas = p ? null : await listarPastasClickUp({ ...pedido, espaco: e });
            if (pastas && (await negar(pastas, { w, e }))) {
              fila = fila.filter((item) => item.w !== w || item.e !== e);
              break;
            }
            const novas = pastas && receber(pastas);
            if (pastas && !novas) break;
            const listas = await listarListasClickUp({
              ...pedido,
              espaco: e,
              ...(p && { pasta: p }),
            });
            if (await negar(listas, { w, e })) {
              fila = fila.filter((item) => item.w !== w || item.e !== e);
              break;
            }
            const lidas = receber(listas);
            if (!lidas) break;
            for (const lista of lidas)
              entradas.push({
                workspace: w,
                tipo: "list",
                externo: lista.id,
                espaco: e,
                nome: lista.nome,
              });
            fila = [...(novas ?? []).map((pasta) => ({ w, e, p: pasta.id })), ...fila.slice(1)];
          }
          acabou();
        },
      );
      return resposta.valor;
    },
    async gravar(contexto, alvo, _acoes, preparado) {
      const depois = (conexao: Id, segundos: number | null) =>
        agendar(contexto, {
          id: ids.novo(),
          modulo: "clickup",
          tipo: DESCOBRIR,
          entidade: alvo.id,
          conta: conexao,
          ...(segundos !== null && {
            para: instante(
              new Date(Date.parse(contexto.agora) + Math.max(1, segundos) * 1000).toISOString(),
            ),
          }),
        });
      if (preparado.situacao === "ignorar") {
        if (!(await recomecar(contexto, alvo.id))) await abandonar(contexto, alvo.id);
        return;
      }
      if (preparado.situacao === "aguardar") {
        await depois(preparado.conexao, preparado.segundos);
        return;
      }
      if (preparado.situacao === "revogada") {
        // A recusa da chave anterior não diz nada da nova.
        if (await recomecar(contexto, alvo.id)) return;
        await abandonar(contexto, alvo.id);
        await portas.informarRevogacao(contexto, preparado.conexao, preparado.geracao);
        return;
      }
      if (!(await portas.servicoValido(contexto, preparado.conexao)))
        return abandonar(contexto, alvo.id);
      let continua = false;
      const publicada = await portas.publicarConteudo(
        contexto,
        { conexao: preparado.conexao, permissao: CONSULTAR_TAREFAS, geracao: preparado.geracao },
        async (publicacao) => {
          const { banco, titular, agora } = publicacao;
          const registro = await banco
            .selectFrom("clickup_discoveries")
            .select("progress")
            .where("owner_id", "=", titular)
            .where("id", "=", alvo.id)
            .where("generation", "=", preparado.geracao)
            .forUpdate()
            .executeTakeFirst();
          if (!registro) return;
          const anteriores = await banco
            .selectFrom("clickup_catalog")
            .select(["id", "workspace_id", "kind", "external_id", "space_id", "selected"])
            .where("owner_id", "=", titular)
            .where("connection_id", "=", preparado.conexao)
            .execute();
          const chave = (workspace: string, tipo: string, externo: string) =>
            JSON.stringify([workspace, tipo, externo]);
          const porChave = new Map(
            anteriores.map((linha) => [
              chave(linha.workspace_id, linha.kind, linha.external_id),
              linha,
            ]),
          );
          const anotado = registro.progress as Andamento | null;
          const vistos = new Set(anotado?.vistos ?? []);
          const entradas = new Map(
            preparado.entradas.map((item) => [
              chave(item.workspace, item.tipo, item.externo),
              item,
            ]),
          );
          for (const [onde, item] of entradas) {
            const anterior = porChave.get(onde);
            const pai = porChave.get(chave(item.workspace, "space", item.espaco));
            const id = anterior?.id ?? ids.novo();
            vistos.add(id);
            await banco
              .insertInto("clickup_catalog")
              .values({
                owner_id: titular,
                id,
                connection_id: preparado.conexao,
                workspace_id: item.workspace,
                kind: item.tipo,
                external_id: item.externo,
                space_id: item.espaco,
                name: item.nome,
                selected: anterior?.selected ?? (item.tipo === "list" && Boolean(pai?.selected)),
                changed_at: agora,
                changed_channel: "trabalho",
              })
              .onConflict((c) =>
                c
                  .columns(["owner_id", "connection_id", "workspace_id", "kind", "external_id"])
                  .doUpdateSet({ name: item.nome, no_access: false }),
              )
              .execute();
          }
          // O que não se alcança fica como estava, marcado: sair da lista apagaria a escolha.
          for (const { w, e } of preparado.negados) {
            const [tipo, externo] = e ? (["space", e] as const) : (["workspace", w] as const);
            await banco
              .updateTable("clickup_catalog")
              .set({ no_access: true })
              .where("owner_id", "=", titular)
              .where("connection_id", "=", preparado.conexao)
              .where("workspace_id", "=", w)
              .where("kind", "=", tipo)
              .where("external_id", "=", externo)
              .execute();
            for (const linha of anteriores)
              if (linha.workspace_id === w && (!e || linha.space_id === e)) vistos.add(linha.id);
          }
          if (preparado.fila.length) {
            await banco
              .updateTable("clickup_discoveries")
              .set({
                progress: comoJson({
                  fila: preparado.fila,
                  vistos: [...vistos],
                  ...(anotado?.trazer && { trazer: true }),
                }),
              })
              .where("owner_id", "=", titular)
              .where("id", "=", alvo.id)
              .execute();
            continua = true;
            return;
          }
          // Só no fim se sabe o que sumiu da origem.
          let remover = banco
            .deleteFrom("clickup_catalog")
            .where("owner_id", "=", titular)
            .where("connection_id", "=", preparado.conexao);
          if (vistos.size) remover = remover.where("id", "not in", [...vistos]);
          await remover.execute();
          await abandonar(contexto, alvo.id);
          if (anotado?.trazer)
            await aoTerminar?.(publicacao, {
              conexao: preparado.conexao,
              geracao: preparado.geracao,
            });
        },
      );
      if (!publicada) {
        if (!(await recomecar(contexto, alvo.id))) await abandonar(contexto, alvo.id);
        return;
      }
      if (continua) await depois(preparado.conexao, preparado.esperar);
    },
  };
}

export function agendarDescoberta(
  contexto: Pick<Contexto, "banco" | "titular" | "fuso" | "agora">,
  ids: GeradorDeIds,
  descoberta: Id,
  conexao: Id,
) {
  return agendar(contexto, {
    id: ids.novo(),
    modulo: "clickup",
    tipo: DESCOBRIR,
    entidade: descoberta,
    conta: conexao,
  });
}
