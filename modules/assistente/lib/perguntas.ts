import type { Contexto, FonteDePergunta, ModuloNoServidor } from "@app/servidor/modulo";

export type FonteDePerguntaRegistrada = { modulo: string; fonte: FonteDePergunta };

/** A montagem fecha o conjunto e recusa o Cofre, mesmo que alguém o registre por engano. */
export function registrarPerguntas(modulos: readonly ModuloNoServidor[]) {
  const fontes: FonteDePerguntaRegistrada[] = [];
  const tipos = new Set<string>();
  for (const modulo of modulos) {
    if (modulo.id === "cofre" && modulo.perguntas?.length)
      throw new Error("O Cofre não se registra no assistente.");
    for (const fonte of modulo.perguntas ?? []) {
      if (fonte.tipo === "cofre") throw new Error("O Cofre não se registra no assistente.");
      if (tipos.has(fonte.tipo)) throw new Error(`Pergunta repetida: ${fonte.tipo}.`);
      tipos.add(fonte.tipo);
      fontes.push({ modulo: modulo.id, fonte });
    }
  }
  return fontes;
}

/** A autorização é decidida antes da leitura; nenhuma fonte recusada é chamada. */
export async function perguntarAoRegistro(
  contexto: Contexto,
  fontes: readonly FonteDePerguntaRegistrada[],
  tipo: string,
  permitida: (modulo: string, fonte: FonteDePergunta) => Promise<boolean>,
) {
  const entrada = fontes.find(({ fonte }) => fonte.tipo === tipo);
  if (!entrada) return { situacao: "indisponivel" as const };
  if (
    contexto.alcanca?.(entrada.fonte) !== true ||
    !(await permitida(entrada.modulo, entrada.fonte))
  ) {
    return { situacao: "sem_permissao" as const, fonte: entrada.fonte.titulo };
  }
  const dados = await entrada.fonte.ler(contexto);
  if (
    !Number.isSafeInteger(dados.total) ||
    dados.total < 0 ||
    dados.total !== dados.registros.length
  )
    throw new Error("Resposta da fonte inválida.");
  return { situacao: "encontrada" as const, fonte: entrada.fonte.titulo, ...dados };
}
