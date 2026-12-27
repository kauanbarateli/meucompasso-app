/**
 * Conduz o app de ensaio pela entrada padrão dele, para os ensaios com janela.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect } from "vitest";

const identidade = new URL("../identidade.json", import.meta.url);
export const { arquivo } = JSON.parse(readFileSync(identidade, "utf8")) as { arquivo: string };

export interface Estado {
  titulo: string;
  menus: string[][];
  url: string;
  abertosFora: string[];
  sistema: string;
}

export interface App {
  processo: number;
  /** Resolve quando o processo acaba, com o sinal que o encerrou. */
  fim: Promise<NodeJS.Signals | null>;
  /** Tudo o que o app escreveu na saída e na saída de erro. */
  escrito(): string;
  janela: number;
  ordem<T = Record<string, unknown>>(ordem: Record<string, string>): Promise<T>;
  estado(): Promise<Estado>;
  js<T>(corpo: string): Promise<T>;
  ate(condicao: string): Promise<void>;
  texto(): Promise<string>;
  menu(item: string): Promise<void>;
  fechar(): Promise<void>;
}

const SEM_REDE = "(version 1)(allow default)(deny network*)";

export const abertos = new Set<ChildProcess>();
export const pausa = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));
export const binario = (pasta: string) => join(pasta, `${arquivo}.app/Contents/MacOS/${arquivo}`);

export async function abrir(pasta: string, { semRede = false } = {}): Promise<App> {
  const processo = semRede
    ? spawn("/usr/bin/sandbox-exec", ["-p", SEM_REDE, binario(pasta)])
    : spawn(binario(pasta));
  abertos.add(processo);
  const fim = new Promise<NodeJS.Signals | null>((pronto) =>
    processo.on("exit", (_codigo, sinal) => {
      // Quem já saiu não volta a sair: a limpeza esperaria por um fim que já passou.
      abertos.delete(processo);
      pronto(sinal);
    }),
  );
  let escrito = "";
  for (const saida of [processo.stdout, processo.stderr]) {
    saida.on("data", (parte) => {
      escrito += parte;
    });
  }
  const respostas: Record<string, unknown>[] = [];
  const espera: ((resposta: Record<string, unknown>) => void)[] = [];
  createInterface({ input: processo.stdout }).on("line", (linha) => {
    if (!linha.startsWith("ensaio: ")) return;
    const resposta = JSON.parse(linha.slice("ensaio: ".length));
    const proximo = espera.shift();
    if (proximo) proximo(resposta);
    else respostas.push(resposta);
  });
  const ler = (pedido = "abrir") =>
    new Promise<Record<string, unknown>>((pronto, falhou) => {
      const pronta = respostas.shift();
      if (pronta) return pronto(pronta);
      const prazo = setTimeout(
        () => falhou(new Error(`O app não respondeu em 20 s a: ${pedido}`)),
        20_000,
      );
      espera.push((resposta) => {
        clearTimeout(prazo);
        pronto(resposta);
      });
    });
  const { janela } = (await ler()) as { janela: number };

  const app: App = {
    janela,
    processo: processo.pid as number,
    fim,
    escrito: () => escrito,
    async ordem<T>(ordem: Record<string, string>) {
      const pedido = JSON.stringify(ordem);
      processo.stdin.write(`${pedido}\n`);
      return (await ler(pedido)) as T;
    },
    estado: () => app.ordem<Estado>({ acao: "estado" }),
    async js<T>(corpo: string) {
      const { valor, erro } = await app.ordem({ acao: "js", corpo });
      if (erro) throw new Error(String(erro));
      return valor as T;
    },
    async ate(condicao) {
      for (let vez = 0; vez < 100; vez++) {
        // Erro da página, como no meio de uma navegação, é "ainda não". App mudo é falha.
        const { valor } = await app.ordem({ acao: "js", corpo: `return Boolean(${condicao});` });
        if (valor) return;
        await pausa(100);
      }
      throw new Error(`Não chegou: ${condicao}\n${await app.texto()}`);
    },
    texto: () => app.js<string>("return document.body.innerText;"),
    async menu(item) {
      expect(await app.ordem({ acao: "menu", item }), item).toEqual({ feito: true });
    },
    async fechar() {
      processo.stdin.end();
      await fim;
    },
  };
  return app;
}

/** Só a janela do app, pelo número dela. */
export function capturar(app: App, destino: string) {
  execFileSync("/usr/sbin/screencapture", ["-x", "-o", `-l${app.janela}`, destino]);
}

/** O pedido de encerrar que o desligamento do Mac e o Dock mandam, sem ser o sinal do processo. */
export function pedirAoSistemaParaEncerrar(app: App) {
  const roteiro = `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${app.processo}).terminate`;
  execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", roteiro]);
}

/** Falha se o app não sair no limite. */
export async function saiuEm(app: App, limiteMs: number) {
  let relogio: NodeJS.Timeout | undefined;
  const estourou = new Promise<never>((_, falhou) => {
    relogio = setTimeout(() => falhou(new Error(`O app não saiu em ${limiteMs} ms.`)), limiteMs);
  });
  await Promise.race([app.fim, estourou]).finally(() => clearTimeout(relogio));
}

export const comTexto = (texto: string) =>
  `document.body.innerText.includes(${JSON.stringify(texto)})`;
export const clicar = (texto: string) =>
  `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(texto)}).click();`;
