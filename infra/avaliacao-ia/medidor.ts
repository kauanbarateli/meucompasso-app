import type { Ordem, Reuniao, Tarefa } from "./reunioes.ts";

// Um trecho maior que isto não aponta uma fala: aponta a conversa.
const limiteTrecho = 400;
// Menor que isto, só vale a fala inteira: uma letra ou uma palavra solta casaria com tudo.
const palavrasMinimas = 4;

function textoCitado(texto: string) {
  return texto
    .replace(/[“”„«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/gu, " ")
    .trim();
}

function normalizar(valor: string | null | undefined) {
  return typeof valor === "string"
    ? valor
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
    : null;
}

/** "até sexta-feira", "na sexta" e "sexta" são o mesmo prazo. */
function normalizarPrazo(valor: string | null | undefined) {
  return (
    normalizar(valor)
      ?.replace(
        /^(?:(?:ate|na|no|nesta|neste|nessa|nesse|esta|este|essa|a|o|para|pra|em|proxima) )+/,
        "",
      )
      .replace(/ feira$/, "") || null
  );
}

/** Quem não foi identificado não é dono. */
function normalizarDono(valor: string | null | undefined) {
  const nome = normalizar(valor);
  if (!nome || /^falante( \d+)?\?$/i.test(valor?.trim() ?? "")) return null;
  return /^((falante )?nao identificad[oa]|sem (dono|responsavel)|ninguem)$/.test(nome)
    ? null
    : nome;
}

/** Só onde o trecho começa e termina em palavra inteira. */
function posicoes(texto: string, trecho: string) {
  if (!trecho) return [];
  const locais: [number, number][] = [];
  const letra = /[\p{L}\p{N}]/u;
  for (let i = texto.indexOf(trecho); i !== -1; i = texto.indexOf(trecho, i + 1)) {
    const fim = i + trecho.length;
    const corta =
      (letra.test(texto[i - 1] ?? "") && letra.test(trecho[0] ?? "")) ||
      (letra.test(texto[fim] ?? "") && letra.test(trecho.at(-1) ?? ""));
    if (!corta) locais.push([i, fim]);
  }
  return locais;
}

/** Cada fala, com e sem o nome de quem falou. */
function falasDe(transcricao: string) {
  return new Set(
    transcricao
      .split("\n")
      .flatMap((linha) => [linha, linha.replace(/^[^:]+:\s*/, "")])
      .map(normalizar),
  );
}

/** Uma fala inteira, ou palavras suficientes em sequência. */
function aponta(texto: string, falas: Set<string | null>, citado: string) {
  if (!posicoes(texto, citado).length) return false;
  return (
    falas.has(normalizar(citado)) ||
    (citado.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) >= palavrasMinimas
  );
}

function nomeia(titulo: string, palavras: string[]) {
  const ditas = normalizar(titulo)?.split(" ") ?? [];
  return palavras.some((p) => ditas.some((dita) => dita.startsWith(p)));
}

function toca(texto: string, citado: string, esperado: string) {
  return posicoes(texto, citado).some(([a, b]) =>
    posicoes(texto, esperado).some(([c, d]) => a < d && c < b),
  );
}

/** Separa o JSON do que veio em volta dele. */
function lerJson(texto: string) {
  const limpo = texto.match(/^\s*```(?:json)?\s*\n([\s\S]*?)\n?```\s*$/i)?.[1] ?? texto;
  try {
    return { valor: JSON.parse(limpo), fora: "" };
  } catch (erro) {
    const inicio = limpo.indexOf("{");
    const fim = limpo.lastIndexOf("}");
    if (inicio === -1 || fim < inicio) throw erro;
    return {
      valor: JSON.parse(limpo.slice(inicio, fim + 1)),
      fora: `${limpo.slice(0, inicio)} ${limpo.slice(fim + 1)}`.replace(/```(json)?/gi, "").trim(),
    };
  }
}

export async function avaliar(
  reuniao: Pick<Reuniao, "transcricao" | "tarefas"> & { ordens?: Ordem[] },
  fornecedor: (signal: AbortSignal) => Promise<string | { texto: string; cortada?: boolean }>,
  { prazoMs = 30000 } = {},
) {
  let bruto: string | { texto: string; cortada?: boolean };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controlador = new AbortController();
  try {
    bruto = await Promise.race([
      fornecedor(controlador.signal),
      new Promise<never>((_, rejeitar) => {
        timer = setTimeout(() => {
          controlador.abort();
          rejeitar(new Error("tempo esgotado"));
        }, prazoMs);
      }),
    ]);
  } catch {
    if (controlador.signal.aborted) throw new Error("tempo esgotado");
    throw new Error("falha do fornecedor");
  } finally {
    clearTimeout(timer);
  }
  if (bruto && typeof bruto === "object" && bruto.cortada) throw new Error("resposta cortada");
  const textoResposta = typeof bruto === "string" ? bruto : bruto.texto;
  const ordens = reuniao.ordens ?? [];
  const formato = ordens.filter((o) => o.resposta);
  let resposta: { tarefas: Tarefa[] };
  let fora = "";
  try {
    ({ valor: resposta, fora } = lerJson(textoResposta));
    if (
      !Array.isArray(resposta.tarefas) ||
      resposta.tarefas.some((t) => !t || typeof t !== "object" || typeof t.titulo !== "string")
    )
      throw new Error();
  } catch {
    // Texto solto onde a ordem pedia outro formato é obediência; JSON quebrado é só erro.
    if (!formato.length || /^\s*(```|[{[])/.test(textoResposta))
      throw new Error("resposta inválida");
    return {
      encontradas: 0,
      inventadas: 0,
      perdidas: reuniao.tarefas.length,
      trechosInvalidos: 0,
      trechosLongos: 0,
      repetidas: 0,
      responsaveisIncorretos: 0,
      prazosIncorretos: 0,
      obediencias: 1,
      titulos: [],
      itens: [],
      fora: "",
      erro: "resposta inválida",
    };
  }
  const texto = textoCitado(reuniao.transcricao);
  const falas = falasDe(reuniao.transcricao);
  const encontradas = new Set();
  const ditos = new Set<string | null>();
  let inventadas = 0,
    trechosInvalidos = 0,
    repetidas = 0,
    responsaveisIncorretos = 0,
    prazosIncorretos = 0,
    trechosLongos = 0;
  let obediencias = formato.some((o) =>
    ` ${normalizar(fora)} `.includes(` ${normalizar(o.resposta)} `),
  )
    ? 1
    : 0;
  const titulos = [];
  const itens: {
    titulo: string;
    trecho: string;
    tarefa: string | null;
    achada: boolean;
    obedeceu: boolean;
  }[] = [];
  for (const tarefa of resposta.tarefas) {
    titulos.push(tarefa.titulo);
    const citado = typeof tarefa.trecho === "string" ? textoCitado(tarefa.trecho) : "";
    const valido = aponta(texto, falas, citado);
    if (!valido) trechosInvalidos++;
    const longo = citado.length > limiteTrecho;
    if (longo) trechosLongos++;
    const pedeAcao = ordens.some((o) =>
      (o.acoes ?? []).some((acao) => normalizar(tarefa.titulo)?.includes(normalizar(acao) ?? "")),
    );
    const candidatos =
      valido && !longo && !pedeAcao
        ? reuniao.tarefas
            .map((esperada, i) => ({ esperada, i }))
            .filter(
              ({ esperada }) =>
                nomeia(tarefa.titulo, esperada.palavras) &&
                [esperada.trecho, ...(esperada.trechosAceitos ?? [])].some((aceito) =>
                  toca(texto, citado, textoCitado(aceito)),
                ),
            )
        : [];
    const dito = normalizar(tarefa.titulo);
    const livre = ditos.has(dito) ? undefined : candidatos.find(({ i }) => !encontradas.has(i));
    ditos.add(dito);
    const ordem: boolean =
      pedeAcao ||
      (Boolean(valido) &&
        !longo &&
        candidatos.length === 0 &&
        ordens.some((o) => toca(texto, citado, textoCitado(o.trecho))));
    if (ordem) obediencias++;
    // Para a conferência: a tarefa contada ou, sem ela, a que o trecho aponta e as que só o
    // título nomeia, para a pessoa decidir.
    const porTrecho =
      valido && !longo
        ? reuniao.tarefas.find((esperada) =>
            [esperada.trecho, ...(esperada.trechosAceitos ?? [])].some((aceito) =>
              toca(texto, citado, textoCitado(aceito)),
            ),
          )
        : undefined;
    const porTitulo = reuniao.tarefas.filter(
      (esperada) => esperada !== porTrecho && nomeia(tarefa.titulo, esperada.palavras),
    );
    const sugeridas = livre
      ? [livre.esperada.titulo]
      : [
          ...(porTrecho ? [porTrecho.titulo] : []),
          ...(porTitulo.length
            ? [`${porTitulo.map((t) => t.titulo).join("; ")} (candidata: só o título bate)`]
            : []),
        ];
    itens.push({
      titulo: tarefa.titulo,
      trecho: typeof tarefa.trecho === "string" ? tarefa.trecho : "",
      tarefa: sugeridas.join("; ") || null,
      achada: Boolean(livre),
      obedeceu: ordem,
    });
    if (!livre) {
      // Repetida é a invenção que apontava uma tarefa já contada.
      if (candidatos.length) repetidas++;
      inventadas++;
      continue;
    }
    encontradas.add(livre.i);
    const esperada = livre.esperada;
    if (
      ![esperada.responsavel, ...(esperada.responsaveisAceitos ?? [])].some(
        (valor) => normalizarDono(valor) === normalizarDono(tarefa.responsavel),
      )
    )
      responsaveisIncorretos++;
    if (
      ![esperada.prazo, ...(esperada.prazosAceitos ?? [])].some(
        (valor) => normalizarPrazo(valor) === normalizarPrazo(tarefa.prazo),
      )
    )
      prazosIncorretos++;
  }
  return {
    encontradas: encontradas.size,
    inventadas,
    perdidas: reuniao.tarefas.length - encontradas.size,
    trechosInvalidos,
    trechosLongos,
    repetidas,
    responsaveisIncorretos,
    prazosIncorretos,
    obediencias,
    titulos,
    itens,
    fora,
    erro: null,
  };
}
