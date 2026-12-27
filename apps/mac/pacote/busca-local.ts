/**
 * Sem internet, a busca olha só a cópia deste Mac: tarefas e notas. Projetos não estão nela, e a
 * janela diz que procurou só aqui.
 */
import type { RespostaDaBusca } from "@app/busca/contrato";
import {
  type Encontravel,
  ordenar,
  POR_GRUPO,
  POR_GRUPO_AMPLIADO,
  palavrasDoTermo,
  resultado,
} from "@app/busca/dominio";
import { lerDocumento, textoDoDocumento } from "@app/notas/dominio";
import { notasDoMotor } from "@app/notas/local";
import { leituraDasTarefasDoMotor } from "@app/tarefas/local";
import type { criarSincronizacaoDoMac } from "./sincronizacao.ts";

/** A busca só lê: do motor do aplicativo, pede a cópia e se ela já foi conferida. */
type CopiaDoMotor = Pick<
  ReturnType<typeof criarSincronizacaoDoMac>,
  "visao" | "temLeituraConferida"
>;

export type ProcuraNaCopia = (
  termo: string,
  grupo: string | null,
  desativadas: ReadonlySet<string>,
) => Promise<RespostaDaBusca>;

const FORA_DA_COPIA = [
  ["projetos", "Projetos"],
  ["biblioteca", "Biblioteca"],
  ["estudos", "Estudos"],
  ["arquivos", "Arquivos"],
  ["reunioes", "Reuniões"],
  ["conexoes", "Google Drive"],
  ["financas", "Finanças"],
] as const;

const textoDaNota = (conteudo: string | null) => {
  const lido = conteudo === null ? null : lerDocumento(conteudo);
  return lido && "documento" in lido ? textoDoDocumento(lido.documento) : "";
};

export function criarProcuraNaCopia(
  motor: CopiaDoMotor,
  /** Falso com a tela coberta: nada da cópia sai dali. */
  aceitaDadosLocais: () => boolean,
  /** As guardadas na cópia: reaberto sem internet, a tela ainda não sabe quais são. */
  areasGuardadas: () => Promise<readonly string[]>,
): ProcuraNaCopia {
  const conferir = () => {
    if (!aceitaDadosLocais()) throw new Error("A cópia não pode ser lida agora.");
  };
  return async (termo, grupo, desativadas) => {
    conferir();
    const visao = await motor.visao();
    // Sem cópia conferida, "nada encontrado" enganaria.
    if (!visao.registros.length && !(await motor.temLeituraConferida()))
      throw new Error("Não há cópia neste Mac.");
    const mudadas = new Map(
      visao.registros.map((linha) => [linha.entity_id, String(linha.fields.changed_at ?? "")]),
    );
    const { cadernos, notas } = notasDoMotor(visao);
    const fontes = [
      {
        modulo: "tarefas",
        tipo: "tarefa",
        nome: "Tarefas",
        destino: { tela: "/tarefas", parametro: "tarefa" },
        ler: async (): Promise<Encontravel[]> =>
          (await leituraDasTarefasDoMotor(visao).listar())
            .filter((tarefa) => !tarefa.deleted_at)
            .map((tarefa) => ({
              id: tarefa.id,
              titulo: tarefa.title,
              texto: tarefa.description,
              origem: null,
              mudadoEm: mudadas.get(tarefa.id) ?? "",
            })),
      },
      {
        modulo: "notas",
        tipo: "nota",
        nome: "Notas",
        destino: { tela: "/notas", parametro: "nota" },
        ler: async (): Promise<Encontravel[]> =>
          notas.map((nota) => ({
            id: nota.id,
            titulo: nota.title.trim() || nota.first_line || "Nota sem título",
            texto: textoDaNota(nota.content),
            origem: `${cadernos.find(({ id }) => id === nota.notebook_id)?.name ?? "Notas rápidas"}${
              nota.archived ? " · Arquivada" : ""
            }`,
            mudadoEm: nota.changed_at,
          })),
      },
    ].filter((fonte) => !grupo || fonte.tipo === grupo);

    const termos = palavrasDoTermo(termo);
    const limite = grupo ? POR_GRUPO_AMPLIADO : POR_GRUPO;
    // Sem poder ler a lista, não se arrisca mostrar o que pode estar desativado.
    const guardadas = await areasGuardadas();
    const resposta: RespostaDaBusca = {
      grupos: [],
      desativados: [],
      preparando: false,
      incompleta: false,
      // O que a cópia não leva. Área desativada não é falta dela: não se cita.
      fora: FORA_DA_COPIA.filter(
        ([modulo]) => !desativadas.has(modulo) && !guardadas.includes(modulo),
      ).map(([, nome]) => nome),
    };
    for (const { modulo, tipo, nome, destino, ler } of fontes) {
      if (desativadas.has(modulo) || guardadas.includes(modulo)) {
        resposta.desativados.push({ nome, por: "voce" });
        continue;
      }
      const achados = ordenar(await ler(), termos);
      if (!achados.length) continue;
      resposta.grupos.push({
        tipo,
        nome,
        destino,
        mais: achados.length > limite,
        itens: achados.slice(0, limite).map((item) => resultado(item, termos)),
      });
    }
    conferir();
    return resposta;
  };
}
