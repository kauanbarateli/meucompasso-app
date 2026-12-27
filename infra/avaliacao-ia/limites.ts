import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { modelos } from "./custo.ts";

type Estado = Map<string, { reserva: number; custo: number | null }>;

export function calcularReserva({
  modelo,
  bytes,
  maxSaida,
  limiteBytes,
}: {
  modelo: string;
  bytes: number;
  maxSaida: number;
  limiteBytes: number;
}) {
  const config = Object.hasOwn(modelos, modelo) ? modelos[modelo] : undefined;
  if (!config || ![bytes, maxSaida, limiteBytes].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new Error("configuração inválida");
  if (bytes > limiteBytes) throw new Error("limite de entrada excedido");
  const longo =
    config.fornecedor === "anthropic" && modelo === "claude-haiku-5-5" && bytes > 100000;
  const longoOpenai = config.fornecedor === "openai" && bytes > 272000;
  const entrada =
    config.precoEntrada *
    (longo ? 5 : longoOpenai ? 2 : 1) *
    (config.fornecedor === "openai" ? 1.25 : 1);
  const saida = config.precoSaida * (longo ? 5 : longoOpenai ? 1.5 : 1);
  return Math.ceil(bytes * entrada + maxSaida * saida);
}

/** Se já houve reserva para este modelo e esta reunião. */
export function reservado(caminho: string, caso: string) {
  return (
    existsSync(caminho) &&
    readFileSync(caminho, "utf8")
      .split("\n")
      .filter(Boolean)
      .some((linha) => JSON.parse(linha).caso === caso)
  );
}

function transacao(caminho: string, teto: number, operacao: (estado: Estado) => object | null) {
  if (!Number.isSafeInteger(teto) || teto <= 0) throw new Error("teto inválido");
  const trava = `${caminho}.trava`;
  mkdirSync(trava, { mode: 0o700 });
  try {
    if (!existsSync(caminho))
      writeFileSync(caminho, `${JSON.stringify({ teto })}\n`, {
        flag: "wx",
        mode: 0o600,
        flush: true,
      });
    const linhas = readFileSync(caminho, "utf8").split("\n");
    if (linhas.pop() !== "") throw new Error("registro inválido");
    const cabecalho = JSON.parse(linhas.shift() ?? "");
    if (cabecalho.teto !== teto) throw new Error("teto diferente do registro");
    const estado: Estado = new Map();
    for (const linha of linhas) {
      const evento = JSON.parse(linha);
      if (typeof evento.id !== "string" || !Number.isSafeInteger(evento.valor) || evento.valor < 0)
        throw new Error("registro inválido");
      if (evento.tipo === "reserva" && !estado.has(evento.id) && evento.valor > 0)
        estado.set(evento.id, { reserva: evento.valor, custo: null });
      else if (evento.tipo === "liquidacao") {
        const anterior = estado.get(evento.id);
        if (!anterior || anterior.custo !== null) throw new Error("registro inválido");
        anterior.custo = evento.valor;
      } else throw new Error("registro inválido");
    }
    const evento = operacao(estado);
    if (!evento) return false;
    const fd = openSync(caminho, "a", 0o600);
    try {
      writeSync(fd, `${JSON.stringify(evento)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return true;
  } finally {
    rmdirSync(trava);
  }
}

export function registrar(caminho: string, teto: number, id: string, valor: number, caso?: string) {
  if (!id || !Number.isSafeInteger(valor) || valor <= 0) throw new Error("reserva inválida");
  return transacao(caminho, teto, (estado) => {
    if (estado.has(id)) throw new Error("reserva duplicada");
    // Se a conta errou uma vez, a reserva deixou de proteger o teto.
    if ([...estado.values()].some((v) => v.custo !== null && v.custo > v.reserva))
      throw new Error("custo acima da reserva");
    const total = [...estado.values()].reduce((s, v) => s + (v.custo ?? v.reserva), 0);
    if (!Number.isSafeInteger(total) || valor > teto - total) return null;
    return { tipo: "reserva", id, valor, caso };
  });
}

export function liquidar(caminho: string, teto: number, id: string, valor: number) {
  if (!Number.isSafeInteger(valor) || valor < 0) throw new Error("liquidação inválida");
  return transacao(caminho, teto, (estado) => {
    const reserva = estado.get(id);
    if (!reserva || reserva.custo !== null) throw new Error("liquidação inválida");
    return { tipo: "liquidacao", id, valor };
  });
}
