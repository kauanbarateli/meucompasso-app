import type { Id } from "@app/base/identificadores";
import type { Contexto, FonteDeBusca, ModuloNoServidor } from "@app/servidor/modulo";
import { sql } from "kysely";
import type { FonteRegistrada } from "./politica.ts";

const IGNORADAS = new Set([
  "que",
  "qual",
  "quais",
  "sobre",
  "para",
  "com",
  "das",
  "dos",
  "minha",
  "meus",
  "minhas",
  "anotei",
]);
const normalizar = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const palavras = (texto: string) =>
  [...new Set(normalizar(texto).match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter(
    (palavra) => !IGNORADAS.has(palavra),
  );

/** Usa só as fontes registradas, sem chamar deFora, que poderia ler outra conexão. */
export function ligarFontesDaBusca(
  fontes: readonly FonteRegistrada[],
  modulos: readonly ModuloNoServidor[],
) {
  return fontes.map((configurada) => {
    const modulo = modulos.find((item) => item.id === configurada.modulo);
    const lista: readonly FonteDeBusca[] = modulo?.busca?.fontes ?? [];
    if (!lista.length || configurada.modulo === "arquivos" || configurada.procurar)
      return configurada;
    const acesso = lista[0];
    if (!acesso) return configurada;
    return {
      ...configurada,
      acesso,
      async procurar(contexto: Contexto, pergunta: string) {
        if (modulo?.liberado?.(contexto.titular) === false) return [];
        const termos = palavras(pergunta);
        if (!termos.length) return [];
        const achados: { id: Id; pontos: number }[] = [];
        let parcial = false;
        for (const fonte of lista) {
          if (contexto.alcanca?.(fonte) !== true) continue;
          const filtro = sql.join(
            termos.map((termo) => sql`words LIKE ${`% ${termo}%`}`),
            sql` OR `,
          );
          const relevancia = sql.join(
            termos.map((termo) => sql`CASE WHEN words LIKE ${`% ${termo}%`} THEN 1 ELSE 0 END`),
            sql` + `,
          );
          const indice = await sql<{ entity_id: Id }>`SELECT entity_id FROM search_entries
            WHERE owner_id = ${contexto.titular} AND entity_type = ${fonte.tipo} AND (${filtro})
            ORDER BY (${relevancia}) DESC, changed_at DESC, entity_id DESC LIMIT 201`.execute(
            contexto.banco,
          );
          const candidatos = indice.rows.length
            ? indice.rows.map(({ entity_id }) => entity_id)
            : await fonte.listar(contexto, null, 201);
          if (candidatos.length > 200) parcial = true;
          const linhas = await fonte.ler(contexto, candidatos.slice(0, 200));
          for (const linha of linhas) {
            const titulo = normalizar(linha.titulo);
            const texto = normalizar(linha.texto);
            const pontos = termos.reduce(
              (total, termo) =>
                total + (texto.includes(termo) ? 1 : 0) + (titulo.includes(termo) ? 2 : 0),
              0,
            );
            if (pontos && !achados.some(({ id }) => id === linha.id))
              achados.push({ id: linha.id, pontos });
            if (linha.texto.length > 16000) parcial = true;
          }
        }
        achados.sort((a, b) => b.pontos - a.pontos);
        if (achados.length > 20) parcial = true;
        return { registros: achados.slice(0, 20).map(({ id }) => id), parcial };
      },
      async referenciar(contexto: Contexto, registro: Id) {
        if (modulo?.liberado?.(contexto.titular) === false) return null;
        for (const fonte of lista) {
          if (contexto.alcanca?.(fonte) !== true) continue;
          const linha = (await fonte.ler(contexto, [registro])).find(
            (item) => item.id === registro,
          );
          if (!linha) continue;
          const parametros = new URLSearchParams({ [fonte.destino.parametro]: registro });
          return { titulo: linha.titulo, destino: `${fonte.destino.tela}?${parametros}` };
        }
        return null;
      },
      async ler(contexto: Contexto, registros: readonly Id[]) {
        if (modulo?.liberado?.(contexto.titular) === false) return null;
        for (const fonte of lista) {
          if (contexto.alcanca?.(fonte) !== true) continue;
          const linhas = await fonte.ler(contexto, registros);
          const linha = linhas.find((item) => registros.includes(item.id));
          if (linha) {
            return JSON.stringify({ titulo: linha.titulo, conteudo: linha.texto.slice(0, 16000) });
          }
        }
        return null;
      },
    } satisfies FonteRegistrada;
  });
}
