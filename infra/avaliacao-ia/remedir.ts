// Mede de novo as respostas guardadas: corrigir o medidor não custa outra chamada.
import { readFileSync } from "node:fs";
import { avaliar } from "./medidor.ts";
import { reunioes } from "./reunioes.ts";

const [arquivo] = process.argv.slice(2);
for (const linha of readFileSync(arquivo ?? "", "utf8")
  .split("\n")
  .filter(Boolean)) {
  const { modelo, reuniao: id, texto, cortada } = JSON.parse(linha);
  const reuniao = reunioes.find((r) => r.id === id);
  if (!reuniao) throw new Error("reunião desconhecida");
  let medida: object;
  try {
    const {
      itens: _itens,
      fora: _fora,
      erro,
      ...nota
    } = await avaliar(reuniao, async () => ({
      texto,
      cortada,
    }));
    medida = { erro, notaProvisoria: nota };
  } catch (erro) {
    medida = { erro: erro instanceof Error ? erro.message : "falha" };
  }
  console.log(JSON.stringify({ modelo, reuniao: id, ...medida }));
}
