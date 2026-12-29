// Origem: implementação e provas do OP-06 neste repositório (d7444c44).
/** Transporte do ensaio. A cifra, a montagem e a reposição continuam a cargo do PR-05. */
import { closeSync, fsyncSync, openSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type Acervo,
  abrirAcervo,
  type Captura,
  ExclusoesDoAcervoIlegiveis,
  type ExclusoesGuardadas,
  type MapaDeObjetos,
  ParteIlegivel,
  resumo,
} from "./acervo.ts";
import {
  caminhoDoObjeto,
  cifrarObjeto,
  criarArmazem,
  decifrarObjeto,
  gravarCifrado,
  ObjetoIlegivel,
} from "./armazem.ts";
import {
  completarExclusoes,
  type EventoDeExclusao,
  identidadeDoEvento,
  lerExclusoes,
  prepararExclusoes,
  resumoDaIdentidade,
} from "./exclusoes.ts";
import {
  conferirPonto,
  lerPonto,
  nomeDoPonto,
  numeroDoUltimoPonto,
  type Ponto,
  recusaDaCabecaAtrasada,
} from "./ponto.ts";

const CABECA_EXCLUSOES = "cabecas/exclusoes";
const CABECA_PONTOS = "cabecas/pontos";
const mapaDoPonto = (numero: number) => `indices/ponto-${numero}`;

export interface Operacao {
  acervo: Acervo;
  pasta: string;
  origem: string;
  cifra: Buffer;
  numero?: number;
  agora?: () => Date;
  aceitarIndiceAusente?: boolean;
  somenteExclusoes?: boolean;
}

function conferirPrefixo(antes: string[], depois: string[]) {
  const comuns = Math.min(antes.length, depois.length);
  if (antes.slice(0, comuns).some((digest, i) => digest !== depois[i])) {
    throw new Error("A lista de exclusões diverge da que já está no acervo.");
  }
}

type AcervoAberto = Awaited<ReturnType<typeof abrirAcervo>>;
type Diagnostico = AcervoAberto["avisos"];

function resultado(
  numero: number | null,
  faltas: string[],
  avisos: Diagnostico,
  precisaCompleta: boolean,
) {
  return {
    numero,
    faltas,
    completo: numero !== null && faltas.length === 0 && !precisaCompleta,
    precisaCompleta,
    auditoria: avisos,
    avisos: [
      ...avisos.map(({ codigo, contagem }) => `${codigo} (${contagem})`),
      ...(faltas.length
        ? [`Ponto incompleto: arquivos sem bytes íntegros (${faltas.length}).`]
        : []),
    ],
  };
}

async function exclusoesDoAcervo(
  aberto: AcervoAberto,
): Promise<(ExclusoesGuardadas & { degradada: boolean }) | null> {
  const remoto = await aberto.ultimoRegistroDeExclusoes();
  if (remoto || !aberto.indice.exclusoes) return remoto;
  throw new Error("Formato legado do acervo sem identidade do marco de exclusões.");
}

async function publicarLista(
  aberto: AcervoAberto,
  _op: Operacao,
  armazem: ReturnType<typeof criarArmazem>,
  remotoConsultado?: ExclusoesGuardadas & { degradada: boolean },
) {
  const { inicio, identidadeInicio, eventos } = await prepararExclusoes(armazem, true);
  let anterior: (ExclusoesGuardadas & { degradada: boolean }) | null;
  try {
    anterior = remotoConsultado ?? (await exclusoesDoAcervo(aberto));
  } catch (erro) {
    if (!(erro instanceof ExclusoesDoAcervoIlegiveis) || !erro.comprovante) throw erro;
    const { quantidade, resumo: esperado, esquecidas = 0 } = erro.comprovante;
    if (inicio > esquecidas) throw erro;
    const deslocamento = esquecidas - inicio;
    const recuperadas = eventos.slice(deslocamento, deslocamento + quantidade);
    if (recuperadas.length !== quantidade || resumo(JSON.stringify(recuperadas)) !== esperado)
      throw erro;
    aberto.avisos.push({ codigo: "LISTA_DE_EXCLUSOES_REPOSTA", contagem: quantidade });
    anterior = { ...erro.comprovante, eventos: recuperadas, degradada: true };
  }
  const esquecidas = anterior?.esquecidas ?? 0;
  const conhecidas = anterior?.eventos ?? [];
  if (inicio > esquecidas || inicio + eventos.length < esquecidas) {
    throw new Error("A lista do preparo está fora da sequência do acervo.");
  }
  const eventoDoMarco = eventos[esquecidas - inicio - 1];
  const marcoLocal =
    esquecidas === inicio
      ? identidadeInicio
      : eventoDoMarco
        ? resumoDaIdentidade(eventoDoMarco)
        : undefined;
  if (esquecidas > 0 && marcoLocal !== anterior?.forgotten_identity) {
    throw new Error("A identidade do marco de exclusões diverge do acervo.");
  }
  const locais = eventos.slice(esquecidas - inicio);
  if (
    locais.some((evento, i) => {
      const conhecido = conhecidas[i];
      return conhecido && identidadeDoEvento(conhecido) !== identidadeDoEvento(evento);
    })
  )
    throw new Error("A lista de exclusões diverge da que já está no acervo.");
  if (anterior?.rodada && !anterior.degradada && conhecidas.length >= locais.length)
    return anterior;
  if (
    anterior?.degradada &&
    !aberto.avisos.some(({ codigo }) => codigo === "LISTA_DE_EXCLUSOES_REPOSTA")
  ) {
    aberto.avisos.push({ codigo: "LISTA_DE_EXCLUSOES_REPOSTA", contagem: conhecidas.length });
  }
  return aberto.publicarExclusoes(
    [...conhecidas, ...locais.slice(conhecidas.length)],
    esquecidas,
    anterior?.forgotten_identity ?? null,
  );
}

const RECONCILIACAO_PENDENTE = "reconciliacao/pendente";
const RECONCILIACAO_COMPLETA = "reconciliacao/completa";

/** Publica a união antes de descartar qualquer referência local divergente. */
async function reconciliarPreparo(
  op: Operacao,
  inicial?: AcervoAberto,
  consulta?: { remoto?: ExclusoesGuardadas & { degradada: boolean } },
) {
  const armazem = criarArmazem({ pasta: op.pasta, origem: op.origem, chave: op.cifra });
  const travar = <T>(acao: () => T | Promise<T>) =>
    armazem.sobTrava("pontos", () => armazem.sobTrava("exclusoes", acao));
  async function terminarTroca() {
    const snapshot = JSON.parse(armazem.ler(RECONCILIACAO_PENDENTE).toString("utf8")) as {
      esquecidas: number;
      eventos: EventoDeExclusao[];
      forgotten_identity: string | null;
    };
    if (!armazem.listar(RECONCILIACAO_COMPLETA).length) {
      armazem.guardar(RECONCILIACAO_COMPLETA, Buffer.from("completa necessária"));
    }
    for (const nome of ["pontos", "exclusoes", CABECA_PONTOS, CABECA_EXCLUSOES]) {
      await rm(join(op.pasta, nome), { recursive: true, force: true });
    }
    completarExclusoes(armazem, snapshot.eventos, snapshot.esquecidas, snapshot.forgotten_identity);
    await rm(join(op.pasta, RECONCILIACAO_PENDENTE));
    const diretorio = openSync(join(op.pasta, "reconciliacao"), "r");
    try {
      fsyncSync(diretorio);
    } finally {
      closeSync(diretorio);
    }
  }
  for (;;) {
    const recuperou = await travar(async () => {
      if (!armazem.listar(RECONCILIACAO_PENDENTE).length) return false;
      await terminarTroca();
      return true;
    });
    if (recuperou) return true;
    if (!armazem.listar(CABECA_EXCLUSOES).length) return false;
    const aberto = inicial ?? (await abrirAcervo({ ...op, escritor: true }));
    inicial = undefined;
    let remoto: Awaited<ReturnType<typeof exclusoesDoAcervo>>;
    try {
      remoto = await exclusoesDoAcervo(aberto);
    } catch (erro) {
      if (erro instanceof ExclusoesDoAcervoIlegiveis) return false;
      throw erro;
    }
    if (!remoto) return false;
    const local = await travar(() => {
      if (armazem.listar(RECONCILIACAO_PENDENTE).length) return null;
      return lerExclusoes(armazem);
    });
    if (!local) continue;
    const esquecidas = remoto.esquecidas ?? 0;
    const deslocamento = esquecidas - local.inicio;
    const sobrepostas = deslocamento >= 0 ? local.eventos.slice(deslocamento) : [];
    const eventoDoMarco = local.eventos[deslocamento - 1];
    const marcoLocal =
      deslocamento === 0
        ? local.identidadeInicio
        : eventoDoMarco
          ? resumoDaIdentidade(eventoDoMarco)
          : undefined;
    const divergente =
      (esquecidas > 0 && marcoLocal !== remoto.forgotten_identity) ||
      deslocamento < 0 ||
      deslocamento > local.eventos.length ||
      sobrepostas.length < remoto.eventos.length ||
      sobrepostas.some((evento, i) => {
        const guardado = remoto.eventos[i];
        return (
          guardado !== undefined && identidadeDoEvento(evento) !== identidadeDoEvento(guardado)
        );
      });
    if (!divergente) {
      if (consulta) consulta.remoto = remoto;
      return false;
    }
    const conhecidos = new Set(remoto.eventos.map(identidadeDoEvento));
    const eventos = [...remoto.eventos];
    for (const evento of local.eventos) {
      const identidade = identidadeDoEvento(evento);
      if (!conhecidos.has(identidade)) {
        eventos.push(evento);
        conhecidos.add(identidade);
      }
    }
    const confirmado =
      eventos.length === remoto.eventos.length && !remoto.degradada
        ? remoto
        : await aberto.publicarExclusoes(eventos, esquecidas, remoto.forgotten_identity);
    const mudou = await travar(async () => {
      if (
        armazem.listar(RECONCILIACAO_PENDENTE).length ||
        JSON.stringify(lerExclusoes(armazem)) !== JSON.stringify(local)
      )
        return false;
      armazem.guardar(
        RECONCILIACAO_PENDENTE,
        Buffer.from(
          JSON.stringify({
            esquecidas,
            eventos: confirmado.eventos,
            forgotten_identity: confirmado.forgotten_identity,
          }),
        ),
      );
      await terminarTroca();
      return true;
    });
    if (mudou) return true;
  }
}

/** Registra as exclusões antes de auditar ou transportar o ponto. */
export async function publicarCopia(op: Operacao) {
  const { pasta, origem, cifra } = op;
  const armazem = criarArmazem({ pasta, origem, chave: cifra });
  let aberto = await abrirAcervo({ ...op, escritor: true });
  const consulta: { remoto?: ExclusoesGuardadas & { degradada: boolean } } = {};
  if (await reconciliarPreparo(op, aberto, consulta)) {
    aberto = await abrirAcervo({ ...op, escritor: true });
    delete consulta.remoto;
  }
  const { indice, auditar, avisos, estragados, conhecer, levar, publicar } = aberto;
  if (numeroDoUltimoPonto(armazem) === null && (indice.cabeca || !armazem.listar("").length)) {
    await reabrirPreparo(op, aberto);
  }
  const exclusoes = await publicarLista(aberto, op, armazem, consulta.remoto);
  const auditou = await auditar(op.agora?.() ?? new Date());

  function capturar(nome: string): Captura {
    let cifrado: Buffer;
    try {
      cifrado = readFileSync(caminhoDoObjeto(pasta, nome));
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code !== "ENOENT") throw erro;
      throw new ObjetoIlegivel(nome, "ausente");
    }
    return { cifrado, conteudo: decifrarObjeto(nome, cifrado, cifra, origem) };
  }

  function gerar(nome: string, valor: unknown): Captura {
    const conteudo = Buffer.from(JSON.stringify(valor));
    const cache = `transporte/${resumo(`${nome}/${resumo(conteudo)}`)}`;
    const caminho = caminhoDoObjeto(pasta, cache);
    try {
      const cifrado = readFileSync(caminho);
      if (!decifrarObjeto(nome, cifrado, cifra, origem).equals(conteudo)) {
        throw new Error("O preparo do manifesto diverge.");
      }
      return { conteudo, cifrado };
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code !== "ENOENT") throw erro;
    }
    const cifrado = cifrarObjeto(nome, conteudo, cifra, origem);
    gravarCifrado(pasta, cache, cifrado);
    return { conteudo, cifrado };
  }

  let reparou = false;
  for (const id of [...estragados]) {
    const objeto = indice.objetos[id];
    if (!objeto?.nome || !objeto.conteudo) continue;
    try {
      let captura: Captura;
      try {
        captura = capturar(objeto.nome);
      } catch (erro) {
        if (!(erro instanceof ObjetoIlegivel)) throw erro;
        const cifrado = readFileSync(caminhoDoObjeto(pasta, `transporte/${id}`));
        captura = { cifrado, conteudo: decifrarObjeto(objeto.nome, cifrado, cifra, origem) };
      }
      if (resumo(captura.conteudo) === objeto.conteudo) {
        await levar(objeto.nome, captura);
        reparou = true;
      }
    } catch {
      // A auditoria já declarou o dano. A rodada continua com o que tem íntegro.
    }
  }

  const ultimo = numeroDoUltimoPonto(armazem);
  const numero = op.somenteExclusoes ? null : (op.numero ?? ultimo);
  if (numero === null) {
    if ((auditou || reparou) && !aberto.indiceRecuperado) await publicar();
    const corrente = indice.cabeca ? indice.pontos[indice.cabeca.numero] : undefined;
    const incompleto =
      corrente?.estavel === false ||
      (corrente?.dependencias?.some((id) => estragados.has(id)) ?? estragados.size > 0);
    return resultado(null, [], avisos, incompleto || aberto.indiceRecuperado);
  }
  const nome = nomeDoPonto(numero);
  const publicado = indice.pontos[numero];
  if (publicado) {
    const fonte = numero === ultimo ? resumo(capturar(nome).conteudo) : publicado.fonte;
    if (fonte !== publicado.fonte && conhecer(nome, fonte) === null) {
      throw new Error("O ponto diverge do que já está no acervo.");
    }
    if ((auditou || reparou) && !aberto.indiceRecuperado) await publicar();
    else if (!aberto.indiceRecuperado) await aberto.atestar();
    const incompleto =
      publicado.estavel === false ||
      (publicado.dependencias?.some((id) => estragados.has(id)) ?? estragados.size > 0);
    return resultado(numero, publicado.faltas, avisos, incompleto || aberto.indiceRecuperado);
  }
  if (numero !== ultimo || numero <= aberto.maiorPonto) {
    throw new Error("O ponto deve avançar a cabeceira do acervo.");
  }
  const recusa = recusaDaCabecaAtrasada(armazem, numero);
  if (recusa) throw new Error(recusa);

  const cabeca = capturar(CABECA_PONTOS);
  const referencia = JSON.parse(cabeca.conteudo.toString("utf8")) as {
    number: number;
    origin: string;
  };
  if (referencia.number !== numero || referencia.origin !== origem) {
    throw new Error("A cabeceira mudou durante a cópia.");
  }
  const manifesto = capturar(nome);
  const ponto = lerPonto({ ...armazem, ler: () => manifesto.conteudo }, numero);
  if (ponto.segments.length && armazem.listar(RECONCILIACAO_COMPLETA).length) {
    throw new Error("A reconciliação exige uma completa antes de publicar trechos.");
  }
  const ancora = ponto.exclusion_anchor;
  const esquecidasNaLista = exclusoes.esquecidas ?? 0;
  if (
    !ancora ||
    !Number.isSafeInteger(ancora.number) ||
    ancora.number < esquecidasNaLista ||
    ancora.number > esquecidasNaLista + exclusoes.eventos.length
  ) {
    throw new ParteIlegivel("Identidade da exclusão ausente ou fora da lista na captura.");
  }
  const eventoDaAncora = exclusoes.eventos[ancora.number - esquecidasNaLista - 1];
  const identidadeEsperada =
    ancora.number === esquecidasNaLista
      ? exclusoes.forgotten_identity
      : eventoDaAncora
        ? resumoDaIdentidade(eventoDaAncora)
        : undefined;
  if (ancora.identity !== identidadeEsperada) {
    throw new ParteIlegivel("Identidade da exclusão na captura diverge do acervo.");
  }
  const nomes: MapaDeObjetos = {};
  let incompleto = false;
  for (const objeto of new Set([ponto.full, ...ponto.segments])) {
    try {
      nomes[objeto] = await levar(objeto, capturar(objeto));
    } catch (erro) {
      if (!(erro instanceof ObjetoIlegivel)) throw erro;
      const registrado = Object.entries(indice.objetos).find(([, v]) => v.nome === objeto)?.[0];
      if (registrado) nomes[objeto] = registrado;
      incompleto ||= !registrado;
    }
  }
  const faltas: string[] = [];
  const files: Ponto["files"] = [];
  for (const arquivo of ponto.files) {
    const objeto = arquivo.object;
    if (objeto) {
      const conhecido = conhecer(objeto, arquivo.sha256);
      if (conhecido) {
        nomes[objeto] = conhecido;
        files.push(arquivo);
        continue;
      }
      const captura = (() => {
        try {
          return capturar(objeto);
        } catch (erro) {
          if (!(erro instanceof ObjetoIlegivel)) throw erro;
          return null;
        }
      })();
      if (
        captura?.conteudo.length === arquivo.size &&
        resumo(captura.conteudo) === arquivo.sha256
      ) {
        nomes[objeto] = await levar(objeto, captura);
        files.push(arquivo);
        continue;
      }
    }
    files.push({ ...arquivo, object: null });
    faltas.push(arquivo.key);
  }
  // O ponto que chega expõe as faltas no manifesto, além do aviso da rodada.
  const fiel = gerar(nome, {
    ...ponto,
    exclusions: [],
    files,
    ...(faltas.length && { files_missing: faltas }),
  });
  nomes[nome] = await levar(nome, fiel);
  const referenciaDaCabeca = await levar(CABECA_PONTOS, cabeca);
  const mapa = mapaDoPonto(numero);
  const idMapa = await levar(mapa, gerar(mapa, nomes));
  const data = Date.parse(ponto.covered_until);
  const base = nomes[ponto.full];
  const pontoAnterior = Object.values(indice.pontos).find((p) => p.base === base);
  const exclusoesNaBase = pontoAnterior?.exclusoesNaBase ?? ancora.number;
  const identidadeNaBase = pontoAnterior ? pontoAnterior.identidadeNaBase : ancora.identity;
  if (identidadeNaBase === undefined) {
    throw new ParteIlegivel("Formato do ponto sem identidade da exclusão na base.");
  }
  const esquecidas = exclusoes.esquecidas ?? 0;
  if (
    !Number.isSafeInteger(exclusoesNaBase) ||
    exclusoesNaBase < esquecidas ||
    exclusoesNaBase > esquecidas + exclusoes.eventos.length
  ) {
    throw new ParteIlegivel("A base é anterior às exclusões já expurgadas. Faça uma completa.");
  }
  indice.pontos[numero] = {
    mapa: idMapa,
    fonte: resumo(manifesto.conteudo),
    faltas,
    dependencias: [...new Set([idMapa, referenciaDaCabeca, ...Object.values(nomes)])],
    data,
    desde: pontoAnterior?.desde ?? data,
    exclusoes: exclusoes.rodada,
    exclusoesNaBase,
    identidadeNaBase,
    cabeca: referenciaDaCabeca,
    estavel: !incompleto,
    ...(base && { base }),
  };
  indice.ultimoPonto = numero;
  indice.cabeca = { numero, objeto: referenciaDaCabeca };
  await publicar();
  if (!ponto.segments.length && !incompleto) {
    await rm(join(pasta, RECONCILIACAO_COMPLETA), { force: true });
  }
  return resultado(
    numero,
    faltas,
    avisos,
    incompleto || Object.values(nomes).some((id) => estragados.has(id)),
  );
}

/** Abre a oficina pelo acervo, sem depender da pasta que preparou a cópia. */
export async function abrirCopia(op: Operacao) {
  const { pasta, origem, cifra } = op;
  const armazem = criarArmazem({ pasta, origem, chave: cifra });
  const { indice, repor, estragados, avisos } = await abrirAcervo(op);
  const numero = op.numero ?? indice.cabeca?.numero;
  const guardado = numero === undefined ? undefined : indice.pontos[numero];
  if (!guardado || numero === undefined || !indice.cabeca) throw new Error("Ausente no acervo.");
  if (guardado.estavel === false || guardado.dependencias?.some((id) => estragados.has(id))) {
    throw new ParteIlegivel(`O ponto ${numero} está incompleto por dano no acervo.`);
  }

  if (numero < indice.cabeca.numero) avisos.push({ codigo: "PONTO_ANTERIOR", contagem: 1 });
  if (guardado.faltas.length)
    avisos.push({ codigo: "ARQUIVOS_SEM_BYTES", contagem: guardado.faltas.length });

  function gravar(nome: string, bytes: Buffer, substituir = false) {
    const conteudo = decifrarObjeto(nome, bytes, cifra, origem);
    gravarCifrado(pasta, nome, bytes, substituir);
    return conteudo;
  }

  const mapa = decifrarObjeto(mapaDoPonto(numero), await repor(guardado.mapa), cifra, origem);
  const nomes = JSON.parse(mapa.toString("utf8")) as MapaDeObjetos;
  for (const [nome, id] of Object.entries(nomes)) gravar(nome, await repor(id));
  gravar(CABECA_PONTOS, await repor(indice.cabeca.objeto));
  const ponto = lerPonto(armazem, numero);
  conferirPonto(armazem, ponto);
  for (const arquivo of ponto.files) {
    if (!arquivo.object) continue;
    const bytes = armazem.ler(arquivo.object);
    if (bytes.length !== arquivo.size || resumo(bytes) !== arquivo.sha256) {
      throw new Error("Um arquivo da cópia diverge do ponto.");
    }
  }

  async function atualizarExclusoes() {
    if (!guardado) throw new ParteIlegivel("O ponto solicitado não está disponível no acervo.");
    const recente = await abrirAcervo(op);
    const snapshot = await recente.ultimoRegistroDeExclusoes();
    const semConfirmacao = recente.avisos
      .filter(({ codigo }) => codigo === "EXCLUSOES_SEM_CONFIRMACAO")
      .reduce((total, aviso) => total + aviso.contagem, 0);
    if (semConfirmacao && !avisos.some(({ codigo }) => codigo === "EXCLUSOES_SEM_CONFIRMACAO")) {
      avisos.push({ codigo: "EXCLUSOES_SEM_CONFIRMACAO", contagem: semConfirmacao });
    }
    const temCabeca = armazem.listar("cabecas/").includes(CABECA_EXCLUSOES);
    const itensLegados = !temCabeca && armazem.listar("exclusoes/").length > 0;
    if (!snapshot || itensLegados) {
      const remotas = recente.indice.exclusoes ?? indice.exclusoes;
      if (!remotas) throw new Error("Ausente no acervo: cabeceira de exclusões.");
      const locais = temCabeca ? lerExclusoes(armazem) : null;
      const resumos = locais?.resumos ?? [];
      conferirPrefixo(resumos, remotas.resumos);
      if (resumos.length > remotas.resumos.length && !snapshot) {
        throw new Error("A lista de exclusões no acervo está atrasada.");
      }
      if (!locais || resumos.length < remotas.resumos.length) {
        const referencia = remotas.nomes[CABECA_EXCLUSOES];
        if (!referencia) throw new Error("Ausente no acervo: cabeceira de exclusões.");
        const presentes = new Set(armazem.listar("exclusoes/"));
        const fonte = recente.indice.exclusoes ? recente : { repor };
        for (const [nome, id] of Object.entries(remotas.nomes)) {
          if (nome === CABECA_EXCLUSOES || presentes.has(nome)) continue;
          gravar(nome, await fonte.repor(id));
        }
        gravar(CABECA_EXCLUSOES, await fonte.repor(referencia), true);
        lerExclusoes(armazem);
      }
    }
    if (!snapshot) {
      if (guardado?.exclusoes) throw new Error("Ausente no acervo: lista de exclusões.");
      return;
    }
    if (snapshot.rodada < (guardado?.exclusoes ?? 0)) {
      throw new Error("A lista de exclusões no acervo está atrasada.");
    }
    const marco = guardado.exclusoesNaBase;
    const esquecidas = snapshot.esquecidas ?? 0;
    if (marco === undefined || marco < esquecidas || marco > esquecidas + snapshot.eventos.length) {
      throw new ParteIlegivel("Recusado: o ponto é anterior à lista de exclusões guardada.");
    }
    const evento = snapshot.eventos[marco - esquecidas - 1];
    const identidade =
      marco === esquecidas
        ? snapshot.forgotten_identity
        : evento
          ? resumoDaIdentidade(evento)
          : undefined;
    if (guardado.identidadeNaBase === undefined || guardado.identidadeNaBase !== identidade) {
      throw new ParteIlegivel("Identidade da exclusão da base diverge do acervo.");
    }
    completarExclusoes(
      armazem,
      snapshot.eventos,
      snapshot.esquecidas ?? 0,
      snapshot.forgotten_identity,
    );
  }

  await armazem.sobTrava("exclusoes", atualizarExclusoes);
  return {
    ponto,
    avisos: avisos.map(
      ({ codigo, contagem }) => `${codigo} (${contagem}). Aberto pelo índice ${indice.rodada}.`,
    ),
    armazem: {
      ...armazem,
      sobTrava<T>(lista: "pontos" | "exclusoes", acao: () => T | Promise<T>) {
        return armazem.sobTrava(lista, async () => {
          if (lista === "exclusoes") await atualizarExclusoes();
          return acao();
        });
      },
    },
  };
}

/** Recompõe um preparo vazio a partir do acervo, ou só a lista para uma completa nova. */
export async function reabrirPreparo(op: Operacao, aberto?: AcervoAberto) {
  let remoto = aberto ?? (await abrirAcervo({ ...op, escritor: true }));
  if (await reconciliarPreparo(op, remoto)) remoto = await abrirAcervo({ ...op, escritor: true });
  const armazem = criarArmazem({ pasta: op.pasta, origem: op.origem, chave: op.cifra });
  const numeroMinimo = remoto.maiorPonto + 1;
  function estadoDoPreparo() {
    const local = numeroDoUltimoPonto(armazem);
    const expurgado = local !== null && local <= remoto.maiorPonto && !remoto.indice.pontos[local];
    const ponto = local === null ? null : lerPonto(armazem, local);
    const basePublicada =
      ponto &&
      Object.values(remoto.indice.pontos).some(
        (guardado) => guardado.base && remoto.indice.objetos[guardado.base]?.nome === ponto.full,
      );
    // Um trecho não informa quantas exclusões a base desconhecida já tinha visto.
    const baseDesconhecida = Boolean(ponto?.segments.length && !basePublicada);
    return {
      armazem,
      numeroMinimo,
      completa:
        remoto.indiceRecuperado ||
        expurgado ||
        baseDesconhecida ||
        armazem.listar(RECONCILIACAO_COMPLETA).length > 0,
    };
  }
  if (numeroDoUltimoPonto(armazem) !== null) return estadoDoPreparo();
  if (remoto.indice.cabeca) {
    const lista = await exclusoesDoAcervo(remoto);
    const pai = dirname(op.pasta);
    await mkdir(pai, { recursive: true });
    const oficina = await mkdtemp(join(pai, "preparo-op06-"));
    try {
      const reaberto = await abrirCopia({ ...op, pasta: oficina, aceitarIndiceAusente: true });
      await armazem.sobTrava("pontos", () =>
        armazem.sobTrava("exclusoes", () => {
          if (numeroDoUltimoPonto(armazem) !== null) return;
          const presentes = new Set(armazem.listar(""));
          for (const nome of reaberto.armazem.listar("")) {
            if (nome.startsWith("exclusoes/") || nome.startsWith("cabecas/")) continue;
            if (presentes.has(nome)) {
              if (!armazem.ler(nome).equals(reaberto.armazem.ler(nome))) {
                throw new ObjetoIlegivel(nome, "corrompido ou de outra chave");
              }
              continue;
            }
            gravarCifrado(op.pasta, nome, readFileSync(caminhoDoObjeto(oficina, nome)));
          }
          // A trava local continua no mesmo lugar. Uma queda antes da cabeceira permite retomar.
          completarExclusoes(
            armazem,
            lista?.eventos ?? [],
            lista?.esquecidas ?? 0,
            lista?.forgotten_identity ?? null,
          );
          armazem.publicarCabeca("pontos", reaberto.armazem.ler(CABECA_PONTOS));
        }),
      );
      return estadoDoPreparo();
    } catch (erro) {
      if (erro instanceof ExclusoesDoAcervoIlegiveis) throw erro;
      if (!(erro instanceof ParteIlegivel || erro instanceof ObjetoIlegivel)) throw erro;
    } finally {
      await rm(oficina, { recursive: true, force: true });
    }
  }
  const lista = await exclusoesDoAcervo(remoto);
  await armazem.sobTrava("exclusoes", () =>
    completarExclusoes(
      armazem,
      lista?.eventos ?? [],
      lista?.esquecidas ?? 0,
      lista?.forgotten_identity ?? null,
    ),
  );
  return { armazem, numeroMinimo, completa: true };
}
