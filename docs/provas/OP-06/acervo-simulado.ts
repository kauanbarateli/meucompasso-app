import { createHash, randomUUID } from "node:crypto";
import {
  cifrarObjeto,
  decifrarObjeto,
  ObjetoIlegivel,
} from "../../../infra/recuperacao/armazem.ts";
import type { ArmazenamentoDaCopia } from "../../../infra/recuperacao/arquivos.ts";
import type { EventoDeExclusao } from "../../../infra/recuperacao/exclusoes.ts";

export type MapaDeObjetos = Record<string, string>;
export type Acervo = Pick<ArmazenamentoDaCopia, "gravar" | "ler" | "listarObjetos">;

export interface Captura {
  cifrado: Buffer;
  conteudo: Buffer;
}

interface Objeto {
  partes: string[];
  sha256: string;
  nome?: string;
  conteudo?: string;
}

export interface PontoGuardado {
  mapa: string;
  fonte: string;
  faltas: string[];
  dependencias?: string[];
  base?: string;
  data?: number;
  desde?: number;
  exclusoes?: number;
  cabeca?: string;
  estavel?: boolean;
}

export interface Indice {
  rodada: number;
  conferidoAte: number | null;
  objetos: Record<string, Objeto>;
  pontos: Record<string, PontoGuardado>;
  cabeca: { numero: number; objeto: string } | null;
  ultimoPonto?: number;
  estragados?: string[];
  exclusoes: { nomes: MapaDeObjetos; resumos: string[] } | null;
}

export interface ExclusoesGuardadas {
  rodada: number;
  expurgadoAte: number | null;
  eventos: EventoDeExclusao[];
}

const PARTE = 16 * 1024 * 1024;
export const DIA_MS = 86_400_000;
const CICLO = 30;
const vazio = (): Indice => ({
  rodada: 0,
  conferidoAte: null,
  objetos: {},
  pontos: {},
  cabeca: null,
  exclusoes: null,
});
const ordinal = (numero: number) => String(numero).padStart(12, "0");

export const resumo = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
export const chaveDoObjeto = (nome: string, digest: string) => resumo(`${nome}/${digest}`);

export class ParteIlegivel extends Error {}

export async function abrirAcervo({
  acervo,
  origem,
  cifra,
  aceitarIndiceAusente = false,
  escritor = false,
}: {
  acervo: Acervo;
  origem: string;
  cifra: Buffer;
  aceitarIndiceAusente?: boolean;
  escritor?: boolean;
}) {
  const marca = resumo(origem);
  const prefixoIndice = `${marca}-i-`;
  const prefixoParte = `${marca}-p-`;
  const prefixoTestemunha = `${marca}-w-`;
  const prefixoExclusoes = `${marca}-x-`;
  const presentes = new Set((await acervo.listarObjetos()).map(({ chave }) => chave));
  const partes = new Map<string, string[]>();
  for (const chave of presentes) associarParte(chave);
  const cabecas = sequencias(prefixoIndice);
  const atestadas = sequencias(prefixoTestemunha);
  const ultima = cabecas[0] ?? 0;
  let sequencia = Math.max(ultima, atestadas[0] ?? 0);
  const avisos: { codigo: string; contagem: number }[] = [];

  function sequencias(prefixo: string) {
    return [...presentes]
      .flatMap((chave) => {
        if (!chave.startsWith(prefixo)) return [];
        const valor = chave.slice(prefixo.length, prefixo.length + 12);
        return /^\d{12}$/.test(valor) ? [Number(valor)] : [];
      })
      .sort((a, b) => b - a);
  }

  function associarParte(chave: string) {
    if (!chave.startsWith(prefixoParte)) return;
    const principal = chave.slice(0, prefixoParte.length + 64);
    const conhecidas = partes.get(principal) ?? [];
    conhecidas.push(chave);
    partes.set(principal, conhecidas);
  }

  async function ler(chave: string) {
    const corpo = await acervo.ler(chave);
    if (!corpo) throw new ParteIlegivel("Ausente no acervo.");
    return Buffer.from(await new Response(corpo).arrayBuffer());
  }

  async function decodificar<T>(nome: string, chave: string): Promise<T> {
    return JSON.parse(decifrarObjeto(nome, await ler(chave), cifra, origem).toString("utf8")) as T;
  }

  function ilegivel(erro: unknown) {
    return (
      erro instanceof ParteIlegivel || erro instanceof ObjetoIlegivel || erro instanceof SyntaxError
    );
  }

  if (sequencia > ultima) {
    avisos.push({ codigo: "INDICE_MAIS_NOVO_AUSENTE", contagem: sequencia - ultima });
    if (!escritor && !aceitarIndiceAusente) {
      throw new Error(
        `Falta o índice mais novo (${sequencia}). Para seguir, informe aceitarIndiceAusente.`,
      );
    }
  }

  const candidatas: Indice[] = [];
  let invalidos = 0;
  for (const geracao of cabecas) {
    try {
      const indice = await decodificar<Indice>(
        `indices/${ordinal(geracao)}`,
        prefixoIndice + ordinal(geracao),
      );
      if (indice.rodada !== geracao) throw new ParteIlegivel("Índice inválido.");
      candidatas.push(indice);
      break;
    } catch (erro) {
      if (!ilegivel(erro)) throw erro;
      invalidos += 1;
    }
  }
  if (invalidos) avisos.push({ codigo: "INDICE_ILEGIVEL", contagem: invalidos });
  const indice = candidatas[0] ?? vazio();
  let maiorPonto = indice.ultimoPonto ?? indice.cabeca?.numero ?? 0;
  if (indice.rodada !== sequencia && atestadas[0] === sequencia) {
    const numero = ordinal(sequencia);
    try {
      const testemunha = await decodificar<{ ponto: number }>(
        `indices/testemunha/${numero}`,
        prefixoTestemunha + numero,
      );
      if (Number.isSafeInteger(testemunha.ponto))
        maiorPonto = Math.max(maiorPonto, testemunha.ponto);
    } catch (erro) {
      if (!ilegivel(erro)) throw erro;
    }
  }
  const estragados = new Set(indice.estragados ?? []);

  async function conferirParte(chave: string) {
    const esperado = chave.slice(prefixoParte.length);
    for (const candidato of [...(partes.get(chave) ?? [])].sort().reverse()) {
      try {
        const bytes = await ler(candidato);
        if (resumo(bytes) === esperado) return bytes;
      } catch (erro) {
        if (!ilegivel(erro)) throw erro;
      }
    }
    throw new ParteIlegivel("Parte ausente ou ilegível no acervo.");
  }

  async function gravarConferido(chave: string, bytes: Buffer) {
    if (!presentes.has(chave)) {
      await acervo.gravar({
        chave,
        tamanho: bytes.length,
        bytes: new Blob([new Uint8Array(bytes)]).stream(),
      });
      presentes.add(chave);
      associarParte(chave);
    }
    if (!(await ler(chave)).equals(bytes)) throw new ParteIlegivel("A gravação diverge no acervo.");
  }

  async function levarParte(chave: string, bytes: Buffer) {
    if (!partes.has(chave)) return gravarConferido(chave, bytes);
    try {
      await conferirParte(chave);
    } catch (erro) {
      if (!ilegivel(erro)) throw erro;
      // A rotina de cópia não remove nem sobrescreve a parte protegida.
      await gravarConferido(`${chave}-r-${randomUUID()}`, bytes);
    }
  }

  async function repor(id: string) {
    const objeto = indice.objetos[id];
    if (!objeto) throw new ParteIlegivel("Objeto ausente do índice do acervo.");
    const blocos = [];
    for (const chave of objeto.partes) blocos.push(await conferirParte(chave));
    const bytes = Buffer.concat(blocos);
    if (resumo(bytes) !== objeto.sha256)
      throw new ParteIlegivel("Um objeto cifrado diverge no acervo.");
    return bytes;
  }

  async function ultimoRegistroDeExclusoes() {
    for (const geracao of new Set(sequencias(prefixoExclusoes))) {
      const numero = ordinal(geracao);
      const grupo = prefixoExclusoes + numero;
      const confirmada = presentes.has(`${grupo}-ok`);
      for (const via of ["a", "b"]) {
        try {
          const copia = await decodificar<ExclusoesGuardadas>(
            `indices/exclusoes-${numero}`,
            `${grupo}-${via}`,
          );
          if (copia.rodada !== geracao) throw new ParteIlegivel("Lista de exclusões inválida.");
          return {
            ...copia,
            degradada: via === "b" || !confirmada || !presentes.has(`${grupo}-b`),
          };
        } catch (erro) {
          if (!ilegivel(erro)) throw erro;
        }
      }
      if (confirmada) throw new ParteIlegivel("A lista de exclusões mais recente está ilegível.");
      // Uma escrita truncada antes da confirmação não invalida a lista anterior.
      avisos.push({ codigo: "EXCLUSOES_SEM_CONFIRMACAO", contagem: 1 });
    }
    return null;
  }

  async function atestar() {
    if (!indice.rodada) return;
    const numero = ordinal(indice.rodada);
    const chave = prefixoTestemunha + numero;
    if (presentes.has(chave)) return;
    const testemunha = cifrarObjeto(
      `indices/testemunha/${numero}`,
      Buffer.from(JSON.stringify({ ponto: indice.ultimoPonto ?? indice.cabeca?.numero ?? 0 })),
      cifra,
      origem,
    );
    await gravarConferido(chave, testemunha);
  }

  return {
    indice,
    avisos,
    estragados,
    presentes,
    prefixoIndice,
    prefixoParte,
    prefixoTestemunha,
    prefixoExclusoes,
    maiorPonto,
    indiceRecuperado: indice.rodada !== sequencia,

    conhecer(nome: string, digest: string) {
      const id = chaveDoObjeto(nome, digest);
      return Object.hasOwn(indice.objetos, id) && !estragados.has(id) ? id : null;
    },

    async levar(nome: string, { cifrado, conteudo }: Captura) {
      const digest = resumo(conteudo);
      const id = chaveDoObjeto(nome, digest);
      if (Object.hasOwn(indice.objetos, id) && !estragados.has(id)) return id;
      const blocos = [];
      for (let inicio = 0; inicio < cifrado.length; inicio += PARTE) {
        const bytes = cifrado.subarray(inicio, inicio + PARTE);
        const chave = prefixoParte + resumo(bytes);
        await levarParte(chave, bytes);
        blocos.push(chave);
      }
      indice.objetos[id] = { partes: blocos, sha256: resumo(cifrado), nome, conteudo: digest };
      estragados.delete(id);
      return id;
    },

    repor,
    atestar,

    async auditar(agora: Date) {
      const dia = Math.floor(agora.getTime() / DIA_MS);
      const anterior = indice.conferidoAte;
      const dias = anterior === null || anterior > dia ? 1 : Math.min(dia - anterior, CICLO);
      const anteriores = [...estragados];
      const naFaixa = (chave: string) => {
        const faixa = Number.parseInt(resumo(chave).slice(0, 8), 16) % CICLO;
        return ((dia % CICLO) - faixa + CICLO) % CICLO < dias;
      };
      let ausentes = 0;
      let ilegiveis = 0;
      for (const [id, objeto] of Object.entries(indice.objetos)) {
        const ausente = objeto.partes.some((chave) => !partes.has(chave));
        const naVez = naFaixa(id);
        if (ausente) {
          estragados.add(id);
          ausentes += 1;
        } else if (naVez || estragados.has(id)) {
          try {
            await repor(id);
            estragados.delete(id);
          } catch {
            estragados.add(id);
            ilegiveis += 1;
          }
        }
      }
      if (ausentes) avisos.push({ codigo: "OBJETO_AUSENTE", contagem: ausentes });
      if (ilegiveis) avisos.push({ codigo: "OBJETO_ILEGIVEL", contagem: ilegiveis });
      let controlesIlegiveis = 0;
      for (const chave of presentes) {
        let nome: string;
        if (chave.startsWith(prefixoIndice)) nome = `indices/${chave.slice(prefixoIndice.length)}`;
        else if (chave.startsWith(prefixoTestemunha)) {
          nome = `indices/testemunha/${chave.slice(prefixoTestemunha.length)}`;
        } else if (chave.startsWith(prefixoExclusoes)) {
          const numero = chave.slice(prefixoExclusoes.length, prefixoExclusoes.length + 12);
          nome = chave.endsWith("-ok")
            ? `indices/exclusoes-confirmadas-${numero}`
            : `indices/exclusoes-${numero}`;
        } else continue;
        if (!naFaixa(chave)) continue;
        try {
          await decodificar(nome, chave);
        } catch {
          controlesIlegiveis += 1;
        }
      }
      if (controlesIlegiveis)
        avisos.push({ codigo: "CONTROLE_ILEGIVEL", contagem: controlesIlegiveis });
      indice.conferidoAte = dia;
      return (
        anterior !== dia ||
        anteriores.length !== estragados.size ||
        anteriores.some((id) => !estragados.has(id))
      );
    },

    ultimoRegistroDeExclusoes,

    async publicarExclusoes(eventos: EventoDeExclusao[], expurgadoAte: number | null) {
      const rodada = (sequencias(prefixoExclusoes)[0] ?? 0) + 1;
      const numero = ordinal(rodada);
      const corpo = { rodada, eventos, expurgadoAte };
      const bytes = cifrarObjeto(
        `indices/exclusoes-${numero}`,
        Buffer.from(JSON.stringify(corpo)),
        cifra,
        origem,
      );
      for (const via of ["a", "b"])
        await gravarConferido(`${prefixoExclusoes}${numero}-${via}`, bytes);
      const confirmacao = cifrarObjeto(
        `indices/exclusoes-confirmadas-${numero}`,
        Buffer.from(JSON.stringify(rodada)),
        cifra,
        origem,
      );
      await gravarConferido(`${prefixoExclusoes}${numero}-ok`, confirmacao);
      return corpo;
    },

    async publicar() {
      const numero = ordinal(++sequencia);
      indice.rodada = sequencia;
      indice.estragados = [...estragados];
      const bytes = cifrarObjeto(
        `indices/${numero}`,
        Buffer.from(JSON.stringify(indice)),
        cifra,
        origem,
      );
      await gravarConferido(prefixoIndice + numero, bytes);
      // A testemunha fica fora do índice que ela comprova, só após a leitura de volta.
      await atestar();
    },
  };
}
