import { abrirAcervo, DIA_MS } from "./acervo-simulado.ts";
import type { Operacao } from "./copia-simulada.ts";

const DIAS_DE_GUARDA = 30;

/** Publica o índice reduzido e entrega as chaves à identidade separada de expurgo. */
export async function planejarExpurgo(op: Operacao) {
  const agora = (op.agora?.() ?? new Date()).getTime();
  const hoje = Math.floor(agora / DIA_MS);
  const corte = agora - DIAS_DE_GUARDA * DIA_MS;
  const aberto = await abrirAcervo(op);
  const { indice, presentes } = aberto;
  if (aberto.indiceRecuperado) throw new Error("Repare a cabeceira antes de planejar o expurgo.");
  const excluidas = await aberto.ultimoRegistroDeExclusoes();
  if (!excluidas) throw new Error("Confirme as exclusões antes de planejar o expurgo.");
  if (excluidas.expurgadoAte !== null && corte < excluidas.expurgadoAte) {
    throw new Error("O prazo de expurgo já avançou além desta data.");
  }

  const diasUsados = new Set<string>();
  const manter = new Set<string>();
  let semanas = 0;
  const pontos = Object.entries(indice.pontos).sort(([a], [b]) => Number(b) - Number(a));
  for (const [numero, ponto] of pontos) {
    if (
      ponto.data === undefined ||
      ponto.desde === undefined ||
      !ponto.dependencias ||
      !ponto.cabeca
    ) {
      throw new Error("O índice anterior precisa ser atualizado antes do expurgo.");
    }
    // Uma base anterior ao prazo pode guardar o dado que um trecho mais novo retira.
    if (ponto.desde <= corte) continue;
    const dia = Math.min(hoje, Math.floor(ponto.data / DIA_MS));
    const diaria = hoje - dia < 7;
    const faixa = diaria ? `dia-${dia}` : `semana-${Math.floor((dia + 3) / 7)}`;
    if (diasUsados.has(faixa) || (!diaria && semanas >= 4)) continue;
    if (!diaria) semanas += 1;
    diasUsados.add(faixa);
    manter.add(numero);
  }

  const removidos = pontos
    .filter(([numero]) => !manter.has(numero))
    .map(([numero]) => Number(numero));
  for (const numero of removidos) delete indice.pontos[numero];
  const ultimo = pontos.find(([numero]) => manter.has(numero));
  if (ultimo?.[1].cabeca) indice.cabeca = { numero: Number(ultimo[0]), objeto: ultimo[1].cabeca };
  else indice.cabeca = null;

  const usados = new Set(Object.values(indice.pontos).flatMap((p) => p.dependencias ?? []));
  for (const id of Object.keys(indice.objetos)) {
    if (!usados.has(id)) {
      delete indice.objetos[id];
      aberto.estragados.delete(id);
    }
  }
  indice.exclusoes = null;
  const partes = new Set(Object.values(indice.objetos).flatMap((p) => p.partes));
  const eventos = excluidas.eventos.filter((e) => Date.parse(e.occurred_at) > corte);
  const exclusoes = await aberto.publicarExclusoes(eventos, corte);
  // Duas referências recuperáveis para o mesmo conjunto, antes de liberar qualquer parte.
  await aberto.publicar();
  await aberto.publicar();
  const referencias = new Set(
    [indice.rodada - 1, indice.rodada].map((n) => String(n).padStart(12, "0")),
  );
  const exclusao = String(exclusoes.rodada).padStart(12, "0");
  const chaves = [...presentes].filter((chave) => {
    if (chave.startsWith(aberto.prefixoParte)) {
      return !partes.has(chave.slice(0, aberto.prefixoParte.length + 64));
    }
    if (chave.startsWith(aberto.prefixoIndice))
      return !referencias.has(chave.slice(aberto.prefixoIndice.length));
    if (chave.startsWith(aberto.prefixoTestemunha))
      return !referencias.has(chave.slice(aberto.prefixoTestemunha.length));
    if (chave.startsWith(aberto.prefixoExclusoes))
      return !chave.startsWith(aberto.prefixoExclusoes + exclusao + "-");
    return false;
  });
  return { chaves, removidos, indice: indice.rodada, exclusoes: exclusoes.rodada };
}
