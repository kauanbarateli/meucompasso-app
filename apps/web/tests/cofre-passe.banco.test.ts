/** Regressão do passe vencido e do bloqueio entre abas, com dados sintéticos. */
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import vetores from "../../../docs/provas/PR-08/vetores/cofre-v1.json" with { type: "json" };
import { CONTA } from "../servidor/montagem.ts";

const PROVA = "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk";
let ambiente: Ambiente;
let pessoa: Pessoa;
let vault_id: string;

async function chamar(caminho: string, dados: object) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/${caminho}`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(dados),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}
const passe = async () =>
  (await chamar("privadas/pedirPasseDoCofre", { vault_id, generation: 1, proof: PROVA })).corpo
    .authorization as string;

function criar() {
  const envelope = Buffer.alloc(285, 7);
  envelope[0] = 1;
  const campos = {
    vault_id,
    generation: 1,
    envelope: envelope.toString("base64url"),
    deleted: false,
  };
  return pessoa.envelope("criarItemDoCofre", {
    entity_id: ambiente.novoId(),
    changes: Object.fromEntries(Object.entries(campos).map(([nome, next]) => [nome, { next }])),
  });
}

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [criarCofreNoServidor(() => true)], conta: CONTA });
  pessoa = await ambiente.pessoa();
  vault_id = ambiente.novoId();
  const { a } = vetores.cofres;
  const configurar = pessoa.envelope("configurarCofre", {
    changes: Object.fromEntries(
      Object.entries({
        vault_id,
        format: vetores.format,
        kdf: vetores.kdf,
        password_salt: a.senha.salt,
        password_envelope: a.senha.envelope,
        password_verifier_hash: a.senha.verifier_hash,
        recovery_envelope: a.recuperacao.envelope,
        recovery_verifier_hash: a.recuperacao.verifier_hash,
        key_proof_hash: a.key_proof_hash,
        pass_proof_hash: "d51hZOCXp3K0LrgaFfGtPTXAODGxDqxq3Ic8tvq0yHU",
      }).map(([campo, next]) => [campo, { next }]),
    ),
  });
  expect((await pessoa.enviar(configurar)).corpo.receipt.result).toBe("applied");
  const confirmado = await pessoa.comando("confirmarCofre", {
    entity_id: configurar.entity_id,
    observed_version: 1,
    changes: {
      vault_id: { seen: vault_id, next: vault_id },
      revision: { seen: 1, next: 1 },
      state: { seen: "unconfirmed", next: "confirmed" },
    },
  });
  expect(confirmado.corpo.receipt.result).toBe("applied");
});
afterAll(() => ambiente?.fechar());

it("cinco minutos sem pedido: o mesmo envio é recusado sempre, e só um passe novo o salva", async () => {
  const authorization = await passe();
  await ambiente.comoAdmin(
    "UPDATE private_access_passes SET expires_at = now() - interval '1 second' WHERE owner_id = $1",
    [pessoa.titular],
  );
  const operacao = criar();
  for (let vez = 0; vez < 3; vez++) {
    const { status, corpo } = await chamar("comandos", { ...operacao, authorization });
    expect([status, corpo.error.code]).toEqual([403, "sem_permissao"]);
  }
  // O conserto cabe na tela: a mesma operação, com passe novo, entra uma vez só.
  const salva = await chamar("comandos", { ...operacao, authorization: await passe() });
  expect(salva.corpo.receipt).toMatchObject({ result: "applied", version: 1 });
});

it("bloquear em uma aba derruba o passe da outra, que está editando", async () => {
  const [editando, saindo] = [await passe(), await passe()];
  await chamar("privadas/bloquearCofre", { vault_id, generation: 1, authorization: saindo });
  const { status } = await chamar("comandos", { ...criar(), authorization: editando });
  expect(status).toBe(403);
});
