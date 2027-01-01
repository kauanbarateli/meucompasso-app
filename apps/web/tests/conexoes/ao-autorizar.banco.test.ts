/** O provedor é avisado quando a autorização vale, para remontar o que mantém para a conta. */
import type { Id } from "@app/base/identificadores";
import { criarProvedorSimulado } from "@app/conectores/simulador-autorizacao";
import type { Provedor } from "@app/conexoes/servidor";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Bancada, conta, montarBancada } from "./apoio.ts";

const SERVICO = "avisada-simulada";
const chamadas: { titular: Id; conexao: Id; geracao: number }[] = [];
const autorizador = criarProvedorSimulado({ endereco: "http://avisada.invalid/autorizar" });
const provedor: Provedor = {
  servico: SERVICO,
  nome: "Avisada simulada",
  descricao: "Tarefas",
  permissoes: [{ id: "ver", nome: "Ver", escopos: ["ver.ler"], acesso: "consultar" }],
  autorizador,
  async aoAutorizar({ titular }, alvo) {
    chamadas.push({ titular, ...alvo });
  },
};

let bancada: Bancada;
beforeAll(async () => {
  bancada = await montarBancada(undefined, [provedor]);
});
afterAll(() => bancada?.fechar());

it("chama na primeira autorização e de novo na reconexão, com a geração que passou a valer", async () => {
  const pessoa = await bancada.pessoa();
  const autorizar = async (reconectar?: Id) => {
    const endereco = await bancada.abrir(pessoa, SERVICO, reconectar);
    const volta = autorizador.decidir(endereco, { conta: conta() });
    return bancada.concluir(pessoa, SERVICO, volta);
  };
  const primeira = await autorizar();
  if (!primeira.conexao) throw new Error("A conexão não foi criada.");
  await autorizar(primeira.conexao);

  const daPessoa = chamadas.filter((chamada) => chamada.titular === pessoa.titular);
  expect(daPessoa.map((chamada) => chamada.conexao)).toEqual([primeira.conexao, primeira.conexao]);
  const [linha] = await bancada.ambiente.comoAdmin<{ generation: number }>(
    "SELECT generation FROM connections WHERE id = $1",
    [primeira.conexao],
  );
  expect(daPessoa.at(-1)?.geracao).toBe(linha?.generation);
});
