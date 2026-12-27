/**
 * Projetos sobre a cópia do Mac: sem rede, as mesmas leituras do serviço, com a mesma montagem, e a
 * escrita pela fila, com as regras do Quadro (ADR 0077): sobre o que a tela mostrou, sem passar na
 * frente do que já está guardado, e o conflito resolvido em Envio deste Mac.
 */
import { TIPO_VINCULAVEL as COMPROMISSO } from "@app/agenda/contrato";
import { TIPO_VINCULAVEL as ARQUIVO } from "@app/arquivos/contrato";
import type { Relogio } from "@app/base/relogio";
import { TIPO_VINCULAVEL as LIVRO } from "@app/biblioteca/contrato";
import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import {
  aulasPorProjetoNaCopia,
  comCadernosDeCursosPendentes,
  cursoVinculavelNoAparelho,
} from "@app/estudos/local";
import { cadernoVinculavelNoAparelho, notaVinculavelNoAparelho } from "@app/notas/local";
import {
  catalogoLocalDeProjetos,
  DESFAZ,
  detalheDoProjeto,
  ehDeProjeto,
  itensDoProjeto,
  leituraDosProjetosDoMotor,
  materiaisRecentesNoAparelho,
  projetoDaTarefa,
  projetos,
  projetosDasTarefas,
  projetosDoRegistro,
  type RegistroNoAparelho,
  registrosVinculaveis,
} from "@app/projetos/local";
import { TIPO_VINCULAVEL as REUNIAO } from "@app/reunioes/contrato";
import type { Visao, Visto } from "@app/sync/motor";
import type { Campos, Comando } from "@app/sync/protocolo";
import { criarEnvioGuardado } from "./envio-guardado.ts";
import type { criarSincronizacaoDoMac } from "./sincronizacao.ts";

/** Na ordem do serviço. Sem `ler`, a cópia não traz o tipo, e o item aparece sem nome. */
const REGISTRO: RegistroNoAparelho = [
  cursoVinculavelNoAparelho,
  COMPROMISSO,
  LIVRO,
  notaVinculavelNoAparelho,
  cadernoVinculavelNoAparelho,
  ARQUIVO,
  REUNIAO,
];

type Leitura = Awaited<ReturnType<typeof leituraDosProjetosDoMotor>>;
type Local = (
  leitura: Leitura,
  parametros: Record<string, string | undefined>,
  quando: Parameters<typeof projetos>[1],
) => Promise<unknown>;

/** As que a cópia tem inteiras: com mudança a caminho, ela sabe mais que o serviço. */
const INTEIRAS: Record<string, Local> = {
  projetos: (leitura, _, quando) => projetos(leitura, quando),
  projetosParaEstudos: async (leitura) => ({
    items: leitura.projetos
      .filter((projeto) => !projeto.archived && !leitura.aulas?.has(projeto.id))
      .map(({ id, name }) => ({ id, nome: name })),
  }),
  detalheDoProjeto: (leitura, { id = "" }, quando) => detalheDoProjeto(leitura, { id }, quando),
  projetoDaTarefa: (leitura, { id = "" }) => projetoDaTarefa(leitura, { id }),
  projetosDasTarefas: (leitura) => projetosDasTarefas(leitura),
  projetosDoRegistro: (leitura, { tipo = "", alvo = "" }) =>
    projetosDoRegistro(leitura, { tipo, alvo }, REGISTRO),
};
/** Trazem registros de outros módulos, que a cópia só tem em parte: com rede, vale o serviço. */
const DOS_REGISTROS: Record<string, Local> = {
  materiaisRecentes: (leitura) => materiaisRecentesNoAparelho(leitura, REGISTRO),
  itensDoProjeto: (leitura, { id = "", tipo }) => itensDoProjeto(leitura, { id, tipo }, REGISTRO),
  registrosVinculaveis: (leitura, { id = "", tipo }) =>
    registrosVinculaveis(leitura, { id, tipo }, REGISTRO),
};

/** As respostas que contam ou listam tarefas, e que têm onde dizer que uma origem faltou. */
const COM_TAREFAS = new Set([INTEIRAS.projetos, INTEIRAS.detalheDoProjeto]);

const CONTADOS = new Set(["tarefa", "curso", "projeto", "projeto_da_tarefa", "vinculo_de_projeto"]);
/** O que ainda vai chegar à cópia. O recusado espera a pessoa, e a conta é a do serviço. */
const A_CAMINHO = new Set(["salvo_neste_aparelho", "aguardando_envio", "recebido"]);
const mudancaACaminho = ({ registros }: Visao) =>
  registros.some(({ type, situacao }) => CONTADOS.has(type) && A_CAMINHO.has(situacao));

type Operacao = Parameters<PortaDeDados["enviar"]>[0];
const MUDOU = "Isto mudou neste Mac. Confira antes de salvar.";
/** Marcadas pela página do projeto. Sem rede, saem como no Quadro: sozinhas, quando ela voltar. */
const MARCAS = new Set(["concluirTarefa", "reabrirTarefa"]);

/** A criação da tarefa ainda no Mac: o vínculo dela não pode chegar antes. */
const criacaoPorSair = ({ pendencias }: Visao, tarefa: string) =>
  pendencias.find(
    (p) => p.entityId === tarefa && p.command === "criarTarefa" && p.estado !== "recebido",
  );
/** Presa à espera da pessoa, a criação não sai sozinha, e o vínculo espera por ela. */
const criacaoPresa = (visao: Visao, tarefa: string) => {
  const criacao = criacaoPorSair(visao, tarefa);
  return Boolean(criacao) && criacao?.estado !== "pendente";
};

/** Com algo por sair, mandar direto passaria na frente. */
const temNaFrente = (visao: Visao, { command, entity_id }: Operacao) =>
  visao.pendencias.some(
    (p) =>
      ehDeProjeto(p.command) &&
      p.estado !== "recebido" &&
      (p.estado === "pendente" || p.entityId === entity_id),
  ) ||
  (command === "vincularTarefa" && Boolean(criacaoPorSair(visao, entity_id)));

/** Um vínculo de caderno espera a criação de que depende. */
function cadernoPorSair(visao: Visao, command: string, kind: unknown, target: unknown) {
  if (command !== "vincularRegistro" || kind !== "caderno" || typeof target !== "string")
    return false;
  return visao.pendencias.some((pendencia) => {
    if (pendencia.estado === "recebido") return false;
    if (pendencia.command === "criarCaderno") return pendencia.entityId === target;
    if (pendencia.command !== "aceitarCurso" || typeof pendencia.changes.state?.next !== "string")
      return false;
    try {
      return (
        (JSON.parse(pendencia.changes.state.next) as { notebook_id?: unknown }).notebook_id ===
        target
      );
    } catch {
      return false;
    }
  });
}

/** O registro como a tela o mostrou. A tarefa sem linha na cópia está sem projeto. */
function vistoDe({ registros }: Visao, type: string, id: string): Visto | null {
  const achado = registros.find((r) => r.type === type && r.entity_id === id);
  if (type !== "projeto_da_tarefa") return achado ?? null;
  const tarefa = registros.find((r) => r.type === "tarefa" && r.entity_id === id);
  if (!tarefa) return null;
  // O projeto excluído não conta, como no serviço.
  const projeto = achado?.fields.project;
  const vivo = registros.some((r) => r.type === "projeto" && r.entity_id === projeto);
  return {
    version: achado?.version || 1,
    epoca: achado?.epoca ?? tarefa.epoca,
    apos: achado?.apos ?? null,
    fields: { project: vivo ? (projeto as string) : null },
  };
}

/** A tela pode ser de antes: só grava sobre o que ela mostrou. */
const mostrava = (visto: Visto, { changes, observed_version }: Operacao) => {
  const campos = Object.entries(changes);
  return campos.length
    ? campos.every(([campo, { seen }]) => (visto.fields[campo] ?? null) === seen)
    : Math.max(1, visto.version) === observed_version;
};

export function ligarProjetosAoMotor<Porta extends PortaDeDados & { retomar?(): Promise<void> }>(
  base: Porta,
  motor: ReturnType<typeof criarSincronizacaoDoMac>,
  relogio: Relogio,
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
  /** Origens com tarefas da conta que a cópia não leva: o que sai só dela diz que faltam. */
  foraDaCopia: () => Promise<readonly string[]> = async () => [],
): Porta & { retomar(): Promise<void> } {
  const envio = criarEnvioGuardado({
    base,
    motor,
    aceitaDadosLocais,
    comandos: catalogoLocalDeProjetos,
    temTexto: (changes) => Object.hasOwn(changes, "name") || Object.hasOwn(changes, "description"),
    textoParado: "Há uma mudança deste projeto esperando você em Envio deste Mac.",
    espera: (p, visao) =>
      (p.command === "vincularTarefa" && criacaoPresa(visao, p.entityId)) ||
      cadernoPorSair(visao, p.command, p.changes.kind?.next, p.changes.target?.next),
  });

  /** A tela trata como salvo: o envio é da fila. */
  function guardado(id: string): never {
    void motor.retomar();
    throw new FalhaGuardadaNaFila(id);
  }

  async function registrar(operacao: Operacao, visao: Visao) {
    const { command, entity_id: id } = operacao;
    const entrada = MARCAS.has(command)
      ? ({ type: "tarefa", acao: "editar" } as const)
      : catalogoLocalDeProjetos[command];
    if (!entrada) return base.enviar(operacao);
    const changes = Object.fromEntries(
      Object.entries(operacao.changes).map(([campo, { next }]) => [campo, next]),
    ) as Campos;
    if (entrada.acao === "criar") {
      await motor.registrar({ command, entityId: id, changes });
    } else {
      const visto = vistoDe(visao, entrada.type, id);
      if (!visto || !mostrava(visto, operacao)) throw new FalhaDeDados("copia_mudou", MUDOU);
      await motor.registrar({ command, entityId: id, visto, changes });
    }
    return guardado(id);
  }

  /** A exclusão que ainda não saiu se desfaz aqui; a que já saiu, só o serviço restaura. */
  async function desfazer(operacao: Operacao, visao: Visao) {
    const exclusao = visao.pendencias.find(
      (p) =>
        p.command === DESFAZ[operacao.command] &&
        p.entityId === operacao.entity_id &&
        p.estado === "pendente",
    );
    if (exclusao) {
      const desfeita = await motor.desfazer(exclusao.operationId).then(
        () => true,
        () => false,
      );
      if (desfeita) return guardado(operacao.entity_id);
    }
    return base.enviar(operacao);
  }

  async function enviar(operacao: Operacao) {
    const marca = MARCAS.has(operacao.command);
    if (!(marca || ehDeProjeto(operacao.command)) || !aceitaDadosLocais()) {
      return base.enviar(operacao);
    }
    // Sem o armazém deste Mac, o serviço ainda serve.
    const visao = await motor.visao().catch(() => null);
    if (!visao) return base.enviar(operacao);
    if (marca) {
      const porSair = visao.pendencias.some(
        (p) => p.entityId === operacao.entity_id && p.estado !== "recebido",
      );
      return semRede() || porSair ? registrar(operacao, visao) : base.enviar(operacao);
    }
    if (Object.hasOwn(DESFAZ, operacao.command)) return desfazer(operacao, visao);

    if (
      cadernoPorSair(
        visao,
        operacao.command,
        operacao.changes.kind?.next,
        operacao.changes.target?.next,
      )
    ) {
      await motor.adotar(base.conta, operacao as Comando);
      return guardado(operacao.entity_id);
    }

    // Tarefa externa não está na cópia: o vínculo só existe com rede e não entra na fila local.
    if (
      operacao.command === "vincularTarefa" &&
      !visao.registros.some(
        (item) => item.type === "tarefa" && item.entity_id === operacao.entity_id,
      ) &&
      !criacaoPorSair(visao, operacao.entity_id)
    )
      return base.enviar(operacao);

    if (operacao.command === "vincularTarefa" && criacaoPresa(visao, operacao.entity_id)) {
      await motor.adotar(base.conta, operacao as Comando);
      return guardado(operacao.entity_id);
    }
    if (semRede() || temNaFrente(visao, operacao)) return registrar(operacao, visao);
    return envio.enviar(operacao);
  }

  async function lerLocal(
    local: Local,
    parametros: Record<string, string> | undefined,
    soComMudanca: boolean,
  ) {
    if (!aceitaDadosLocais()) return;
    const visao = await motor.visao();
    if (soComMudanca && !mudancaACaminho(visao)) return;
    // Logo depois de atualizar o app a cópia não tem projetos: sem nenhum, ela não diz que não há.
    if (!visao.registros.some(({ type }) => type === "projeto")) return;
    const leitura = {
      ...(await leituraDosProjetosDoMotor(comCadernosDeCursosPendentes(visao))),
      aulas: aulasPorProjetoNaCopia(visao),
    };
    const quando = { agora: relogio.agora(), fuso: motor.fuso() };
    const lido = await local(leitura, parametros ?? {}, quando);
    const faltam = COM_TAREFAS.has(local) && lido ? await foraDaCopia() : [];
    if (aceitaDadosLocais())
      return faltam.length ? { ...(lido as object), indisponiveis: faltam } : lido;
  }

  /** Nulo é o "não encontrado" do serviço. */
  function entregar(lido: unknown) {
    if (lido === null) throw new FalhaDeDados("nao_encontrado", "Registro não encontrado.");
    return lido;
  }

  return {
    ...base,
    enviar,
    async retomar() {
      await base.retomar?.();
      await envio.retomar();
    },
    async consultar(nome, parametros, opcoes) {
      const inteira = Object.hasOwn(INTEIRAS, nome);
      const tabela = inteira ? INTEIRAS : DOS_REGISTROS;
      const local = Object.hasOwn(tabela, nome) ? tabela[nome] : undefined;
      if (!local || opcoes?.somenteServico) return base.consultar(nome, parametros, opcoes);
      const daCopia = (soComMudanca = false) =>
        lerLocal(local, parametros, soComMudanca).catch(() => undefined);
      if (semRede()) {
        const lido = await daCopia();
        if (lido !== undefined) return entregar(lido);
      } else if (inteira) {
        // O que a cópia não tem, o serviço pode ter: nesse caso, a pergunta segue para ele.
        const lido = await daCopia(true);
        if (lido) return lido;
      }
      try {
        const resposta = await base.consultar(nome, parametros);
        if (semRede()) return (await daCopia()) ?? resposta;
        return resposta;
      } catch (erro) {
        if (semRede()) {
          const lido = await daCopia();
          if (lido !== undefined) return entregar(lido);
        }
        throw erro;
      }
    },
  };
}
