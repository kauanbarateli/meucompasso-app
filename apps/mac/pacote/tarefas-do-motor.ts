import { identificador } from "@app/base/identificadores";
import { diaCivilDe, type Fuso } from "@app/base/tempo";
import {
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type FontesDaOperacao,
  type PortaDeDados,
} from "@app/cliente/dados";
import type { CanalDaPonte, FalhaDaPonte, PortaDeDadosDoMac } from "@app/cliente/mac";
import { sessoesParaTarefasNaCopia } from "@app/estudos/local";
import type { Visao } from "@app/sync/motor";
import { type Comando, LIMITES, type Recibo } from "@app/sync/protocolo";
import {
  montarTarefasDeHoje,
  montarTarefasDoSeuDia,
  prazoDaEscolha,
  type TarefaDoDia,
} from "@app/tarefas/dominio";
import type { EscritaDeTarefasNoPainel, EstadoDaTarefaNoMac } from "@app/tarefas/interface";
import {
  catalogoLocalDeTarefas,
  detalheDaTarefa,
  leituraDasTarefasDoMotor,
  listaDeTarefas,
  tarefasDeHoje,
  tarefasDoSeuDia,
} from "@app/tarefas/local";
import { criarEnvioNaTela } from "./envio.ts";
import { criarSincronizacaoDoMac } from "./sincronizacao.ts";

/** Só no diagnóstico do MS-27: a ordem do que a página fez. Não vai para a construcao. */
const anotarMs27 = (nota: string) => {
  const global = globalThis as { __ms27?: string[] };
  global.__ms27 ??= [];
  if (global.__ms27.at(-1) !== nota) global.__ms27.push(nota);
};
const temMs27 = (valor: unknown) => (JSON.stringify(valor) ?? "").includes("Tarefa MS27");

const CONSULTAS_LOCAIS = new Set([
  "tarefasDeHoje",
  "tarefasDoSeuDia",
  "listaDeTarefas",
  "detalheDaTarefa",
]);
const ESTADOS_QUE_SEGURAM = new Set(["conflito", "corrigir", "atencao", "conferir", "defeito"]);

function primeirasParadas(visao: Visao) {
  const primeiras = new Map<string, Visao["pendencias"][number]>();
  for (const pendencia of visao.pendencias) {
    if (
      Object.hasOwn(catalogoLocalDeTarefas, pendencia.command) &&
      ESTADOS_QUE_SEGURAM.has(pendencia.estado) &&
      !primeiras.has(pendencia.entityId)
    ) {
      primeiras.set(pendencia.entityId, pendencia);
    }
  }
  return primeiras;
}

const PRAZO_PARA_CONFERIR = LIMITES.diasAteConferir * 24 * 60 * 60 * 1000;

/**
 * Tarefas com mudança parada: à espera da pessoa, ou há mais tempo que o envio aceita sozinho.
 * Sem rede o motor ainda não as marcou, e a idade diz o mesmo.
 */
function comMudancaParada(visao: Visao, agora: string): Set<string> {
  return new Set(
    visao.pendencias
      .filter(
        ({ command, estado, criadaEm }) =>
          Object.hasOwn(catalogoLocalDeTarefas, command) &&
          (ESTADOS_QUE_SEGURAM.has(estado) ||
            (estado === "pendente" &&
              Date.parse(agora) - Date.parse(criadaEm) > PRAZO_PARA_CONFERIR)),
      )
      .map(({ entityId }) => entityId),
  );
}

export function ligarTarefasAoMotor(
  canal: CanalDaPonte,
  base: PortaDeDadosDoMac,
  fontes: FontesDaOperacao,
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
  falhaQueCobre: () => FalhaDaPonte | null,
) {
  const ouvintes = new Set<() => void>();
  const ouvintesDeRecibo = new Set<(comando: Comando, recibo: Recibo) => void>();
  let estados = new Map<string, EstadoDaTarefaNoMac>();
  let dasUltimasTarefas = "";
  let temAlteracaoLocal = false;
  let encerrada = false;
  const motor = criarSincronizacaoDoMac(
    canal,
    base,
    fontes,
    (resultado) => {
      envio.terminou(resultado);
      void atualizar();
    },
    () => void atualizarEnvio(),
    falhaQueCobre,
    (comando, recibo) => {
      for (const ouvir of ouvintesDeRecibo) ouvir(comando, recibo);
    },
  );
  // Os metadados ficam nos marcos cifrados da cópia aberta para esta conta.
  const chaveDasOrigens = "origens_tarefas";
  type Origem = { id: string; name: string };
  let origens: Origem[] = [];
  let haEstudosNaCopia = false;
  const lerOrigens = (valor: unknown): Origem[] =>
    Array.isArray(valor)
      ? valor.filter(
          (item): item is Origem =>
            typeof item?.id === "string" &&
            typeof item?.name === "string" &&
            item.id.length <= 100 &&
            item.name.length <= 100,
        )
      : [];
  try {
    // Remoção pontual da chave usada antes da correção; nunca se grava novamente no navegador.
    localStorage.removeItem(`tarefas.origens.${base.conta}`);
  } catch {
    // A cópia cifrada continua disponível quando o armazenamento do navegador está bloqueado.
  }
  const carregarOrigens = motor
    .lerMetadado(chaveDasOrigens)
    .then((valor) => {
      if (!encerrada && aceitaDadosLocais()) origens = lerOrigens(valor);
    })
    .catch(() => {});
  // A cópia não leva o ClickUp. Guarda-se que a conta tem tarefas dele, para quem lê só da cópia
  // dizer que faltam.
  const chaveDoClickUp = "tarefas_do_clickup";
  let temClickUp = false;
  const carregarClickUp = motor
    .lerMetadado(chaveDoClickUp)
    .then((valor) => {
      if (!encerrada && aceitaDadosLocais()) temClickUp = valor === true;
    })
    .catch(() => {});
  const notarClickUp = async (
    nome: string,
    parametros: Record<string, string> | undefined,
    resposta: unknown,
  ) => {
    const lido = (resposta ?? {}) as Record<string, unknown>;
    const itens = [lido.tarefas, lido.entregas].flatMap((lista) =>
      Array.isArray(lista) ? lista : [],
    ) as ({ externa?: boolean; source?: { id?: string } } | null)[];
    const viu =
      itens.some((item) => item?.externa === true || item?.source?.id === "clickup") ||
      (Array.isArray(lido.indisponiveis) && lido.indisponiveis.includes("clickup"));
    // Só a lista inteira, sem filtro, diz que não há mais nenhuma.
    const inteira = nome === "listaDeTarefas" && !Object.keys(parametros ?? {}).length;
    if (!(viu || inteira) || temClickUp === viu) return;
    if (encerrada || !aceitaDadosLocais()) return;
    temClickUp = viu;
    try {
      await motor.gravarMetadado(chaveDoClickUp, viu);
    } catch {
      // Sem a cópia aberta, vale o que esta janela viu.
    }
  };
  const registrarOrigens = async (resposta: unknown) => {
    const valor =
      resposta && typeof resposta === "object" && "sources" in resposta ? resposta.sources : [];
    if (encerrada || !aceitaDadosLocais()) return;
    const novas = lerOrigens(valor);
    if (JSON.stringify(origens) === JSON.stringify(novas)) return;
    origens = novas;
    try {
      await motor.gravarMetadado(
        chaveDasOrigens,
        origens.map(({ id, name }) => ({ id, name })),
      );
    } catch {
      // A leitura do serviço continua disponível se a cópia não abrir.
    }
  };
  const incluirOrigens = (nome: string, resposta: unknown) => {
    if (nome !== "listaDeTarefas" || !resposta || typeof resposta !== "object") return resposta;
    const disponiveis =
      haEstudosNaCopia && !origens.some((origem) => origem.id === "estudos")
        ? [...origens, { id: "estudos", name: "Estudos" }]
        : origens;
    return disponiveis.length ? { ...resposta, sources: disponiveis } : resposta;
  };
  const externasRecentes = new Map<string, { resposta: unknown; ate: number }>();
  const buscasExternas = new Set<string>();
  const chaveDaLeitura = (nome: string, parametros?: Record<string, string>) =>
    JSON.stringify([nome, parametros ?? {}]);
  function mesclarOrigem(nome: string, local: unknown, remoto: unknown) {
    if (
      !local ||
      typeof local !== "object" ||
      !("tarefas" in local) ||
      !Array.isArray(local.tarefas) ||
      !remoto ||
      typeof remoto !== "object" ||
      !("tarefas" in remoto) ||
      !Array.isArray(remoto.tarefas)
    )
      return local;
    const ids = new Set(local.tarefas.map((item: { id?: string }) => item.id));
    const externas = remoto.tarefas.filter(
      (item: { id?: string; source?: unknown }) => item.source && !ids.has(item.id),
    );
    const tarefas = [...local.tarefas, ...externas] as TarefaDoDia[];
    // O aviso de que uma origem não respondeu vem do serviço e acompanha a mistura.
    const faltas = "indisponiveis" in remoto ? { indisponiveis: remoto.indisponiveis } : {};
    if (nome === "listaDeTarefas") return incluirOrigens(nome, { ...local, ...faltas, tarefas });
    if (nome === "tarefasDeHoje")
      return {
        ...local,
        ...faltas,
        tarefas,
        abertas: tarefas.filter((item) => item.status !== "done").length,
        concluidas: tarefas.filter((item) => item.status === "done").length,
      };
    if (nome === "tarefasDoSeuDia")
      return {
        ...local,
        tarefas: montarTarefasDoSeuDia(tarefas, fontes.relogio.agora(), motor.fuso()),
      };
    return local;
  }
  function atualizarOrigens(
    nome: string,
    parametros: Record<string, string> | undefined,
    chave: string,
  ) {
    if (buscasExternas.has(chave) || encerrada) return;
    buscasExternas.add(chave);
    setTimeout(() => {
      if (encerrada || semRede() || !aceitaDadosLocais()) {
        buscasExternas.delete(chave);
        return;
      }
      void base
        .consultar(nome, parametros)
        .then(
          async (resposta) => {
            if (encerrada || semRede() || !aceitaDadosLocais()) return;
            if (nome === "listaDeTarefas") await registrarOrigens(resposta);
            await notarClickUp(nome, parametros, resposta);
            if (encerrada || semRede() || !aceitaDadosLocais()) return;
            externasRecentes.set(chave, { resposta, ate: performance.now() + 5_000 });
            for (const ouvir of ouvintes) ouvir();
          },
          () => {
            externasRecentes.delete(chave);
          },
        )
        .finally(() => buscasExternas.delete(chave));
    }, 0);
  }
  const envio = criarEnvioNaTela(motor, semRede, () => atualizar());
  const atualizarEnvio = () =>
    envio.atualizar().catch(() => {
      // Sem armazém aberto não há o que dizer do envio; a tela apresenta a própria falha.
    });

  async function atualizar() {
    // O indicador lê por conta própria: a primeira consulta das telas não espera por ele.
    void atualizarEnvio();
    try {
      const visao = await motor.visao();
      if (encerrada) return;
      const agora = JSON.stringify(visao);
      if (agora === dasUltimasTarefas) return;
      dasUltimasTarefas = agora;
      // Só as tarefas decidem de onde a lista delas é lida.
      temAlteracaoLocal = visao.registros.some(
        (linha) => linha.type === "tarefa" && linha.situacao !== "em_dia",
      );
      anotarMs27(
        `V(t=${visao.registros.filter((linha) => linha.type === "tarefa").length},p=${visao.pendencias.length},alt=${Number(temAlteracaoLocal)})`,
      );
      const primeiras = primeirasParadas(visao);
      estados = new Map(
        visao.registros
          .filter((linha) => linha.type === "tarefa")
          .map((linha) => {
            const anterior = estados.get(linha.entity_id)?.situacao;
            // O motor pode ler de volta a operação confirmada antes de pintar o recibo.
            const recebidoNestaJanela =
              linha.situacao === "em_dia" && anterior !== undefined && anterior !== "em_dia";
            const situacao = recebidoNestaJanela ? "recebido" : linha.situacao;
            // O conflito da operação que veio depois não tira a saída da que segura a fila.
            const primeira = primeiras.get(linha.entity_id);
            const acao =
              primeira?.estado === "conferir" ||
              (primeira?.estado === "corrigir" && primeira.command === "criarTarefa")
                ? { tipo: primeira.estado, operacao: primeira.operationId }
                : null;
            return [linha.entity_id, { situacao, acao, motivo: primeira?.recibo?.message ?? null }];
          }),
      );
      for (const ouvir of ouvintes) ouvir();
    } catch {
      // A leitura da tela apresenta a falha se o armazém não tiver aberto.
    }
  }

  // A primeira consulta espera conhecer a fila persistida antes de escolher o serviço.
  const primeiraLeitura = Promise.all([atualizar(), carregarOrigens, carregarClickUp]);

  async function lerLocal(nome: string, parametros?: Record<string, string>) {
    if (!aceitaDadosLocais() || !CONSULTAS_LOCAIS.has(nome) || parametros?.status === "deleted")
      return;
    const visao = await motor.visao();
    const leitura = leituraDasTarefasDoMotor(visao);
    haEstudosNaCopia = visao.registros.some(
      (linha) => linha.type === "plano_de_estudos" && linha.fields.deleted !== true,
    );
    const agora = fontes.relogio.agora();
    const fuso = motor.fuso();
    const estudos = sessoesParaTarefasNaCopia(visao, agora, fuso);
    const temTarefa = visao.registros.some((linha) => linha.type === "tarefa");
    if (!temTarefa && !(await motor.temLeituraConferida())) return;
    if (!aceitaDadosLocais()) return;
    if (nome === "tarefasDeHoje") {
      const paradas = comMudancaParada(visao, agora);
      const locais = await tarefasDeHoje(leitura, { agora, fuso, paradas });
      const externas = montarTarefasDeHoje({
        hoje: diaCivilDe(agora, fuso),
        fuso,
        tarefas: estudos,
      });
      return mesclarOrigem(nome, locais, externas);
    }
    if (nome === "tarefasDoSeuDia") {
      const locais = await tarefasDoSeuDia(leitura, { agora, fuso });
      return mesclarOrigem(nome, locais, { tarefas: estudos });
    }
    if (nome === "listaDeTarefas") {
      const locais = await listaDeTarefas(
        leitura,
        parametros as Parameters<typeof listaDeTarefas>[1],
      );
      const externas = estudos.filter(
        (tarefa) => !parametros?.status || tarefa.status === parametros.status,
      );
      // Sem rede, a lista diz que as do ClickUp faltam, como Projetos. Com rede, elas chegam logo.
      const faltas = semRede() && temClickUp && { indisponiveis: ["clickup"] };
      return mesclarOrigem(nome, locais, { tarefas: externas, ...faltas });
    }
    if (parametros?.id) return detalheDaTarefa(leitura, { id: identificador(parametros.id) });
    return null;
  }

  async function lerSeDisponivel(nome: string, parametros?: Record<string, string>) {
    const leitura = await lerLocal(nome, parametros).catch(() => undefined);
    if (aceitaDadosLocais()) return leitura;
  }

  // A casca descobre a falta de internet por uma consulta: o indicador acompanha na hora.
  let semRedeVista = false;
  function conferirRede() {
    if (semRede() === semRedeVista) return;
    semRedeVista = !semRedeVista;
    void atualizarEnvio();
  }

  const dados: PortaDeDados = {
    conta: base.conta,
    ...(base.consultarComCorpo && {
      consultarComCorpo: (nome: string, entrada: unknown) =>
        base.consultarComCorpo?.(nome, entrada) as Promise<unknown>,
    }),
    async corrigirEnvioGuardado(operacao, campos) {
      if (encerrada || !aceitaDadosLocais() || base.conta !== dados.conta)
        throw new FalhaDeDados("copia_mudou", "Confira a conta antes de salvar.");
      const visao = await motor.visao();
      const presa = visao.pendencias.find((p) => p.operationId === operacao.operation_id);
      const visto = visao.registros.find(
        (r) => r.type === "tarefa" && r.entity_id === operacao.entity_id,
      );
      if (!presa || presa.entityId !== operacao.entity_id || !visto)
        throw new FalhaDeDados("copia_mudou", "Confira a tarefa antes de salvar.");
      if (encerrada || !aceitaDadosLocais() || base.conta !== dados.conta)
        throw new FalhaDeDados("copia_mudou", "Confira a conta antes de salvar.");
      await motor.registrar({
        command: "editarTarefa",
        entityId: operacao.entity_id,
        visto,
        changes: campos as Partial<{ title: string; description: string; due_on: string | null }>,
      });
      await atualizar();
      if (encerrada || !aceitaDadosLocais() || base.conta !== dados.conta)
        throw new FalhaDeDados("copia_mudou", "Confira a conta antes de salvar.");
    },
    async consultar(nome, parametros, opcoes) {
      if (opcoes?.somenteServico) return base.consultar(nome, parametros, opcoes);
      const ms27 = nome === "tarefasDeHoje";
      if (ms27) anotarMs27("Mq?");
      await primeiraLeitura;
      if (ms27)
        anotarMs27(
          `Mq(r=${Number(!semRede())},a=${Number(temAlteracaoLocal)},l=${Number(aceitaDadosLocais())})`,
        );
      if (aceitaDadosLocais() && (semRede() || temAlteracaoLocal)) {
        const local = await lerSeDisponivel(nome, parametros);
        if (ms27) anotarMs27(local === undefined ? "Mlocx" : `Mloc${temMs27(local) ? "+" : "-"}`);
        if (local !== undefined) {
          if (!semRede() && ["listaDeTarefas", "tarefasDeHoje", "tarefasDoSeuDia"].includes(nome)) {
            const chave = chaveDaLeitura(nome, parametros);
            const recente = externasRecentes.get(chave);
            if (!recente || recente.ate <= performance.now())
              atualizarOrigens(nome, parametros, chave);
            if (recente && recente.ate > performance.now())
              return mesclarOrigem(nome, local, recente.resposta);
          }
          return incluirOrigens(nome, local);
        }
      }
      try {
        const resposta = await base.consultar(nome, parametros);
        if (nome === "listaDeTarefas") await registrarOrigens(resposta);
        await notarClickUp(nome, parametros, resposta);
        if (["listaDeTarefas", "tarefasDeHoje", "tarefasDoSeuDia"].includes(nome))
          externasRecentes.set(chaveDaLeitura(nome, parametros), {
            resposta,
            ate: performance.now() + 5_000,
          });
        conferirRede();
        if (semRede())
          return incluirOrigens(nome, (await lerSeDisponivel(nome, parametros)) ?? resposta);
        return resposta;
      } catch (erro) {
        conferirRede();
        if (semRede()) {
          const local = await lerSeDisponivel(nome, parametros);
          if (local !== undefined) return incluirOrigens(nome, local);
        }
        throw erro;
      }
    },
    async enviar(operacao) {
      try {
        const recibo = await base.enviar(operacao);
        if (recibo.result === "applied") void motor.retomar();
        return recibo;
      } catch (erro) {
        if (
          encerrada ||
          !aceitaDadosLocais() ||
          !(erro instanceof FalhaDeDados) ||
          !["indisponivel", "sem_internet", "sem_resposta"].includes(erro.codigo) ||
          !["criarTarefa", "editarTarefa", "concluirTarefa", "reabrirTarefa"].includes(
            operacao.command,
          )
        )
          throw erro;
        await motor.adotar(base.conta, operacao as Comando);
        await atualizar();
        if (encerrada || !aceitaDadosLocais()) throw erro;
        throw new FalhaGuardadaNaFila(operacao.entity_id);
      }
    },
  };

  const escrita: EscritaDeTarefasNoPainel = {
    async salvar({ title, description, escolha }, zona: Fuso, corrigida, manterPrazo) {
      const due_on =
        corrigida && manterPrazo
          ? corrigida.due_on
          : prazoDaEscolha(escolha, diaCivilDe(fontes.relogio.agora(), zona));
      const changes = { title, description, due_on };
      let id: string;
      if (corrigida) {
        const pendencia = primeirasParadas(await motor.visao()).get(corrigida.id);
        if (pendencia?.estado !== "corrigir" || pendencia.command !== "criarTarefa")
          throw new FalhaDeDados("copia_mudou", "Confira a tarefa antes de corrigir.");
        id = corrigida.id;
        await motor.resolver(
          id,
          {
            tipo: "enviar",
            operacao: pendencia.operationId,
            visto: pendencia.atual,
            correcoes: changes,
          },
          "tarefa",
        );
        void motor.retomar();
      } else {
        const criada = await motor.registrar({ command: "criarTarefa", changes });
        id = criada.entityId;
      }
      await atualizar();
      const leitura = leituraDasTarefasDoMotor(await motor.visao());
      const tarefa = await leitura.procurar(identificador(id));
      if (!tarefa)
        throw new FalhaDeDados("falha_local", "Não foi possível abrir a tarefa neste Mac.");
      return tarefa;
    },
    async concluir(tarefa, concluida) {
      const vista = (await motor.visao()).registros.find(
        (linha) => linha.type === "tarefa" && linha.entity_id === tarefa.id,
      );
      if (!vista) throw new FalhaDeDados("copia_mudou", "Confira a tarefa antes de alterar.");
      await motor.registrar({
        command: concluida ? "concluirTarefa" : "reabrirTarefa",
        entityId: tarefa.id,
        visto: {
          ...vista,
          fields: {
            ...vista.fields,
            status: tarefa.status,
          },
        },
        changes: { status: concluida ? "done" : "open" },
      });
      await atualizar();
    },
    async alterarLocal(tarefa, command, changes) {
      if (encerrada || !aceitaDadosLocais() || base.conta !== dados.conta)
        throw new FalhaDeDados("copia_mudou", "Confira a conta antes de salvar.");
      const visao = await motor.visao();
      const vista = visao.registros.find(
        (linha) => linha.type === "tarefa" && linha.entity_id === tarefa.id,
      );
      const projetada = await leituraDasTarefasDoMotor(visao).procurar(tarefa.id);
      const campos =
        command === "moverTarefa"
          ? (["title", "description", "due_on", "due_time", "status", "position"] as const)
          : (["title", "description", "due_on", "due_time", "status"] as const);
      if (
        !vista ||
        !projetada ||
        projetada.version !== tarefa.version ||
        campos.some((campo) => (projetada[campo] ?? null) !== (tarefa[campo] ?? null))
      )
        throw new FalhaDeDados("copia_mudou", "A tarefa mudou. Confira antes de salvar.");
      if (encerrada || !aceitaDadosLocais() || base.conta !== dados.conta)
        throw new FalhaDeDados("copia_mudou", "Confira a conta antes de salvar.");
      const { operationId } = await motor.registrar({
        command,
        entityId: tarefa.id,
        visto: {
          ...vista,
          fields: {
            ...vista.fields,
            status: tarefa.status,
            ...(command === "moverTarefa" ? { board_move: null } : {}),
          },
        },
        changes,
      });
      await atualizar();
      if (encerrada || !aceitaDadosLocais() || base.conta !== dados.conta)
        throw new FalhaDeDados("copia_mudou", "Confira a conta antes de salvar.");
      const atual = await leituraDasTarefasDoMotor(await motor.visao()).procurar(tarefa.id);
      return { tarefa: atual, operationId };
    },
    async desfazerLocal(operationId) {
      if (encerrada || !aceitaDadosLocais() || base.conta !== dados.conta)
        throw new FalhaDeDados("copia_mudou", "Confira a conta antes de desfazer.");
      await motor.desfazer(operationId);
      await atualizar();
    },
    async confirmarReenvio(id, operacao) {
      const pendencia = primeirasParadas(await motor.visao()).get(id);
      if (
        !aceitaDadosLocais() ||
        pendencia?.estado !== "conferir" ||
        pendencia.operationId !== operacao
      )
        throw new FalhaDeDados("copia_mudou", "Não foi possível confirmar.");
      await motor.resolver(id, { tipo: "enviar", operacao, visto: pendencia.atual }, "tarefa");
      await atualizar();
      void motor.retomar();
    },
    estado(id) {
      return estados.get(id);
    },
    observar(ouvir) {
      ouvintes.add(ouvir);
      return () => {
        ouvintes.delete(ouvir);
      };
    },
  };

  function mudarFoco() {
    motor.segundoPlano(document.hidden || !document.hasFocus());
  }
  function retomar() {
    mudarFoco();
    if (aceitaDadosLocais()) void motor.retomar();
  }
  mudarFoco();
  window.addEventListener("focus", retomar);
  window.addEventListener("online", retomar);
  window.addEventListener("casca:acordou", retomar);
  window.addEventListener("offline", atualizarEnvio);
  window.addEventListener("blur", mudarFoco);
  document.addEventListener("visibilitychange", mudarFoco);
  return {
    dados,
    escrita,
    /** As origens com tarefas desta conta que a cópia não leva. */
    async foraDaCopia(): Promise<readonly string[]> {
      await primeiraLeitura;
      return temClickUp ? ["clickup"] : [];
    },
    /** O mesmo motor atende os outros módulos: o armazém é um só. */
    motor,
    envio,
    retomar,
    /** Uma rodada agora, para quem está saindo da conta. */
    enviarAgora: () => motor.retomar().then(atualizar),
    observar: escrita.observar,
    observarRecibos(ouvir: (comando: Comando, recibo: Recibo) => void) {
      ouvintesDeRecibo.add(ouvir);
      return () => {
        ouvintesDeRecibo.delete(ouvir);
      };
    },
    encerrar() {
      encerrada = true;
      externasRecentes.clear();
      buscasExternas.clear();
      ouvintes.clear();
      ouvintesDeRecibo.clear();
      window.removeEventListener("focus", retomar);
      window.removeEventListener("online", retomar);
      window.removeEventListener("casca:acordou", retomar);
      window.removeEventListener("offline", atualizarEnvio);
      window.removeEventListener("blur", mudarFoco);
      envio.encerrar();
      document.removeEventListener("visibilitychange", mudarFoco);
      motor.encerrar();
    },
  };
}
