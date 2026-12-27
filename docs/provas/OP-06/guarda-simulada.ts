import { resumoDaIdentidade } from "../../../infra/recuperacao/exclusoes.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ObjetoIlegivel } from "../../../infra/recuperacao/armazem.ts";
import { abrirAcervo, DIA_MS, ParteIlegivel, type PontoGuardado } from "./acervo-simulado.ts";
import { abrirCopia, type Operacao } from "./copia-simulada.ts";

const DIAS_DE_GUARDA = 30;
const DESVIO_MAXIMO_DO_RELOGIO_MS = 5 * 60_000;
const IDADE_MAXIMA_DO_PONTO_PARA_EXPURGO_MS = 48 * 60 * 60_000;
const INTERVALO_DE_LEITURA_COMPLETA_MS = 7 * DIA_MS;
const IDADE_DA_PENDENCIA_URGENTE_MS = 3 * DIA_MS;

type AcervoAberto = Awaited<ReturnType<typeof abrirAcervo>>;

function selecionarPontos(aberto: AcervoAberto, agora: number, recusados: Set<number>) {
  const { indice, presentes, estragados, prefixoParte } = aberto;
  const hoje = Math.floor(agora / DIA_MS);
  const corte = agora - DIAS_DE_GUARDA * DIA_MS;
  const partesPresentes = new Set(
    [...presentes]
      .filter((chave) => chave.startsWith(prefixoParte))
      .map((chave) => chave.slice(0, prefixoParte.length + 64)),
  );
  type Entrada = [string, PontoGuardado];
  const faixas = new Map<string, { diaria: boolean; pontos: Entrada[] }>();
  const integros = new Set<string>();
  const pontos = Object.entries(indice.pontos).sort(([a], [b]) => Number(b) - Number(a));
  for (const entrada of pontos) {
    const [numero, ponto] = entrada;
    const { data, desde, dependencias, cabeca } = ponto;
    if (data === undefined || desde === undefined || !dependencias || !cabeca) {
      throw new Error("O índice anterior precisa ser atualizado antes do expurgo.");
    }
    if (desde <= corte || data > agora + DESVIO_MAXIMO_DO_RELOGIO_MS) continue;
    if (
      ponto.estavel !== false &&
      !recusados.has(Number(numero)) &&
      dependencias.every(
        (id) =>
          !estragados.has(id) &&
          indice.objetos[id]?.partes.every((parte) => partesPresentes.has(parte)),
      )
    )
      integros.add(numero);
    const dia = Math.min(hoje, Math.floor(data / DIA_MS));
    const diaria = hoje - dia < 7;
    const faixa = diaria ? `dia-${dia}` : `semana-${Math.floor((dia + 3) / 7)}`;
    const grupo = faixas.get(faixa) ?? { diaria, pontos: [] };
    grupo.pontos.push(entrada);
    faixas.set(faixa, grupo);
  }
  const bons = pontos.filter(([numero]) => integros.has(numero));
  const selecao = new Map<string, PontoGuardado>();
  let semanas = 0;
  for (const { diaria, pontos } of faixas.values()) {
    if (!diaria && semanas >= 4) continue;
    const dataDaFaixa = pontos[0]![1].data!;
    const distancia = ([, p]: Entrada) => Math.abs(p.data! - dataDaFaixa);
    const escolhido =
      pontos.find(([numero]) => integros.has(numero)) ??
      (diaria ? undefined : bons.toSorted((a, b) => distancia(a) - distancia(b))[0]);
    if (!escolhido || selecao.has(escolhido[0])) continue;
    if (!diaria) semanas += 1;
    selecao.set(...escolhido);
  }
  return [...selecao].sort(([a], [b]) => Number(b) - Number(a));
}

/** Publica o índice reduzido e entrega as chaves à identidade separada de expurgo. */
export async function planejarExpurgo(op: Operacao, fazerCompleta?: () => Promise<void>) {
  let aberto = await abrirAcervo(op);
  const avisos: AcervoAberto["avisos"] = [];
  let agoraDoAcervo = Number.NaN;
  async function pendente(codigo: string) {
    const idadeMs = Number.isFinite(agoraDoAcervo)
      ? await aberto.anotarPendencia(codigo, agoraDoAcervo)
      : 0;
    const urgente = idadeMs >= IDADE_DA_PENDENCIA_URGENTE_MS;
    return {
      chaves: [] as string[],
      removidos: [] as number[],
      indice: aberto.indice.rodada,
      exclusoes: null,
      pendencias: 1,
      pendencia: { motivo: codigo, idadeMs, urgente },
      avisos: [
        ...avisos,
        { codigo, contagem: 1 },
        ...(urgente ? [{ codigo: "EXPURGO_PENDENCIA_URGENTE", contagem: 1 }] : []),
      ],
    };
  }
  if (aberto.indiceRecuperado) throw new Error("Repare a cabeceira antes de planejar o expurgo.");
  let agora = Number.NaN;
  let testemunhaDaLimpeza = "";
  async function relogioConfere() {
    agora = (op.agora?.() ?? new Date()).getTime();
    const { chave, carimbo } = await aberto.carimbarExpurgo();
    testemunhaDaLimpeza = chave;
    agoraDoAcervo = carimbo?.getTime() ?? Number.NaN;
    return Math.abs(agora - agoraDoAcervo) <= DESVIO_MAXIMO_DO_RELOGIO_MS;
  }
  if (!(await relogioConfere())) return pendente("EXPURGO_RELOGIO_DIVERGENTE");

  async function conferirPonta(novoDepoisDe?: number) {
    const recusados = new Set<number>();
    while (true) {
      const manter = selecionarPontos(aberto, agora, recusados);
      const ponta = manter[0];
      if (!ponta || agora - (ponta[1].data ?? 0) > IDADE_MAXIMA_DO_PONTO_PARA_EXPURGO_MS)
        return null;
      const numero = Number(ponta[0]);
      if (novoDepoisDe !== undefined && numero <= novoDepoisDe) return null;
      const ultimaLeitura = aberto.indice.leituraCompletaDaGuarda;
      // Se o plano deixaria de guardar o ponto já aberto, confira o substituto antes de seguir.
      if (
        novoDepoisDe === undefined &&
        ultimaLeitura &&
        agora >= ultimaLeitura.em &&
        agora - ultimaLeitura.em < INTERVALO_DE_LEITURA_COMPLETA_MS &&
        manter.some(([guardado]) => Number(guardado) === ultimaLeitura.ponto) &&
        (await aberto.conferirComprovanteDoIndice())
      ) {
        if (recusados.size) avisos.push({ codigo: "PONTOS_INCOMPLETOS", contagem: recusados.size });
        return manter;
      }
      const pasta = await mkdtemp(join(tmpdir(), "conferencia-expurgo-"));
      try {
        const { ponto } = await abrirCopia({ ...op, numero, pasta });
        if (novoDepoisDe !== undefined && ponto.segments.length) return null;
        aberto.indice.leituraCompletaDaGuarda = { em: agora, ponto: numero };
        if (recusados.size) avisos.push({ codigo: "PONTOS_INCOMPLETOS", contagem: recusados.size });
        return manter;
      } catch (erro) {
        if (!(erro instanceof ParteIlegivel || erro instanceof ObjetoIlegivel)) throw erro;
        recusados.add(numero);
      } finally {
        await rm(pasta, { recursive: true, force: true });
      }
    }
  }

  let manter = await conferirPonta();
  if (!manter) {
    if (!fazerCompleta) return pendente("EXPURGO_AGUARDA_COMPLETA");
    const antes = aberto.maiorPonto;
    try {
      await fazerCompleta();
      aberto = await abrirAcervo(op);
      if (!(await relogioConfere())) return pendente("EXPURGO_RELOGIO_DIVERGENTE");
      manter = await conferirPonta(antes);
    } catch {
      return pendente("EXPURGO_AGUARDA_COMPLETA");
    }
    if (!manter) return pendente("EXPURGO_AGUARDA_COMPLETA");
  }
  const { indice, presentes } = aberto;
  const excluidas = await aberto.ultimoRegistroDeExclusoes();
  if (!excluidas) throw new Error("Confirme as exclusões antes de planejar o expurgo.");

  const faltas = manter.reduce((total, [, ponto]) => total + ponto.faltas.length, 0);
  if (faltas) avisos.push({ codigo: "ARQUIVOS_SEM_BYTES", contagem: faltas });
  const guardados = new Set(manter.map(([numero]) => numero));
  const removidos = Object.keys(indice.pontos)
    .map(Number)
    .filter((numero) => !guardados.has(String(numero)))
    .sort((a, b) => b - a);
  for (const numero of removidos) delete indice.pontos[numero];
  const [numero, ponto] = manter[0]!;
  indice.cabeca = { numero: Number(numero), objeto: ponto.cabeca! };

  const usados = new Set(manter.flatMap(([, p]) => p.dependencias ?? []));
  for (const id of Object.keys(indice.objetos)) {
    if (!usados.has(id)) {
      delete indice.objetos[id];
      aberto.estragados.delete(id);
    }
  }
  indice.exclusoes = null;
  const partes = new Set(Object.values(indice.objetos).flatMap((p) => p.partes));
  const jaEsquecidas = excluidas.esquecidas ?? 0;
  for (const [, ponto] of manter) {
    const numero = ponto.exclusoesNaBase;
    if (
      numero === undefined ||
      numero < jaEsquecidas ||
      numero > jaEsquecidas + excluidas.eventos.length
    ) {
      return pendente("EXPURGO_ORDEM_DE_EXCLUSOES_DIVERGENTE");
    }
    const evento = excluidas.eventos[numero - jaEsquecidas - 1];
    const identidade =
      numero === jaEsquecidas
        ? excluidas.forgotten_identity
        : evento
          ? resumoDaIdentidade(evento)
          : undefined;
    if (ponto.identidadeNaBase === undefined || ponto.identidadeNaBase !== identidade) {
      return pendente("EXPURGO_IDENTIDADE_DE_EXCLUSAO_DIVERGENTE");
    }
  }
  const esquecerAte = Math.min(...manter.map(([, p]) => p.exclusoesNaBase ?? 0));
  if (esquecerAte < jaEsquecidas || esquecerAte > jaEsquecidas + excluidas.eventos.length) {
    return pendente("EXPURGO_ORDEM_DE_EXCLUSOES_DIVERGENTE");
  }
  const eventos = excluidas.eventos.slice(esquecerAte - jaEsquecidas);
  indice.ultimaGuardaEm = agoraDoAcervo;
  // Primeiro, as duas referências deixam de oferecer os pontos antigos. A lista ainda os
  // protege se a limpeza cair durante essa troca.
  await aberto.publicar();
  await aberto.publicar();
  const ultimoEsquecido = excluidas.eventos[esquecerAte - jaEsquecidas - 1];
  const identidadeDoMarco = ultimoEsquecido
    ? resumoDaIdentidade(ultimoEsquecido)
    : excluidas.forgotten_identity;
  const exclusoes = await aberto.publicarExclusoes(eventos, esquecerAte, identidadeDoMarco);
  const referencias = new Set(
    [indice.rodada - 1, indice.rodada].map((n) => String(n).padStart(12, "0")),
  );
  const exclusao = String(exclusoes.rodada).padStart(12, "0");
  const chaves = [...presentes].filter((chave) => {
    if (chave.startsWith(aberto.prefixoParte)) {
      return !partes.has(chave.slice(0, aberto.prefixoParte.length + 64));
    }
    if (chave.startsWith(aberto.prefixoIndice)) {
      return !referencias.has(chave.slice(aberto.prefixoIndice.length));
    }
    if (
      chave.startsWith(aberto.prefixoTestemunha) ||
      chave.startsWith(aberto.prefixoConfirmacaoPonto)
    ) {
      return !referencias.has(chave.slice(aberto.prefixoTestemunha.length));
    }
    if (chave.startsWith(aberto.prefixoExclusoes)) {
      return !chave.startsWith(aberto.prefixoExclusoes + exclusao + "-");
    }
    if (chave.startsWith(aberto.prefixoRegistroExclusoes)) {
      return chave !== aberto.prefixoRegistroExclusoes + exclusao;
    }
    return (
      chave.startsWith(aberto.prefixoPendencia) ||
      (chave.startsWith(aberto.prefixoRelogio) && chave !== testemunhaDaLimpeza)
    );
  });
  return {
    chaves,
    removidos,
    indice: indice.rodada,
    exclusoes: exclusoes.rodada,
    pendencias: 0,
    pendencia: null,
    avisos,
  };
}
