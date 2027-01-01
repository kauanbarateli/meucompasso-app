/** Duas contas sintéticas, A e B, com algumas tarefas criadas pelo caminho dos comandos. */
import { randomBytes, randomFillSync } from "node:crypto";
import { textosAtuais } from "../../apps/web/legal/textos.ts";
import { aceitar, contaNoServidor } from "../../modules/conta/servidor.ts";
import { tarefasNoServidor } from "../../modules/tarefas/servidor.ts";
import { criarGeradorDeIds } from "../../packages/base/gerador-de-ids.ts";
import type { Id } from "../../packages/base/identificadores.ts";
import { fuso, instante } from "../../packages/base/tempo.ts";
import { criarApi } from "../../packages/servidor/api.ts";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { criarIdentidade } from "../../packages/servidor/identidade.ts";
import type { BancoLocal } from "../../packages/testes/banco-local.ts";
import { conectar } from "./local.ts";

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

/** O que as contas sintéticas aceitam: sem o aceite, parariam na tela dele antes do Painel. */
const ACEITES = textosAtuais();

/** Num banco que já existia, as contas sintéticas, e só elas, aceitam o que passou a ser pedido. */
export async function aceitarPelasSinteticas(admin: BancoLocal) {
  const { host, porta, senha, banco: base } = admin;
  const conexao = await conectar(admin, admin.usuario, base);
  let contas: { owner_id: string }[];
  try {
    ({ rows: contas } = await conexao.query(
      `SELECT a.owner_id FROM accounts a JOIN identity."user" u ON u.id = a.owner_id
        WHERE u.email = ANY($1)`,
      [PESSOAS.map((pessoa) => pessoa.email)],
    ));
  } finally {
    await conexao.end();
  }
  const banco = criarBanco({
    host,
    port: porta,
    user: "app_service",
    password: senha,
    database: base,
  });
  try {
    for (const conta of contas) await aceitar(banco, conta.owner_id as Id, ACEITES);
  } finally {
    await banco.fechar();
  }
}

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
      await aceitar(banco, titular, ACEITES);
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
