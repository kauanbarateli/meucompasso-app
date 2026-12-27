import { fuso } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { lerPaginasDaParte } from "@app/servidor/exportacao-dados";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { tarefasNoServidor } from "../servidor.ts";

export async function abrirTarefas(): Promise<Ambiente> {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  return {
    ...ambiente,
    async pessoa(dados) {
      const pessoa = await ambiente.pessoa(dados);
      // A API isolada usa textos sintéticos. Os testes da casca gravam as versões do produto.
      await aceitar(ambiente.banco, pessoa.titular, { privacidade: 1, termos: 1 });
      return pessoa;
    },
  };
}

/** Quem cria manda todos os campos, como a tela. Os que vierem substituem. */
export function criacao(campos: Record<string, unknown> = {}) {
  const todos = { title: "Tarefa sintética", description: "", due_on: null, ...campos };
  return Object.fromEntries(Object.entries(todos).map(([campo, next]) => [campo, { next }]));
}

/** Cria uma tarefa e devolve o identificador dela. */
export async function criar(ambiente: Ambiente, pessoa: Pessoa, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  const resposta = await pessoa.comando("criarTarefa", { entity_id: id, changes: criacao(campos) });
  if (resposta.corpo.receipt?.result !== "applied") {
    throw new Error(`Tarefa sintética não criada: ${JSON.stringify(resposta.corpo)}`);
  }
  return id;
}

/** Lê todas as páginas da projeção usada pela exportação da conta. */
export async function tarefasDaCopia(ambiente: Ambiente, pessoa: Pessoa): Promise<object[]> {
  const parte = tarefasNoServidor.dadosDaConta.partesAdicionais.find(
    (item) => item.tipo === "tarefas",
  );
  if (!parte) throw new Error("Falta a parte de tarefas da exportação.");
  const tarefas: object[] = [];
  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    lerPaginasDaParte(
      parte,
      { banco, titular: pessoa.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() },
      1,
      (linhas) => {
        tarefas.push(...linhas);
      },
    ),
  );
  return tarefas;
}
