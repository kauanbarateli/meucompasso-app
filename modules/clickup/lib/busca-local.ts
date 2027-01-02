/**
 * Procurar qualquer tarefa que a conta alcança, na hora e sem guardar nada, com as regras de
 * `busca.ts`: o ClickUp não procura por título, então lemos páginas das listas e dos espaços
 * escolhidos e comparamos aqui.
 */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, type Fuso, instante } from "@app/base/tempo";
import { type AcessoDaArea, type ConsultaDeFora, FalhaDaArea } from "@app/sync/area";
import {
  pedidoDeBusca,
  pedidoDeTarefa,
  type RespostaDaBusca,
  type TarefaEncontrada,
} from "../contrato.ts";
import type { TarefaEncontrada as TarefaNoClickUp } from "./conectores.ts";
import { type Cota, criarChamada } from "./porta-local.ts";
import {
  CONSULTAR_TAREFAS,
  type DependenciasDoClickUp,
  type ItemDoCatalogo,
  TIPOS,
  todos,
} from "./registros.ts";
import { usavel } from "./sincronia.ts";

const PAGINAS_POR_VEZ = 10;
const ESPERA_SEM_PRAZO = 60;
const PRAZO_MS = 8_000;

interface Conta {
  id: string;
  nome: string;
  numero: string;
}

/** Um trecho do ClickUp percorrido página a página. Listas escolhidas vêm antes dos espaços. */
interface Trecho {
  conexao: string;
  workspace: string;
  filtro: "listas" | "espacos";
  valores: string[];
}

/** Base64 sem enchimento, para texto só de ASCII: conexão, número do workspace e página. */
const marcar = (t: Trecho, pagina: number) =>
  btoa(JSON.stringify([t.conexao, t.workspace, t.filtro, pagina]))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

/** O ponto que já não existe, porque a escolha mudou, recomeça do início. */
function retomar(trechos: readonly Trecho[], continuar: string | undefined) {
  const inicio = { trecho: 0, pagina: 0 };
  if (!continuar) return inicio;
  try {
    const [conexao, workspace, filtro, pagina] = JSON.parse(
      atob(continuar.replaceAll("-", "+").replaceAll("_", "/")),
    ) as unknown[];
    const trecho = trechos.findIndex(
      (t) => t.conexao === conexao && t.workspace === workspace && t.filtro === filtro,
    );
    return trecho < 0 || !Number.isSafeInteger(pagina) || (pagina as number) < 0
      ? inicio
      : { trecho, pagina: pagina as number };
  } catch {
    return inicio;
  }
}

/** Um espaço é escolhido quando ele, ou uma lista dele, está marcado. */
function planejar(catalogo: readonly ItemDoCatalogo[]): Trecho[] {
  const trechos = new Map<string, Trecho>();
  const somar = (item: ItemDoCatalogo, filtro: Trecho["filtro"]) => {
    const { conexao, workspace, external_id } = item;
    const chave = JSON.stringify([conexao, workspace, filtro]);
    const trecho = trechos.get(chave) ?? { conexao, workspace, filtro, valores: [] };
    if (!trecho.valores.includes(external_id)) trecho.valores.push(external_id);
    trechos.set(chave, trecho);
  };
  const listas = catalogo.filter((item) => item.kind === "list");
  for (const item of listas) if (item.selected) somar(item, "listas");
  for (const item of catalogo) {
    if (item.kind !== "space") continue;
    const doEspaco = listas.filter(
      (l) => l.conexao === item.conexao && l.space_id === item.external_id,
    );
    if (!item.selected && !doEspaco.some((l) => l.selected)) continue;
    // Com todas as listas marcadas, o trecho das listas já cobre o espaço.
    if (doEspaco.length && doEspaco.every((l) => l.selected)) continue;
    somar(item, "espacos");
  }
  return [...trechos.values()].sort(
    (a, b) => Number(a.filtro === "espacos") - Number(b.filtro === "espacos"),
  );
}

const comparavel = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function apresentar(
  tarefa: TarefaNoClickUp,
  conta: Conta,
  catalogo: readonly ItemDoCatalogo[],
  fuso: Fuso,
): TarefaEncontrada {
  const espaco = catalogo.find(
    (item) =>
      item.conexao === conta.id && item.kind === "space" && item.external_id === tarefa.espaco,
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
    // O endereço vem de fora e vira link: só o do próprio ClickUp.
    url: tarefa.url?.startsWith("https://app.clickup.com/") ? tarefa.url : null,
  };
}

const porOrdem = (a: ItemDoCatalogo, b: ItemDoCatalogo) => {
  const chave = (i: ItemDoCatalogo) => JSON.stringify([i.conexao, i.workspace, i.external_id]);
  return chave(a) < chave(b) ? -1 : 1;
};

export function criarBuscaLocal(deps: DependenciasDoClickUp, cota: Cota) {
  const preparar = (acesso: AcessoDaArea) =>
    acesso.transacao((leitura) => {
      const contas: Conta[] = deps.contas
        .listar(leitura)
        .filter((c) => usavel(c) && c.permissoes.includes(CONSULTAR_TAREFAS))
        .map((c) => ({ id: c.id, nome: c.rotulo, numero: c.conta }));
      const ids = new Set(contas.map((c) => c.id));
      const catalogo = todos<ItemDoCatalogo>(leitura, TIPOS.catalogo)
        .map(({ campos }) => campos)
        .filter((item) => ids.has(item.conexao as Id))
        .sort(porOrdem);
      return { contas, catalogo };
    });

  const pedidoDe = (chamada: ReturnType<typeof criarChamada>) => ({
    acesso: "-",
    transportar: chamada.transportar,
    sinal: AbortSignal.timeout(PRAZO_MS),
  });

  const semInternet = () =>
    new FalhaDaArea("sem_internet", "Sem internet. Conecte-se e tente de novo.");

  const procurarNoClickUp: ConsultaDeFora<{ termo: string; continuar?: string | undefined }> = {
    entrada: pedidoDeBusca,
    async responder(acesso, { termo, continuar }, { fuso }) {
      const { contas, catalogo } = await preparar(acesso);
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
      const fora = new Set<string>();
      let { trecho: indice, pagina } = retomar(trechos, continuar);

      while (indice < trechos.length) {
        const trecho = trechos[indice] as Trecho;
        const conta = contas.find(({ id }) => id === trecho.conexao) as Conta;
        const falhar = (motivo: "reconectar" | "indisponivel") => {
          fora.add(conta.id);
          resposta.falhas.push({ conta: conta.nome, motivo });
        };
        if (resposta.paginas >= PAGINAS_POR_VEZ) {
          resposta.continuar = marcar(trecho, pagina);
          break;
        }
        if (!fora.has(conta.id)) {
          const chamada = criarChamada(deps.porta, cota, conta.numero);
          let proxima: number | null = pagina;
          try {
            while (proxima !== null && resposta.paginas < PAGINAS_POR_VEZ) {
              const pedido = {
                ...pedidoDe(chamada),
                workspace: trecho.workspace,
                pagina: proxima,
              };
              const lida = await deps.conectores.procurarPagina(
                trecho.filtro === "listas"
                  ? { ...pedido, listas: trecho.valores }
                  : { ...pedido, espacos: trecho.valores },
              );
              if (lida.situacao === "limite") {
                resposta.esperarSegundos = Math.max(1, lida.esperarSegundos ?? ESPERA_SEM_PRAZO);
                resposta.continuar = marcar(trecho, proxima);
                break;
              }
              if (lida.situacao === "revogada") {
                falhar("reconectar");
                break;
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
          } catch {
            if (chamada.falha === "sem_chave") falhar("reconectar");
            else if (chamada.falha === "sem_internet" && resposta.paginas === 0)
              throw semInternet();
            else {
              // O que já veio vale; continuar tenta de novo a partir daqui.
              falhar("indisponivel");
              resposta.continuar = marcar(trecho, proxima ?? 0);
              break;
            }
          }
          if (resposta.esperarSegundos !== null) break;
          pagina = proxima ?? -1;
        }
        if (pagina === -1 || fora.has(conta.id)) {
          indice += 1;
          pagina = 0;
        }
      }
      resposta.parcial = resposta.continuar !== null || resposta.falhas.length > 0;
      return resposta;
    },
  };

  /** Por identificador, qualquer tarefa que a conta alcança, escolhida ou não. */
  const tarefaNoClickUp: ConsultaDeFora<{ identificador: string; conexao?: string | undefined }> = {
    entrada: pedidoDeTarefa,
    async responder(acesso, { identificador, conexao }, { fuso }) {
      const { contas, catalogo } = await preparar(acesso);
      let esperarSegundos: number | null = null;
      const falhas: RespostaDaBusca["falhas"] = [];
      for (const conta of contas) {
        if (conexao && conta.id !== conexao) continue;
        const chamada = criarChamada(deps.porta, cota, conta.numero);
        try {
          const lida = await deps.conectores.encontrarTarefa({
            ...pedidoDe(chamada),
            tarefa: identificador,
          });
          if (lida.situacao === "limite") {
            esperarSegundos = Math.max(1, lida.esperarSegundos ?? ESPERA_SEM_PRAZO);
            continue;
          }
          if (lida.situacao === "ok" && lida.dados)
            return {
              tarefa: apresentar(lida.dados, conta, catalogo, fuso),
              esperarSegundos: null,
              falhas: [],
            };
          // O ClickUp recusa igual a tarefa sem acesso e o acesso retirado: só a conta diz.
          const conferida = await deps.conectores.lerIdentidade(pedidoDe(chamada));
          if (conferida.situacao === "revogada")
            falhas.push({ conta: conta.nome, motivo: "reconectar" });
        } catch {
          if (chamada.falha === "sem_internet") throw semInternet();
          falhas.push({
            conta: conta.nome,
            motivo: chamada.falha === "sem_chave" ? "reconectar" : "indisponivel",
          });
        }
      }
      // Sem resposta de todas as contas não se afirma que a tarefa deixou de existir.
      return esperarSegundos === null && !falhas.length
        ? null
        : { tarefa: null, esperarSegundos, falhas };
    },
  };

  return {
    procurarNoClickUp: procurarNoClickUp as ConsultaDeFora,
    tarefaNoClickUp: tarefaNoClickUp as ConsultaDeFora,
  };
}
