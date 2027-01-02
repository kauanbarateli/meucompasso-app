/** Só para o roteiro. Nenhum dado sai da memória desta página. */
import { identificador } from "@app/base/identificadores";
import { diaCivil, diaCivilDe, fuso, instante, somarDias } from "@app/base/tempo";
import { FalhaDeDados, type PortaDeDados, type Recibo } from "@app/cliente/dados";
import { movimentoDaTarefa, novaTarefa } from "@app/tarefas/contrato";
import {
  montarListaDeTarefas,
  montarTarefasDeHoje,
  montarTarefasDoSeuDia,
  planejarOrdemNoQuadro,
  situacaoDoMovimento,
  type TarefaDoDia,
} from "@app/tarefas/dominio";
import { createRoot } from "react-dom/client";
import { abrirDadosDoMac } from "../local/pagina/dados.ts";
import { TelaLocal } from "../local/tela/index.tsx";

const zona = fuso("America/Sao_Paulo");
const agora = instante(new Date().toISOString());
const hoje = diaCivilDe(agora, zona);
const nomes = [
  "Revisar o roteiro da oficina",
  "Organizar as fotos da viagem",
  "Escolher o papel do convite",
  "Reservar a sala de leitura",
  "Separar livros para doação",
  "Levar a bicicleta à revisão",
];

function preparar(cenario: string): PortaDeDados {
  const quantidade = cenario === "muitas" ? 10_000 : cenario === "vazio" ? 0 : nomes.length;
  const tarefas = Array.from(
    { length: quantidade },
    (_, i): TarefaDoDia => ({
      id: identificador(`00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`),
      version: 1,
      title:
        quantidade === 10_000
          ? `Revisar página ${String(i + 1).padStart(5, "0")}`
          : (nomes[i] ?? ""),
      description: i === 0 ? "Conferir a ordem das atividades e o tempo de cada etapa." : "",
      due_on: quantidade === 10_000 || i === 5 ? null : somarDias(hoje, [0, 0, 0, 1, 2][i] ?? 0),
      due_time: i === 0 && quantidade < 10_000 ? "10:30" : null,
      status: quantidade === 10_000 ? "open" : i === 1 ? "in_progress" : i === 2 ? "done" : "open",
      completed_at: i === 2 && quantidade < 10_000 ? agora : null,
      deleted_at: null,
    }),
  );
  // Somente Tarefas simula mutações e erros. As outras áreas leem um banco vazio.
  const local = abrirDadosDoMac(undefined, {
    async postMessage(message) {
      if (
        !message ||
        typeof message !== "object" ||
        !("action" in message) ||
        message.action !== "motorLer"
      )
        throw new Error("Leitura inesperada");
      return {
        contract: "ponte-mac/v1",
        ok: true,
        data: { revisao: "00000000-0000-4000-8000-000000000001", linhas: [], proxima: null },
      };
    },
  });
  const recibos = new Map<string, Recibo>();
  let simular = cenario;
  return {
    conta: local.conta,
    async consultar(nome, parametros) {
      if (cenario === "carregando") return new Promise<never>(() => {});
      if (nome === "detalheDaTarefa")
        return structuredClone(tarefas.find((t) => t.id === parametros?.id));
      const ativas = tarefas.filter((t) => !t.deleted_at);
      if (nome === "listaDeTarefas") {
        const filtro = parametros?.status;
        const linhas =
          filtro === "deleted"
            ? tarefas.filter((t) => t.deleted_at)
            : ativas.filter((t) => !filtro || t.status === filtro);
        return structuredClone(montarListaDeTarefas(linhas));
      }
      if (nome === "tarefasDeHoje")
        return structuredClone(montarTarefasDeHoje({ hoje, fuso: zona, tarefas: ativas }));
      if (nome === "tarefasDoSeuDia")
        return structuredClone({
          hoje,
          fuso: zona,
          tarefas: montarTarefasDoSeuDia(ativas, agora, zona),
        });
      if (nome === "projetoDaTarefa") return { version: 1, projeto: null, projetos: [] };
      return local.consultar(nome, parametros);
    },
    async enviar({ command, operation_id, entity_id, changes }) {
      const anterior = recibos.get(operation_id);
      if (anterior) return anterior;
      if (simular === "erro") {
        simular = "";
        throw new FalhaDeDados("disco", "Erro interno de teste");
      }
      const campos = Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.next]));
      let alvo = tarefas.find((t) => t.id === entity_id);
      if (simular === "antiga" && alvo) {
        simular = "";
        alvo.version++;
        alvo.title = "Revisar os horários da oficina";
        return {
          operation_id,
          entity_id,
          result: "rejected",
          code: "versao_antiga",
          version: alvo.version,
          message: "Mudou em outro aparelho",
        };
      }
      if (command === "criarTarefa") {
        const nova = novaTarefa.parse(campos);
        alvo = {
          id: identificador(entity_id),
          version: 1,
          title: nova.title,
          description: nova.description,
          status: "open",
          due_on: nova.due_on ? diaCivil(nova.due_on) : null,
          completed_at: null,
        };
        tarefas.push(alvo);
      } else if (alvo) {
        if (command === "excluirTarefa") alvo.deleted_at = agora;
        else if (command === "restaurarTarefa") alvo.deleted_at = null;
        else if (command === "moverTarefa") {
          const { column, before_id } = movimentoDaTarefa.parse(campos).board_move;
          const posicoes = planejarOrdemNoQuadro(tarefas, alvo.id, {
            coluna: column,
            antesDe: before_id ? identificador(before_id) : null,
          });
          for (const p of posicoes) {
            const t = tarefas.find((item) => item.id === p.id);
            if (t) t.position = p.position;
          }
          alvo.status = situacaoDoMovimento(alvo.status, column) ?? alvo.status;
        } else Object.assign(alvo, campos);
        alvo.completed_at = alvo.status === "done" ? agora : null;
        alvo.version++;
      } else throw new Error("Tarefa ausente");
      const recibo: Recibo = {
        operation_id,
        entity_id,
        result: "applied",
        version: alvo.version,
        message: null,
        code: null,
      };
      recibos.set(operation_id, recibo);
      return recibo;
    },
  };
}

const cenario = location.pathname.slice(1);
const raiz = document.getElementById("local");
if (raiz)
  createRoot(raiz).render(
    cenario === "chave_perdida" ||
      cenario === "banco_ilegivel" ||
      cenario === "versao_mais_nova" ? (
      <TelaLocal falha={cenario} />
    ) : (
      <TelaLocal dados={preparar(cenario)} />
    ),
  );
