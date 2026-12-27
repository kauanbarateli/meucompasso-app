import { identificador } from "@app/base/identificadores";
import { diaCivilDe, type Fuso } from "@app/base/tempo";
import { FalhaDeDados, type FontesDaOperacao, type PortaDeDados } from "@app/cliente/dados";
import type { CanalDaPonte, FalhaDaPonte, PortaDeDadosDoMac } from "@app/cliente/mac";
import { prazoDaEscolha } from "@app/tarefas/dominio";
import type { EscritaDeTarefasNoPainel, EstadoDaTarefaNoMac } from "@app/tarefas/interface";
import {
  detalheDaTarefa,
  leituraDasTarefasDoMotor,
  listaDeTarefas,
  tarefasDeHoje,
} from "@app/tarefas/local";
import { criarSincronizacaoDoMac } from "./sincronizacao.ts";

const CONSULTAS_LOCAIS = new Set(["tarefasDeHoje", "listaDeTarefas", "detalheDaTarefa"]);

export function ligarTarefasAoMotor(
  canal: CanalDaPonte,
  base: PortaDeDadosDoMac,
  fontes: FontesDaOperacao,
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
  falhaQueCobre: () => FalhaDaPonte | null,
) {
  const ouvintes = new Set<() => void>();
  let estados = new Map<string, EstadoDaTarefaNoMac>();
  let dasUltimasTarefas = "";
  let temAlteracaoLocal = false;
  let encerrada = false;
  const motor = criarSincronizacaoDoMac(canal, base, fontes, () => void atualizar(), falhaQueCobre);

  async function atualizar() {
    try {
      const visao = await motor.visao();
      if (encerrada) return;
      const agora = JSON.stringify(visao);
      if (agora === dasUltimasTarefas) return;
      dasUltimasTarefas = agora;
      temAlteracaoLocal = visao.registros.some((linha) => linha.situacao !== "em_dia");
      estados = new Map(
        visao.registros.map((linha) => {
          const anterior = estados.get(linha.entity_id)?.situacao;
          // O motor pode ler de volta a operação confirmada antes de pintar o recibo.
          const recebidoNestaJanela =
            linha.situacao === "em_dia" && anterior !== undefined && anterior !== "em_dia";
          const situacao = recebidoNestaJanela ? "recebido" : linha.situacao;
          const corrigir = linha.situacao === "precisa_correcao";
          const ultimaRecusa = visao.pendencias.find(
            (p) => p.entityId === linha.entity_id && p.estado === "corrigir",
          );
          return [
            linha.entity_id,
            { situacao, corrigir, motivo: ultimaRecusa?.recibo?.message ?? null },
          ];
        }),
      );
      for (const ouvir of ouvintes) ouvir();
    } catch {
      // A leitura da tela apresenta a falha se o armazém não tiver aberto.
    }
  }

  async function lerLocal(nome: string, parametros?: Record<string, string>) {
    if (!aceitaDadosLocais() || !CONSULTAS_LOCAIS.has(nome) || parametros?.status === "deleted")
      return;
    const visao = await motor.visao();
    const leitura = leituraDasTarefasDoMotor(visao);
    if (!visao.registros.length && !(await motor.temLeituraConferida())) return;
    if (!aceitaDadosLocais()) return;
    if (nome === "tarefasDeHoje") {
      return tarefasDeHoje(leitura, { agora: fontes.relogio.agora(), fuso: motor.fuso() });
    }
    if (nome === "listaDeTarefas") {
      return listaDeTarefas(leitura, parametros as Parameters<typeof listaDeTarefas>[1]);
    }
    if (parametros?.id) return detalheDaTarefa(leitura, { id: identificador(parametros.id) });
    return null;
  }

  async function lerSeDisponivel(nome: string, parametros?: Record<string, string>) {
    const leitura = await lerLocal(nome, parametros).catch(() => undefined);
    if (aceitaDadosLocais()) return leitura;
  }

  const dados: PortaDeDados = {
    conta: base.conta,
    async consultar(nome, parametros) {
      if (aceitaDadosLocais() && (semRede() || temAlteracaoLocal)) {
        const local = await lerSeDisponivel(nome, parametros);
        if (local !== undefined) return local;
      }
      try {
        const resposta = await base.consultar(nome, parametros);
        if (semRede()) return (await lerSeDisponivel(nome, parametros)) ?? resposta;
        return resposta;
      } catch (erro) {
        if (semRede()) {
          const local = await lerSeDisponivel(nome, parametros);
          if (local !== undefined) return local;
        }
        throw erro;
      }
    },
    async enviar(operacao) {
      const recibo = await base.enviar(operacao);
      if (recibo.result === "applied") void motor.retomar();
      return recibo;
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
        const pendencia = (await motor.visao()).pendencias.find(
          (p) => p.entityId === corrigida.id && p.estado === "corrigir",
        );
        if (!pendencia)
          throw new FalhaDeDados("copia_mudou", "Confira a tarefa antes de corrigir.");
        id = corrigida.id;
        await motor.resolver(id, { tipo: "enviar", visto: pendencia.atual, correcoes: changes });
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
      const vista = (await motor.visao()).registros.find((linha) => linha.entity_id === tarefa.id);
      if (!vista) throw new FalhaDeDados("copia_mudou", "Confira a tarefa antes de alterar.");
      await motor.registrar({
        command: concluida ? "concluirTarefa" : "reabrirTarefa",
        entityId: tarefa.id,
        visto: { ...vista, fields: { ...vista.fields, status: tarefa.status } },
        changes: { status: concluida ? "done" : "open" },
      });
      await atualizar();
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
  void atualizar();
  mudarFoco();
  window.addEventListener("focus", retomar);
  window.addEventListener("online", retomar);
  window.addEventListener("blur", mudarFoco);
  document.addEventListener("visibilitychange", mudarFoco);
  return {
    dados,
    escrita,
    retomar,
    encerrar() {
      encerrada = true;
      ouvintes.clear();
      window.removeEventListener("focus", retomar);
      window.removeEventListener("online", retomar);
      window.removeEventListener("blur", mudarFoco);
      document.removeEventListener("visibilitychange", mudarFoco);
      motor.encerrar();
    },
  };
}
