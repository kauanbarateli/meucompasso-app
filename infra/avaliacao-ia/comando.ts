import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  escreverFolha,
  identificarRodada,
  lerGuardadas,
  lerMarcas,
  linhasDaFolha,
  tabelaFinal,
} from "./conferencia.ts";
import { modelos } from "./custo.ts";
import { situacao } from "./execucao.ts";
import { reunioes } from "./reunioes.ts";
import { estimarPedido } from "./rodada.ts";

async function ler(registro: string) {
  const respostas = readFileSync(`${registro}.respostas.jsonl`, "utf8");
  const gasto = existsSync(registro) ? readFileSync(registro, "utf8") : "";
  return {
    linhas: await linhasDaFolha(lerGuardadas(respostas)),
    rodada: identificarRodada(gasto, respostas),
  };
}

/** Não grava por cima: a folha pode já ter as marcas de uma pessoa. */
async function gerarFolha(registro: string) {
  const folha = `${registro}.conferencia.tsv`;
  if (existsSync(folha)) throw new Error("a folha já existe");
  const { linhas, rodada } = await ler(registro);
  writeFileSync(folha, escreverFolha(linhas, rodada), { flag: "wx", mode: 0o600 });
  console.log(`Nota provisória. Marque cada linha da folha: ${folha}`);
}

async function fechar(registro: string) {
  const folha = readFileSync(`${registro}.conferencia.tsv`, "utf8");
  const { linhas, rodada } = await ler(registro);
  const tabela = tabelaFinal(linhas, lerMarcas(folha, linhas, rodada));
  writeFileSync(`${registro}.tabela.md`, tabela, { mode: 0o600 });
  console.log(tabela);
}

try {
  const casos = Object.keys(modelos).flatMap((modelo) =>
    reunioes.map((reuniao) => ({ modelo, reuniao })),
  );
  const soma = casos.reduce(
    (total, caso) => total + estimarPedido(caso.modelo, caso.reuniao).reserva,
    0,
  );
  const [opcao, registro] = process.argv.slice(2);
  if ((opcao === "--folha" || opcao === "--final") && registro) {
    try {
      await (opcao === "--folha" ? gerarFolha(registro) : fechar(registro));
    } catch (erro) {
      console.error(erro instanceof Error ? erro.message : "falha na conferência");
      process.exitCode = 1;
    }
  } else if (opcao === "--planejar") {
    console.log(
      JSON.stringify({ chamadas: casos.length, reservaMicros: soma, tetoSugeridoMicros: soma * 2 }),
    );
  } else {
    const [tetoTexto, caminho, extra] = process.argv.slice(2);
    const teto = Number(tetoTexto);
    const fila = process.env.FILA;
    if (
      !fila ||
      !caminho ||
      !Number.isSafeInteger(teto) ||
      teto <= 0 ||
      !process.env.OPENAI_API_KEY ||
      !process.env.ANTHROPIC_API_KEY
    )
      throw new Error("configuração inválida");
    const chamada = fileURLToPath(new URL("./chamada.ts", import.meta.url));
    const repetir = extra === "--repetir";
    const incertas: string[] = [];
    for (const caso of casos) {
      const antes = situacao(caminho, caso.modelo, caso.reuniao.id);
      if (antes === "respondida") continue;
      if (antes === "incerta" && !repetir) {
        incertas.push(`${caso.modelo}/${caso.reuniao.id}`);
        continue;
      }
      const resultado = spawnSync(
        fila,
        [
          "--ensaio",
          `COR-PR-10 ${caso.modelo} ${caso.reuniao.id}`,
          "--",
          process.execPath,
          chamada,
          caso.modelo,
          caso.reuniao.id,
          String(teto),
          caminho,
          ...(antes === "incerta" ? ["--repetir"] : []),
        ],
        { stdio: "inherit" },
      );
      if (resultado.status !== 0) throw new Error("rodada interrompida");
    }
    if (incertas.length)
      console.log(`Chamada incerta, não repetida (use --repetir): ${incertas.join(", ")}`);
    // A folha não se refaz: só nasce quando todas as chamadas têm resposta.
    const completa = casos.every((c) => situacao(caminho, c.modelo, c.reuniao.id) === "respondida");
    if (completa && !existsSync(`${caminho}.conferencia.tsv`)) await gerarFolha(caminho);
  }
} catch (erro) {
  console.error(
    erro instanceof Error && erro.message === "rodada interrompida"
      ? erro.message
      : "configuração inválida",
  );
  process.exitCode = 1;
}
