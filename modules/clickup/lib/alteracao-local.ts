/**
 * Alterar uma tarefa a partir deste Mac, com as regras de `alteracao.ts`: a janela pede a releitura
 * no ClickUp, a proposta mostra o que muda e só a confirmação envia. Devolver tarefa delegada fica
 * de fora, porque o histórico de delegação é do serviço.
 */
import { diaCivilDe, type Fuso, instante, instanteDaParede, paredeDe } from "@app/base/tempo";
import {
  type AcessoDaArea,
  type ComandoLocal,
  type ConsultaDeFora,
  FalhaDaArea,
  type LeituraDaArea,
  type Momento,
} from "@app/sync/area";
import { z } from "zod";
import { type TarefaRecebida, tarefaRecebida } from "../contrato.ts";
import { agruparSituacao, trocaDeResponsaveis } from "../dominio.ts";
import { conteudoCabe, type Operacoes } from "./operacoes-locais.ts";
import {
  ALTERAR_TAREFAS,
  type DadosDaTarefa,
  type DependenciasDoClickUp,
  gravar,
  type ItemDoCatalogo,
  ler,
  type SituacaoNoMac,
  type TarefaNoMac,
  TIPOS,
  todos,
} from "./registros.ts";
import { type Desfecho, type Fonte, type Uso, usavel } from "./sincronia.ts";

/** Por quanto tempo a releitura vale para propor. */
const LEITURA_VALE_MS = 10 * 60_000;

/** A tarefa por uma das conexões que ainda consultam, de preferência uma que permita alterar. */
function localizar(leitura: LeituraDaArea, deps: DependenciasDoClickUp, id: string) {
  const registro = ler<TarefaNoMac>(leitura, TIPOS.tarefa, id);
  if (!registro) return null;
  const minhas = deps.contas
    .listar(leitura)
    .filter((conta) => usavel(conta) && registro.campos.acessos[conta.id])
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const altera = minhas.find((conta) => conta.permissoes.includes(ALTERAR_TAREFAS));
  const conexao = (altera ?? minhas[0])?.id;
  if (!conexao) return null;
  const tarefa = tarefaRecebida.safeParse(registro.campos.acessos[conexao]?.dados);
  if (!tarefa.success) return null;
  return {
    id,
    versao: registro.versao,
    campos: registro.campos,
    externo: registro.campos.externo,
    workspace: registro.campos.workspace,
    conexao,
    conta: altera?.rotulo ?? null,
    tarefa: tarefa.data,
  };
}
type Local = NonNullable<ReturnType<typeof localizar>>;

function destinoDe(leitura: LeituraDaArea, local: Local) {
  const itens = todos<ItemDoCatalogo>(leitura, TIPOS.catalogo)
    .map((item) => item.campos)
    .filter((item) => item.conexao === local.conexao && item.workspace === local.workspace);
  const nome = (tipo: ItemDoCatalogo["kind"], externo: string) =>
    itens.find((item) => item.kind === tipo && item.external_id === externo)?.name;
  return [nome("space", local.tarefa.espaco), nome("list", local.tarefa.lista)]
    .filter(Boolean)
    .join(" / ");
}

const lidaHaPouco = ({ agora }: Momento, { conferidaEm, falha }: TarefaRecebida) =>
  !falha && !!conferidaEm && Date.parse(agora) - Date.parse(conferidaEm) <= LEITURA_VALE_MS;

const instanteDoPrazo = (prazo: string) => instante(new Date(Number(prazo)).toISOString());

const diaDoPrazo = (fuso: Fuso, prazo: string | null) =>
  prazo === null ? null : diaCivilDe(instanteDoPrazo(prazo), fuso);

/** O novo dia leva a hora que o prazo tinha; sem prazo antes, o meio do dia. */
function prazoNoDia(fuso: Fuso, dia: string, anterior: string | null) {
  const hora = anterior === null ? "12:00" : paredeDe(instanteDoPrazo(anterior), fuso).slice(11);
  const momento = instanteDaParede(`${dia}T${hora}`, fuso);
  return momento === null ? null : String(Date.parse(momento));
}

const alteracao = z.strictObject({
  task_id: z.uuid(),
  status: z.string().min(1).max(200).optional(),
  due_on: z.iso.date().nullable().optional(),
  description: z.string().max(50_000).optional(),
  responsaveis: z.array(z.string().regex(/^\d+$/)).max(100).optional(),
  /** Os que a janela mostrava: só o que a pessoa mudou sobre eles vale. */
  responsaveis_vistos: z.array(z.string().regex(/^\d+$/)).max(100).optional(),
});

const conferencia = z.strictObject({ check: z.strictObject({ requested: z.literal(true) }) });

export function criarAlteracaoLocal(
  deps: DependenciasDoClickUp,
  operacoes: Pick<Operacoes, "propor" | "emAberto">,
  acordar: () => void,
) {
  /** A releitura que não saiu deste Mac, para a tela dizer uma vez. */
  const semResposta = new Map<string, "sem_internet" | "sem_resposta">();

  function montarProposta(leitura: LeituraDaArea, campos: unknown, momento: Momento) {
    const pedido = alteracao.parse(campos);
    const recusa = (code: string, message: string) => ({ impedimento: { code, message } });
    const local = localizar(leitura, deps, pedido.task_id);
    if (!local || local.conta === null)
      return recusa(
        "sem_permissao",
        "A sua conexão com o ClickUp não permite alterar esta tarefa. Reconecte e autorize a alteração.",
      );
    const { tarefa } = local;
    if (!lidaHaPouco(momento, tarefa))
      return recusa("conferir_antes", "Confira a tarefa no ClickUp antes de propor a mudança.");
    const abertas = operacoes.emAberto(leitura, "tarefa.alterar", momento.agora);
    // A que só foi proposta não segura: a pessoa pode ter fechado a janela e querer outra coisa.
    if (abertas.some((item) => item.alvo === local.externo && item.situacao !== "proposed"))
      return recusa(
        "ja_ha_mudanca",
        "Já há uma mudança desta tarefa a caminho do ClickUp. Espere o resultado.",
      );
    const mudancas: { field: string; before: string | null; after: string | null }[] = [];
    let concluindo = false;
    if (pedido.status !== undefined && pedido.status !== tarefa.situacao) {
      const escolhida = tarefa.situacoes?.find((item) => item.nome === pedido.status);
      if (!escolhida) return recusa("situacao_invalida", "Esta lista não tem essa situação.");
      concluindo = agruparSituacao(escolhida.tipo) === "done";
      mudancas.push({ field: "situacao", before: tarefa.situacao, after: escolhida.nome });
    }
    // O mesmo dia não mexe na hora que o prazo tinha.
    if (pedido.due_on !== undefined && pedido.due_on !== diaDoPrazo(momento.fuso, tarefa.prazo)) {
      const depois =
        pedido.due_on === null ? null : prazoNoDia(momento.fuso, pedido.due_on, tarefa.prazo);
      if (pedido.due_on !== null && depois === null) return recusa("invalido", "Prazo inválido.");
      mudancas.push({ field: "prazo", before: tarefa.prazo, after: depois });
    }
    const formatada = tarefa.markdown ?? tarefa.descricao;
    if (pedido.description !== undefined && pedido.description !== formatada)
      mudancas.push({ field: "descricao", before: formatada, after: pedido.description });
    let delegando = false;
    let saiu = false;
    if (pedido.responsaveis !== undefined) {
      const participantes = tarefa.participantes;
      const antes = [...new Set(tarefa.responsaveis)].sort();
      // A tarefa pode ter sido relida no meio: o que a pessoa não viu fica como está.
      const vistos = new Set(pedido.responsaveis_vistos ?? antes);
      const pedidos = new Set(pedido.responsaveis);
      const depois = [
        ...new Set([
          ...antes.filter((id) => !vistos.has(id) || pedidos.has(id)),
          ...[...pedidos].filter((id) => !vistos.has(id)),
        ]),
      ].sort();
      if (
        !participantes ||
        !depois.length ||
        depois.some((id) => !antes.includes(id) && !participantes.pessoas.some((p) => p.id === id))
      )
        return recusa(
          "responsaveis_indisponiveis",
          "Confira as pessoas disponíveis no ClickUp antes de delegar.",
        );
      if (!antes.includes(participantes.identidade))
        return recusa(
          "responsavel_mudou",
          "Você não está entre os responsáveis. Confira a tarefa novamente.",
        );
      if (JSON.stringify(antes) !== JSON.stringify(depois)) {
        const troca = trocaDeResponsaveis(antes, depois, participantes.identidade);
        delegando = true;
        saiu = !troca.titularContinua;
        mudancas.push({
          field: "responsaveis",
          before: JSON.stringify(antes),
          after: JSON.stringify({ add: troca.entram, rem: troca.saem }),
        });
      }
    }
    if (!mudancas.length) return recusa("nada_mudou", "Nada foi mudado.");
    return {
      conexao: local.conexao,
      conteudo: {
        service: "ClickUp",
        title: tarefa.titulo,
        action: delegando
          ? "Alterar responsáveis"
          : concluindo
            ? "Concluir nos dois"
            : "Salvar no ClickUp",
        account: local.conta,
        target: local.externo,
        destination: destinoDe(leitura, local) || "ClickUp",
        changes: mudancas,
        consequence: saiu
          ? "Ela sai da sua lista e do progresso do projeto."
          : delegando
            ? "Os nomes são os exibidos pelo ClickUp. A mudança é feita na origem e aparece aqui."
            : "A mudança é feita no ClickUp e aparece aqui.",
        undoable: true,
        observed_version: tarefa.atualizadaEm ?? null,
      },
    };
  }

  const semUso = () => {
    throw new Error("Este pedido não aceita esta ação.");
  };

  const conferirTarefaClickUp: ComandoLocal = {
    operacao: "editar",
    campos: conferencia,
    entidade: {
      tipo: TIPOS.tarefa,
      ler(leitura, id, { agora }) {
        const local = localizar(leitura, deps, id);
        return local
          ? { versao: local.versao, campos: { check: null }, alteradoEm: agora, canal: "trabalho" }
          : null;
      },
      atualizar(escrita, id, { versao }) {
        const local = localizar(escrita, deps, id);
        if (!local) return;
        semResposta.delete(id);
        gravar(escrita, TIPOS.tarefa, id, { ...local.campos, conferir: local.conexao }, versao);
        deps.agendar(0, acordar);
      },
      inserir: semUso,
      remover: semUso,
    },
  };

  const proporAlteracaoClickUp: ComandoLocal = {
    operacao: "criar",
    campos: alteracao,
    sigilosos: ["description", "responsaveis", "responsaveis_vistos"],
    impedimento(leitura, _id, campos, momento) {
      const montada = montarProposta(leitura, campos, momento);
      if ("impedimento" in montada) return montada.impedimento;
      return conteudoCabe(montada.conteudo)
        ? null
        : { code: "invalido", message: "A mudança é grande demais para enviar daqui." };
    },
    entidade: {
      tipo: TIPOS.operacao,
      ler(leitura, id, { agora }) {
        return leitura.registro(TIPOS.operacao, id)
          ? { versao: 1, campos: {}, alteradoEm: agora, canal: "trabalho" }
          : null;
      },
      inserir(escrita, id, { campos, agora, fuso, canal }) {
        const montada = montarProposta(escrita, campos, { agora, fuso });
        if ("impedimento" in montada) throw new Error("A proposta deixou de valer.");
        const { conexao: connection_id, conteudo: content } = montada;
        operacoes.propor(
          escrita,
          id,
          { kind: "tarefa.alterar", connection_id, content },
          agora,
          canal,
        );
      },
      atualizar: semUso,
      remover: semUso,
    },
  };

  const alteracaoClickUp: ConsultaDeFora<{ tarefa: string }> = {
    entrada: z.strictObject({ tarefa: z.uuid() }),
    async responder(acesso, { tarefa: id }, momento) {
      const falha = semResposta.get(id);
      if (falha) {
        semResposta.delete(id);
        throw new FalhaDaArea(
          falha,
          falha === "sem_internet"
            ? "Sem internet. Conecte-se e tente de novo."
            : "O ClickUp não respondeu. Tente de novo.",
        );
      }
      return acesso.transacao((leitura) => {
        const local = localizar(leitura, deps, id);
        if (!local) return null;
        const { tarefa } = local;
        const grupos = new Map(
          todos<SituacaoNoMac>(leitura, TIPOS.situacao)
            .map((item) => item.campos)
            .filter((s) => s.conexao === local.conexao && s.workspace === local.workspace)
            .map((s) => [s.original_status, s.local_group]),
        );
        const aberta = operacoes
          .emAberto(leitura, "tarefa.alterar", momento.agora)
          .find((item) => item.alvo === local.externo);
        return {
          id,
          version: local.versao,
          titulo: tarefa.titulo,
          situacao: tarefa.situacao,
          situacoes: (tarefa.situacoes ?? []).map(({ nome, tipo }) => ({
            nome,
            tipo,
            grupo: grupos.get(nome) ?? agruparSituacao(tipo),
          })),
          prazo: diaDoPrazo(momento.fuso, tarefa.prazo),
          descricao: tarefa.markdown ?? tarefa.descricao,
          conferidaEm: tarefa.conferidaEm ?? null,
          lida: lidaHaPouco(momento, tarefa),
          falha: tarefa.falha ?? null,
          responsaveis: tarefa.responsaveis,
          participantes: tarefa.participantes ?? null,
          podeAlterar: local.conta !== null,
          fuso: momento.fuso,
          operacao: aberta ? { id: aberta.id, situacao: aberta.situacao } : null,
        };
      });
    },
  };

  /** Grava o resultado na cópia e encerra o pedido de releitura. */
  function anotar(
    acesso: AcessoDaArea,
    id: string,
    conexao: string,
    mudar: (dados: DadosDaTarefa) => DadosDaTarefa,
  ) {
    return acesso.transacao((escrita) => {
      const registro = ler<TarefaNoMac>(escrita, TIPOS.tarefa, id);
      const meu = registro?.campos.acessos[conexao];
      if (!registro || registro.campos.conferir !== conexao) return;
      const acessos = { ...registro.campos.acessos };
      if (meu) acessos[conexao] = { ...meu, dados: mudar(meu.dados) };
      gravar(escrita, TIPOS.tarefa, id, { ...registro.campos, acessos, conferir: null });
    });
  }

  async function conferir(
    acesso: AcessoDaArea,
    uso: Uso,
    id: string,
    conexao: string,
  ): Promise<Desfecho> {
    const alvo = await acesso.transacao((leitura) => {
      const registro = ler<TarefaNoMac>(leitura, TIPOS.tarefa, id);
      return registro?.campos.acessos[conexao] ? registro.campos : null;
    });
    if (!alvo) {
      await anotar(acesso, id, conexao, (dados) => dados);
      return { situacao: "seguir" };
    }
    const naoSaiu = async (): Promise<Desfecho | null> => {
      const { falha } = uso.chamada;
      if (!falha) return null;
      if (falha === "sem_chave") {
        await anotar(acesso, id, conexao, (dados) => ({
          ...dados,
          falha: "sem_acesso",
          conferidaEm: deps.agora(),
        }));
        return { situacao: "sem_chave" };
      }
      semResposta.set(id, falha);
      await anotar(acesso, id, conexao, (dados) => dados);
      return { situacao: "sem_resposta" };
    };
    const recusada = async (leitura: { situacao: "sem_acesso" | "limite" }): Promise<Desfecho> => {
      const falha = leitura.situacao;
      await anotar(acesso, id, conexao, (dados) => ({
        ...dados,
        falha,
        conferidaEm: deps.agora(),
      }));
      if (falha === "limite") return { situacao: "seguir" };
      const identidade = await deps.conectores.lerIdentidade(uso.pedido);
      return { situacao: identidade.situacao === "revogada" ? "revogada" : "seguir" };
    };
    try {
      const { conectores } = deps;
      const lida = await conectores.lerTarefa({ ...uso.pedido, tarefa: alvo.externo });
      if (lida.situacao !== "ok") return await recusada(lida);
      const situacoes = await conectores.listarSituacoes({
        ...uso.pedido,
        lista: lida.dados.lista,
      });
      if (situacoes.situacao !== "ok") return await recusada(situacoes);
      const pessoas = await conectores
        .lerPessoas({ ...uso.pedido, workspace: alvo.workspace })
        .catch(() => null);
      const { responsaveis } = lida.dados;
      const participantes =
        pessoas?.situacao === "ok"
          ? {
              ...pessoas.dados,
              pessoas: [
                ...pessoas.dados.pessoas,
                ...responsaveis
                  .filter((quem) => !pessoas.dados.pessoas.some((p) => p.id === quem))
                  .map((quem) => ({ id: quem, nome: `Pessoa ${quem}` })),
              ],
            }
          : undefined;
      await anotar(acesso, id, conexao, (dados) => {
        const conferidaEm = deps.agora();
        const { id: _, ...origem } = lida.dados;
        const nova = tarefaRecebida.safeParse({
          ...dados,
          ...origem,
          cortada: undefined,
          participantes,
          situacoes: situacoes.dados,
          conferidaEm,
          falha: undefined,
        });
        return nova.success
          ? ({ ...nova.data, conferidaEm } as DadosDaTarefa)
          : { ...dados, falha: "grande", conferidaEm };
      });
      return { situacao: "seguir" };
    } catch (erro) {
      const desfecho = await naoSaiu();
      if (desfecho) return desfecho;
      throw erro;
    }
  }

  const fonte: Fonte = (leitura, { id: conexao }) => {
    const pendente = todos<TarefaNoMac>(leitura, TIPOS.tarefa)
      .filter((tarefa) => tarefa.campos.conferir === conexao)
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    if (!pendente) return null;
    const { id } = pendente;
    return {
      alvo: `conferir:${id}`,
      fazer: (acesso, uso) => conferir(acesso, uso, id, conexao),
      desistir: (acesso) => {
        semResposta.set(id, "sem_resposta");
        return anotar(acesso, id, conexao, (dados) => dados);
      },
    };
  };

  return {
    comandos: { conferirTarefaClickUp, proporAlteracaoClickUp },
    consultasDeFora: { alteracaoClickUp: alteracaoClickUp as ConsultaDeFora },
    fonte,
  };
}
