/** No que uma captura pode virar. Só quem monta conhece a captura e os módulos dos destinos. */
import { tarefaTemTempoReservado } from "@app/agenda/servidor";
import { novoLivro } from "@app/biblioteca/contrato";
import { lerTitulosDeLivros } from "@app/biblioteca/servidor";
import { tituloDoTexto } from "@app/captura/dominio";
import type { DestinosDaCaptura } from "@app/captura/servidor";
import { sessaoDaCaptura } from "@app/estudos/contrato";
import { titulosDasSessoes } from "@app/estudos/servidor";
import { contaNova } from "@app/financas/contrato";
import { lerTitulosDeContas } from "@app/financas/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import { lerTitulosDeNotas } from "@app/notas/servidor";
import { LIMITES as LIMITES_DA_TAREFA } from "@app/tarefas/contrato";
import { lerTitulosDeTarefas } from "@app/tarefas/servidor";
import { z } from "zod";

const comoCriacao = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([nome, next]) => [nome, { next }]));

export const DESTINOS_DA_CAPTURA: DestinosDaCaptura = {
  tarefa: {
    rotulo: "Tarefa",
    capacidade: "tarefas.escrever",
    capacidadeDeLer: "tarefas.ler",
    campos: z.strictObject({}),
    criar(id, _campos, texto) {
      const { titulo, inteiro } = tituloDoTexto(texto, LIMITES_DA_TAREFA.titulo);
      return {
        comando: "criarTarefa",
        entityId: id,
        // O que não coube no título vai inteiro para a descrição.
        changes: comoCriacao({ title: titulo, description: inteiro ? "" : texto, due_on: null }),
      };
    },
    desfazer: (id) => ({ comando: "excluirTarefa", entityId: id, observedVersion: 1 }),
    // A reserva não muda a tarefa, e sem a tarefa ela some da Agenda.
    impedeDesfazer: async (contexto, id) =>
      (await tarefaTemTempoReservado(contexto, id))
        ? "A tarefa tem tempo reservado na Agenda. Só dá para desfazer enquanto está como nasceu."
        : null,
    titulos: lerTitulosDeTarefas,
  },
  nota: {
    rotulo: "Nota",
    capacidade: "notas.escrever",
    capacidadeDeLer: "notas.ler",
    // Sem caderno escolhido, a nota vai para Notas rápidas.
    campos: z.strictObject({ notebook_id: z.uuid().toLowerCase().nullable().default(null) }),
    // Sem título: a lista mostra a primeira linha, e o texto vai inteiro no documento.
    criar: (id, campos, texto) => ({
      comando: "criarNota",
      entityId: id,
      changes: comoCriacao({ title: "", content: documentoDoTexto(texto), ...campos }),
    }),
    desfazer: (id) => ({ comando: "desfazerCriacaoDeNota", entityId: id, observedVersion: 1 }),
    titulos: lerTitulosDeNotas,
  },
  contaapagar: {
    rotulo: "Conta a pagar",
    capacidade: "financas.escrever",
    capacidadeDeLer: "financas.ler",
    reservadoAoAplicativo: true,
    // O valor e o vencimento são confirmados pela pessoa; o texto fica na captura.
    campos: z.strictObject({
      name: contaNova.shape.name,
      amount_cents: contaNova.shape.amount_cents,
      due_on: contaNova.shape.due_on,
    }),
    criar: (id, campos) => ({
      comando: "criarContaAPagar",
      entityId: id,
      // Sem horário, a conta não avisa: a pessoa liga o aviso em Finanças.
      changes: comoCriacao({ ...campos, alert_time: null }),
    }),
    // Sem desfazer: excluir a conta é comando de Finanças, que nenhuma junta alcança (ADR 0058).
    titulos: lerTitulosDeContas,
  },
  sessao_de_estudo: {
    rotulo: "Sessão de estudo",
    capacidade: "conta.escrever",
    capacidadeDeLer: "conta.ler",
    reservadoAoAplicativo: true,
    campos: sessaoDaCaptura,
    criar(id, campos, texto) {
      const { course_id, subject_id, day, minutes } = sessaoDaCaptura.parse(campos);
      const state = JSON.stringify({
        course_id,
        subject_id,
        lesson_id: null,
        plan_id: null,
        planned_id: null,
        day,
        status: "concluida",
        accumulated_ms: 0,
        started_at: null,
        minutes,
        note: texto,
        complete_lesson: false,
      });
      return { comando: "registrarSessaoEstudo", entityId: id, changes: comoCriacao({ state }) };
    },
    titulos: titulosDasSessoes,
  },
  livro: {
    rotulo: "Livro",
    capacidade: "biblioteca.escrever",
    capacidadeDeLer: "biblioteca.ler",
    // O texto fica na captura: o livro pede o título e o que mais a Biblioteca exige.
    campos: novoLivro,
    criar: (id, campos) => ({
      comando: "criarLivro",
      entityId: id,
      changes: comoCriacao(campos),
    }),
    desfazer: (id) => ({ comando: "desfazerCadastroDeLivro", entityId: id, observedVersion: 1 }),
    titulos: lerTitulosDeLivros,
  },
};
