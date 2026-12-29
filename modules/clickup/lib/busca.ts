/**
 * Encontrar qualquer tarefa que a conta alcança, na hora, sem guardar nada (MC12-02). O provedor
 * não procura por título: lemos páginas das listas e dos espaços escolhidos e comparamos aqui.
 * Termo e título não vão para registro nem erro.
 */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import {
  lerIdentidadeClickUp,
  lerTarefaClickUp,
  procurarPaginaClickUp,
  type TarefaEncontradaClickUp,
  type TransporteClickUp,
} from "@app/conectores/clickup/tarefas";
import { type Contexto, consultaDeFora, type Ler } from "@app/servidor/modulo";
import { z } from "zod";
import {
  pedidoDeBusca,
  pedidoDeTarefa,
  type RespostaDaBusca,
  type TarefaEncontrada,
} from "../contrato.ts";
import { CONSULTAR_TAREFAS } from "./persistencia.ts";
import type { PortasDaCarga } from "./trabalho.ts";

export const PAGINAS_POR_VEZ = 10;
const ESPERA_SEM_PRAZO = 60;
const PRAZO_DO_PEDIDO_MS = 8_000;

export interface ContaDaBusca {
  id: Id;
  nome: string;
}
export interface FontesDaBusca {
  portas: PortasDaCarga;
  transportar: TransporteClickUp;
  /** As conexões ativas com permissão de consulta, com o nome que a pessoa vê. */
  contas(contexto: Contexto): Promise<readonly ContaDaBusca[]>;
}

/** Um trecho do provedor percorrido página a página. Listas escolhidas vêm antes dos espaços. */
interface Trecho {
  conexao: Id;
  workspace: string;
  filtro: "listas" | "espacos";
  valores: string[];
}
const marcador = z.tuple([z.string(), z.string(), z.enum(["listas", "espacos"]), z.number()]);

const marcar = (t: Trecho, pagina: number) =>
  Buffer.from(JSON.stringify([t.conexao, t.workspace, t.filtro, pagina])).toString("base64url");

/** O ponto que já não existe, porque a escolha mudou, recomeça do início. */
function retomar(trechos: readonly Trecho[], continuar: string | undefined) {
  const inicio = { trecho: 0, pagina: 0 };
  if (!continuar) return inicio;
  try {
    const [conexao, workspace, filtro, pagina] = marcador.parse(
      JSON.parse(Buffer.from(continuar, "base64url").toString("utf8")),
    );
    const trecho = trechos.findIndex(
      (t) => t.conexao === conexao && t.workspace === workspace && t.filtro === filtro,
    );
    return trecho < 0 || !Number.isSafeInteger(pagina) || pagina < 0 ? inicio : { trecho, pagina };
  } catch {
    return inicio;
  }
}

async function catalogoDe({ banco, titular }: Contexto, conexoes: readonly Id[]) {
  if (!conexoes.length) return [];
  return banco
    .selectFrom("clickup_catalog")
    .select([
      "connection_id",
      "workspace_id",
      "kind",
      "external_id",
      "space_id",
      "name",
      "selected",
    ])
    .where("owner_id", "=", titular)
    .where("connection_id", "in", [...conexoes])
    .orderBy("connection_id")
    .orderBy("workspace_id")
    .orderBy("external_id")
    .execute();
}
type Catalogo = Awaited<ReturnType<typeof catalogoDe>>;

/** Um espaço é escolhido quando ele, ou uma lista dele, está marcado. */
function planejar(catalogo: Catalogo): Trecho[] {
  const trechos = new Map<string, Trecho>();
  const somar = (conexao: Id, workspace: string, filtro: Trecho["filtro"], valor: string) => {
    const chave = JSON.stringify([conexao, workspace, filtro]);
    const trecho = trechos.get(chave) ?? { conexao, workspace, filtro, valores: [] };
    if (!trecho.valores.includes(valor)) trecho.valores.push(valor);
    trechos.set(chave, trecho);
  };
  const listas = catalogo.filter((item) => item.kind === "list");
  for (const item of listas)
    if (item.selected)
      somar(item.connection_id as Id, item.workspace_id, "listas", item.external_id);
  for (const item of catalogo) {
    const escolhido =
      item.kind === "space"
        ? item.selected ||
          listas.some(
            (l) =>
              l.connection_id === item.connection_id &&
              l.space_id === item.external_id &&
              l.selected,
          )
        : false;
    if (!escolhido) continue;
    const doEspaco = listas.filter(
      (l) => l.connection_id === item.connection_id && l.space_id === item.external_id,
    );
    // Com todas as listas marcadas, o trecho das listas já cobre o espaço.
    if (doEspaco.length && doEspaco.every((l) => l.selected)) continue;
    somar(item.connection_id as Id, item.workspace_id, "espacos", item.external_id);
  }
  // Primeiro todas as listas escolhidas; depois o resto dos espaços.
  return [...trechos.values()].sort(
    (a, b) => Number(a.filtro === "espacos") - Number(b.filtro === "espacos"),
  );
}

const comparavel = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function apresentar(
  tarefa: TarefaEncontradaClickUp,
  conta: ContaDaBusca,
  catalogo: Catalogo,
  fuso: Contexto["fuso"],
): TarefaEncontrada {
  const espaco = catalogo.find(
    (item) =>
      item.connection_id === conta.id &&
      item.kind === "space" &&
      item.external_id === tarefa.espaco,
  );
  const prazo = Number(tarefa.prazo);
  const dia =
    tarefa.prazo && /^\d+$/.test(tarefa.prazo) && Number.isFinite(new Date(prazo).getTime())
      ? diaCivilDe(instante(new Date(prazo).toISOString()), fuso)
      : null;
  return {
    conexao: conta.id,
    conta: conta.nome,
    workspace: tarefa.workspace,
    id: tarefa.id,
    titulo: tarefa.titulo,
    espaco: espaco?.name ?? "",
    lista: tarefa.lista.nome,
    responsaveis: [...tarefa.responsaveis],
    situacao: tarefa.situacao,
    prazo: dia,
    // O endereço vem de fora e vira link: só o do próprio provedor.
    url: tarefa.url?.startsWith("https://app.clickup.com/") ? tarefa.url : null,
  };
}

async function preparar(fontes: FontesDaBusca, ler: Ler) {
  return ler(async (contexto) => {
    const contas = await fontes.contas(contexto);
    const catalogo = await catalogoDe(
      contexto,
      contas.map(({ id }) => id),
    );
    return { contas, catalogo, fuso: contexto.fuso };
  });
}

function procurarPorTitulo(fontes: FontesDaBusca) {
  return consultaDeFora<z.infer<typeof pedidoDeBusca>>({
    soNoAplicativo: true,
    entrada: pedidoDeBusca,
    async deFora(ler, { termo, continuar }, contar) {
      const { contas, catalogo, fuso } = await preparar(fontes, ler);
      const trechos = planejar(catalogo);
      const resposta: RespostaDaBusca = {
        tarefas: [],
        continuar: null,
        parcial: false,
        esperarSegundos: null,
        paginas: 0,
        semEspacos: trechos.length === 0,
        falhas: [],
      };
      const alvo = comparavel(termo);
      const vistas = new Set<string>();
      const fora = new Set<Id>();
      let { trecho: indice, pagina } = retomar(trechos, continuar);
      let parar = false;

      while (!parar && indice < trechos.length) {
        const trecho = trechos[indice] as Trecho;
        const conta = contas.find(({ id }) => id === trecho.conexao) as ContaDaBusca;
        const falhar = (motivo: "reconectar" | "indisponivel") => {
          fora.add(conta.id);
          resposta.falhas.push({ conta: conta.nome, motivo });
        };
        if (resposta.paginas >= PAGINAS_POR_VEZ) {
          resposta.continuar = marcar(trecho, pagina);
          break;
        }
        if (fora.has(conta.id)) {
          indice += 1;
          pagina = 0;
          continue;
        }
        try {
          const chamou = await fontes.portas.comAcessoDoConector(
            ler,
            { conexao: conta.id, permissao: CONSULTAR_TAREFAS },
            async (acesso) => {
              let proxima: number | null = pagina;
              while (proxima !== null && resposta.paginas < PAGINAS_POR_VEZ) {
                const pedido = {
                  acesso,
                  transportar: fontes.transportar,
                  sinal: AbortSignal.timeout(PRAZO_DO_PEDIDO_MS),
                  workspace: trecho.workspace,
                  pagina: proxima,
                };
                const lida = await procurarPaginaClickUp(
                  trecho.filtro === "listas"
                    ? { ...pedido, listas: trecho.valores }
                    : { ...pedido, espacos: trecho.valores },
                );
                if (lida.situacao === "limite") {
                  resposta.esperarSegundos = Math.max(1, lida.esperarSegundos ?? ESPERA_SEM_PRAZO);
                  resposta.continuar = marcar(trecho, proxima);
                  parar = true;
                  return;
                }
                if (lida.situacao === "revogada") {
                  falhar("reconectar");
                  return;
                }
                resposta.paginas += 1;
                for (const tarefa of lida.dados.tarefas) {
                  // A mesma tarefa em duas contas, ou nos dois trechos, aparece uma vez.
                  const chave = JSON.stringify([tarefa.workspace, tarefa.id]);
                  if (vistas.has(chave) || !comparavel(tarefa.titulo).includes(alvo)) continue;
                  vistas.add(chave);
                  resposta.tarefas.push(apresentar(tarefa, conta, catalogo, fuso));
                }
                proxima = lida.dados.proxima;
              }
              pagina = proxima ?? -1;
            },
          );
          if (!chamou) falhar("reconectar");
        } catch {
          // O que já veio vale; continuar tenta de novo a partir daqui.
          falhar("indisponivel");
          resposta.continuar = marcar(trecho, pagina);
          break;
        }
        if (parar) break;
        if (pagina === -1 || fora.has(conta.id)) {
          indice += 1;
          pagina = 0;
        }
      }
      resposta.parcial = resposta.continuar !== null || resposta.falhas.length > 0;
      contar(resposta.paginas);
      return resposta;
    },
  });
}

/** Por identificador, qualquer tarefa que a conta alcança, escolhida ou não. */
function abrirPorIdentificador(fontes: FontesDaBusca) {
  return consultaDeFora<z.infer<typeof pedidoDeTarefa>>({
    soNoAplicativo: true,
    entrada: pedidoDeTarefa,
    async deFora(ler, { identificador, conexao }, contar) {
      const { contas, catalogo, fuso } = await preparar(fontes, ler);
      let esperarSegundos: number | null = null;
      const falhas: RespostaDaBusca["falhas"] = [];
      let pedidos = 0;
      for (const conta of contas) {
        if (conexao && conta.id !== conexao) continue;
        const achada: { tarefa: TarefaEncontradaClickUp | null } = { tarefa: null };
        try {
          const chamou = await fontes.portas.comAcessoDoConector(
            ler,
            { conexao: conta.id, permissao: CONSULTAR_TAREFAS },
            async (acesso) => {
              const pedido = {
                acesso,
                transportar: fontes.transportar,
                sinal: AbortSignal.timeout(PRAZO_DO_PEDIDO_MS),
              };
              pedidos += 1;
              const lida = await lerTarefaClickUp({ ...pedido, tarefa: identificador });
              if (lida.situacao === "limite") {
                esperarSegundos = Math.max(1, lida.esperarSegundos ?? ESPERA_SEM_PRAZO);
                return;
              }
              if (lida.situacao === "ok" && lida.dados) {
                achada.tarefa = lida.dados;
                return;
              }
              // O provedor recusa igual a tarefa sem acesso e o acesso retirado: só a conta diz.
              const conferida = await lerIdentidadeClickUp(pedido);
              if (conferida.situacao === "revogada")
                falhas.push({ conta: conta.nome, motivo: "reconectar" });
            },
          );
          if (!chamou) falhas.push({ conta: conta.nome, motivo: "reconectar" });
        } catch {
          falhas.push({ conta: conta.nome, motivo: "indisponivel" });
        }
        if (achada.tarefa) {
          contar(pedidos);
          return {
            tarefa: apresentar(achada.tarefa, conta, catalogo, fuso),
            esperarSegundos: null,
            falhas: [],
          };
        }
      }
      contar(pedidos);
      // Sem resposta de todas as contas não se afirma que a tarefa deixou de existir.
      return esperarSegundos === null && !falhas.length
        ? null
        : { tarefa: null, esperarSegundos, falhas };
    },
  });
}

export const consultasDaBuscaDoClickUp = (fontes: FontesDaBusca) => ({
  procurarNoClickUp: procurarPorTitulo(fontes),
  tarefaNoClickUp: abrirPorIdentificador(fontes),
});
