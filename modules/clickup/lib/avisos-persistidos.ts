import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import type { AvisoClickUp } from "@app/conectores/clickup/avisos";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import type { Ler } from "@app/servidor/modulo";
import { agendar, type Contexto, travarContadorDeMudancas } from "@app/servidor/modulo";
import type { Segredos } from "@app/servidor/segredos";
import { DESCOBRIR } from "./descoberta.ts";
import {
  type AutorizarPersistencia,
  CONSULTAR_TAREFAS,
  iniciarCargaPersistida,
  retirarEspacoDaCopia,
} from "./persistencia.ts";
import {
  agendarCarga,
  CARREGAR,
  INTERVALO_ENTRE_CARGAS_MS,
  type PortasDaCarga,
} from "./trabalho.ts";

export const CONFERIR_AVISO = "conferirAvisoClickUp";

/** Com a trava do titular, não há aviso gravado entre desligar o módulo e cancelar sua fila. */
export async function registrarAvisoClickUp(
  contexto: Contexto,
  ids: GeradorDeIds,
  portas: AutorizarPersistencia,
  canal: Id,
  aviso: AvisoClickUp,
): Promise<"gravado" | "ignorado"> {
  await travarContadorDeMudancas(contexto);
  if (await desativadoPelaPessoa(contexto, "clickup")) return "ignorado";
  const { banco, titular, agora } = contexto;
  const alvo = await banco
    .selectFrom("clickup_notice_channels")
    .select(["id", "connection_id", "generation", "health"])
    .where("owner_id", "=", titular)
    .where("id", "=", canal)
    .forUpdate()
    .executeTakeFirst();
  if (alvo?.health !== "active") return "ignorado";
  const conexao = alvo.connection_id as Id;
  if (
    !(await portas.servicoValido(contexto, conexao)) ||
    (await portas.geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_TAREFAS })) !==
      alvo.generation
  )
    return "ignorado";
  const anterior = await banco
    .selectFrom("clickup_notice_watermarks")
    .select("sequence")
    .where("owner_id", "=", titular)
    .where("channel_id", "=", canal)
    .where("task_id", "=", aviso.tarefa)
    .executeTakeFirst();
  if (anterior && BigInt(anterior.sequence) >= BigInt(aviso.sequencia)) return "ignorado";
  const inserido = await banco
    .insertInto("clickup_notice_events")
    .values({
      owner_id: titular,
      channel_id: canal,
      event_id: aviso.evento,
      task_id: aviso.tarefa,
      sequence: aviso.sequencia,
      received_at: agora,
    })
    .onConflict((c) => c.columns(["owner_id", "channel_id", "event_id"]).doNothing())
    .returning("event_id")
    .executeTakeFirst();
  if (!inserido) return "ignorado";
  await banco
    .insertInto("clickup_notice_watermarks")
    .values({
      owner_id: titular,
      channel_id: canal,
      task_id: aviso.tarefa,
      sequence: aviso.sequencia,
    })
    .onConflict((c) =>
      c.columns(["owner_id", "channel_id", "task_id"]).doUpdateSet({ sequence: aviso.sequencia }),
    )
    .execute();
  await banco
    .insertInto("clickup_notice_pending")
    .values({
      owner_id: titular,
      channel_id: canal,
      task_id: aviso.tarefa,
      sequence: aviso.sequencia,
    })
    .onConflict((c) =>
      c.columns(["owner_id", "channel_id", "task_id"]).doUpdateSet({ sequence: aviso.sequencia }),
    )
    .execute();
  const trabalho = await banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", titular)
    .where("kind", "=", "clickup")
    .where("entity_type", "=", CONFERIR_AVISO)
    .where("entity_id", "=", canal)
    .where("status", "in", ["pending", "running"])
    .executeTakeFirst();
  if (!trabalho)
    await agendar(contexto, {
      id: ids.novo(),
      modulo: "clickup",
      tipo: CONFERIR_AVISO,
      entidade: canal,
      conta: conexao,
    });
  return "gravado";
}

/** Quanto falta para a conferência de um aviso que o intervalo entre cargas adiou. */
export async function faltaParaOAviso(
  { banco, titular, agora }: Pick<Contexto, "banco" | "titular" | "agora">,
  canal: Id,
): Promise<number | null> {
  const marcada = await banco
    .selectFrom("jobs")
    .select("run_at")
    .where("owner_id", "=", titular)
    .where("kind", "=", "clickup")
    .where("entity_type", "=", CONFERIR_AVISO)
    .where("entity_id", "=", canal)
    .where("status", "=", "pending")
    .where("run_at", ">", agora)
    .executeTakeFirst();
  return marcada ? new Date(marcada.run_at as Date).getTime() - Date.parse(agora) : null;
}

export const CONFERIR_PERIODICA = "conferirPeriodicaClickUp";
const INTERVALO_SIMULADO_MS = 15 * 60_000;
/** Com a conexão parada a espera cresce até um dia: o canal não morre e o banco descansa. */
const ESPERA_MAXIMA_MS = 24 * 60 * 60_000;
const ESPERA_DA_CARGA_MS = 30_000;
const RETENCAO_DOS_AVISOS_MS = 30 * 86_400_000;

const somar = (momento: Instante, ms: number) =>
  instante(new Date(Date.parse(momento) + ms).toISOString());

/** Sem sucesso desde a última conferência, cada volta espera o tempo que já passou. */
const esperaDeQuemParou = (conferidoEm: Date | null, agora: Instante) =>
  Math.min(
    ESPERA_MAXIMA_MS,
    Math.max(INTERVALO_SIMULADO_MS, conferidoEm ? Date.parse(agora) - conferidoEm.getTime() : 0),
  );

/** A pista não é conteúdo: cada execução inicia a mesma carga completa autorizada do MC12-01. */
export interface ServicoDosCanais {
  assegurar(id: string, sinal: AbortSignal): Promise<{ segredo: Uint8Array; recriado: boolean }>;
}
export interface FontesDosCanais {
  segredos: Segredos;
  servico: ServicoDosCanais;
}
/** Sem segredo, o serviço de canais falhou: a conferência segue sem tocar no canal. */
type CanalPreparado = { geracao: number; segredo: Uint8Array | null } | null;
export function trabalhoDosAvisos(
  ids: GeradorDeIds,
  portas: PortasDaCarga,
  canais?: FontesDosCanais,
) {
  return {
    async preparar(alvo: { tipo: string; id: Id }, ler: Ler): Promise<CanalPreparado> {
      if (alvo.tipo !== CONFERIR_PERIODICA || !canais) return null;
      const canal = await ler(({ banco, titular }) =>
        banco
          .selectFrom("clickup_notice_channels")
          .select("connection_id")
          .where("owner_id", "=", titular)
          .where("id", "=", alvo.id)
          .executeTakeFirst(),
      );
      if (!canal) return null;
      const resultado: { valor: CanalPreparado } = { valor: null };
      await portas.comAcessoDoConector(
        ler,
        { conexao: canal.connection_id as Id, permissao: CONSULTAR_TAREFAS },
        async (_acesso, geracao) => {
          resultado.valor = { geracao, segredo: null };
          // A conferência existe para quando os avisos faltam: sem o canal, ela segue.
          try {
            const resposta = await canais.servico.assegurar(alvo.id, AbortSignal.timeout(10_000));
            if (resposta.segredo.byteLength >= 32)
              resultado.valor = { geracao, segredo: resposta.segredo };
          } catch {
            // A próxima conferência pede o canal de novo.
          }
        },
      );
      return resultado.valor;
    },
    /** A fila desistiu da periódica: outra é marcada, ou o canal ficaria sem ninguém. */
    async desistir(contexto: Contexto, alvo: { tipo: string; id: Id }) {
      if (alvo.tipo !== CONFERIR_PERIODICA) return;
      if (await desativadoPelaPessoa(contexto, "clickup")) return;
      const { banco, titular, agora } = contexto;
      const canal = await banco
        .selectFrom("clickup_notice_channels")
        .select(["connection_id", "checked_at"])
        .where("owner_id", "=", titular)
        .where("id", "=", alvo.id)
        .executeTakeFirst();
      if (!canal) return;
      await marcarConferencia(contexto, ids, {
        tipo: CONFERIR_PERIODICA,
        canal: alvo.id,
        conexao: canal.connection_id as Id,
        para: somar(agora, esperaDeQuemParou(canal.checked_at, agora)),
      });
    },
    async gravar(
      contexto: Contexto,
      alvo: { tipo: string; id: Id },
      preparado: CanalPreparado = null,
    ) {
      if (alvo.tipo !== CONFERIR_AVISO && alvo.tipo !== CONFERIR_PERIODICA) return;
      await travarContadorDeMudancas(contexto);
      if (await desativadoPelaPessoa(contexto, "clickup")) return;
      const { banco, titular, agora } = contexto;
      const canal = await banco
        .selectFrom("clickup_notice_channels")
        .select(["connection_id", "workspace_id", "generation", "checked_at"])
        .where("owner_id", "=", titular)
        .where("id", "=", alvo.id)
        .forUpdate()
        .executeTakeFirst();
      if (!canal) return;
      const conexao = canal.connection_id as Id;
      const periodica = alvo.tipo === CONFERIR_PERIODICA;
      // Enquanto o canal existir, a periódica nunca sai daqui sem a seguinte marcada.
      const voltar = (ms: number) =>
        marcarConferencia(contexto, ids, {
          tipo: alvo.tipo,
          canal: alvo.id,
          conexao,
          para: somar(agora, ms),
        });
      const parada = esperaDeQuemParou(canal.checked_at, agora);
      if (periodica) await apagarAvisosVencidos(contexto, alvo.id);
      const geracaoAtual = await portas.geracaoDoConteudo(contexto, {
        conexao,
        permissao: CONSULTAR_TAREFAS,
      });
      if (!(await portas.servicoValido(contexto, conexao)) || geracaoAtual === null) {
        if (periodica) await voltar(parada);
        return;
      }
      // Sem serviço de avisos não há canal a assegurar: a periódica só confere, e anota quando.
      if (periodica && !canais)
        await banco
          .updateTable("clickup_notice_channels")
          .set({ checked_at: agora })
          .where("owner_id", "=", titular)
          .where("id", "=", alvo.id)
          .execute();
      if (periodica && canais) {
        if (preparado?.geracao !== geracaoAtual) return voltar(parada);
        if (preparado.segredo)
          await guardarCanal(contexto, canais.segredos, {
            canal: alvo.id,
            geracao: geracaoAtual,
            segredo: preparado.segredo,
          });
      } else if (!periodica && geracaoAtual !== canal.generation) return;
      const pendente = await banco
        .selectFrom("clickup_notice_pending")
        .select("task_id")
        .where("owner_id", "=", titular)
        .where("channel_id", "=", alvo.id)
        .executeTakeFirst();
      if (!pendente && !periodica) return;
      // Só se espera a carga desta geração que ainda tem quem a termine. A outra é refeita.
      const carga = await banco
        .selectFrom("clickup_loads as l")
        .innerJoin("jobs as j", (juntar) =>
          juntar.onRef("j.owner_id", "=", "l.owner_id").onRef("j.entity_id", "=", "l.id"),
        )
        .select(["l.id", "l.started_at", "j.id as trabalho", "j.status", "j.attempts", "j.run_at"])
        .where("l.owner_id", "=", titular)
        .where("l.connection_id", "=", conexao)
        .where("l.workspace_id", "=", canal.workspace_id)
        .where("l.generation", "=", geracaoAtual)
        .where("j.entity_type", "=", CARREGAR)
        .where("j.status", "in", ["pending", "running"])
        .executeTakeFirst();
      if (carga && !(await paradaPorFalha(contexto, conexao, carga)))
        return voltar(ESPERA_DA_CARGA_MS);
      const listas = await banco
        .selectFrom("clickup_catalog")
        .select("external_id")
        .where("owner_id", "=", titular)
        .where("connection_id", "=", conexao)
        .where("workspace_id", "=", canal.workspace_id)
        .where("kind", "=", "list")
        .where("selected", "=", true)
        .execute();
      if (listas.length) {
        const falta = await faltaDoIntervalo(contexto, conexao);
        if (falta > 0) return voltar(falta);
        // A carga parada é refeita com o mesmo nome, para o trabalho dela continuar sendo um só.
        const cargaId = (carga?.id as Id | undefined) ?? ids.novo();
        const iniciada = await iniciarCargaPersistida(
          contexto,
          portas,
          { conexao, workspace: canal.workspace_id, geracao: geracaoAtual },
          {
            id: cargaId,
            responsavel: "",
            listas: listas.map((item) => item.external_id),
            fechadasDesde: somar(agora, -30 * 86_400_000),
          },
        );
        if (!iniciada) return voltar(parada);
        if (carga) await anteciparTrabalho(contexto, carga.trabalho as Id);
        else await agendarCarga(contexto, ids, cargaId, conexao);
      } else await retirarEspacoDaCopia(contexto, conexao, canal.workspace_id);
      await banco
        .deleteFrom("clickup_notice_pending")
        .where("owner_id", "=", titular)
        .where("channel_id", "=", alvo.id)
        .execute();
      if (periodica) await voltar(INTERVALO_SIMULADO_MS);
    },
  };
}

/**
 * A geração já foi conferida por quem chama. Guardar a chave não muda a lista: a conexão não é
 * marcada como atualizada. Chave trocada leva junto o que se contou com a anterior.
 */
async function guardarCanal(
  { banco, titular, agora }: Contexto,
  segredos: Segredos,
  { canal, geracao, segredo }: { canal: Id; geracao: number; segredo: Uint8Array },
) {
  const anterior = await segredos.ler(banco, titular, canal);
  const chaveAnterior =
    anterior &&
    typeof anterior === "object" &&
    "chave" in anterior &&
    typeof anterior.chave === "string"
      ? anterior.chave
      : null;
  const chaveNova = Buffer.from(segredo).toString("base64");
  if (chaveAnterior && chaveAnterior !== chaveNova) {
    await banco
      .deleteFrom("clickup_notice_events")
      .where("owner_id", "=", titular)
      .where("channel_id", "=", canal)
      .execute();
    await banco
      .deleteFrom("clickup_notice_watermarks")
      .where("owner_id", "=", titular)
      .where("channel_id", "=", canal)
      .execute();
  }
  await segredos.guardar(banco, titular, canal, { tipo: "aviso_clickup", chave: chaveNova });
  await banco
    .updateTable("clickup_notice_channels")
    .set({ generation: geracao, health: "active", checked_at: agora })
    .where("owner_id", "=", titular)
    .where("id", "=", canal)
    .execute();
}

/**
 * Parada é a carga que só espera porque falhou: depois de uma queda, a fila a deixa horas na
 * espera, com "Atualizar agora" desligado. A espera que o ClickUp pediu é de um trabalho ainda
 * não tentado, e vale para a conta inteira. Uma carga só é refeita passado um intervalo, para
 * a conferência não atropelar as primeiras repetições da fila.
 */
async function paradaPorFalha(
  { banco, titular, agora }: Contexto,
  conexao: Id,
  carga: { status: string; attempts: number; run_at: Date | null; started_at: Date },
) {
  const momento = Date.parse(agora);
  if (carga.status !== "pending" || carga.attempts === 0) return false;
  if (!carga.run_at || carga.run_at.getTime() <= momento) return false;
  if (momento - carga.started_at.getTime() < INTERVALO_SIMULADO_MS) return false;
  const pedida = await banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .where("kind", "=", "clickup")
    .where("entity_type", "in", [CARREGAR, DESCOBRIR])
    .where("status", "=", "pending")
    .where("attempts", "=", 0)
    .where("error_type", "is", null)
    .where("run_at", ">", agora)
    .executeTakeFirst();
  return !pedida;
}

async function anteciparTrabalho({ banco, titular, agora }: Contexto, trabalho: Id) {
  await banco
    .updateTable("jobs")
    .set((e) => ({ run_at: agora, version: e("version", "+", 1) }))
    .where("owner_id", "=", titular)
    .where("id", "=", trabalho)
    .where("status", "=", "pending")
    .execute();
}

/** Os avisos repetidos e atrasados deixam de importar depois de trinta dias. */
async function apagarAvisosVencidos({ banco, titular, agora }: Contexto, canal: Id) {
  await banco
    .deleteFrom("clickup_notice_events")
    .where("owner_id", "=", titular)
    .where("channel_id", "=", canal)
    .where("received_at", "<", somar(agora, -RETENCAO_DOS_AVISOS_MS))
    .execute();
  // A marca não tem data: sai quando não sobra aviso da tarefa.
  const comAviso = banco
    .selectFrom("clickup_notice_events")
    .select("task_id")
    .where("owner_id", "=", titular)
    .where("channel_id", "=", canal);
  await banco
    .deleteFrom("clickup_notice_watermarks")
    .where("owner_id", "=", titular)
    .where("channel_id", "=", canal)
    .where("task_id", "not in", comAviso)
    .execute();
}

/** Quanto falta para a conexão poder ser carregada de novo pela conferência. */
async function faltaDoIntervalo({ banco, titular, agora }: Contexto, conexao: Id) {
  const linhas = await banco
    .selectFrom("clickup_catalog")
    .select("loaded_at")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .where("kind", "=", "workspace")
    .where("loaded_at", "is not", null)
    .execute();
  const ultima = Math.max(0, ...linhas.map((linha) => (linha.loaded_at as Date).getTime()));
  return ultima + INTERVALO_ENTRE_CARGAS_MS - Date.parse(agora);
}

/** Uma conferência marcada por canal e tipo: se já há uma esperando a vez, fica a que há. */
async function marcarConferencia(
  contexto: Contexto,
  ids: GeradorDeIds,
  { tipo, canal, conexao, para }: { tipo: string; canal: Id; conexao: Id; para?: Instante },
) {
  const marcada = await contexto.banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("kind", "=", "clickup")
    .where("entity_type", "=", tipo)
    .where("entity_id", "=", canal)
    .where("status", "=", "pending")
    .executeTakeFirst();
  if (marcada) return;
  await agendar(contexto, {
    id: ids.novo(),
    modulo: "clickup",
    tipo,
    entidade: canal,
    conta: conexao,
    ...(para && { para }),
  });
}

/**
 * Ao autorizar de novo e ao religar a área: cada espaço com canal ou lista escolhida volta a ter
 * canal, e a conferência dele passa a ser para já.
 */
export async function retomarAvisos(
  contexto: Contexto,
  ids: GeradorDeIds,
  { conexao, geracao }: { conexao: Id; geracao: number },
) {
  if (await desativadoPelaPessoa(contexto, "clickup")) return;
  const { banco, titular, agora } = contexto;
  const escolhidos = await banco
    .selectFrom("clickup_catalog")
    .select("workspace_id")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .where("kind", "=", "list")
    .where("selected", "=", true)
    .execute();
  const existentes = await banco
    .selectFrom("clickup_notice_channels")
    .select("workspace_id")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .execute();
  const espacos = new Set([...escolhidos, ...existentes].map((linha) => linha.workspace_id));
  for (const workspace of espacos) {
    const canal = await assegurarCanal(contexto, ids, { conexao, workspace, geracao });
    await banco
      .updateTable("jobs")
      .set((e) => ({ run_at: agora, version: e("version", "+", 1) }))
      .where("owner_id", "=", titular)
      .where("kind", "=", "clickup")
      .where("entity_type", "=", CONFERIR_PERIODICA)
      .where("entity_id", "=", canal)
      .where("status", "=", "pending")
      .where("run_at", ">", agora)
      .execute();
    // Se a marcada está rodando, ela vê a que entra aqui e não marca outra.
    await marcarConferencia(contexto, ids, { tipo: CONFERIR_PERIODICA, canal, conexao });
  }
}

/** O registro do canal, sem chave até a primeira conferência. */
async function assegurarCanal(
  { banco, titular }: Contexto,
  ids: GeradorDeIds,
  alvo: { conexao: Id; workspace: string; geracao: number },
): Promise<Id> {
  const canal = await banco
    .selectFrom("clickup_notice_channels")
    .select("id")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", alvo.conexao)
    .where("workspace_id", "=", alvo.workspace)
    .forUpdate()
    .executeTakeFirst();
  if (canal) return canal.id as Id;
  const id = ids.novo();
  await banco
    .insertInto("clickup_notice_channels")
    .values({
      owner_id: titular,
      id,
      connection_id: alvo.conexao,
      workspace_id: alvo.workspace,
      generation: alvo.geracao,
      health: "suspended",
      checked_at: null,
    })
    .execute();
  return id;
}

/** A escolha da pessoa inicia também a conferência do canal, sem chamar provedor na transação. */
export async function garantirCanalDeAvisos(
  contexto: Contexto,
  ids: GeradorDeIds,
  alvo: { conexao: Id; workspace: string; geracao: number },
) {
  const canal = await assegurarCanal(contexto, ids, alvo);
  const vivo = await contexto.banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("kind", "=", "clickup")
    .where("entity_type", "=", CONFERIR_PERIODICA)
    .where("entity_id", "=", canal)
    .where("status", "in", ["pending", "running"])
    .executeTakeFirst();
  if (!vivo)
    await agendar(contexto, {
      id: ids.novo(),
      modulo: "clickup",
      tipo: CONFERIR_PERIODICA,
      entidade: canal,
      conta: alvo.conexao,
    });
}
