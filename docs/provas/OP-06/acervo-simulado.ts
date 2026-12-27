import { createHash, randomUUID } from "node:crypto";
import {
  cifrarObjeto,
  decifrarObjeto,
  ObjetoIlegivel,
} from "../../../infra/recuperacao/armazem.ts";
import type { ArmazenamentoDaCopia } from "../../../infra/recuperacao/arquivos.ts";
import type { EventoDeExclusao } from "../../../infra/recuperacao/exclusoes.ts";

import { ErroDeLeitura } from "../../../packages/conectores/armazenamento.ts";

export type MapaDeObjetos = Record<string, string>;
export interface Acervo extends Pick<ArmazenamentoDaCopia, "gravar" | "ler"> {
  listarObjetos(): Promise<
    { chave: string; titular: string | null; gravadoEm?: Date | undefined }[]
  >;
}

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
  exclusoesNaBase?: number;
  identidadeNaBase?: string | null;
  cabeca?: string;
  estavel?: boolean;
}

export interface Indice {
  format_version: 2;
  rodada: number;
  conferidoAte: number | null;
  objetos: Record<string, Objeto>;
  pontos: Record<string, PontoGuardado>;
  cabeca: { numero: number; objeto: string } | null;
  ultimoPonto?: number;
  estragados?: string[];
  controlesEstragados?: string[];
  leituraCompletaDaGuarda?: { em: number; ponto: number };
  ultimaGuardaEm?: number;
  exclusoes: { nomes: MapaDeObjetos; resumos: string[] } | null;
}

export interface ExclusoesGuardadas {
  format_version: 2;
  rodada: number;
  esquecidas?: number;
  forgotten_identity: string | null;
  eventos: EventoDeExclusao[];
}

interface ComprovanteDasExclusoes extends Omit<ExclusoesGuardadas, "eventos"> {
  quantidade: number;
  resumo: string;
}

const PARTE = 16 * 1024 * 1024;
export const DIA_MS = 86_400_000;
const CICLO = 30;
const vazio = (): Indice => ({
  format_version: 2,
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

/** O adaptador conserva o ponto e repete a auditoria quando apenas a leitura ficou indisponível. */
export class LeituraTransitoriaDoAcervo extends ErroDeLeitura {
  constructor() {
    super(true);
  }
}

export class ExclusoesDoAcervoIlegiveis extends ParteIlegivel {
  readonly comprovante: ComprovanteDasExclusoes | null;

  constructor(comprovante: ComprovanteDasExclusoes | null) {
    super(
      comprovante
        ? `A lista mais recente está ilegível: 0 de ${comprovante.quantidade} exclusão(ões) confirmadas disponíveis.`
        : "A lista de exclusões mais recente está ilegível.",
    );
    this.comprovante = comprovante;
  }
}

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
  const prefixoRegistroExclusoes = `${marca}-e-`;
  const prefixoConfirmacaoPonto = `${marca}-v-`;
  const prefixoRelogio = `${marca}-t-`;
  const prefixoPendencia = `${marca}-d-`;
  const objetosListados = await acervo.listarObjetos();
  const presentes = new Set(objetosListados.map(({ chave }) => chave));
  const partes = new Map<string, string[]>();
  for (const chave of presentes) associarParte(chave);
  const cabecas = sequencias(prefixoIndice);
  const atestadas = [...sequencias(prefixoTestemunha), ...sequencias(prefixoConfirmacaoPonto)].sort(
    (a, b) => b - a,
  );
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
    try {
      return Buffer.from(await new Response(corpo).arrayBuffer());
    } catch (erro) {
      if (erro instanceof TypeError) throw new LeituraTransitoriaDoAcervo();
      throw erro;
    }
  }

  async function decodificar<T>(nome: string, chave: string): Promise<T> {
    return JSON.parse(decifrarObjeto(nome, await ler(chave), cifra, origem).toString("utf8")) as T;
  }

  function ilegivel(erro: unknown) {
    return (
      erro instanceof ParteIlegivel ||
      erro instanceof ObjetoIlegivel ||
      erro instanceof SyntaxError ||
      (erro instanceof ErroDeLeitura && !erro.transitoria)
    );
  }

  function controleIlegivel(erro: unknown) {
    return !(erro instanceof ErroDeLeitura) && ilegivel(erro);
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
      if (indice.format_version !== 2) {
        throw new Error("Formato legado do acervo sem identidade das exclusões.");
      }
      if (indice.rodada !== geracao) throw new ParteIlegivel("Índice inválido.");
      candidatas.push(indice);
      break;
    } catch (erro) {
      if (!controleIlegivel(erro)) throw erro;
      invalidos += 1;
    }
  }
  if (invalidos && !candidatas.length) {
    throw new ParteIlegivel("Todos os índices presentes estão ilegíveis.");
  }
  if (invalidos) avisos.push({ codigo: "INDICE_ILEGIVEL", contagem: invalidos });
  const indice = candidatas[0] ?? vazio();
  let resumoDoIndice = resumo(JSON.stringify(indice));
  let maiorPonto = indice.ultimoPonto ?? indice.cabeca?.numero ?? 0;
  if (indice.rodada && !presentes.has(prefixoTestemunha + ordinal(indice.rodada))) {
    avisos.push({ codigo: "TESTEMUNHA_AUSENTE", contagem: 1 });
  }
  if (indice.rodada !== sequencia && atestadas[0] === sequencia) {
    const numero = ordinal(sequencia);
    for (const prefixo of [prefixoTestemunha, prefixoConfirmacaoPonto]) {
      try {
        const testemunha = await decodificar<{ ponto: number }>(
          `indices/testemunha/${numero}`,
          prefixo + numero,
        );
        if (Number.isSafeInteger(testemunha.ponto)) {
          maiorPonto = Math.max(maiorPonto, testemunha.ponto);
          break;
        }
      } catch (erro) {
        if (!controleIlegivel(erro)) throw erro;
      }
    }
  }
  const estragados = new Set(indice.estragados ?? []);
  const controles = new Set(indice.controlesEstragados ?? []);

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

  async function lerComprovante(geracao: number) {
    const numero = ordinal(geracao);
    const vias = [
      [`indices/registro-exclusoes-${numero}`, prefixoRegistroExclusoes + numero],
      [`indices/exclusoes-confirmadas-${numero}`, `${prefixoExclusoes}${numero}-ok`],
    ] as const;
    for (const [nome, chave] of vias) {
      if (!presentes.has(chave)) continue;
      try {
        const marca = await decodificar<ComprovanteDasExclusoes>(nome, chave);
        if (
          marca.format_version !== 2 ||
          ((marca.esquecidas ?? 0) > 0 && !/^[0-9a-f]{64}$/.test(marca.forgotten_identity ?? "")) ||
          ((marca.esquecidas ?? 0) === 0 && marca.forgotten_identity !== null)
        ) {
          throw new Error("Formato do acervo sem identidade do marco de exclusões.");
        }
        if (marca.rodada === geracao && Number.isSafeInteger(marca.quantidade)) return marca;
      } catch (erro) {
        if (!controleIlegivel(erro)) throw erro;
      }
    }
    return null;
  }

  async function ultimoRegistroDeExclusoes() {
    const geracoes = [...sequencias(prefixoExclusoes), ...sequencias(prefixoRegistroExclusoes)];
    for (const geracao of new Set(geracoes.sort((a, b) => b - a))) {
      const numero = ordinal(geracao);
      const grupo = prefixoExclusoes + numero;
      const confirmada = presentes.has(`${grupo}-ok`);
      const registrada = presentes.has(prefixoRegistroExclusoes + numero);
      const copias: ExclusoesGuardadas[] = [];
      for (const via of ["a", "b"]) {
        try {
          const copia = await decodificar<ExclusoesGuardadas>(
            `indices/exclusoes-${numero}`,
            `${grupo}-${via}`,
          );
          if (
            copia.format_version !== 2 ||
            ((copia.esquecidas ?? 0) > 0 &&
              !/^[0-9a-f]{64}$/.test(copia.forgotten_identity ?? "")) ||
            ((copia.esquecidas ?? 0) === 0 && copia.forgotten_identity !== null)
          ) {
            throw new Error("Formato do acervo sem identidade do marco de exclusões.");
          }
          if (copia.rodada !== geracao) throw new ParteIlegivel("Lista de exclusões inválida.");
          copias.push(copia);
        } catch (erro) {
          if (!controleIlegivel(erro)) throw erro;
        }
      }
      const [primeira, segunda] = copias;
      if (primeira && (!segunda || JSON.stringify(primeira) === JSON.stringify(segunda))) {
        return { ...primeira, degradada: copias.length < 2 || !confirmada || !registrada };
      }
      const comprovante = await lerComprovante(geracao);
      const comprovada =
        comprovante &&
        copias.find(({ eventos }) => resumo(JSON.stringify(eventos)) === comprovante.resumo);
      if (comprovada) return { ...comprovada, degradada: true };
      if (confirmada || registrada) throw new ExclusoesDoAcervoIlegiveis(comprovante);
      // Uma escrita truncada antes da confirmação não invalida a lista anterior.
      avisos.push({ codigo: "EXCLUSOES_SEM_CONFIRMACAO", contagem: 1 });
    }
    return null;
  }

  async function atestar() {
    if (!indice.rodada) return;
    const numero = ordinal(indice.rodada);
    const faltam = [prefixoTestemunha, prefixoConfirmacaoPonto]
      .map((prefixo) => prefixo + numero)
      .filter((chave) => !presentes.has(chave));
    if (!faltam.length) return;
    const testemunha = cifrarObjeto(
      `indices/testemunha/${numero}`,
      Buffer.from(
        JSON.stringify({
          ponto: indice.ultimoPonto ?? indice.cabeca?.numero ?? 0,
          resumo: resumoDoIndice,
        }),
      ),
      cifra,
      origem,
    );
    for (const chave of faltam) await gravarConferido(chave, testemunha);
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
    prefixoRegistroExclusoes,
    prefixoConfirmacaoPonto,
    prefixoRelogio,
    prefixoPendencia,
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

    async conferirComprovanteDoIndice() {
      const numero = ordinal(indice.rodada);
      for (const prefixo of [prefixoTestemunha, prefixoConfirmacaoPonto]) {
        const chave = prefixo + numero;
        if (!presentes.has(chave)) continue;
        try {
          const marca = await decodificar<{ resumo?: string }>(
            `indices/testemunha/${numero}`,
            chave,
          );
          if (marca.resumo === resumoDoIndice) return true;
        } catch (erro) {
          if (!controleIlegivel(erro)) throw erro;
        }
      }
      return false;
    },

    async anotarPendencia(motivo: string, agoraDoAcervo: number) {
      let inicio: number | undefined;
      for (const { chave, gravadoEm } of objetosListados) {
        const data = gravadoEm?.getTime();
        if (
          chave.startsWith(prefixoPendencia) &&
          data !== undefined &&
          data > (indice.ultimaGuardaEm ?? -Infinity)
        ) {
          inicio = Math.min(inicio ?? data, data);
        }
      }
      if (inicio === undefined) {
        const id = randomUUID();
        const bytes = cifrarObjeto(`indices/pendencia/${id}`, Buffer.from(motivo), cifra, origem);
        await gravarConferido(prefixoPendencia + id, bytes);
      }
      return Math.max(0, agoraDoAcervo - (inicio ?? agoraDoAcervo));
    },

    async carimbarExpurgo() {
      const id = randomUUID();
      const chave = prefixoRelogio + id;
      const bytes = cifrarObjeto(`indices/relogio/${id}`, Buffer.from(id), cifra, origem);
      await gravarConferido(chave, bytes);
      const marcas = await acervo.listarObjetos();
      return { chave, carimbo: marcas.find((marca) => marca.chave === chave)?.gravadoEm };
    },

    async auditar(agora: Date) {
      const dia = Math.floor(agora.getTime() / DIA_MS);
      const anterior = indice.conferidoAte;
      const dias = anterior === null || anterior > dia ? 1 : Math.min(dia - anterior, CICLO);
      const anteriores = new Set(estragados);
      const naFaixa = (chave: string) => {
        const faixa = Number.parseInt(resumo(chave).slice(0, 8), 16) % CICLO;
        return ((dia % CICLO) - faixa + CICLO) % CICLO < dias;
      };
      let ausentes = 0;
      let ilegiveis = 0;
      let antigos = 0;
      let transitorias = 0;
      for (const [id, objeto] of Object.entries(indice.objetos)) {
        const ausente = objeto.partes.some((chave) => !partes.has(chave));
        const naVez = naFaixa(id);
        if (ausente) {
          estragados.add(id);
          if (anteriores.has(id)) antigos += 1;
          else ausentes += 1;
        } else if (naVez || estragados.has(id)) {
          try {
            await repor(id);
            estragados.delete(id);
          } catch (erro) {
            if (erro instanceof ErroDeLeitura && erro.transitoria) {
              transitorias += 1;
              continue;
            }
            if (!ilegivel(erro)) throw erro;
            estragados.add(id);
            if (anteriores.has(id)) antigos += 1;
            else ilegiveis += 1;
          }
        }
      }
      if (ausentes) avisos.push({ codigo: "OBJETO_AUSENTE", contagem: ausentes });
      if (ilegiveis) avisos.push({ codigo: "OBJETO_ILEGIVEL", contagem: ilegiveis });
      if (antigos) avisos.push({ codigo: "OBJETO_DANO_ANTIGO", contagem: antigos });
      let controlesIlegiveis = 0;
      let controlesAntigos = 0;
      for (const chave of presentes) {
        let nome: string;
        if (chave.startsWith(prefixoIndice)) nome = `indices/${chave.slice(prefixoIndice.length)}`;
        else if (chave.startsWith(prefixoTestemunha) || chave.startsWith(prefixoConfirmacaoPonto)) {
          nome = `indices/testemunha/${chave.slice(prefixoTestemunha.length)}`;
        } else if (chave.startsWith(prefixoRegistroExclusoes)) {
          nome = `indices/registro-exclusoes-${chave.slice(prefixoRegistroExclusoes.length)}`;
        } else if (chave.startsWith(prefixoExclusoes)) {
          const numero = chave.slice(prefixoExclusoes.length, prefixoExclusoes.length + 12);
          nome = chave.endsWith("-ok")
            ? `indices/exclusoes-confirmadas-${numero}`
            : `indices/exclusoes-${numero}`;
        } else continue;
        if (!naFaixa(chave) && !controles.has(chave)) continue;
        try {
          await decodificar(nome, chave);
          controles.delete(chave);
        } catch (erro) {
          if (erro instanceof ErroDeLeitura && erro.transitoria) transitorias += 1;
          else if (!controleIlegivel(erro)) throw erro;
          else if (controles.has(chave)) controlesAntigos += 1;
          else {
            controles.add(chave);
            controlesIlegiveis += 1;
          }
        }
      }
      if (controlesIlegiveis)
        avisos.push({ codigo: "CONTROLE_ILEGIVEL", contagem: controlesIlegiveis });
      if (controlesAntigos)
        avisos.push({ codigo: "CONTROLE_DANO_ANTIGO", contagem: controlesAntigos });
      if (transitorias) avisos.push({ codigo: "LEITURA_TRANSITORIA", contagem: transitorias });
      else indice.conferidoAte = dia;
      return (
        indice.conferidoAte !== anterior ||
        controlesIlegiveis > 0 ||
        anteriores.size !== estragados.size ||
        [...anteriores].some((id) => !estragados.has(id))
      );
    },

    ultimoRegistroDeExclusoes,

    async publicarExclusoes(
      eventos: EventoDeExclusao[],
      esquecidas: number,
      forgottenIdentity: string | null = null,
    ) {
      if (
        (esquecidas > 0 && !/^[0-9a-f]{64}$/.test(forgottenIdentity ?? "")) ||
        (esquecidas === 0 && forgottenIdentity !== null)
      ) {
        throw new Error("Formato do acervo sem identidade do marco de exclusões.");
      }
      const rodada =
        Math.max(
          sequencias(prefixoExclusoes)[0] ?? 0,
          sequencias(prefixoRegistroExclusoes)[0] ?? 0,
        ) + 1;
      const numero = ordinal(rodada);
      const corpo: ExclusoesGuardadas = {
        format_version: 2,
        rodada,
        eventos,
        esquecidas,
        forgotten_identity: forgottenIdentity,
      };
      const comprovante: ComprovanteDasExclusoes = {
        format_version: 2,
        rodada,
        esquecidas,
        forgotten_identity: forgottenIdentity,
        quantidade: eventos.length,
        resumo: resumo(JSON.stringify(eventos)),
      };
      const registro = Buffer.from(JSON.stringify(comprovante));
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
        registro,
        cifra,
        origem,
      );
      await gravarConferido(`${prefixoExclusoes}${numero}-ok`, confirmacao);
      await gravarConferido(
        prefixoRegistroExclusoes + numero,
        cifrarObjeto(`indices/registro-exclusoes-${numero}`, registro, cifra, origem),
      );
      return corpo;
    },

    async publicar() {
      const numero = ordinal(++sequencia);
      indice.rodada = sequencia;
      indice.estragados = [...estragados];
      indice.controlesEstragados = [...controles];
      const conteudo = Buffer.from(JSON.stringify(indice));
      resumoDoIndice = resumo(conteudo);
      const bytes = cifrarObjeto(`indices/${numero}`, conteudo, cifra, origem);
      await gravarConferido(prefixoIndice + numero, bytes);
      // A testemunha fica fora do índice que ela comprova, só após a leitura de volta.
      await atestar();
    },
  };
}
