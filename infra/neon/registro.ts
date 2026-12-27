/**
 * O registro de recuperação: o que foi pedido ao Neon e ainda não se viu sumir, preso ao
 * projeto. Fica fora do Git e não leva senha nem endereço. É gravado antes de cada pedido de
 * criação, para a execução que morrer deixar o nome por onde achar a branch.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PREFIXO, Recusa } from "./cli.ts";

export const REGISTRO_PADRAO = fileURLToPath(
  new URL("../../node_modules/.cache/pr-03/estado.json", import.meta.url),
);

export interface Pendente {
  projeto: string;
  /** Único de cada criação: é por ele que outra execução acha a branch. */
  nome: string;
  /** A branch padrão de onde ela nasceu. */
  origem: string;
  em: string;
  expiraEm: string;
  /** O processo que pediu: enquanto ele viver, ninguém mais mexe. */
  processo: number;
  /** Os nomes pedidos ao Neon: o da temporária e o de cada cópia. */
  pedidos: string[];
  /** As branches já vistas: a temporária e as cópias da volta no tempo. */
  ramos: { id: string; nome: string }[];
}

export interface Registro {
  criacoes(projeto: string): number;
  pendentes(): Pendente[];
  /** Conta a criação e anota o pedido, na mesma gravação. */
  anotar(pendente: Omit<Pendente, "ramos" | "pedidos">): void;
  /** Mais um nome pedido na mesma criação, antes de o pedido sair. */
  anotarPedido(nome: string, pedido: string): void;
  anotarRamo(nome: string, ramo: { id: string; nome: string }): void;
  fechar(nome: string): void;
}

interface Estado {
  formato: 1;
  criacoes: Record<string, number>;
  pendentes: Pendente[];
}

const vazio = (): Estado => ({ formato: 1, criacoes: {}, pendentes: [] });

function registroSobre(ler: () => Estado, gravar: (estado: Estado) => void): Registro {
  const mudar = (mudanca: (estado: Estado) => void) => {
    const estado = ler();
    mudanca(estado);
    gravar(estado);
  };
  return {
    criacoes: (projeto) => ler().criacoes[projeto] ?? 0,
    pendentes: () => ler().pendentes,
    anotar: (pendente) =>
      mudar((estado) => {
        estado.criacoes[pendente.projeto] = (estado.criacoes[pendente.projeto] ?? 0) + 1;
        estado.pendentes.push({ ...pendente, pedidos: [pendente.nome], ramos: [] });
      }),
    anotarPedido: (nome, pedido) =>
      mudar((estado) => {
        estado.pendentes.find((outro) => outro.nome === nome)?.pedidos.push(pedido);
      }),
    anotarRamo: (nome, ramo) =>
      mudar((estado) => {
        const pendente = estado.pendentes.find((outro) => outro.nome === nome);
        if (pendente && !pendente.ramos.some((outro) => outro.id === ramo.id)) {
          pendente.ramos.push(ramo);
        }
      }),
    fechar: (nome) =>
      mudar((estado) => {
        estado.pendentes = estado.pendentes.filter((outro) => outro.nome !== nome);
      }),
  };
}

export function registroNaMemoria(): Registro {
  let texto = JSON.stringify(vazio());
  return registroSobre(
    () => JSON.parse(texto),
    (estado) => {
      texto = JSON.stringify(estado);
    },
  );
}

/** Um arquivo que não se entende pode esconder uma branch viva: recusa, e não recomeça. */
function conferirEstado(texto: string): Estado {
  let estado: Partial<Estado> | null = null;
  try {
    estado = JSON.parse(texto);
  } catch {}
  const inteiro =
    estado?.formato === 1 &&
    typeof estado.criacoes === "object" &&
    Array.isArray(estado.pendentes) &&
    estado.pendentes.every(
      (p) =>
        typeof p?.projeto === "string" &&
        p.nome?.startsWith(PREFIXO) &&
        p.origem?.startsWith("br-") &&
        Array.isArray(p.ramos),
    );
  if (!inteiro) {
    throw new Recusa(
      "o registro de recuperação está em formato desconhecido; confira as branches no Neon antes de apagar o arquivo",
    );
  }
  // Quem não diz o que pediu só pediu a temporária.
  for (const pendente of estado?.pendentes ?? []) pendente.pedidos ??= [pendente.nome];
  return estado as Estado;
}

export function registroEmArquivo(caminho: string): Registro {
  return registroSobre(
    () => {
      let texto: string;
      try {
        texto = readFileSync(caminho, "utf8");
      } catch (erro) {
        if ((erro as NodeJS.ErrnoException).code === "ENOENT") return vazio();
        throw erro;
      }
      return conferirEstado(texto);
    },
    (estado) => {
      mkdirSync(dirname(caminho), { recursive: true });
      // Troca de uma vez: morrer no meio não pode deixar o registro pela metade.
      writeFileSync(`${caminho}.novo`, `${JSON.stringify(estado, null, 2)}\n`);
      renameSync(`${caminho}.novo`, caminho);
    },
  );
}
