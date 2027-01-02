/**
 * Os destinos da captura no app local. A captura não conhece nenhum módulo: quem monta o app diz o
 * que cada destino cria, confere e desfaz. Só entram as áreas que já existem neste Mac.
 */
import { tarefaTemReservaNoAparelho } from "@app/agenda/local";
import { camposDaNotaNoMac, camposDaTarefaNoMac, conversao } from "@app/captura/contrato";
import { tituloDoTexto } from "@app/captura/dominio";
import type { DestinoNoApp } from "@app/captura/local";
import { criarOperacao, FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { sessaoDaCaptura } from "@app/estudos/contrato";
import { titulosDasSessoesNoApp } from "@app/estudos/local";
import { respostaNota } from "@app/notas/contrato";
import { documentoDoTexto } from "@app/notas/dominio";
import { notaVinculavelNoApp } from "@app/notas/local";
import type { LeituraDaArea } from "@app/sync/area";
import { LIMITES } from "@app/tarefas/contrato";

const DESTINO_MUDOU = "A tarefa já mudou ou foi excluída. Nada foi desfeito.";
const COM_TEMPO_RESERVADO =
  "A tarefa tem tempo reservado na Agenda. Só dá para desfazer enquanto está como nasceu.";

const tarefaGuardada = (leitura: LeituraDaArea, id: string) => {
  const registro = leitura.registro("tarefa", id);
  const campos = registro?.fields as { title: string; deleted_at: string | null } | undefined;
  return registro && campos?.deleted_at === null ? { version: registro.version, ...campos } : null;
};

const tarefa: DestinoNoApp = {
  campos: camposDaTarefaNoMac,
  criar(id, _campos, texto) {
    const { titulo, inteiro } = tituloDoTexto(texto, LIMITES.titulo);
    return {
      command: "criarTarefa",
      entity_id: id,
      observed_version: null,
      changes: {
        title: { next: titulo },
        // Quando o título não é o texto todo, ele vai inteiro para a descrição.
        description: { next: inteiro ? "" : texto },
        due_on: { next: null },
      },
    };
  },
  desfazer: (id) => ({
    command: "excluirTarefa",
    entity_id: id,
    observed_version: 1,
    changes: {},
  }),
  impedeDesfazer(leitura, id) {
    if (tarefaGuardada(leitura, id)?.version !== 1) return DESTINO_MUDOU;
    return tarefaTemReservaNoAparelho(leitura, id) ? COM_TEMPO_RESERVADO : null;
  },
  titulos(leitura, pedidas) {
    return new Map(
      pedidas.flatMap((id) => {
        const lida = tarefaGuardada(leitura, id);
        return lida ? [[id, lida.title] as const] : [];
      }),
    );
  },
};

/** A sessão entra já concluída e sem aula; não há como desfazê-la por aqui. */
const sessaoDeEstudo: DestinoNoApp = {
  campos: sessaoDaCaptura,
  criar(id, campos, texto) {
    const { course_id, subject_id, day, minutes } = sessaoDaCaptura.parse(campos);
    const estado = {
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
    };
    return {
      command: "registrarSessaoDaCaptura",
      entity_id: id,
      observed_version: null,
      changes: { state: { next: JSON.stringify(estado) } },
    };
  },
  titulos: titulosDasSessoesNoApp,
};

/** A nota é um arquivo: nasce antes da conversão, por `comCapturaEmNota`. */
const nota: DestinoNoApp = {
  campos: camposDaNotaNoMac,
  existe: (leitura, id) => notaVinculavelNoApp.ler(leitura, [id]).has(id),
  titulos(leitura, pedidas) {
    return new Map(
      [...notaVinculavelNoApp.ler(leitura, pedidas)].map(([id, lida]) => [id, lida.titulo]),
    );
  },
};

export const DESTINOS_NO_APP = { tarefa, nota, sessao_de_estudo: sessaoDeEstudo };

const pedidoDe = (command: string, entity_id: string, observed_version: number | null) => ({
  command,
  entity_id,
  observed_version,
});

type Operacao = Parameters<PortaDeDados["enviar"]>[0];

async function capturaLida(porta: PortaDeDados, id: string) {
  return (await porta.consultar("capturas", { id })) as {
    pendentes: { version: number; text: string }[];
    arquivadas: { version: number; text: string }[];
    convertidas: { version: number; destination: { id: string } }[];
  };
}

type Gerar = Parameters<typeof criarOperacao>[1];

/** Descarta a nota que a conversão acabou de criar: o arquivo vai para Excluídas. */
const desfazerNota = (porta: PortaDeDados, id: string, gerar: Gerar) =>
  porta.enviar(
    criarOperacao({ ...pedidoDe("desfazerCriacaoDeNota", id, 1), changes: {} }, gerar),
  );

/**
 * A nota primeiro, a captura depois: em nenhum instante o texto deixa de existir em um dos dois.
 * Recusada a nota, a captura fica como está; recusada a captura, a nota recém-criada é desfeita.
 */
async function converterEmNota(porta: PortaDeDados, operacao: Operacao, gerar: Gerar) {
  const { destination_type, destination_id, destination_fields } = operacao.changes;
  const pedido = conversao.safeParse({
    destination_type: destination_type?.next,
    destination_id: destination_id?.next,
    destination_fields: destination_fields?.next,
  });
  if (!pedido.success) return porta.enviar(operacao);
  let campos: ReturnType<typeof camposDaNotaNoMac.safeParse>;
  try {
    campos = camposDaNotaNoMac.safeParse(JSON.parse(pedido.data.destination_fields));
  } catch {
    return porta.enviar(operacao);
  }
  const { pendentes, arquivadas } = await capturaLida(porta, operacao.entity_id);
  const captura = pendentes[0] ?? arquivadas[0];
  // Convertida, mudada ou ausente: quem responde é o comando, sem criar nada.
  if (!campos.success || captura?.version !== operacao.observed_version) {
    return porta.enviar(operacao);
  }
  const nova = pedido.data.destination_id;
  const criada = await porta.enviar(
    criarOperacao(
      {
        ...pedidoDe("criarNota", nova, null),
        changes: {
          title: { next: "" },
          content: { next: documentoDoTexto(captura.text) },
          notebook_id: { next: campos.data.notebook_id },
        },
      },
      gerar,
    ),
  );
  if (criada.result !== "applied") {
    const { operation_id, entity_id } = operacao;
    return { ...criada, operation_id, entity_id };
  }
  const recibo = await porta.enviar(operacao);
  const { captura: origem } = (await porta.consultar("capturaDeOrigem", { id: nova })) as {
    captura: object | null;
  };
  if (recibo.result !== "applied" || !origem) await desfazerNota(porta, nova, gerar);
  return recibo;
}

/** Desfazer move a nota para Excluídas, só enquanto ela está como nasceu. */
async function desfazerEmNota(porta: PortaDeDados, operacao: Operacao, gerar: Gerar) {
  const { convertidas } = await capturaLida(porta, operacao.entity_id);
  const captura = convertidas[0];
  if (captura && captura.version === operacao.observed_version) {
    const id = captura.destination.id;
    try {
      const { version } = respostaNota.parse(await porta.consultar("nota", { id }));
      if (version === 1) await desfazerNota(porta, id, gerar);
    } catch (erro) {
      // Já excluída: só falta a captura voltar.
      if (!(erro instanceof FalhaDeDados && erro.codigo === "nao_encontrado")) throw erro;
    }
  }
  // Se a nota continua lá, o comando recusa com `destino_mudou`.
  return porta.enviar(operacao);
}

/** `gerar` dá ids e horário aos pedidos de nota, como nos outros pedidos do app. */
export function comCapturaEmNota(porta: PortaDeDados, gerar: Gerar): PortaDeDados {
  return {
    ...porta,
    enviar(operacao) {
      const { destination_type } = operacao.changes;
      if (operacao.command === "converterCaptura" && destination_type?.next === "nota") {
        return converterEmNota(porta, operacao, gerar);
      }
      if (operacao.command === "desfazerConversao" && destination_type?.seen === "nota") {
        return desfazerEmNota(porta, operacao, gerar);
      }
      return porta.enviar(operacao);
    },
  };
}
