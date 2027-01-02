/**
 * O que, na conta, roda na fila do servidor, aqui roda neste Mac: a busca de espaços e a carga das
 * tarefas, um pedaço por vez, enquanto o app está aberto. As regras são as de `descoberta.ts` e
 * `persistencia.ts`. A diferença é o destino: a tarefa recebida vai direto para o registro dela,
 * marcada com a carga, e só a última página retira o que não voltou. Fechar o app no meio não
 * publica nada pela metade nem repete tarefa: a mesma página é pedida de novo.
 */
import { type Instante, instante } from "@app/base/tempo";
import type {
  AcessoDaArea,
  ComandoLocal,
  ConsultaLocal,
  EscritaDaArea,
  LeituraDaArea,
} from "@app/sync/area";
import { z } from "zod";
import { caberNaCopia, pedidoDeCatalogo } from "../contrato.ts";
import { agruparSituacao } from "../dominio.ts";
import type { Lido as Resposta, TarefaDaPagina } from "./conectores.ts";
import { type Chamada, type Cota, criarChamada, criarCota } from "./porta-local.ts";
import {
  type BuscaDeEspacosNoMac,
  type CargaNoMac,
  CONSULTAR_TAREFAS,
  type ContaDoClickUp,
  type DependenciasDoClickUp,
  emLotes,
  gravar,
  type ItemDoCatalogo,
  type Lido,
  ler,
  type SituacaoNoMac,
  type TarefaNoMac,
  TIPOS,
  todos,
} from "./registros.ts";

/** De quanto em quanto tempo, com o app aberto, as tarefas são trazidas de novo. */
export const ATUALIZAR_A_CADA_MS = 15 * 60_000;
const NOVA_TENTATIVA_MS = 60_000;
const TENTATIVAS = 5;
const PRAZO_MS = 30_000;
/** Conclusões mais antigas que isto não vêm, como na conta. */
const DIAS_DE_CONCLUIDAS = 30;

export type Desfecho =
  | { situacao: "seguir" }
  | { situacao: "aguardar"; segundos: number }
  | { situacao: "sem_resposta" }
  | { situacao: "sem_chave" }
  | { situacao: "revogada" };

/** Um pedido à origem em nome de uma conta, e o que se soube dele depois. */
export interface Uso {
  chamada: Chamada;
  pedido: { acesso: string; sinal: AbortSignal; transportar: Chamada["transportar"] };
}

export interface Passo {
  /** Conta as tentativas seguidas do mesmo pedaço. */
  alvo: string;
  fazer(acesso: AcessoDaArea, uso: Uso): Promise<Desfecho>;
  /** Depois de várias falhas, o que esperava por este passo sai. */
  desistir(acesso: AcessoDaArea): Promise<void>;
}

/** O próximo passo de uma conta, se houver. Só lê. */
export type Fonte = (leitura: LeituraDaArea, conta: ContaDoClickUp) => Passo | null;

export const usavel = (conta: ContaDoClickUp) =>
  conta.situacao === "conectado" && conta.permissoes.includes(CONSULTAR_TAREFAS);

export const chaveDaTarefa = (workspace: string, externo: string) =>
  JSON.stringify([workspace, externo]);

export const indiceDeTarefas = (leitura: LeituraDaArea) =>
  new Map(
    todos<TarefaNoMac>(leitura, TIPOS.tarefa).map((tarefa) => [
      chaveDaTarefa(tarefa.campos.workspace, tarefa.campos.externo),
      tarefa,
    ]),
  );

const catalogoDa = (leitura: LeituraDaArea, conexao: string) =>
  todos<ItemDoCatalogo>(leitura, TIPOS.catalogo).filter((item) => item.campos.conexao === conexao);

const cargasDa = (leitura: LeituraDaArea, conexao: string) =>
  todos<CargaNoMac>(leitura, TIPOS.carga).filter((carga) => carga.campos.conexao === conexao);

const buscaDa = (leitura: LeituraDaArea, conexao: string) =>
  todos<BuscaDeEspacosNoMac>(leitura, TIPOS.busca).find((b) => b.campos.conexao === conexao);

const listasEscolhidas = (leitura: LeituraDaArea, conexao: string, workspace: string) =>
  catalogoDa(leitura, conexao)
    .map((item) => item.campos)
    .filter((item) => item.workspace === workspace && item.kind === "list" && item.selected)
    .map((item) => item.external_id);

const aguardar = ({ esperarSegundos }: { esperarSegundos: number | null }): Desfecho => ({
  situacao: "aguardar",
  segundos: esperarSegundos ?? 60,
});

/** O cursor, a fila e o que já se viu, sem o que a tela mostra. */
interface Entrada {
  workspace: string;
  tipo: ItemDoCatalogo["kind"];
  externo: string;
  espaco: string;
  nome: string;
}
/** Um espaço de trabalho, ou um espaço dele, que a chave não alcança. */
interface Negado {
  w: string;
  e: string;
}

export function criarSincronia(deps: DependenciasDoClickUp, outrasFontes: readonly Fonte[] = []) {
  const { contas, conectores } = deps;
  const milissegundos = () => Date.parse(deps.agora());
  const cota: Cota = criarCota(milissegundos);
  const estados = new Map<string, { semResposta: boolean; esperandoAte: number }>();
  const tentativas = new Map<string, number>();
  let acesso: AcessoDaArea | null = null;
  let rodando: Promise<void> | null = null;
  let deNovo = false;

  const contaUsavel = (leitura: LeituraDaArea, conexao: string) =>
    contas.listar(leitura).some((conta) => conta.id === conexao && usavel(conta));

  const estadoDa = (conexao: string) => {
    const estado = estados.get(conexao) ?? { semResposta: false, esperandoAte: 0 };
    estados.set(conexao, estado);
    return estado;
  };

  function comecarCarga(
    escrita: EscritaDaArea,
    id: string,
    conexao: string,
    workspace: string,
    listas: readonly string[],
    agora: Instante,
  ) {
    for (const anterior of cargasDa(escrita, conexao))
      if (anterior.campos.workspace === workspace) escrita.apagar(TIPOS.carga, anterior.id);
    const carga: CargaNoMac = {
      conexao,
      workspace,
      listas: [...new Set(listas)].sort(),
      proxima: 0,
      fechadasDesde: instante(
        new Date(Date.parse(agora) - DIAS_DE_CONCLUIDAS * 86_400_000).toISOString(),
      ),
      responsavel: null,
    };
    gravar(escrita, TIPOS.carga, id, carga, 1);
  }

  /**
   * "Trazer minhas tarefas" é a escolha: sem filtro anterior, fica escolhido tudo o que a chave
   * alcança; com filtro, vale o filtro.
   */
  function trazerDepoisDaBusca(escrita: EscritaDaArea, conexao: string, agora: Instante) {
    const itens = catalogoDa(escrita, conexao);
    if (!itens.some((item) => item.campos.kind !== "workspace" && item.campos.selected))
      for (const { id, campos } of itens)
        if (campos.kind !== "workspace" && !campos.no_access)
          gravar(escrita, TIPOS.catalogo, id, {
            ...campos,
            selected: true,
            changed_at: agora,
            changed_channel: "trabalho",
          });
    for (const { campos } of itens) {
      if (campos.kind !== "workspace") continue;
      const listas = listasEscolhidas(escrita, conexao, campos.workspace);
      if (listas.length)
        comecarCarga(escrita, deps.novoId(), conexao, campos.workspace, listas, agora);
    }
  }

  function gravarBusca(
    escrita: EscritaDaArea,
    busca: string,
    parte: { entradas: Entrada[]; negados: Negado[]; fila: { w: string; e: string; p?: string }[] },
  ) {
    const registro = ler<BuscaDeEspacosNoMac>(escrita, TIPOS.busca, busca);
    if (!registro || !contaUsavel(escrita, registro.campos.conexao)) return;
    const { conexao } = registro.campos;
    const agora = deps.agora();
    const chave = (workspace: string, tipo: string, externo: string) =>
      JSON.stringify([workspace, tipo, externo]);
    const anteriores = catalogoDa(escrita, conexao);
    const porChave = new Map(
      anteriores.map((item) => [
        chave(item.campos.workspace, item.campos.kind, item.campos.external_id),
        item,
      ]),
    );
    const vistos = new Set(registro.campos.vistos);
    const entradas = new Map(
      parte.entradas.map((item) => [chave(item.workspace, item.tipo, item.externo), item]),
    );
    for (const [onde, item] of entradas) {
      const anterior = porChave.get(onde);
      const pai = porChave.get(chave(item.workspace, "space", item.espaco));
      const id = anterior?.id ?? deps.novoId();
      vistos.add(id);
      const campos: ItemDoCatalogo = anterior
        ? { ...anterior.campos, name: item.nome, no_access: false }
        : {
            conexao,
            workspace: item.workspace,
            kind: item.tipo,
            external_id: item.externo,
            space_id: item.espaco,
            name: item.nome,
            selected: item.tipo === "list" && Boolean(pai?.campos.selected),
            no_access: false,
            loaded_at: null,
            changed_at: agora,
            changed_channel: "trabalho",
          };
      // O nome que mudou lá não é mudança de escolha: a versão fica.
      gravar(escrita, TIPOS.catalogo, id, campos, anterior?.versao ?? 1);
    }
    // O que não se alcança fica como estava, marcado: sair da lista apagaria a escolha.
    for (const { w, e } of parte.negados) {
      for (const { id, versao, campos } of catalogoDa(escrita, conexao)) {
        if (campos.workspace !== w) continue;
        if (e ? campos.kind === "space" && campos.external_id === e : campos.kind === "workspace")
          gravar(escrita, TIPOS.catalogo, id, { ...campos, no_access: true }, versao);
        if (!e || campos.space_id === e) vistos.add(id);
      }
    }
    if (parte.fila.length) {
      gravar(escrita, TIPOS.busca, busca, {
        ...registro.campos,
        fila: parte.fila,
        vistos: [...vistos],
      });
      return;
    }
    // Só no fim se sabe o que sumiu da origem.
    for (const { id } of catalogoDa(escrita, conexao))
      if (!vistos.has(id)) escrita.apagar(TIPOS.catalogo, id);
    escrita.apagar(TIPOS.busca, busca);
    if (registro.campos.trazer) trazerDepoisDaBusca(escrita, conexao, agora);
  }

  /** A recusa num espaço não diz que a chave morreu: quem diz é a identidade. */
  async function recusaDaChave(uso: Uso): Promise<Desfecho | null> {
    const identidade = await conectores.lerIdentidade(uso.pedido);
    if (identidade.situacao === "revogada") return { situacao: "revogada" };
    return identidade.situacao === "limite" ? aguardar(identidade) : null;
  }

  async function buscarEspacos(
    acesso: AcessoDaArea,
    uso: Uso,
    id: string,
    busca: BuscaDeEspacosNoMac,
  ): Promise<Desfecho> {
    const entradas: Entrada[] = [];
    const negados: Negado[] = [];
    let fila = busca.fila ?? [];
    const guardar = async (): Promise<Desfecho> => {
      await acesso.transacao((escrita) => gravarBusca(escrita, id, { entradas, negados, fila }));
      return { situacao: "seguir" };
    };

    if (!busca.fila) {
      // O começo lê os nomes dos espaços, que já aparecem na tela. Sem eles inteiros, nada fica.
      const lidos = await conectores.listarWorkspaces(uso.pedido);
      if (lidos.situacao === "revogada") return { situacao: "revogada" };
      if (lidos.situacao === "limite") return aguardar(lidos);
      for (const workspace of lidos.dados) {
        entradas.push({
          workspace: workspace.id,
          tipo: "workspace",
          externo: workspace.id,
          espaco: "",
          nome: workspace.nome,
        });
        const espacos = await conectores.listarEspacos({ ...uso.pedido, workspace: workspace.id });
        if (espacos.situacao === "limite") return aguardar(espacos);
        if (espacos.situacao === "revogada") {
          const recusa = await recusaDaChave(uso);
          if (recusa) return recusa;
          negados.push({ w: workspace.id, e: "" });
          continue;
        }
        for (const espaco of espacos.dados) {
          entradas.push({
            workspace: workspace.id,
            tipo: "space",
            externo: espaco.id,
            espaco: espaco.id,
            nome: espaco.nome,
          });
          fila.push({ w: workspace.id, e: espaco.id });
        }
      }
      return guardar();
    }

    const unidade = fila[0];
    if (!unidade) return guardar();
    const { w, e, p } = unidade;
    const negar = async (resposta: Resposta<unknown>): Promise<Desfecho | null> => {
      if (resposta.situacao === "limite") return aguardar(resposta);
      if (resposta.situacao !== "revogada") return null;
      const recusa = await recusaDaChave(uso);
      if (recusa) return recusa;
      negados.push({ w, e });
      fila = fila.filter((item) => item.w !== w || item.e !== e);
      return guardar();
    };
    let pastas: { id: string }[] = [];
    if (!p) {
      const lidas = await conectores.listarPastas({ ...uso.pedido, espaco: e });
      const fim = await negar(lidas);
      if (fim) return fim;
      if (lidas.situacao === "ok") pastas = lidas.dados;
    }
    const listas = await conectores.listarListas({
      ...uso.pedido,
      espaco: e,
      ...(p && { pasta: p }),
    });
    const fim = await negar(listas);
    if (fim) return fim;
    if (listas.situacao === "ok")
      for (const lista of listas.dados)
        entradas.push({
          workspace: w,
          tipo: "list",
          externo: lista.id,
          espaco: e,
          nome: lista.nome,
        });
    fila = [...pastas.map((pasta) => ({ w, e, p: pasta.id })), ...fila.slice(1)];
    return guardar();
  }

  async function receberPagina(
    acesso: AcessoDaArea,
    id: string,
    carga: CargaNoMac,
    responsavel: string,
    pagina: { tarefas: TarefaDaPagina[]; proxima: number | null },
  ) {
    const { conexao, workspace } = carga;
    if (pagina.proxima !== null && pagina.proxima !== carga.proxima + 1)
      throw new Error("Página inválida.");
    // Outra carga do mesmo espaço, ou a desconexão, tiram esta: o que ela leu não se grava.
    const vale = (leitura: LeituraDaArea) =>
      Boolean(ler(leitura, TIPOS.carga, id)) && contaUsavel(leitura, conexao);
    const listas = new Set(carga.listas);
    const unicas = new Map(
      pagina.tarefas
        .filter((tarefa) => listas.has(tarefa.lista))
        .map((tarefa) => [tarefa.id, caberNaCopia(tarefa)]),
    );
    await emLotes(acesso, [...unicas.values()], (escrita, lote) => {
      if (!vale(escrita)) return;
      const existentes = indiceDeTarefas(escrita);
      for (const dados of lote) {
        const anterior = existentes.get(chaveDaTarefa(workspace, dados.id));
        const tarefa: TarefaNoMac = anterior?.campos ?? {
          workspace,
          externo: dados.id,
          acessos: {},
        };
        gravar(escrita, TIPOS.tarefa, anterior?.id ?? deps.novoId(), {
          ...tarefa,
          acessos: { ...tarefa.acessos, [conexao]: { carga: id, dados } },
        });
      }
    });
    if (pagina.proxima !== null) {
      const proxima = pagina.proxima;
      await acesso.transacao((escrita) => {
        if (vale(escrita)) gravar(escrita, TIPOS.carga, id, { ...carga, proxima, responsavel });
      });
      return;
    }
    const sobrou = (tarefa: TarefaNoMac) => {
      const meu = tarefa.acessos[conexao];
      return tarefa.workspace === workspace && meu !== undefined && meu.carga !== id;
    };
    await retirarAcessos(acesso, conexao, sobrou, vale);
    await acesso.transacao((escrita) => {
      if (!vale(escrita)) return;
      const agora = deps.agora();
      const conhecidas = new Set(
        todos<SituacaoNoMac>(escrita, TIPOS.situacao)
          .filter((s) => s.campos.conexao === conexao && s.campos.workspace === workspace)
          .map((s) => s.campos.original_status),
      );
      for (const { campos } of todos<TarefaNoMac>(escrita, TIPOS.tarefa)) {
        const meu = campos.workspace === workspace ? campos.acessos[conexao] : undefined;
        if (!meu || meu.carga !== id || conhecidas.has(meu.dados.situacao)) continue;
        conhecidas.add(meu.dados.situacao);
        const situacao: SituacaoNoMac = {
          conexao,
          workspace,
          original_status: meu.dados.situacao,
          local_group: agruparSituacao(meu.dados.tipo),
          changed_at: agora,
          changed_channel: "trabalho",
        };
        gravar(escrita, TIPOS.situacao, deps.novoId(), situacao, 1);
      }
      for (const item of catalogoDa(escrita, conexao))
        if (item.campos.kind === "workspace" && item.campos.workspace === workspace)
          gravar(
            escrita,
            TIPOS.catalogo,
            item.id,
            { ...item.campos, loaded_at: agora, no_access: false },
            item.versao,
          );
      escrita.apagar(TIPOS.carga, id);
      contas.atualizou(escrita, conexao, agora);
    });
  }

  /** A tarefa fica guardada mesmo sem acesso: a anotação dela é ligada a este registro. */
  async function retirarAcessos(
    acesso: AcessoDaArea,
    conexao: string,
    sai: (tarefa: TarefaNoMac) => boolean,
    vale: (leitura: LeituraDaArea) => boolean,
  ) {
    const alvos = await acesso.transacao((leitura) =>
      vale(leitura)
        ? todos<TarefaNoMac>(leitura, TIPOS.tarefa).filter((tarefa) => sai(tarefa.campos))
        : [],
    );
    await emLotes(acesso, alvos, (escrita, lote) => {
      if (!vale(escrita)) return;
      for (const { id } of lote) {
        const atual = ler<TarefaNoMac>(escrita, TIPOS.tarefa, id);
        if (!atual || !sai(atual.campos)) continue;
        const { [conexao]: _, ...acessos } = atual.campos.acessos;
        gravar(escrita, TIPOS.tarefa, id, { ...atual.campos, acessos });
      }
    });
  }

  async function carregarPagina(
    acesso: AcessoDaArea,
    uso: Uso,
    id: string,
    carga: CargaNoMac,
  ): Promise<Desfecho> {
    let { responsavel } = carga;
    if (!responsavel) {
      const identidade = await conectores.lerIdentidade(uso.pedido);
      if (identidade.situacao === "limite") return aguardar(identidade);
      if (identidade.situacao === "revogada") return { situacao: "revogada" };
      responsavel = identidade.dados;
    }
    const pagina = await conectores.lerPagina({
      ...uso.pedido,
      workspace: carga.workspace,
      responsavel,
      pagina: carga.proxima,
      fechadasDesde: carga.fechadasDesde,
    });
    if (pagina.situacao === "limite") return aguardar(pagina);
    if (pagina.situacao === "revogada") {
      const recusa = await recusaDaChave(uso);
      if (recusa) return recusa;
      // A chave responde quem é: a recusa é só deste espaço de trabalho.
      await acesso.transacao((escrita) => {
        escrita.apagar(TIPOS.carga, id);
        for (const item of catalogoDa(escrita, carga.conexao))
          if (item.campos.kind === "workspace" && item.campos.workspace === carga.workspace)
            gravar(
              escrita,
              TIPOS.catalogo,
              item.id,
              { ...item.campos, no_access: true },
              item.versao,
            );
      });
      return { situacao: "seguir" };
    }
    await receberPagina(acesso, id, carga, responsavel, pagina.dados);
    return { situacao: "seguir" };
  }

  const buscas: Fonte = (leitura, conta) => {
    const busca = buscaDa(leitura, conta.id);
    if (!busca || busca.campos.falhou) return null;
    return {
      alvo: busca.id,
      fazer: (acesso, uso) => buscarEspacos(acesso, uso, busca.id, busca.campos),
      desistir: (acesso) =>
        acesso.transacao((escrita) => {
          const atual = ler<BuscaDeEspacosNoMac>(escrita, TIPOS.busca, busca.id);
          if (atual) gravar(escrita, TIPOS.busca, busca.id, { ...atual.campos, falhou: true });
        }),
    };
  };

  const cargas: Fonte = (leitura, conta) => {
    const carga = cargasDa(leitura, conta.id).sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    if (!carga) return null;
    return {
      alvo: carga.id,
      fazer: (acesso, uso) => carregarPagina(acesso, uso, carga.id, carga.campos),
      desistir: (acesso) => acesso.transacao((escrita) => escrita.apagar(TIPOS.carga, carga.id)),
    };
  };

  /** As escritas pedidas pela pessoa passam na frente do que só lê. */
  const fontes = [...outrasFontes, buscas, cargas];

  async function rodada(acesso: AcessoDaArea) {
    const paradas = new Set<string>();
    const parar = (conexao: string, milissegundosDeEspera: number) => {
      paradas.add(conexao);
      deps.agendar(milissegundosDeEspera, () => void acordar());
    };
    for (;;) {
      // O passo leva funções, e a transação devolve cópia do que retorna: ele sai por fora.
      const achados: { conta: ContaDoClickUp; passo: Passo }[] = [];
      await acesso.transacao((leitura) => {
        const ativas = contas.listar(leitura).filter((c) => usavel(c) && !paradas.has(c.id));
        for (const fonte of fontes)
          for (const conta of ativas) {
            const passo = fonte(leitura, conta);
            if (passo) return void achados.push({ conta, passo });
          }
      });
      const [proximo] = achados;
      if (!proximo) return;
      const { conta, passo } = proximo;
      const estado = estadoDa(conta.id);
      const espera = cota.espera(conta.conta);
      if (espera > 0) {
        estado.esperandoAte = milissegundos() + espera * 1000;
        parar(conta.id, espera * 1000);
        continue;
      }
      estado.esperandoAte = 0;
      const chamada = criarChamada(deps.porta, cota, conta.conta);
      const uso: Uso = {
        chamada,
        pedido: {
          acesso: "-",
          sinal: AbortSignal.timeout(PRAZO_MS),
          transportar: chamada.transportar,
        },
      };
      let desfecho: Desfecho | null = null;
      try {
        desfecho = await passo.fazer(acesso, uso);
      } catch {
        // O conector não repete o motivo; a porta guardou por que não houve resposta.
        if (chamada.falha === "sem_chave") desfecho = { situacao: "sem_chave" };
        else if (chamada.falha) desfecho = { situacao: "sem_resposta" };
      }
      if (desfecho?.situacao === "seguir") {
        estado.semResposta = false;
        tentativas.delete(passo.alvo);
      } else if (desfecho?.situacao === "aguardar") {
        estado.esperandoAte = milissegundos() + Math.max(1, desfecho.segundos) * 1000;
        parar(conta.id, Math.max(1, desfecho.segundos) * 1000);
      } else if (desfecho?.situacao === "sem_resposta") {
        // Sem internet não conta tentativa: a carga espera a rede voltar.
        estado.semResposta = true;
        parar(conta.id, NOVA_TENTATIVA_MS);
      } else if (desfecho) {
        const motivo = desfecho.situacao === "revogada" ? "revogada" : null;
        await acesso.transacao((escrita) =>
          contas.precisaReconectar(escrita, conta.id, motivo, deps.agora()),
        );
        paradas.add(conta.id);
      } else {
        const feitas = (tentativas.get(passo.alvo) ?? 0) + 1;
        tentativas.set(passo.alvo, feitas);
        if (feitas >= TENTATIVAS) {
          tentativas.delete(passo.alvo);
          estado.semResposta = false;
          await passo.desistir(acesso);
        } else {
          estado.semResposta = true;
          parar(conta.id, NOVA_TENTATIVA_MS);
        }
      }
    }
  }

  /** Faz o que houver para fazer. Um ciclo por vez; o pedido que chega no meio entra no próximo. */
  function acordar(): Promise<void> {
    const onde = acesso;
    if (!onde) return Promise.resolve();
    deNovo = true;
    rodando ??= (async () => {
      while (deNovo) {
        deNovo = false;
        // O disco que falhou será lido de novo na próxima vez.
        await rodada(onde).catch(() => deps.agendar(NOVA_TENTATIVA_MS, () => void acordar()));
      }
    })().finally(() => {
      rodando = null;
      if (deNovo) void acordar();
    });
    return rodando;
  }

  /** Marca de novo o que já foi trazido uma vez; sem lista escolhida, o espaço sai da cópia. */
  async function atualizar() {
    const onde = acesso;
    if (!onde) return;
    const vazios = await onde.transacao((escrita) => {
      const semLista: { conexao: string; workspace: string }[] = [];
      for (const conta of contas.listar(escrita).filter(usavel)) {
        const andando = new Set(cargasDa(escrita, conta.id).map((c) => c.campos.workspace));
        for (const { campos } of catalogoDa(escrita, conta.id)) {
          if (campos.kind !== "workspace" || !campos.loaded_at) continue;
          const listas = listasEscolhidas(escrita, conta.id, campos.workspace);
          if (!listas.length) semLista.push({ conexao: conta.id, workspace: campos.workspace });
          else if (!andando.has(campos.workspace))
            comecarCarga(escrita, deps.novoId(), conta.id, campos.workspace, listas, deps.agora());
        }
      }
      return semLista;
    });
    for (const { conexao, workspace } of vazios)
      await retirarAcessos(
        onde,
        conexao,
        (tarefa) => tarefa.workspace === workspace && tarefa.acessos[conexao] !== undefined,
        () => true,
      );
    await acordar();
  }

  function periodico() {
    deps.agendar(ATUALIZAR_A_CADA_MS, () => {
      void atualizar()
        .catch(() => undefined)
        .finally(periodico);
    });
  }

  /** Na primeira vez, o app aberto já traz o que mudou. */
  function abrir(onde: AcessoDaArea) {
    if (acesso) return;
    acesso = onde;
    periodico();
    void atualizar().catch(() => undefined);
  }

  const semPermissao = {
    code: "sem_permissao",
    message: "A conexão não permite consultar tarefas.",
  };
  const semRemover = () => {
    throw new Error("Este pedido não aceita exclusão.");
  };
  const semEditar = () => {
    throw new Error("Este pedido não aceita edição.");
  };
  const semCriar = () => {
    throw new Error("A busca cria estes registros.");
  };
  /** O pedido que só começa um trabalho: existir já basta para recusar a repetição. */
  const pedidoAberto = (tipo: string) => (leitura: LeituraDaArea, id: string) =>
    leitura.registro(tipo, id)
      ? { versao: 1, campos: {}, alteradoEm: deps.agora(), canal: "trabalho" }
      : null;

  const carga = z.strictObject({
    connection_id: z.uuid(),
    workspace_id: z.string().min(1).max(255),
  });
  const descoberta = z.strictObject({
    connection_id: z.uuid(),
    trazer: z.literal(true).optional(),
  });
  const escolha = z.strictObject({ selected: z.boolean() });
  const agrupamento = z.strictObject({ local_group: z.enum(["open", "in_progress", "done"]) });

  const iniciarCargaClickUp: ComandoLocal = {
    operacao: "criar",
    campos: carga,
    impedimento(leitura, _id, campos) {
      const { connection_id, workspace_id } = carga.parse(campos);
      if (!contaUsavel(leitura, connection_id)) return semPermissao;
      return listasEscolhidas(leitura, connection_id, workspace_id).length
        ? null
        : { code: "sem_listas", message: "Escolha ao menos uma lista." };
    },
    entidade: {
      tipo: TIPOS.carga,
      ler: pedidoAberto(TIPOS.carga),
      inserir(escrita, id, alteracao) {
        const { connection_id, workspace_id } = carga.parse(alteracao.campos);
        const listas = listasEscolhidas(escrita, connection_id, workspace_id);
        comecarCarga(escrita, id, connection_id, workspace_id, listas, alteracao.agora);
        estadoDa(connection_id).semResposta = false;
        deps.agendar(0, () => void acordar());
      },
      atualizar: semEditar,
      remover: semRemover,
    },
  };

  const descobrirClickUp: ComandoLocal = {
    operacao: "criar",
    campos: descoberta,
    impedimento(leitura, _id, campos) {
      return contaUsavel(leitura, descoberta.parse(campos).connection_id) ? null : semPermissao;
    },
    entidade: {
      tipo: TIPOS.busca,
      ler: pedidoAberto(TIPOS.busca),
      inserir(escrita, id, alteracao) {
        const { connection_id: conexao, trazer } = descoberta.parse(alteracao.campos);
        // Uma busca por conexão: a nova toma o lugar da anterior, sem perder o que já se pediu.
        const anterior = buscaDa(escrita, conexao);
        if (anterior) escrita.apagar(TIPOS.busca, anterior.id);
        const busca: BuscaDeEspacosNoMac = {
          conexao,
          fila: null,
          vistos: [],
          trazer: Boolean(trazer || anterior?.campos.trazer),
        };
        gravar(escrita, TIPOS.busca, id, busca, 1);
        estadoDa(conexao).semResposta = false;
        deps.agendar(0, () => void acordar());
      },
      atualizar: semEditar,
      remover: semRemover,
    },
  };

  /** A escolha e o agrupamento só valem com a conexão que os trouxe ainda permitindo. */
  const doCatalogo = <T extends { conexao: string; changed_at: Instante; changed_channel: string }>(
    leitura: LeituraDaArea,
    tipo: string,
    id: string,
  ): Lido<T> | null => {
    const registro = ler<T>(leitura, tipo, id);
    return registro && contaUsavel(leitura, registro.campos.conexao) ? registro : null;
  };

  const escolherListaClickUp: ComandoLocal = {
    operacao: "editar",
    campos: escolha,
    entidade: {
      tipo: TIPOS.catalogo,
      ler(leitura, id) {
        const item = doCatalogo<ItemDoCatalogo>(leitura, TIPOS.catalogo, id);
        return item && item.campos.kind !== "workspace"
          ? {
              versao: item.versao,
              campos: { selected: item.campos.selected },
              alteradoEm: item.campos.changed_at,
              canal: item.campos.changed_channel,
            }
          : null;
      },
      atualizar(escrita, id, alteracao) {
        const { selected } = escolha.parse(alteracao.campos);
        const item = ler<ItemDoCatalogo>(escrita, TIPOS.catalogo, id);
        if (!item) return;
        const mudanca = {
          selected,
          changed_at: alteracao.agora,
          changed_channel: alteracao.canal,
        };
        gravar(escrita, TIPOS.catalogo, id, { ...item.campos, ...mudanca }, alteracao.versao);
        if (item.campos.kind !== "space") return;
        for (const filho of catalogoDa(escrita, item.campos.conexao))
          if (
            filho.campos.kind === "list" &&
            filho.campos.workspace === item.campos.workspace &&
            filho.campos.space_id === item.campos.external_id
          )
            gravar(escrita, TIPOS.catalogo, filho.id, { ...filho.campos, ...mudanca });
      },
      inserir: semCriar,
      remover: semRemover,
    },
  };

  const agruparSituacaoClickUp: ComandoLocal = {
    operacao: "editar",
    campos: agrupamento,
    entidade: {
      tipo: TIPOS.situacao,
      ler(leitura, id) {
        const item = doCatalogo<SituacaoNoMac>(leitura, TIPOS.situacao, id);
        return item
          ? {
              versao: item.versao,
              campos: { local_group: item.campos.local_group },
              alteradoEm: item.campos.changed_at,
              canal: item.campos.changed_channel,
            }
          : null;
      },
      atualizar(escrita, id, alteracao) {
        const { local_group } = agrupamento.parse(alteracao.campos);
        const item = ler<SituacaoNoMac>(escrita, TIPOS.situacao, id);
        if (!item) return;
        gravar(
          escrita,
          TIPOS.situacao,
          id,
          {
            ...item.campos,
            local_group,
            changed_at: alteracao.agora,
            changed_channel: alteracao.canal,
          },
          alteracao.versao,
        );
      },
      inserir: semCriar,
      remover: semRemover,
    },
  };

  const catalogoClickUp: ConsultaLocal<{ conexao: string }, unknown> = {
    entrada: pedidoDeCatalogo,
    carregar(leitura, { conexao }) {
      const vazio = {
        itens: [],
        cargas: [],
        situacoes: [],
        perdas: 0,
        descobrindo: false,
        esperando: false,
        semResposta: false,
        falhou: false,
        tarefas: 0,
      };
      if (!contaUsavel(leitura, conexao)) return vazio;
      const tarefas = todos<TarefaNoMac>(leitura, TIPOS.tarefa)
        .map((tarefa) => tarefa.campos.acessos[conexao])
        .filter((meu) => meu !== undefined);
      const busca = buscaDa(leitura, conexao);
      const andando = cargasDa(leitura, conexao);
      const estado = estadoDa(conexao);
      const pendente = andando.length > 0 || Boolean(busca && !busca.campos.falhou);
      const ordem = (a: string, b: string) => a.localeCompare(b, "pt-BR");
      return {
        ...vazio,
        itens: catalogoDa(leitura, conexao)
          .map(({ id, versao, campos }) => ({
            id,
            workspace_id: campos.workspace,
            kind: campos.kind,
            external_id: campos.external_id,
            space_id: campos.space_id,
            name: campos.name,
            selected: campos.selected,
            ...(campos.no_access && { sem_acesso: true }),
            loaded_at: campos.loaded_at,
            version: versao,
          }))
          .sort((a, b) => ordem(a.kind, b.kind) || ordem(a.name, b.name)),
        situacoes: todos<SituacaoNoMac>(leitura, TIPOS.situacao)
          .filter((situacao) => situacao.campos.conexao === conexao)
          .map(({ id, versao, campos }) => ({
            id,
            workspace_id: campos.workspace,
            original_status: campos.original_status,
            local_group: campos.local_group,
            version: versao,
          }))
          .sort((a, b) => ordem(a.original_status, b.original_status)),
        cargas: andando.map(({ id, campos }) => ({
          workspace_id: campos.workspace,
          next_page: campos.proxima,
          quantidade: tarefas.filter((meu) => meu.carga === id).length,
        })),
        descobrindo: Boolean(busca && !busca.campos.falhou),
        esperando: pendente && estado.esperandoAte > milissegundos(),
        semResposta: pendente && estado.semResposta,
        falhou: Boolean(busca?.campos.falhou),
        tarefas: tarefas.length,
      };
    },
    montar: (dados) => dados,
  };

  /** Depois de uma mudança feita daqui, as listas escolhidas do espaço são trazidas de novo. */
  function recarregar(escrita: EscritaDaArea, conexao: string, workspace: string) {
    if (!contaUsavel(escrita, conexao)) return;
    const listas = listasEscolhidas(escrita, conexao, workspace);
    if (listas.length)
      comecarCarga(escrita, deps.novoId(), conexao, workspace, listas, deps.agora());
  }

  /** A desconexão leva o filtro e o que estava por fazer; as tarefas e as anotações ficam. */
  function esquecerConexao(escrita: EscritaDaArea, conexao: string) {
    for (const { id } of cargasDa(escrita, conexao)) escrita.apagar(TIPOS.carga, id);
    for (const { id } of catalogoDa(escrita, conexao)) escrita.apagar(TIPOS.catalogo, id);
    const busca = buscaDa(escrita, conexao);
    if (busca) escrita.apagar(TIPOS.busca, busca.id);
    estados.delete(conexao);
  }

  return {
    abrir,
    acordar,
    atualizar,
    /** Resolve quando o ciclo em andamento acaba. */
    ocioso: () => rodando ?? Promise.resolve(),
    cota,
    recarregar,
    esquecerConexao,
    consultas: { catalogoClickUp: catalogoClickUp as ConsultaLocal },
    comandos: {
      iniciarCargaClickUp,
      descobrirClickUp,
      escolherListaClickUp,
      agruparSituacaoClickUp,
    },
  };
}
export type Sincronia = ReturnType<typeof criarSincronia>;
