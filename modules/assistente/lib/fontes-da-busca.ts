import type { Id } from "@app/base/identificadores";
import type { Contexto, FonteDeBusca, ModuloNoServidor } from "@app/servidor/modulo";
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
        const achados: Id[] = [];
        for (const fonte of lista) {
          if (contexto.alcanca?.(fonte) !== true) continue;
          const candidatos = await fonte.listar(contexto, null, 201);
          if (candidatos.length > 200) throw new Error("Busca incompleta.");
          const linhas = await fonte.ler(contexto, candidatos);
          for (const linha of linhas) {
            const texto = normalizar(`${linha.titulo} ${linha.texto}`);
            if (termos.some((termo) => texto.includes(termo)) && !achados.includes(linha.id))
              achados.push(linha.id);
            if (achados.length > 20) throw new Error("Busca incompleta.");
          }
        }
        return achados;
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
            if (linha.texto.length > 16000) throw new Error("Busca incompleta.");
            return JSON.stringify({ titulo: linha.titulo, conteudo: linha.texto });
          }
        }
        return null;
      },
    } satisfies FonteRegistrada;
  });
}
