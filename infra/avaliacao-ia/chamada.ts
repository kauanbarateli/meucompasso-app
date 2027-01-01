import { executarUma } from "./execucao.ts";
import { reunioes } from "./reunioes.ts";

try {
  const [modelo, id, tetoTexto, caminho, opcao] = process.argv.slice(2);
  const reuniao = reunioes.find((r) => r.id === id);
  const teto = Number(tetoTexto);
  const chaves = { openai: process.env.OPENAI_API_KEY, anthropic: process.env.ANTHROPIC_API_KEY };
  if (!modelo || !reuniao || !caminho || !Number.isSafeInteger(teto) || teto <= 0)
    throw new Error("configuração inválida");
  const item = await executarUma({
    teto,
    caminho,
    caso: { modelo, reuniao },
    chaves,
    repetir: opcao === "--repetir",
  });
  if ("encontradas" in item) {
    const { modelo: m, reuniao: r, duracaoMs, entrada, saida, custoMicros, erro, ...nota } = item;
    const medida = { modelo: m, reuniao: r, duracaoMs, entrada, saida, custoMicros, erro };
    console.log(JSON.stringify({ ...medida, notaProvisoria: nota }));
  } else console.log(JSON.stringify(item));
  if ("http" in item && typeof item.http === "number" && item.http < 500) {
    console.error(`falha do fornecedor HTTP ${item.http}`);
    process.exitCode = 1;
  }
} catch (erro) {
  const permitidos = [
    "configuração inválida",
    "teto esgotado",
    "chamada incerta",
    "chamada já respondida",
    "custo acima da reserva",
    "limite de entrada excedido",
  ];
  console.error(
    erro instanceof Error && permitidos.includes(erro.message) ? erro.message : "falha na execução",
  );
  process.exitCode = 1;
}
