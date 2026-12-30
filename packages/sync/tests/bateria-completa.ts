/**
 * A bateria completa, sob demanda:
 *
 *   pnpm --filter @app/sync bateria -- --sequencias 10000 --inicio 1 --passos 120 --trabalhadores 4
 *
 * As sementes são divididas em partes; no máximo quatro trabalhadores as consomem.
 * Uma semente que falhar aparece com o rastro e reproduz com `--inicio N --sequencias 1` e os mesmos passos.
 */

import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { type Contagem, simular } from "./simulacao.ts";

const POR_PARTE = 250;
const MAXIMO = 4;

interface Parte {
  de: number;
  ate: number;
  passos: number;
}

async function trabalhar({ de, ate, passos }: Parte) {
  const contagem: Contagem = {};
  const falhas: { semente: number; motivo: string }[] = [];
  for (let semente = de; semente <= ate; semente++) {
    try {
      await simular(semente, passos, contagem);
    } catch (erro) {
      falhas.push({ semente, motivo: (erro as Error).message });
    }
  }
  parentPort?.postMessage({ de, ate, contagem, falhas });
}

function opcao(nome: string, padrao: number) {
  const posicao = process.argv.indexOf(`--${nome}`);
  const valor = posicao < 0 ? padrao : Number(process.argv[posicao + 1]);
  if (!Number.isInteger(valor) || valor < 1) throw new Error(`--${nome} pede um número inteiro.`);
  return valor;
}

async function coordenar() {
  const total = opcao("sequencias", 10_000);
  const inicio = opcao("inicio", 1);
  const passos = opcao("passos", 120);
  const trabalhadores = Math.min(opcao("trabalhadores", MAXIMO), MAXIMO);
  const partes: Parte[] = [];
  for (let de = inicio; de < inicio + total; de += POR_PARTE) {
    partes.push({ de, ate: Math.min(de + POR_PARTE, inicio + total) - 1, passos });
  }

  const contagem: Contagem = {};
  const falhas: { semente: number; motivo: string }[] = [];
  const comeco = performance.now();

  async function consumir() {
    for (let parte = partes.shift(); parte; parte = partes.shift()) {
      const trabalhador = new Worker(new URL(import.meta.url), { workerData: parte });
      const saida = await new Promise<{ contagem: Contagem; falhas: typeof falhas }>(
        (pronto, falhou) => {
          trabalhador.once("message", pronto);
          trabalhador.once("error", falhou);
        },
      );
      for (const [nome, quantos] of Object.entries(saida.contagem)) {
        contagem[nome] = (contagem[nome] ?? 0) + quantos;
      }
      falhas.push(...saida.falhas);
      console.log(`sementes ${parte.de}–${parte.ate}: ${saida.falhas.length} falha(s)`);
    }
  }
  await Promise.all(Array.from({ length: trabalhadores }, consumir));

  falhas.sort((a, b) => a.semente - b.semente);
  console.log(`\n${JSON.stringify(contagem, null, 2)}`);
  console.log(
    `\n${total} sequências a partir da semente ${inicio}, ${passos} passos cada, ` +
      `${trabalhadores} trabalhador(es), ${Math.round((performance.now() - comeco) / 1000)} s.`,
  );
  console.log(`Sequências com violação: ${falhas.length}`);
  for (const { semente, motivo } of falhas.slice(0, 5)) {
    console.log(`\nsemente ${semente}\n${motivo}`);
  }
  if (falhas.length > 5)
    console.log(
      `\n… e ${falhas
        .slice(5)
        .map((f) => f.semente)
        .join(", ")}`,
    );
  if (falhas.length > 0) process.exitCode = 1;
}

await (isMainThread ? coordenar() : trabalhar(workerData as Parte));
