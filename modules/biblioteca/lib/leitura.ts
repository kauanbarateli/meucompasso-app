import { diaCivilDe } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { LIMITES } from "../contrato.ts";
import { paraDominio } from "./montagem.ts";
import {
  ativos,
  camposDoAssistido,
  camposDoLivro,
  camposDoRegistro,
  diaDoRegistro,
  obras,
  obrasPresentes,
  todosOsRegistros,
} from "./tabelas.ts";

export async function carregarBiblioteca(contexto: Contexto) {
  const livros = await obras(contexto)
    .select([...camposDoLivro, "pending_photo_id"])
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .execute();
  const linhas = await ativos(contexto)
    .select(camposDoRegistro)
    .orderBy("entry_order", "asc")
    .execute();
  return {
    hoje: diaCivilDe(contexto.agora, contexto.fuso),
    livros,
    registros: linhas.map((linha) => ({ ...paraDominio(linha), obra: linha.work_id })),
  };
}

export async function carregarLeituraAtual(contexto: Contexto) {
  const ultimo = await ativos(contexto)
    .select("work_id")
    .orderBy("entry_order", "desc")
    .executeTakeFirst();
  const consulta = obras(contexto).select(camposDoLivro);
  const livro = await (ultimo
    ? consulta.where("id", "=", ultimo.work_id)
    : consulta.orderBy("created_at", "desc").orderBy("id", "desc")
  ).executeTakeFirst();
  if (!livro) return { livro: null, registros: [], fuso: contexto.fuso };
  const linhas = await ativos(contexto)
    .where("work_id", "=", livro.id)
    .select(camposDoRegistro)
    .execute();
  return { livro, registros: linhas.map(paraDominio), fuso: contexto.fuso };
}

export async function carregarHistorico(
  contexto: Contexto,
  {
    id,
    offset = 0,
    registro,
  }: { id: string; offset?: number | undefined; registro?: string | undefined },
) {
  if (!(await obras(contexto).select("id").where("id", "=", id).executeTakeFirst())) return null;
  const consulta = ativos(contexto)
    .where("work_id", "=", id)
    .select(["id", "version", "page", "minutes", diaDoRegistro]);
  if (registro) return consulta.where("id", "=", registro).execute();
  return consulta
    .orderBy("read_on", "desc")
    .orderBy("entry_order", "desc")
    .offset(offset)
    .limit(LIMITES.historico + 1)
    .execute();
}

export async function carregarEstante(contexto: Contexto) {
  return {
    obras: await obrasPresentes(contexto)
      .select([
        "id",
        "version",
        "kind",
        "title",
        "page_count",
        "release_year",
        "season_episodes",
        "duration_minutes",
        "status",
        "status_at",
        "created_at",
      ])
      .orderBy("created_at", "desc")
      .orderBy("id", "desc")
      .execute(),
    registros: await todosOsRegistros(contexto)
      .where("deleted_at", "is", null)
      .select([...camposDoAssistido, "page", "minutes", diaDoRegistro])
      .orderBy("entry_order", "asc")
      .execute(),
  };
}
