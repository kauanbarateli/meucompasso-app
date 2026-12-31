/**
 * SONDA MC27-03 · trocar, recuperar e recomeçar o Cofre pelo serviço. NÃO FOI RODADA por quem escreveu.
 * Destino: apps/web/tests/sonda-mc27-03.banco.test.ts (commit 991d391c, ou a junção que o contiver)
 * Comando: pnpm vitest run apps/web/tests/sonda-mc27-03.banco.test.ts --maxWorkers=1
 * Só dados sintéticos.
 *
 * [defeito] deve FALHAR em 991d391c e passar depois do conserto.
 * [guarda]  deve passar já em 991d391c; cobre o que o teste do autor não exercita.
 * [limite]  registra o que o desenho PR-08 (D10) aceita, para ninguém supor o contrário.
 */
import { createHash, randomBytes } from "node:crypto";
import { fuso } from "@app/base/tempo";
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import vetores from "../../../docs/provas/PR-08/vetores/cofre-v1.json" with { type: "json" };
import { CONTA } from "../servidor/montagem.ts";

const PROVA_DO_PASSE = "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk";
const SENHA_DA_CONTA = "senha sintética da conta para a sonda";
const { a: antiga, b: outroVetor } = vetores.cofres;

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [criarCofreNoServidor(() => true)], conta: CONTA });
});
afterAll(() => ambiente?.fechar());

type Via = "senha" | "recuperacao";
interface Credenciais {
  senha: string;
  recuperacao: string;
}

async function chamar(pessoa: Pessoa, caminho: string, dados: object) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/${caminho}`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(dados),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}

const mudancas = (campos: object) =>
  Object.fromEntries(Object.entries(campos).map(([nome, next]) => [nome, { seen: null, next }]));

/** Conta com senha conhecida: `ambiente.pessoa()` não a informa, e o recomeço a exige. */
async function contaComSenha(): Promise<Pessoa> {
  const modelo = await ambiente.pessoa();
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const titular = await ambiente.identidade.criarAcesso({
    nome: "Sintética",
    email,
    senha: SENHA_DA_CONTA,
  });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    CONTA.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
  );
  const cookie = await ambiente.identidade.entrar({ email, senha: SENHA_DA_CONTA });
  return {
    ...modelo,
    titular,
    cookie,
    cabecalhos: { cookie, "x-app-account": titular as string },
  };
}

async function configurar(pessoa: Pessoa, vault_id: string) {
  const pedido = pessoa.envelope("configurarCofre", {
    changes: mudancas({
      vault_id,
      format: vetores.format,
      kdf: vetores.kdf,
      password_salt: antiga.senha.salt,
      password_envelope: antiga.senha.envelope,
      password_verifier_hash: antiga.senha.verifier_hash,
      recovery_envelope: antiga.recuperacao.envelope,
      recovery_verifier_hash: antiga.recuperacao.verifier_hash,
      key_proof_hash: antiga.key_proof_hash,
      pass_proof_hash: "d51hZOCXp3K0LrgaFfGtPTXAODGxDqxq3Ic8tvq0yHU",
    }),
  });
  expect((await chamar(pessoa, "comandos", pedido)).corpo.receipt.result).toBe("applied");
  const confirmacao = pessoa.envelope("confirmarCofre", {
    entity_id: pedido.entity_id,
    observed_version: 1,
    changes: {
      vault_id: { seen: vault_id, next: vault_id },
      revision: { seen: 1, next: 1 },
      state: { seen: "unconfirmed", next: "confirmed" },
    },
  });
  expect((await chamar(pessoa, "comandos", confirmacao)).corpo.receipt.result).toBe("applied");
}

async function comCofre() {
  const pessoa = await contaComSenha();
  const vault_id = ambiente.novoId() as string;
  await configurar(pessoa, vault_id);
  return { pessoa, vault_id };
}

/** Duas vias novas. Os envelopes são de vetor: o serviço só os guarda, sem poder abri-los. */
function credenciaisNovas(): Credenciais {
  return {
    senha: randomBytes(32).toString("base64url"),
    recuperacao: randomBytes(32).toString("base64url"),
  };
}
const resumo = (verificador: string) =>
  createHash("sha256").update(Buffer.from(verificador, "base64url")).digest("base64url");

function trocar(
  pessoa: Pessoa,
  vault_id: string,
  via: Via,
  novas: Credenciais,
  verifier = antiga[via].verifier,
) {
  return pessoa.envelope(via === "senha" ? "trocarCofrePorSenha" : "trocarCofrePorRecuperacao", {
    entity_id: vault_id,
    observed_version: 2,
    changes: mudancas({
      vault_id,
      revision: 2,
      generation: 1,
      verifier,
      proof: antiga.key_proof,
      password_salt: outroVetor.senha.salt,
      password_envelope: outroVetor.senha.envelope,
      password_verifier_hash: resumo(novas.senha),
      recovery_envelope: outroVetor.recuperacao.envelope,
      recovery_verifier_hash: resumo(novas.recuperacao),
    }),
  });
}

function recomecar(pessoa: Pessoa, vault_id: string, senha = SENHA_DA_CONTA) {
  return pessoa.envelope("recomecarCofre", {
    entity_id: vault_id,
    observed_version: 2,
    changes: mudancas({
      vault_id,
      revision: 2,
      generation: 1,
      account_password: senha,
      confirm: true,
    }),
  });
}

const abre = async (pessoa: Pessoa, vault_id: string, via: Via, verifier: string) =>
  (
    await chamar(
      pessoa,
      `privadas/${via === "senha" ? "abrirCofrePorSenha" : "abrirCofrePorRecuperacao"}`,
      { vault_id, verifier },
    )
  ).status === 200;

const pedirPasse = (pessoa: Pessoa, vault_id: string, generation: number) =>
  chamar(pessoa, "privadas/pedirPasseDoCofre", { vault_id, generation, proof: PROVA_DO_PASSE });

function cifrado(byte: number) {
  const bytes = Buffer.alloc(285, byte);
  bytes[0] = 1;
  return bytes.toString("base64url");
}

async function criarItem(pessoa: Pessoa, vault_id: string, authorization: string) {
  const item_id = ambiente.novoId() as string;
  const feito = await chamar(pessoa, "comandos", {
    ...pessoa.envelope("criarItemDoCofre", {
      entity_id: item_id,
      changes: mudancas({ vault_id, generation: 1, envelope: cifrado(2), deleted: false }),
    }),
    authorization,
  });
  expect(feito.corpo.receipt).toMatchObject({ result: "applied", version: 1 });
  return item_id;
}

const cofreGravado = (pessoa: Pessoa) =>
  ambiente.comoAdmin<{ generation: number; version: number; vault_id: string }>(
    "SELECT generation, version, vault_id FROM vaults WHERE owner_id = $1",
    [pessoa.titular],
  );
const itensGravados = async (pessoa: Pessoa) =>
  (
    await ambiente.comoAdmin<{ item_id: string; version: string }>(
      "SELECT item_id, version FROM vault_items WHERE owner_id = $1",
      [pessoa.titular],
    )
  ).map(({ version, ...item }) => ({ ...item, version: Number(version) }));

it("[defeito] o recibo do recomeço não serve para testar a senha da conta sem limite", async () => {
  // O resumo do recibo inclui `account_password`, e o recibo é procurado antes de reservar a
  // tentativa: senha certa devolve 200, errada devolve 409, quantas vezes quem chama quiser.
  const { pessoa, vault_id } = await comCofre();
  const pedido = recomecar(pessoa, vault_id);
  const primeiro = await chamar(pessoa, "comandos", pedido);
  expect(primeiro.corpo.receipt.result).toBe("applied");
  const comOutraSenha = {
    ...pedido,
    changes: {
      ...(pedido.changes as object),
      account_password: { seen: null, next: "palpite sintético errado" },
    },
  };
  let distinguidas = 0;
  for (let vez = 0; vez < 8; vez++) {
    const palpite = await chamar(pessoa, "comandos", comOutraSenha);
    const certa = await chamar(pessoa, "comandos", pedido);
    if (palpite.status !== certa.status) distinguidas++;
  }
  // Cinco é o limite de tentativas livres. Com a senha fora do resumo, nenhuma se distingue.
  expect(distinguidas).toBeLessThanOrEqual(5);
  const outroConteudo = {
    ...pedido,
    changes: { ...(pedido.changes as object), confirm: { seen: null, next: false } },
  };
  expect((await chamar(pessoa, "comandos", outroConteudo)).status).toBe(409);
});

it("[guarda] a troca pela senha exige o verificador da senha e deixa valer só as vias novas", async () => {
  // O teste do autor só exercita, no banco, a troca pela chave de recuperação.
  const { pessoa, vault_id } = await comCofre();
  const novas = credenciaisNovas();
  const viaTrocada = trocar(pessoa, vault_id, "senha", novas, antiga.recuperacao.verifier);
  expect((await chamar(pessoa, "comandos", viaTrocada)).status).toBe(403);
  expect(await cofreGravado(pessoa)).toMatchObject([{ generation: 1, version: 2 }]);

  const feita = await chamar(pessoa, "comandos", trocar(pessoa, vault_id, "senha", novas));
  expect(feita.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  expect(await abre(pessoa, vault_id, "senha", novas.senha)).toBe(true);
  expect(await abre(pessoa, vault_id, "recuperacao", novas.recuperacao)).toBe(true);
  expect(await abre(pessoa, vault_id, "senha", antiga.senha.verifier)).toBe(false);
  expect(await abre(pessoa, vault_id, "recuperacao", antiga.recuperacao.verifier)).toBe(false);
});

it("[guarda] trocar e recuperar ao mesmo tempo: uma vale inteira, a outra não grava nada", async () => {
  for (let rodada = 0; rodada < 5; rodada++) {
    const { pessoa, vault_id } = await comCofre();
    const [pelaSenha, pelaChave] = [credenciaisNovas(), credenciaisNovas()];
    const respostas = await Promise.all([
      chamar(pessoa, "comandos", trocar(pessoa, vault_id, "senha", pelaSenha)),
      chamar(pessoa, "comandos", trocar(pessoa, vault_id, "recuperacao", pelaChave)),
    ]);
    const aplicadas = respostas.map(({ corpo }) => corpo.receipt?.result === "applied");
    expect(aplicadas.filter(Boolean)).toHaveLength(1);
    const [vale, perdeu] = aplicadas[0] ? [pelaSenha, pelaChave] : [pelaChave, pelaSenha];
    expect(await cofreGravado(pessoa)).toMatchObject([{ generation: 2, version: 3 }]);
    expect(await abre(pessoa, vault_id, "senha", vale.senha)).toBe(true);
    expect(await abre(pessoa, vault_id, "recuperacao", vale.recuperacao)).toBe(true);
    expect(await abre(pessoa, vault_id, "senha", perdeu.senha)).toBe(false);
    expect(await abre(pessoa, vault_id, "recuperacao", perdeu.recuperacao)).toBe(false);
  }
});

it("[guarda] trocar e recomeçar ao mesmo tempo: ou o Cofre novo abre, ou ele não existe", async () => {
  for (let rodada = 0; rodada < 5; rodada++) {
    const { pessoa, vault_id } = await comCofre();
    const passe = (await pedirPasse(pessoa, vault_id, 1)).corpo.authorization as string;
    await criarItem(pessoa, vault_id, passe);
    const novas = credenciaisNovas();
    const [troca, recomeco] = await Promise.all([
      chamar(pessoa, "comandos", trocar(pessoa, vault_id, "senha", novas)),
      chamar(pessoa, "comandos", recomecar(pessoa, vault_id)),
    ]);
    const trocou = troca.corpo.receipt?.result === "applied";
    const apagou = recomeco.corpo.receipt?.result === "applied";
    expect([trocou, apagou].filter(Boolean)).toHaveLength(1);
    expect(await cofreGravado(pessoa)).toHaveLength(trocou ? 1 : 0);
    expect(await itensGravados(pessoa)).toHaveLength(trocou ? 1 : 0);
    expect(await abre(pessoa, vault_id, "senha", novas.senha)).toBe(trocou);
  }
});

it("[guarda] editar um item durante a troca nunca o perde, e a aba antiga não grava depois", async () => {
  for (let rodada = 0; rodada < 5; rodada++) {
    const { pessoa, vault_id } = await comCofre();
    const authorization = (await pedirPasse(pessoa, vault_id, 1)).corpo.authorization as string;
    const item_id = await criarItem(pessoa, vault_id, authorization);
    const editar = (versao: number, byte: number) => ({
      ...pessoa.envelope("editarItemDoCofre", {
        entity_id: item_id,
        observed_version: versao,
        changes: {
          vault_id: { seen: vault_id, next: vault_id },
          generation: { seen: 1, next: 1 },
          envelope: { seen: cifrado(byte - 1), next: cifrado(byte) },
          deleted: { seen: false, next: false },
        },
      }),
      authorization,
    });
    const [edicao, troca] = await Promise.all([
      chamar(pessoa, "comandos", editar(1, 3)),
      chamar(pessoa, "comandos", trocar(pessoa, vault_id, "senha", credenciaisNovas())),
    ]);
    expect(troca.corpo.receipt?.result).toBe("applied");
    const versao = edicao.corpo.receipt?.result === "applied" ? 2 : 1;
    if (versao === 1) expect(edicao.status).toBe(403);
    expect(await itensGravados(pessoa)).toMatchObject([{ item_id, version: versao }]);

    const atrasada = await chamar(pessoa, "comandos", editar(versao, 4));
    expect(atrasada.status).toBe(403);
    expect(await itensGravados(pessoa)).toMatchObject([{ item_id, version: versao }]);
  }
});

it("[guarda] errar na troca gasta as mesmas tentativas da abertura pela senha", async () => {
  const { pessoa, vault_id } = await comCofre();
  for (let vez = 0; vez < 5; vez++) {
    const errada = trocar(
      pessoa,
      vault_id,
      "senha",
      credenciaisNovas(),
      randomBytes(32).toString("base64url"),
    );
    expect((await chamar(pessoa, "comandos", errada)).status).toBe(403);
  }
  expect(await abre(pessoa, vault_id, "senha", antiga.senha.verifier)).toBe(false);
  // A espera é da via: a chave de recuperação continua disponível para a pessoa.
  expect(await abre(pessoa, vault_id, "recuperacao", antiga.recuperacao.verifier)).toBe(true);
});

it("[guarda] recomeçar permite outro Cofre, e nada do antigo alcança o novo", async () => {
  const { pessoa, vault_id } = await comCofre();
  const authorization = (await pedirPasse(pessoa, vault_id, 1)).corpo.authorization as string;
  await criarItem(pessoa, vault_id, authorization);
  const trocaAtrasada = trocar(pessoa, vault_id, "senha", credenciaisNovas());
  const apagado = await chamar(pessoa, "comandos", recomecar(pessoa, vault_id));
  expect(apagado.corpo.receipt.result).toBe("applied");

  const novo = ambiente.novoId() as string;
  await configurar(pessoa, novo);
  const troca = await chamar(pessoa, "comandos", trocaAtrasada);
  expect(troca.corpo.receipt?.result).not.toBe("applied");
  const apagarDeNovo = await chamar(pessoa, "comandos", recomecar(pessoa, vault_id));
  expect(apagarDeNovo.corpo.receipt?.result).not.toBe("applied");
  const lista = await chamar(pessoa, "privadas/listarItensDoCofre", {
    vault_id: novo,
    generation: 1,
    authorization,
  });
  expect(lista.status).toBe(403);
  expect(await cofreGravado(pessoa)).toMatchObject([{ vault_id: novo, version: 2 }]);
});

it("[guarda] a sessão de A com a senha de A não recomeça o Cofre de B", async () => {
  const [a, b] = [await comCofre(), await comCofre()];
  const tentativa = await chamar(a.pessoa, "comandos", recomecar(a.pessoa, b.vault_id));
  expect(tentativa.corpo.receipt?.result).not.toBe("applied");
  expect(await cofreGravado(a.pessoa)).toHaveLength(1);
  expect(await cofreGravado(b.pessoa)).toHaveLength(1);
});

it("[limite] quem já abriu o Cofre pede passe novo depois da troca, sem a senha nova (D10)", async () => {
  const { pessoa, vault_id } = await comCofre();
  const antes = (await pedirPasse(pessoa, vault_id, 1)).corpo.authorization as string;
  const feita = await chamar(
    pessoa,
    "comandos",
    trocar(pessoa, vault_id, "senha", credenciaisNovas()),
  );
  expect(feita.corpo.receipt.result).toBe("applied");
  const comPasseAntigo = await chamar(pessoa, "privadas/listarItensDoCofre", {
    vault_id,
    generation: 1,
    authorization: antes,
  });
  expect(comPasseAntigo.status).toBe(403);
  // A prova sai da chave do Cofre, que não muda na troca. A geração nova é pública na situação.
  expect((await pedirPasse(pessoa, vault_id, 2)).status).toBe(200);
});
