/**
 * Tarefa criada por uma regra da pessoa, num trabalho sem sessão (MC25-03). O clique na tela
 * não passa por aqui: ele usa o comando de criar, com o mesmo identificador.
 */
import type { Id } from "@app/base/identificadores";
import {
  agendar,
  anotarNoDiario,
  type Contexto,
  type ModuloNoServidor,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { novaTarefa } from "../contrato.ts";
import { recusaDaTarefa } from "../dominio.ts";
import { tarefa } from "./entidade.ts";

/** Quem acompanha tarefas, como os avisos e a busca, é avisado como num comando. */
export type SeguidoresDeTarefas = () => readonly Pick<
  ModuloNoServidor,
  "id" | "acompanha" | "ligadoA"
>[];

async function anunciar(
  contexto: Contexto,
  seguidores: SeguidoresDeTarefas,
  novoId: () => Id,
  id: Id,
  versao: number,
) {
  await anotarNoDiario(contexto, [{ tipo: "tarefa", id, versao }]);
  for (const modulo of seguidores())
    if (modulo.acompanha?.includes("tarefa"))
      await agendar(contexto, { id: novoId(), modulo: modulo.id, tipo: "tarefa", entidade: id });
}

/** Cria com o identificador dado. Já existindo, inclusive excluída, nada muda: responde nulo. */
export async function criarTarefaDeRegra(
  contexto: Contexto,
  dados: { id: Id; titulo: string; prazo: string | null; hora: string | null },
  fontes: { seguidores: SeguidoresDeTarefas; novoId: () => Id },
): Promise<{ versao: number } | { recusa: { code: string; message: string } } | null> {
  const lidos = novaTarefa.safeParse({
    title: dados.titulo,
    description: "",
    due_on: dados.prazo,
    ...(dados.hora && { due_time: dados.hora }),
  });
  if (!lidos.success)
    return { recusa: { code: "invalido", message: "Confira o título e o prazo." } };
  const recusa = recusaDaTarefa(lidos.data);
  if (recusa) return { recusa: { code: "invalido", message: recusa } };
  const usado = await sql`SELECT 1 FROM used_identifiers WHERE owner_id = ${contexto.titular}
    AND entity_type = 'tarefa' AND entity_id = ${dados.id}`.execute(contexto.banco);
  if (usado.rows.length) return null;
  await tarefa.inserir(contexto, dados.id, {
    versao: 1,
    campos: lidos.data,
    agora: contexto.agora,
    canal: "trabalho",
  });
  await sql`INSERT INTO used_identifiers (owner_id, entity_type, entity_id)
    VALUES (${contexto.titular}, 'tarefa', ${dados.id})`.execute(contexto.banco);
  await anunciar(contexto, fontes.seguidores, fontes.novoId, dados.id, 1);
  return { versao: 1 };
}

/**
 * O desfazer da regra: só retira a tarefa que continua como nasceu. Projeto, lembrete ou horário
 * ligados a ela contam como mexida, e cada módulo responde pelo que ligou.
 */
export async function retirarTarefaDeRegra(
  contexto: Contexto,
  id: Id,
  versao: number,
  fontes: { seguidores: SeguidoresDeTarefas; novoId: () => Id },
): Promise<boolean> {
  const atual = await tarefa.ler(contexto, id);
  if (atual?.versao !== versao) return false;
  for (const modulo of fontes.seguidores())
    if (await modulo.ligadoA?.(contexto, "tarefa", id)) return false;
  await tarefa.remover(contexto, id);
  await anunciar(contexto, fontes.seguidores, fontes.novoId, id, versao + 1);
  return true;
}
