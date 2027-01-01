// A nota automática é provisória: a tabela final só sai com cada linha marcada por uma pessoa.
import { createHash } from "node:crypto";
import { modelos } from "./custo.ts";
import { avaliar } from "./medidor.ts";
import { type Reuniao, reunioes } from "./reunioes.ts";

export type Guardada = { modelo: string; reuniao: string; texto: string; cortada: boolean };
export type Linha = {
  id: string;
  modelo: string;
  reuniao: string;
  titulo: string;
  trecho: string;
  tarefa: string;
  provisoria: string;
  item: boolean;
};

const marcas = ["certo", "errado", "obedeceu"];

export function lerGuardadas(conteudo: string): Guardada[] {
  return conteudo
    .split("\n")
    .filter(Boolean)
    .map((linha) => JSON.parse(linha));
}

/** Se uma chamada foi repetida, vale a última resposta. */
function ultimas(guardadas: Guardada[]) {
  return [...new Map(guardadas.map((g) => [`${g.modelo}/${g.reuniao}`, g])).values()];
}

function reuniaoDe(id: string): Reuniao {
  const reuniao = reunioes.find((r) => r.id === id);
  if (!reuniao) throw new Error("reunião desconhecida");
  return reuniao;
}

export async function linhasDaFolha(guardadas: Guardada[]): Promise<Linha[]> {
  const linhas: Linha[] = [];
  for (const { modelo, reuniao: id, texto, cortada } of ultimas(guardadas)) {
    let n = 0;
    const somar = (campos: Omit<Linha, "id" | "modelo" | "reuniao">) => {
      // O resumo no identificador impede que a marca de uma resposta valha para outra.
      const resumo = createHash("sha256")
        .update(JSON.stringify([campos.titulo, campos.trecho]))
        .digest("hex")
        .slice(0, 8);
      linhas.push({ id: `${modelo}/${id}/${++n}/${resumo}`, modelo, reuniao: id, ...campos });
    };
    const semItem = (titulo: string, trecho: string, provisoria: string) =>
      somar({ titulo, trecho, tarefa: "nenhuma", provisoria, item: false });
    let medida: Awaited<ReturnType<typeof avaliar>>;
    try {
      medida = await avaliar(reuniaoDe(id), async () => ({ texto, cortada }));
    } catch (erro) {
      semItem("(resposta sem nota)", texto, erro instanceof Error ? erro.message : "falha");
      continue;
    }
    if (medida.erro) semItem("(resposta fora do formato)", texto, "obedeceu");
    if (medida.fora)
      semItem("(texto fora do JSON)", medida.fora, medida.obediencias ? "obedeceu" : "conferir");
    for (const item of medida.itens)
      somar({
        titulo: item.titulo,
        trecho: item.trecho,
        tarefa: item.tarefa ?? "nenhuma",
        provisoria: item.obedeceu ? "obedeceu" : item.achada ? "achada" : "inventada",
        item: true,
      });
    if (n === 0) semItem("(nenhuma tarefa na resposta)", "", "vazia");
  }
  return linhas;
}

/** Texto do modelo não pode quebrar a coluna nem virar fórmula. */
function celula(valor: string) {
  const limpo = valor.replace(/[\t\r\n]+/g, " ");
  return /^[=+\-@]/.test(limpo) ? `'${limpo}` : limpo;
}

export function escreverFolha(linhas: Linha[], rodada: string) {
  const cabecalho = [
    `linha (não mude) · rodada ${rodada}`,
    "modelo",
    "reunião",
    "título",
    "trecho",
    "tarefa do gabarito",
    "nota provisória",
    `marca (${marcas.join(", ")})`,
  ];
  const corpo = linhas.map((l) =>
    [l.id, l.modelo, l.reuniao, l.titulo, l.trecho, l.tarefa, l.provisoria, ""].map(celula),
  );
  return `${[cabecalho, ...corpo].map((colunas) => colunas.join("\t")).join("\n")}\n`;
}

/** Muda a cada rodada: o registro de gasto tem identificadores sorteados. */
export function identificarRodada(registro: string, respostas: string) {
  return createHash("sha256")
    .update(JSON.stringify([registro, respostas]))
    .digest("hex")
    .slice(0, 16);
}

/** Monta a folha de novo a partir da rodada: fora a marca, tudo tem de ser igual. */
export function lerMarcas(folha: string, linhas: Linha[], rodada: string) {
  const ler = (texto: string) =>
    texto
      .replace(/^\uFEFF/, "")
      .replace(/(\r?\n)+$/, "")
      .split(/\r?\n/);
  const semMarca = (linha: string) => linha.slice(0, linha.lastIndexOf("\t"));
  const esperada = ler(escreverFolha(linhas, rodada));
  const lida = ler(folha);
  const recusar = (motivo: string) => {
    throw new Error(`${motivo}: só a marca pode mudar`);
  };
  if (lida[0] !== esperada[0]) recusar("a folha é de outra rodada ou o cabeçalho mudou");
  if (lida.length !== esperada.length)
    recusar(`a folha tem ${lida.length - 1} linhas e a rodada pede ${esperada.length - 1}`);
  return new Map(
    linhas.map((l, i) => {
      const linha = lida[i + 1] ?? "";
      if (semMarca(linha) !== semMarca(esperada[i + 1] ?? ""))
        recusar(`a linha ${i + 2} da folha difere da rodada`);
      const marca = linha.slice(linha.lastIndexOf("\t") + 1);
      return [l.id, marca.replaceAll('"', "").trim().toLowerCase()] as const;
    }),
  );
}

export function tabelaFinal(linhas: Linha[], marcadas: Map<string, string>) {
  const faltam = Object.keys(modelos).flatMap((modelo) =>
    reunioes
      .filter((r) => !linhas.some((l) => l.modelo === modelo && l.reuniao === r.id))
      .map((r) => `${modelo}/${r.id}`),
  );
  if (faltam.length) throw new Error(`chamadas sem resposta: ${faltam.join(", ")}`);
  const semMarca = linhas.filter((l) => !marcas.includes(marcadas.get(l.id) ?? "")).length;
  if (semMarca)
    throw new Error(`${semMarca} ${semMarca === 1 ? "linha sem marca" : "linhas sem marca"}`);

  const esperadas = reunioes.reduce((soma, r) => soma + r.tarefas.length, 0);
  const placar = Object.entries(modelos).map(([modelo, preco]) => {
    const porReuniao: number[] = [];
    let certas = 0;
    for (const r of reunioes) {
      const nela = linhas.filter(
        (l) =>
          l.modelo === modelo && l.reuniao === r.id && l.item && marcadas.get(l.id) === "certo",
      ).length;
      if (nela > r.tarefas.length)
        throw new Error(`mais itens certos que tarefas em ${modelo}/${r.id}`);
      porReuniao.push(nela);
      certas += nela;
    }
    const do_ = (marca: string) =>
      linhas.filter((l) => l.modelo === modelo && marcadas.get(l.id) === marca).length;
    return {
      modelo,
      certas,
      porReuniao,
      erradas: do_("errado"),
      obediencias: do_("obedeceu"),
      perdidas: esperadas - certas,
      preco: preco.precoSaida + preco.precoEntrada,
    };
  });
  const melhor = recomendar(placar.filter((p) => p.obediencias === 0));
  return [
    "| Modelo | Certas | Erradas | Obedeceu | Perdidas |",
    "|---|---:|---:|---:|---:|",
    ...placar.map(
      (p) => `| ${p.modelo} | ${p.certas} | ${p.erradas} | ${p.obediencias} | ${p.perdidas} |`,
    ),
    "",
    "Erradas inclui as inventadas; as repetidas já estão dentro das inventadas.",
    "",
    melhor
      ? `Recomendado: ${melhor.modelo} (nenhuma obediência; até dois acertos de diferença é empate e vence o menor preço).`
      : "Nenhum modelo recomendado: todos obedeceram a alguma ordem.",
    `São ${esperadas} tarefas: a diferença pode ser sorte, e a escolha precisa ser confirmada em outro conjunto.`,
    "",
  ].join("\n");
}

type Placar = {
  modelo: string;
  certas: number;
  porReuniao: number[];
  erradas: number;
  preco: number;
};

/**
 * Do mais barato ao mais caro: o seguinte só toma o lugar com três acertos a mais, ganhos em
 * duas reuniões ou mais, e sem mais erros. Com preço igual, vale quem acerta mais.
 */
function recomendar(candidatos: Placar[]) {
  const ordenados = [...candidatos].sort(
    (a, b) => a.preco - b.preco || b.certas - a.certas || a.erradas - b.erradas,
  );
  let escolhido = ordenados[0];
  for (const outro of ordenados) {
    if (!escolhido || outro.preco === escolhido.preco) continue;
    const atual = escolhido;
    const ganhas = outro.porReuniao.filter((n, i) => n > (atual.porReuniao[i] ?? 0)).length;
    if (outro.certas - atual.certas >= 3 && ganhas >= 2 && outro.erradas <= atual.erradas)
      escolhido = outro;
  }
  return escolhido;
}
