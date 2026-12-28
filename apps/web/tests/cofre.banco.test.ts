import { fuso, instante } from "@app/base/tempo";
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { criarApi } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import vetores from "../../../docs/provas/PR-08/vetores/cofre-v1.json" with { type: "json" };
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { CONTA } from "../servidor/montagem.ts";

const lista = new Set<string>();
let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let fora: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [criarCofreNoServidor((titular) => lista.has(titular))],
    conta: CONTA,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
  [a, b, fora] = await Promise.all([ambiente.pessoa(), ambiente.pessoa(), ambiente.pessoa()]);
  lista.add(a.titular);
  lista.add(b.titular);
});
afterAll(() => ambiente?.fechar());

function configurar(pessoa: Pessoa, vaultId = ambiente.novoId()) {
  const { a: vetor } = vetores.cofres;
  return pessoa.envelope("configurarCofre", {
    changes: Object.fromEntries(
      Object.entries({
        vault_id: vaultId,
        format: vetores.format,
        kdf: vetores.kdf,
        password_salt: vetor.senha.salt,
        password_envelope: vetor.senha.envelope,
        password_verifier_hash: vetor.senha.verifier_hash,
        recovery_envelope: vetor.recuperacao.envelope,
        recovery_verifier_hash: vetor.recuperacao.verifier_hash,
        key_proof_hash: vetor.key_proof_hash,
        pass_proof_hash: "d51hZOCXp3K0LrgaFfGtPTXAODGxDqxq3Ic8tvq0yHU",
      }).map(([campo, valor]) => [campo, { next: valor }]),
    ),
  });
}

function confirmar(pessoa: Pessoa, id: unknown, cofre: string, revisao = 1) {
  return pessoa.comando("confirmarCofre", {
    entity_id: id,
    observed_version: revisao,
    changes: {
      vault_id: { seen: cofre, next: cofre },
      revision: { seen: revisao, next: revisao },
      state: { seen: "unconfirmed", next: "confirmed" },
    },
  });
}

async function privada(pessoa: Pessoa, nome: string, dados: object) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/privadas/${nome}`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(dados),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}

async function cofreConfirmado(existente?: Pessoa) {
  const pessoa = existente ?? (await ambiente.pessoa());
  lista.add(pessoa.titular);
  const vault_id = ambiente.novoId();
  const pedido = configurar(pessoa, vault_id);
  expect((await pessoa.enviar(pedido)).corpo.receipt.result).toBe("applied");
  expect((await confirmar(pessoa, pedido.entity_id, vault_id)).corpo.receipt.result).toBe(
    "applied",
  );
  return { pessoa, vault_id };
}

/** Uma conta sintética com senha conhecida, para a confirmação de recomeço. */
async function contaComSenha(senha: string): Promise<Pessoa> {
  const modelo = await ambiente.pessoa();
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const titular = await ambiente.identidade.criarAcesso({ nome: "Sintética", email, senha });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    CONTA.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
  );
  const cookie = await ambiente.identidade.entrar({ email, senha });
  const cabecalhos = { cookie, "x-app-account": titular as string };
  const enviar: Pessoa["enviar"] = async (operacao) => {
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(operacao),
      }),
    );
    return { status: resposta.status, corpo: await resposta.json(), cabecalhos: resposta.headers };
  };
  return {
    ...modelo,
    titular,
    cookie,
    cabecalhos,
    enviar,
    comando: (nome, dados) => enviar(modelo.envelope(nome, dados)),
  };
}

function recomecar(pessoa: Pessoa, vault_id: string, senha: string) {
  const campos = { vault_id, revision: 2, generation: 1, account_password: senha, confirm: true };
  return pessoa.envelope("recomecarCofre", {
    entity_id: vault_id,
    observed_version: 2,
    changes: Object.fromEntries(
      Object.entries(campos).map(([nome, next]) => [nome, { seen: null, next }]),
    ),
  });
}

describe("API privada do Cofre", () => {
  it("grava só envelopes com passe, isola contas, detecta conflito e limpa o item excluído", async () => {
    const { pessoa, vault_id } = await cofreConfirmado();
    const outra = await ambiente.pessoa();
    lista.add(outra.titular);
    const proof = "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk";
    const primeiroPasse = await privada(pessoa, "pedirPasseDoCofre", {
      vault_id,
      generation: 1,
      proof,
    });
    const authorization = primeiroPasse.corpo.authorization as string;
    const cifrado = (byte: number) => {
      const envelope = Buffer.alloc(285, byte);
      envelope[0] = 1;
      return envelope.toString("base64url");
    };
    const primeiro = cifrado(1);
    const segundo = cifrado(2);
    const terceiro = cifrado(3);
    const item_id = ambiente.novoId();
    const campos = { vault_id, generation: 1, envelope: primeiro, deleted: false };
    const criar = pessoa.envelope("criarItemDoCofre", {
      entity_id: item_id,
      changes: Object.fromEntries(
        Object.entries(campos).map(([campo, valor]) => [campo, { next: valor }]),
      ),
    });
    const enviarCom = async (comando: object, passe: string, titular = pessoa) => {
      const resposta = await ambiente.api.tratar(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { ...titular.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({ ...comando, authorization: passe }),
        }),
      );
      return { status: resposta.status, corpo: await resposta.json() };
    };
    const receber = async (cursor: string | null) => {
      const resposta = await ambiente.api.tratar(
        new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
          method: "POST",
          headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({
            contract: "sync/v1",
            request_id: ambiente.novoId(),
            cursor,
            types: ["cofre", "itemDoCofre"],
          }),
        }),
      );
      expect(resposta.status).toBe(200);
      return resposta.json();
    };
    const fotografia = await receber(null);
    expect(fotografia.changes).toEqual([]);
    expect((await enviarCom(criar, "", pessoa)).status).toBe(403);
    expect((await enviarCom({ ...criar, created_at: "invalido" }, "", pessoa)).status).toBe(403);
    expect(
      (await enviarCom({ ...criar, created_at: "invalido" }, authorization, pessoa)).status,
    ).toBe(400);
    expect((await enviarCom(criar, authorization, outra)).status).toBe(403);
    const gravada = await enviarCom(criar, authorization);
    expect(gravada.corpo.receipt).toMatchObject({ result: "applied", version: 1 });
    const recriar = pessoa.envelope("criarItemDoCofre", {
      entity_id: item_id,
      changes: Object.fromEntries(
        Object.entries({ ...campos, envelope: segundo }).map(([campo, valor]) => [
          campo,
          { next: valor },
        ]),
      ),
    });
    expect((await enviarCom(recriar, authorization)).corpo.receipt).toMatchObject({
      result: "rejected",
      code: "invalido",
    });
    const diarioDaCopia = await receber(fotografia.cursor);
    expect(diarioDaCopia.changes).toEqual([]);
    const copia = JSON.stringify(diarioDaCopia);
    expect(copia).not.toContain(item_id);
    expect(copia).not.toContain(vault_id);
    expect(copia).not.toContain(primeiro);
    expect(copia).not.toContain("itemDoCofre");
    const passeNovo = (
      await privada(pessoa, "pedirPasseDoCofre", { vault_id, generation: 1, proof })
    ).corpo.authorization as string;
    expect((await enviarCom(criar, passeNovo)).corpo.receipt).toEqual(gravada.corpo.receipt);
    const consulta = { vault_id, generation: 1, authorization };
    const listaA = await privada(pessoa, "listarItensDoCofre", consulta);
    expect(listaA.corpo).toEqual({
      request_id: expect.any(String),
      data: { items: [{ item_id, version: 1, envelope: primeiro }], after: null },
    });
    expect((await privada(outra, "listarItensDoCofre", consulta)).status).toBe(403);
    const editar = (versao: number, visto: string, novo: string, deleted = false) =>
      pessoa.envelope("editarItemDoCofre", {
        entity_id: item_id,
        observed_version: versao,
        changes: {
          vault_id: { seen: vault_id, next: vault_id },
          generation: { seen: 1, next: 1 },
          envelope: { seen: visto, next: novo },
          deleted: { seen: false, next: deleted },
        },
      });
    expect(
      (await enviarCom(editar(1, primeiro, segundo), authorization)).corpo.receipt,
    ).toMatchObject({ result: "applied", version: 2 });
    const conflito = await enviarCom(editar(1, segundo, terceiro), authorization);
    expect(conflito.corpo.receipt).toMatchObject({ result: "conflict", version: 2 });
    expect(JSON.stringify(conflito.corpo)).not.toContain(segundo);
    expect(
      (await enviarCom(editar(2, segundo, terceiro, true), authorization)).corpo.receipt,
    ).toMatchObject({ result: "applied", version: 3 });
    expect((await privada(pessoa, "listarItensDoCofre", consulta)).corpo.data.items).toEqual([]);
    const modulo = criarCofreNoServidor();
    const agora = ambiente.relogio.agora();
    const corte = instante(new Date(Date.parse(agora) - 30 * 24 * 60 * 60 * 1000).toISOString());
    const limpar = () =>
      ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
        modulo.excluidos.apagarAnteriores(
          { banco, titular: pessoa.titular, fuso: fuso("UTC"), agora },
          corte,
        ),
      );
    const linhas = () =>
      ambiente.comoAdmin("SELECT 1 FROM vault_items WHERE owner_id = $1 AND item_id = $2", [
        pessoa.titular,
        item_id,
      ]);
    await limpar();
    expect(await linhas()).toHaveLength(1);
    await ambiente.comoAdmin(
      "UPDATE vault_items SET deleted_at = $3 WHERE owner_id = $1 AND item_id = $2",
      [pessoa.titular, item_id, new Date(Date.parse(agora) - 34 * 24 * 60 * 60 * 1000)],
    );
    await limpar();
    expect(await linhas()).toEqual([]);
  });

  it("troca as duas vias na mesma gravação, revoga passes e repete o recibo", async () => {
    const { pessoa, vault_id } = await cofreConfirmado();
    const outra = await ambiente.pessoa();
    lista.add(outra.titular);
    const anterior = vetores.cofres.a;
    const nova = vetores.cofres.b;
    const provaDoPasse = "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk";
    const passe = await privada(pessoa, "pedirPasseDoCofre", {
      vault_id,
      generation: 1,
      proof: provaDoPasse,
    });
    expect(passe.status).toBe(200);
    const campos = {
      vault_id,
      revision: 2,
      generation: 1,
      verifier: anterior.recuperacao.verifier,
      proof: anterior.key_proof,
      password_salt: nova.senha.salt,
      password_envelope: nova.senha.envelope,
      password_verifier_hash: nova.senha.verifier_hash,
      recovery_envelope: nova.recuperacao.envelope,
      recovery_verifier_hash: nova.recuperacao.verifier_hash,
    };
    const mudancas = Object.fromEntries(
      Object.entries(campos).map(([nome, valor]) => [nome, { seen: null, next: valor }]),
    );
    const pedido = pessoa.envelope("trocarCofrePorRecuperacao", {
      entity_id: vault_id,
      observed_version: 2,
      changes: mudancas,
    });
    const provaErrada = pessoa.envelope("trocarCofrePorRecuperacao", {
      ...pedido,
      operation_id: ambiente.novoId(),
      changes: { ...mudancas, proof: { seen: null, next: anterior.senha.verifier } },
    });
    expect((await pessoa.enviar(provaErrada)).status).toBe(403);
    const antes = await ambiente.comoAdmin<{ generation: number; version: number }>(
      "SELECT generation, version FROM vaults WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(antes[0]).toEqual({ generation: 1, version: 2 });
    const alheia = await outra.enviar(pedido);
    expect(alheia.corpo.receipt?.result).not.toBe("applied");
    await ambiente.comoAdmin(`
      CREATE FUNCTION falhar_troca_sintetica() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'falha sintética'; END $$;
      CREATE TRIGGER falhar_troca_sintetica AFTER UPDATE ON vaults
      FOR EACH ROW WHEN (NEW.generation > OLD.generation) EXECUTE FUNCTION falhar_troca_sintetica();
    `);
    try {
      expect((await pessoa.enviar(pedido)).status).toBeGreaterThanOrEqual(500);
      const ainda = await ambiente.comoAdmin<{ generation: number; version: number }>(
        "SELECT generation, version FROM vaults WHERE owner_id = $1",
        [pessoa.titular],
      );
      expect(ainda[0]).toEqual({ generation: 1, version: 2 });
      expect(
        (
          await privada(pessoa, "abrirCofrePorRecuperacao", {
            vault_id,
            verifier: anterior.recuperacao.verifier,
          })
        ).corpo.data,
      ).toEqual({ envelope: anterior.recuperacao.envelope });
      expect(
        (
          await privada(pessoa, "listarItensDoCofre", {
            vault_id,
            generation: 1,
            authorization: passe.corpo.authorization,
          })
        ).status,
      ).toBe(200);
    } finally {
      await ambiente.comoAdmin(
        "DROP TRIGGER falhar_troca_sintetica ON vaults; DROP FUNCTION falhar_troca_sintetica()",
      );
    }
    const primeiro = await pessoa.enviar(pedido);
    expect(primeiro.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
    expect(JSON.stringify(primeiro.corpo)).not.toContain(campos.verifier);
    expect(JSON.stringify(primeiro.corpo)).not.toContain(campos.proof);
    expect((await pessoa.enviar(pedido)).corpo.receipt).toEqual(primeiro.corpo.receipt);
    const atrasada = pessoa.envelope("trocarCofrePorRecuperacao", {
      ...pedido,
      operation_id: ambiente.novoId(),
    });
    expect((await pessoa.enviar(atrasada)).corpo.receipt.result).toBe("conflict");
    expect(
      (
        await privada(pessoa, "listarItensDoCofre", {
          vault_id,
          generation: 1,
          authorization: passe.corpo.authorization,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await privada(pessoa, "abrirCofrePorSenha", {
          vault_id,
          verifier: anterior.senha.verifier,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await privada(pessoa, "abrirCofrePorSenha", {
          vault_id,
          verifier: nova.senha.verifier,
        })
      ).corpo.data,
    ).toEqual({ envelope: nova.senha.envelope });
    expect(
      (
        await privada(pessoa, "abrirCofrePorRecuperacao", {
          vault_id,
          verifier: anterior.recuperacao.verifier,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await privada(pessoa, "abrirCofrePorRecuperacao", {
          vault_id,
          verifier: nova.recuperacao.verifier,
        })
      ).corpo.data,
    ).toEqual({ envelope: nova.recuperacao.envelope });
    const estado = await ambiente.comoAdmin<{ generation: number; version: number }>(
      "SELECT generation, version FROM vaults WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(estado[0]).toEqual({ generation: 2, version: 3 });
  });

  it("recomeçar exige a senha da conta, apaga só o Cofre e repete o recibo", async () => {
    const senha = "senha sintética da conta para recomeço";
    const pessoa = await contaComSenha(senha);
    const { vault_id } = await cofreConfirmado(pessoa);
    const outro = await cofreConfirmado();
    const proof = "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk";
    const passe = await privada(pessoa, "pedirPasseDoCofre", { vault_id, generation: 1, proof });
    const envelope = Buffer.concat([Buffer.from([1]), Buffer.alloc(284, 2)]).toString("base64url");
    const item = pessoa.envelope("criarItemDoCofre", {
      changes: Object.fromEntries(
        Object.entries({ vault_id, generation: 1, envelope, deleted: false }).map(
          ([nome, next]) => [nome, { next }],
        ),
      ),
    });
    const gravado = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ ...item, authorization: passe.corpo.authorization }),
      }),
    );
    expect(
      z.object({ receipt: z.object({ result: z.string() }) }).parse(await gravado.json()).receipt
        .result,
    ).toBe("applied");
    expect((await pessoa.enviar(recomecar(pessoa, vault_id, "senha incorreta"))).status).toBe(403);
    const pedido = recomecar(pessoa, vault_id, senha);
    await ambiente.comoAdmin(`
      CREATE FUNCTION falhar_recomeco_sintetico() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'falha sintética'; END $$;
      CREATE TRIGGER falhar_recomeco_sintetico AFTER DELETE ON vaults
      FOR EACH ROW EXECUTE FUNCTION falhar_recomeco_sintetico();
    `);
    try {
      expect((await pessoa.enviar(pedido)).status).toBeGreaterThanOrEqual(500);
      expect(
        await ambiente.comoAdmin("SELECT 1 FROM vault_items WHERE owner_id = $1", [pessoa.titular]),
      ).toHaveLength(1);
      expect(
        await ambiente.comoAdmin("SELECT 1 FROM vaults WHERE owner_id = $1", [pessoa.titular]),
      ).toHaveLength(1);
      expect(
        await ambiente.comoAdmin("SELECT 1 FROM vault_retired_ids WHERE owner_id = $1", [
          pessoa.titular,
        ]),
      ).toEqual([]);
    } finally {
      await ambiente.comoAdmin(
        "DROP TRIGGER falhar_recomeco_sintetico ON vaults; DROP FUNCTION falhar_recomeco_sintetico()",
      );
    }
    const feito = await pessoa.enviar(pedido);
    expect(feito.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
    expect(JSON.stringify(feito.corpo)).not.toContain(senha);
    expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(senha);
    const recibos = await ambiente.comoAdmin(
      "SELECT receipt FROM operation_receipts WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(JSON.stringify(recibos)).not.toContain(senha);
    expect((await pessoa.enviar(pedido)).corpo.receipt).toEqual(feito.corpo.receipt);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vault_items WHERE owner_id = $1", [pessoa.titular]),
    ).toEqual([]);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vaults WHERE owner_id = $1", [pessoa.titular]),
    ).toEqual([]);
    expect(
      await ambiente.comoAdmin(
        "SELECT 1 FROM vault_retired_ids WHERE owner_id = $1 AND vault_id = $2",
        [pessoa.titular, vault_id],
      ),
    ).toHaveLength(1);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM accounts WHERE owner_id = $1", [pessoa.titular]),
    ).toHaveLength(1);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vaults WHERE owner_id = $1 AND vault_id = $2", [
        outro.pessoa.titular,
        outro.vault_id,
      ]),
    ).toHaveLength(1);
    expect((await pessoa.enviar(configurar(pessoa, vault_id))).corpo.receipt.code).toBe(
      "cofre_repetido",
    );
    expect(
      (
        await privada(pessoa, "listarItensDoCofre", {
          vault_id,
          generation: 1,
          authorization: passe.corpo.authorization,
        })
      ).status,
    ).toBe(403);
  });

  it("recomeço avisa depois da gravação, uma vez, e falha de correio não desfaz", async () => {
    const senha = "senha sintética da conta para aviso";
    const pessoa = await contaComSenha(senha);
    const { vault_id } = await cofreConfirmado(pessoa);
    const avisados: string[] = [];
    const api = criarApi({
      ...ambiente.fontes,
      avisarSeguranca(titular) {
        avisados.push(titular);
        throw new Error("correio sintético indisponível");
      },
    });
    const pedido = recomecar(pessoa, vault_id, senha);
    const enviar = () =>
      api.tratar(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify(pedido),
        }),
      );
    const simultaneas = await Promise.all([enviar(), enviar()]);
    for (const resposta of simultaneas)
      expect(await resposta.json()).toMatchObject({ receipt: { result: "applied" } });
    expect(await (await enviar()).json()).toMatchObject({ receipt: { result: "applied" } });
    expect(avisados).toEqual([pessoa.titular]);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vaults WHERE owner_id = $1", [pessoa.titular]),
    ).toEqual([]);
  });

  it("limita por conta a senha de recomeço mesmo com identificadores inventados", async () => {
    const senha = "senha sintética da conta limitada";
    const pessoa = await contaComSenha(senha);
    const { vault_id } = await cofreConfirmado(pessoa);
    for (let n = 0; n < 5; n++) {
      expect(
        (await pessoa.enviar(recomecar(pessoa, ambiente.novoId(), "senha incorreta"))).status,
      ).toBe(403);
    }
    expect((await pessoa.enviar(recomecar(pessoa, vault_id, senha))).status).toBe(403);
    const tentativas = await ambiente.comoAdmin<{ resource_id: string; failures: number }>(
      "SELECT resource_id, failures FROM private_access_attempts WHERE owner_id = $1 AND channel = 'senhaDaConta'",
      [pessoa.titular],
    );
    expect(tentativas).toEqual([{ resource_id: pessoa.titular, failures: 5 }]);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vaults WHERE owner_id = $1", [pessoa.titular]),
    ).toHaveLength(1);
    const prazo = async () =>
      (
        await ambiente.comoAdmin<{ segundos: number }>(
          "SELECT extract(epoch FROM blocked_until - updated_at)::int AS segundos FROM private_access_attempts WHERE owner_id = $1 AND channel = 'senhaDaConta'",
          [pessoa.titular],
        )
      )[0]?.segundos;
    expect(await prazo()).toBe(60);
    const vencer = () =>
      ambiente.comoAdmin(
        "UPDATE private_access_attempts SET blocked_until = now() - interval '1 second' WHERE owner_id = $1 AND channel = 'senhaDaConta'",
        [pessoa.titular],
      );
    await vencer();
    expect((await pessoa.enviar(recomecar(pessoa, vault_id, "senha incorreta"))).status).toBe(403);
    expect((await pessoa.enviar(recomecar(pessoa, vault_id, senha))).status).toBe(403);
    expect(await prazo()).toBe(120);
    await vencer();
    expect((await pessoa.enviar(recomecar(pessoa, vault_id, senha))).corpo.receipt.result).toBe(
      "applied",
    );
  });

  it("pedidos simultâneos de recomeço só conferem cinco senhas por conta", async () => {
    const pessoa = await contaComSenha("senha sintética para concorrência");
    await cofreConfirmado(pessoa);
    const original = ambiente.identidade.verificarSenhaDaConta;
    if (!original) throw new Error("Conferência de senha ausente.");
    let conferidas = 0;
    const api = criarApi({
      ...ambiente.fontes,
      sessoes: {
        sessaoDe: ambiente.identidade.sessaoDe,
        async verificarSenhaDaConta(titular, digitada) {
          conferidas++;
          return original(titular, digitada);
        },
      },
    });
    const respostas = await Promise.all(
      Array.from({ length: 20 }, () =>
        api.tratar(
          new Request(`${ORIGEM}/api/v1/comandos`, {
            method: "POST",
            headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
            body: JSON.stringify(recomecar(pessoa, ambiente.novoId(), "senha incorreta")),
          }),
        ),
      ),
    );
    expect(respostas.every((resposta) => resposta.status === 403)).toBe(true);
    expect(conferidas).toBe(5);
  });

  it("a confirmação transacional não aceita senha e sessão de outra conta", async () => {
    const senha = "senha sintética da conta A isolada";
    const pessoa = await contaComSenha(senha);
    const outra = await ambiente.pessoa();
    const conferir = ambiente.identidade.verificarSenhaDaConta;
    if (!conferir) throw new Error("Conferência de senha ausente.");
    const derivado = await conferir(pessoa.titular, senha);
    const sessao = await ambiente.identidade.sessaoDe(
      new Request(ORIGEM, { headers: pessoa.cabecalhos }),
      ambiente.relogio.agora(),
      { renovar: false },
    );
    expect(derivado).toBeTruthy();
    expect(sessao?.idDaSessao).toBeTruthy();
    const resultado = await ambiente.banco.comoPessoa(
      outra.titular,
      async (banco) =>
        (
          await sql<{ correta: boolean }>`SELECT public.confirmar_credencial_da_escrita(
        ${derivado}, ${sessao?.idDaSessao}::uuid, NULL, NULL, NULL
      ) AS correta`.execute(banco)
        ).rows,
    );
    expect(resultado).toEqual([{ correta: false }]);
  });

  it("troca da senha da conta durante a confirmação impede o recomeço", async () => {
    const senha = "senha sintética anterior da conta";
    const pessoa = await contaComSenha(senha);
    const outra = await ambiente.pessoa();
    const { vault_id } = await cofreConfirmado(pessoa);
    const original = ambiente.identidade.verificarSenhaDaConta;
    if (!original) throw new Error("Conferência de senha ausente.");
    const api = criarApi({
      ...ambiente.fontes,
      sessoes: {
        sessaoDe: ambiente.identidade.sessaoDe,
        async verificarSenhaDaConta(titular, digitada) {
          const derivado = await original(titular, digitada);
          await ambiente.comoAdmin(
            `UPDATE identity.account SET password = (
          SELECT password FROM identity.account WHERE "userId" = $2 AND "providerId" = 'credential'
        ) WHERE "userId" = $1 AND "providerId" = 'credential'`,
            [titular, outra.titular],
          );
          return derivado;
        },
      },
    });
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(recomecar(pessoa, vault_id, senha)),
      }),
    );
    expect(resposta.status).toBe(403);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vaults WHERE owner_id = $1 AND vault_id = $2", [
        pessoa.titular,
        vault_id,
      ]),
    ).toHaveLength(1);
  });

  it("encerrar o Mac durante a confirmação impede o recomeço", async () => {
    const senha = "senha sintética para o aparelho encerrado";
    const pessoa = await contaComSenha(senha);
    const { vault_id } = await cofreConfirmado(pessoa);
    const aparelho = await mac(ambiente).entrar(pessoa);
    const original = ambiente.identidade.verificarSenhaDaConta;
    if (!original) throw new Error("Conferência de senha ausente.");
    const api = criarApi({
      ...ambiente.fontes,
      sessoes: {
        sessaoDe: ambiente.identidade.sessaoDe,
        async verificarSenhaDaConta(titular, digitada) {
          const derivado = await original(titular, digitada);
          await ambiente.identidade.aparelhos.encerrar(titular, "app-mac", aparelho.aparelho);
          return derivado;
        },
      },
    });
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { authorization: `Bearer ${aparelho.acesso}`, "content-type": "application/json" },
        body: JSON.stringify(recomecar(pessoa, vault_id, senha)),
      }),
    );
    expect(resposta.status).toBe(403);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vaults WHERE owner_id = $1 AND vault_id = $2", [
        pessoa.titular,
        vault_id,
      ]),
    ).toHaveLength(1);
  });

  it("o Mac de primeira parte pode confirmar a senha da conta no recomeço", async () => {
    const senha = "senha sintética da conta no Mac";
    const pessoa = await contaComSenha(senha);
    const { vault_id } = await cofreConfirmado(pessoa);
    const aparelho = await mac(ambiente).entrar(pessoa);
    // A suíte registra contato em março, mas a reconferência usa o relógio real do banco.
    // Simula um aparelho realmente ativo sem enfraquecer a regra de expiração.
    await ambiente.comoAdmin(
      "UPDATE identity.device SET last_contact_at = clock_timestamp() WHERE owner_id = $1 AND id = $2",
      [pessoa.titular, aparelho.aparelho],
    );
    const pedido = recomecar(pessoa, vault_id, senha);
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { authorization: `Bearer ${aparelho.acesso}`, "content-type": "application/json" },
        body: JSON.stringify(pedido),
      }),
    );
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toMatchObject({ receipt: { result: "applied" } });
  });

  it("Mac sem contato no prazo real não confirma o recomeço", async () => {
    const senha = "senha sintética da conta para aparelho vencido";
    const pessoa = await contaComSenha(senha);
    const { vault_id } = await cofreConfirmado(pessoa);
    const aparelho = await mac(ambiente).entrar(pessoa);
    await ambiente.comoAdmin(
      "UPDATE identity.device SET last_contact_at = clock_timestamp() - interval '31 days' WHERE owner_id = $1 AND id = $2",
      [pessoa.titular, aparelho.aparelho],
    );
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { authorization: `Bearer ${aparelho.acesso}`, "content-type": "application/json" },
        body: JSON.stringify(recomecar(pessoa, vault_id, senha)),
      }),
    );
    expect(resposta.status).toBe(403);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vaults WHERE owner_id = $1", [pessoa.titular]),
    ).toHaveLength(1);
  });

  it("dois Macs ativos da mesma conta têm passes próprios e fecham juntos", async () => {
    const { pessoa, vault_id } = await cofreConfirmado();
    const primeiro = await mac(ambiente).entrar(pessoa);
    const segundo = await mac(ambiente).entrar(pessoa);
    expect(primeiro.aparelho).not.toBe(segundo.aparelho);
    const pedir = async (acesso: string, nome: string, dados: object) => {
      const resposta = await ambiente.api.tratar(
        new Request(`${ORIGEM}/api/v1/privadas/${nome}`, {
          method: "POST",
          headers: { authorization: `Bearer ${acesso}`, "content-type": "application/json" },
          body: JSON.stringify(dados),
        }),
      );
      return { status: resposta.status, corpo: await resposta.json() };
    };
    const prova = "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk";
    const via = { vault_id, generation: 1, proof: prova };
    const a = await pedir(primeiro.acesso, "pedirPasseDoCofre", via);
    const b = await pedir(segundo.acesso, "pedirPasseDoCofre", via);
    expect([a.status, b.status]).toEqual([200, 200]);
    const receberPasse = z.object({ authorization: z.string() });
    const passeA = receberPasse.parse(a.corpo).authorization;
    const passeB = receberPasse.parse(b.corpo).authorization;
    expect(passeA).not.toEqual(passeB);
    const leitura = (authorization: string) => ({ vault_id, generation: 1, authorization });
    expect((await pedir(primeiro.acesso, "listarItensDoCofre", leitura(passeA))).status).toBe(200);
    expect((await pedir(segundo.acesso, "listarItensDoCofre", leitura(passeB))).status).toBe(200);
    expect((await pedir(segundo.acesso, "listarItensDoCofre", leitura(passeA))).status).toBe(403);
    expect((await pedir(primeiro.acesso, "bloquearCofre", leitura(passeA))).status).toBe(200);
    expect((await pedir(segundo.acesso, "listarItensDoCofre", leitura(passeB))).status).toBe(403);
  });

  it("abre cada via só com verificador e emite passe apenas pela prova própria", async () => {
    const { pessoa, vault_id } = await cofreConfirmado();
    const vetor = vetores.cofres.a;
    for (const [nome, via] of [
      ["abrirCofrePorSenha", vetor.senha],
      ["abrirCofrePorRecuperacao", vetor.recuperacao],
    ] as const) {
      const resposta = await privada(pessoa, nome, { vault_id, verifier: via.verifier });
      expect(resposta.status).toBe(200);
      expect(resposta.corpo).toEqual({
        request_id: expect.any(String),
        data: { envelope: via.envelope },
      });
      expect(JSON.stringify(resposta.corpo)).not.toContain("authorization");
    }
    const proof = "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk";
    const negada = await privada(pessoa, "pedirPasseDoCofre", {
      vault_id,
      generation: 1,
      proof: vetor.senha.verifier,
    });
    expect(negada.status).toBe(403);
    const pedido = { vault_id, generation: 1, proof };
    const um = await privada(pessoa, "pedirPasseDoCofre", pedido);
    const dois = await privada(pessoa, "pedirPasseDoCofre", pedido);
    expect(um.status).toBe(200);
    expect(um.corpo.authorization).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(dois.corpo.authorization).not.toBe(um.corpo.authorization);
    const bloqueio = { vault_id, generation: 1, authorization: um.corpo.authorization };
    expect((await privada(pessoa, "bloquearCofre", bloqueio)).status).toBe(200);
    expect(
      (
        await privada(pessoa, "bloquearCofre", {
          ...bloqueio,
          authorization: dois.corpo.authorization,
        })
      ).status,
    ).toBe(403);
    expect((await privada(pessoa, "pedirPasseDoCofre", { ...pedido, generation: 2 })).status).toBe(
      403,
    );
  });

  it("limita tentativas por via e não devolve envelope de outra conta ou cofre pendente", async () => {
    const { pessoa, vault_id } = await cofreConfirmado();
    const outra = await ambiente.pessoa();
    lista.add(outra.titular);
    const pendente = ambiente.novoId();
    await outra.enviar(configurar(outra, pendente));
    const errada = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    for (let n = 0; n < 6; n++) {
      expect(
        (await privada(pessoa, "abrirCofrePorSenha", { vault_id, verifier: errada })).status,
      ).toBe(403);
    }
    expect(
      (
        await privada(pessoa, "abrirCofrePorSenha", {
          vault_id,
          verifier: vetores.cofres.a.senha.verifier,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await privada(pessoa, "abrirCofrePorRecuperacao", {
          vault_id,
          verifier: vetores.cofres.a.recuperacao.verifier,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await privada(outra, "abrirCofrePorSenha", {
          vault_id,
          verifier: vetores.cofres.a.senha.verifier,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await privada(outra, "abrirCofrePorSenha", {
          vault_id: pendente,
          verifier: vetores.cofres.a.senha.verifier,
        })
      ).status,
    ).toBe(403);
  });

  it.each([
    { nome: "web", canal: "web", doAplicativo: true, geral: true },
    { nome: "Mac reconhecido", canal: "mac", doAplicativo: true, geral: false },
    { nome: "Mac de fora", canal: "mac", doAplicativo: false, geral: false },
    { nome: "Timbro", canal: "timbro", doAplicativo: false, geral: false },
    { nome: "agente", canal: "agente", doAplicativo: false, geral: false },
  ] as const)(
    "$nome respeita a origem da sessão nas três entradas da API",
    async ({ canal, doAplicativo, geral }) => {
      const pessoa = await ambiente.pessoa();
      lista.add(pessoa.titular);
      const sessao = {
        titular: pessoa.titular,
        canal,
        cliente: "sintetico",
        doAplicativo,
        capacidades: geral
          ? ("todas" as const)
          : new Set(["conta.ler", "configurarCofre", "confirmarCofre", "situacaoDoCofre"]),
      };
      const api = criarApi({
        ...ambiente.fontes,
        modulos: [...ambiente.fontes.modulos, CONTA],
        sessoes: { sessaoDe: async () => sessao },
      });
      const pedido = configurar(pessoa);
      const consulta = (nome: string) => new Request(`${ORIGEM}/api/v1/consultas/${nome}`);
      const comando = (command: string) =>
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({ ...pedido, command }),
        });
      const adicional = (nome: string) =>
        api.tratar(consulta("minhaConta"), { consultasAdicionais: [nome] });
      if (doAplicativo) {
        expect((await api.tratar(consulta("situacaoDoCofre"))).status).toBe(200);
        expect((await adicional("situacaoDoCofre")).status).toBe(200);
        expect(await (await api.tratar(comando("configurarCofre"))).json()).toMatchObject({
          receipt: { result: "applied" },
        });
        return;
      }
      const resumo = async (resposta: Response) => ({
        status: resposta.status,
        corpo: (await resposta.text()).replace(/"request_id":"[^"]+"/u, '"request_id":"-"'),
      });
      const inicio = ambiente.diagnosticos.length;
      expect(await resumo(await api.tratar(consulta("situacaoDoCofre")))).toEqual(
        await resumo(await api.tratar(consulta("consultaAusente"))),
      );
      const comandosPrivados = [
        "configurarCofre",
        "confirmarCofre",
        "recomecarCofre",
        "trocarCofrePorSenha",
        "trocarCofrePorRecuperacao",
      ];
      for (const nome of comandosPrivados) {
        expect(await resumo(await api.tratar(comando(nome)))).toEqual(
          await resumo(await api.tratar(comando("comandoAusente"))),
        );
      }
      expect(await resumo(await adicional("situacaoDoCofre"))).toEqual(
        await resumo(await adicional("consultaAusente")),
      );
      const nomes = ambiente.diagnosticos.slice(inicio).map(({ nome }) => nome);
      for (const privado of ["situacaoDoCofre", ...comandosPrivados]) {
        expect(nomes).not.toContain(privado);
      }
    },
  );

  it("fecha por padrão e responde igual a operações ausentes fora da lista", async () => {
    const resposta = await fora.consulta("situacaoDoCofre");
    expect(resposta.status).toBe(404);
    expect(resposta.corpo.error).toEqual((await fora.consulta("consultaAusente")).corpo.error);
    const inicio = ambiente.diagnosticos.length;
    const envelope = configurar(fora);
    const foraDaLista = await fora.enviar(envelope);
    const ausente = await fora.enviar({ ...envelope, command: "comandoAusente" });
    expect(foraDaLista.status).toBe(400);
    expect(foraDaLista.corpo.error).toEqual(ausente.corpo.error);
    expect(foraDaLista.corpo.receipt).toBeUndefined();
    expect(ambiente.diagnosticos.slice(inicio).map(({ nome }) => nome)).toEqual([null, null]);
    const fechada = criarApi({ ...ambiente.fontes, modulos: [criarCofreNoServidor()] });
    expect(
      (
        await fechada.tratar(
          new Request(`${ORIGEM}/api/v1/consultas/situacaoDoCofre`, {
            headers: a.cabecalhos,
          }),
        )
      ).status,
    ).toBe(404);
  });

  it("confirma só a configuração atual e invalida a chave anterior na retomada", async () => {
    expect((await a.consulta("situacaoDoCofre")).corpo.data).toEqual({ state: "empty" });
    const antigo = ambiente.novoId();
    const atual = ambiente.novoId();
    const primeira = configurar(a, antigo);
    const segunda = configurar(a, atual);
    const gravacao = await a.enviar(primeira);
    expect(gravacao.corpo.receipt).toMatchObject({ result: "applied", version: 1 });
    expect((await a.enviar(primeira)).corpo.receipt).toEqual(gravacao.corpo.receipt);
    expect((await a.consulta("situacaoDoCofre")).corpo.data).toEqual({
      vault_id: antigo,
      format: 1,
      kdf: vetores.kdf,
      password_salt: vetores.cofres.a.senha.salt,
      state: "unconfirmed",
      revision: 1,
      generation: 1,
    });
    expect((await a.enviar(segunda)).corpo.receipt).toMatchObject({ result: "applied" });
    expect((await confirmar(a, primeira.entity_id, antigo)).corpo.receipt).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
    expect((await a.enviar(configurar(a, antigo))).corpo.receipt.code).toBe("cofre_repetido");
    expect((await a.enviar(configurar(a, atual))).corpo.receipt.code).toBe("cofre_repetido");
    expect((await confirmar(a, segunda.entity_id, atual, 2)).corpo.receipt.result).not.toBe(
      "applied",
    );
    expect((await b.consulta("situacaoDoCofre")).corpo.data).toEqual({ state: "empty" });
    expect((await confirmar(b, segunda.entity_id, atual)).corpo.receipt.code).toBe(
      "nao_encontrado",
    );
    expect((await a.consulta("situacaoDoCofre")).corpo.data.state).toBe("unconfirmed");
    expect((await confirmar(a, segunda.entity_id, atual)).corpo.receipt).toMatchObject({
      result: "applied",
      version: 2,
    });
    expect((await a.consulta("situacaoDoCofre")).corpo.data.state).toBe("confirmed");
    expect((await a.enviar(configurar(a))).corpo.receipt.code).toBe("cofre_ja_existe");
    expect(
      await ambiente.comoAdmin("SELECT vault_id FROM vault_retired_ids WHERE owner_id = $1", [
        a.titular,
      ]),
    ).toEqual([{ vault_id: antigo }]);
  });

  it("a exclusão limpa as configurações e os identificadores aposentados daquela conta", async () => {
    const pessoa = await ambiente.pessoa();
    lista.add(pessoa.titular);
    await pessoa.enviar(configurar(pessoa));
    await pessoa.enviar(configurar(pessoa));
    const outra = await ambiente.pessoa();
    lista.add(outra.titular);
    await outra.enviar(configurar(outra));
    const { dadosDaConta } = criarCofreNoServidor();
    expect(dadosDaConta.soNoAplicativo).toBe(true);
    expect(dadosDaConta.motivoDaExclusao).toBeTruthy();
    await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      dadosDaConta.excluirDoTitular({
        banco,
        titular: pessoa.titular,
        fuso: fuso("UTC"),
        agora: ambiente.relogio.agora(),
      }),
    );
    expect((await pessoa.consulta("situacaoDoCofre")).corpo.data).toEqual({ state: "empty" });
    expect((await outra.consulta("situacaoDoCofre")).corpo.data.state).toBe("unconfirmed");
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vault_retired_ids WHERE owner_id = $1", [
        pessoa.titular,
      ]),
    ).toEqual([]);
  });
});
