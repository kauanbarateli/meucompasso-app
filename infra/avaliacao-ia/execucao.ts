import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Pedido, Resposta } from "./adaptadores.ts";
import { lerGuardadas } from "./conferencia.ts";
import { modelos } from "./custo.ts";
import { liquidar, registrar, reservado } from "./limites.ts";
import type { Reuniao } from "./reunioes.ts";
import { estimarPedido, rodar } from "./rodada.ts";
import { ocultar } from "./segredos.ts";

const repositorio = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));

/** As respostas têm texto da reunião: não podem ir para o Git. */
function dentroDoRepositorio(caminho: string) {
  const real = join(realpathSync(dirname(resolve(caminho))), "x");
  return !relative(repositorio, real).startsWith("..");
}

/**
 * Uma reserva sem resposta guardada é incerta: o fornecedor pode ter cobrado.
 */
export function situacao(caminho: string, modelo: string, reuniao: string) {
  const respostas = `${caminho}.respostas.jsonl`;
  if (
    existsSync(respostas) &&
    lerGuardadas(readFileSync(respostas, "utf8")).some(
      (g) => g.modelo === modelo && g.reuniao === reuniao,
    )
  )
    return "respondida";
  return reservado(caminho, `${modelo}/${reuniao}`) ? "incerta" : "nova";
}

export async function executarUma({
  teto,
  caminho,
  caso,
  chaves,
  chamar,
  repetir = false,
}: {
  teto: number;
  caminho: string;
  caso: { modelo: string; reuniao: Reuniao };
  chaves: Record<string, string | undefined>;
  chamar?: (pedido: Pedido) => Promise<Resposta>;
  repetir?: boolean;
}) {
  const config = Object.hasOwn(modelos, caso.modelo) ? modelos[caso.modelo] : undefined;
  const chave = config && chaves[config.fornecedor];
  if (!config || !chave || chave.length > 512 || dentroDoRepositorio(caminho))
    throw new Error("configuração inválida");
  const antes = situacao(caminho, caso.modelo, caso.reuniao.id);
  if (antes === "respondida") throw new Error("chamada já respondida");
  if (antes === "incerta" && !repetir) throw new Error("chamada incerta");
  const { reserva } = estimarPedido(caso.modelo, caso.reuniao);
  const id = randomUUID();
  if (!registrar(caminho, teto, id, reserva, `${caso.modelo}/${caso.reuniao.id}`))
    throw new Error("teto esgotado");
  const resultado = await rodar({
    teto: reserva,
    chaves,
    casos: [caso],
    guardar: (registro) => {
      const linha = JSON.stringify(ocultar(registro, Object.values(chaves)));
      appendFileSync(`${caminho}.respostas.jsonl`, `${linha}\n`, { mode: 0o600, flush: true });
    },
    ...(chamar ? { chamar } : {}),
  });
  const item = resultado.resultados[0];
  if (!item) throw new Error("falha na execução");
  if (item.custoMicros !== null) {
    liquidar(caminho, teto, id, item.custoMicros);
    if (item.custoMicros > reserva) throw new Error("custo acima da reserva");
  }
  return item;
}
