/** Duas contas sintéticas, A e B, com algumas tarefas criadas pelo caminho dos comandos. */
import { randomBytes, randomFillSync } from "node:crypto";
import { aceitar, contaNoServidor } from "../../modules/conta/servidor.ts";
import { tarefasNoServidor } from "../../modules/tarefas/servidor.ts";
import { criarGeradorDeIds } from "../../packages/base/gerador-de-ids.ts";
import { fuso, instante } from "../../packages/base/tempo.ts";
import { criarApi } from "../../packages/servidor/api.ts";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { criarIdentidade } from "../../packages/servidor/identidade.ts";
import type { BancoLocal } from "../../packages/testes/banco-local.ts";

/** Só existe no ambiente local, com dado inventado. */
export const SENHA_SINTETICA = "senha-sintetica-local";

const PESSOAS = [
  {
    email: "a@exemplo.invalid",
    nome: "Conta A",
    fuso: "America/Sao_Paulo",
    tarefas: ["Enviar proposta", "Revisar notas"],
  },
  {
    email: "b@exemplo.invalid",
    nome: "Conta B",
    fuso: "America/Manaus",
    tarefas: ["Separar documentos"],
  },
];

export async function semear({ host, porta, usuario, senha, banco: base }: BancoLocal) {
  const banco = criarBanco({ host, port: porta, user: usuario, password: senha, database: base });
  const origem = "http://localhost:3000";
  const relogio = { agora: () => instante(new Date().toISOString()) };
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  // Chaves descartáveis: as sessões daqui não são reaproveitadas pela aplicação.
  const chave = randomBytes(32).toString("hex");
  const identidade = criarIdentidade({ conexoes: banco.conexoes, segredo: chave, origem });
  const api = criarApi({
    banco,
    sessoes: identidade,
    conta: contaNoServidor,
    modulos: [contaNoServidor, tarefasNoServidor],
    relogio,
    ids,
    origem,
    chave,
    registrar: () => {},
  });

  try {
    for (const pessoa of PESSOAS) {
      const acesso = { email: pessoa.email, senha: SENHA_SINTETICA };
      const titular = await identidade.criarAcesso({ ...acesso, nome: pessoa.nome });
      await banco.comoPessoa(titular, (transacao) =>
        contaNoServidor.criar(transacao, { titular, fuso: fuso(pessoa.fuso) }, relogio.agora()),
      );
      // Sem o aceite, as contas sintéticas parariam na tela dele antes do Painel.
      await aceitar(banco, titular, { privacidade: 1, termos: 1 });
      const cookie = await identidade.entrar(acesso);
      for (const title of pessoa.tarefas) {
        const resposta = await api.tratar(
          new Request(`${origem}/api/v1/comandos`, {
            method: "POST",
            headers: {
              cookie,
              "x-app-account": titular,
              origin: origem,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              contract: "sync/v1",
              command: "criarTarefa",
              operation_id: ids.novo(),
              entity_id: ids.novo(),
              observed_version: null,
              after: null,
              changes: {
                title: { next: title },
                description: { next: "" },
                due_on: { next: null },
              },
              created_at: relogio.agora(),
            }),
          }),
        );
        if (resposta.status !== 200) throw new Error("Não foi possível criar a tarefa sintética.");
      }
    }
    return PESSOAS.map((pessoa) => pessoa.email);
  } finally {
    await banco.fechar();
  }
}
