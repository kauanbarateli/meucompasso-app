/**
 * Prova entre contas das operações privadas do Cofre que só a dona tinha exercitado. A conta B
 * tenta primeiro, com sessão própria e pedido bem formado sobre o Cofre de A, e recebe o mesmo
 * código que para um Cofre que não existe; nada de A muda; depois A faz o pedido e ele funciona.
 * As duas contas usam os mesmos vetores: as provas de B valem, mas só no Cofre dela.
 */
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import vetores from "../../../docs/provas/PR-08/vetores/cofre-v1.json" with { type: "json" };
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { CONTA } from "../servidor/montagem.ts";
import { linhasDe, tabelasComTitular } from "./acesso-cruzado-apoio.ts";

const PROVA_DO_PASSE = "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk";
const vetor = vetores.cofres.a;
const lista = new Set<string>();
let ambiente: Ambiente;

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [criarCofreNoServidor((titular) => lista.has(titular))],
    conta: CONTA,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
});
afterAll(() => ambiente?.fechar());

interface Corpo {
  data?: unknown;
  authorization?: string;
  error?: { code: string };
}

async function privada(pessoa: Pessoa, nome: string, dados: object) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/privadas/${nome}`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(dados),
    }),
  );
  return { status: resposta.status, corpo: (await resposta.json()) as Corpo };
}

async function comCofre() {
  const pessoa = await ambiente.pessoa();
  lista.add(pessoa.titular);
  const vault_id = ambiente.novoId() as string;
  const pedido = pessoa.envelope("configurarCofre", {
    changes: Object.fromEntries(
      Object.entries({
        vault_id,
        format: vetores.format,
        kdf: vetores.kdf,
        password_salt: vetor.senha.salt,
        password_envelope: vetor.senha.envelope,
        password_verifier_hash: vetor.senha.verifier_hash,
        recovery_envelope: vetor.recuperacao.envelope,
        recovery_verifier_hash: vetor.recuperacao.verifier_hash,
        key_proof_hash: vetor.key_proof_hash,
        pass_proof_hash: "d51hZOCXp3K0LrgaFfGtPTXAODGxDqxq3Ic8tvq0yHU",
      }).map(([campo, next]) => [campo, { next }]),
    ),
  });
  expect((await pessoa.enviar(pedido)).corpo.receipt.result).toBe("applied");
  const confirmado = await pessoa.comando("confirmarCofre", {
    entity_id: pedido.entity_id,
    observed_version: 1,
    changes: {
      vault_id: { seen: vault_id, next: vault_id },
      revision: { seen: 1, next: 1 },
      state: { seen: "unconfirmed", next: "confirmed" },
    },
  });
  expect(confirmado.corpo.receipt.result).toBe("applied");
  return { pessoa, vault_id };
}

async function passe(pessoa: Pessoa, vault_id: string) {
  const resposta = await privada(pessoa, "pedirPasseDoCofre", {
    vault_id,
    generation: 1,
    proof: PROVA_DO_PASSE,
  });
  expect(resposta.status).toBe(200);
  return resposta.corpo.authorization as string;
}

const listar = (pessoa: Pessoa, vault_id: string, authorization: string) =>
  privada(pessoa, "listarItensDoCofre", { vault_id, generation: 1, authorization });

/** Recusa de B sobre o Cofre de A: igual à do Cofre que não existe, sem nada de A e sem efeito. */
async function recusadaComoAusente(
  dona: Pessoa,
  sobreA: () => ReturnType<typeof privada>,
  sobreNada: () => ReturnType<typeof privada>,
) {
  const linhas = async () => linhasDe(ambiente, await tabelasComTitular(ambiente), dona.titular);
  const antes = await linhas();
  const alheia = await sobreA();
  const ausente = await sobreNada();
  expect([alheia.status, alheia.corpo.error?.code]).toEqual([403, "sem_permissao"]);
  expect([ausente.status, ausente.corpo.error?.code]).toEqual([403, "sem_permissao"]);
  expect(alheia.corpo.data).toBeUndefined();
  expect(alheia.corpo.authorization).toBeUndefined();
  expect(await linhas()).toEqual(antes);
}

it("pedirPasseDoCofre: B, com a própria prova, não recebe passe do Cofre de A", async () => {
  const a = await comCofre();
  const b = await comCofre();
  const pedir = (pessoa: Pessoa, vault_id: string) =>
    privada(pessoa, "pedirPasseDoCofre", { vault_id, generation: 1, proof: PROVA_DO_PASSE });

  await recusadaComoAusente(
    a.pessoa,
    () => pedir(b.pessoa, a.vault_id),
    () => pedir(b.pessoa, ambiente.novoId()),
  );

  const daDona = await pedir(a.pessoa, a.vault_id);
  expect(daDona.status).toBe(200);
  expect(daDona.corpo.authorization).toEqual(expect.any(String));
  // A prova de B é boa: no Cofre dela, o mesmo pedido passa.
  expect((await pedir(b.pessoa, b.vault_id)).status).toBe(200);
});

it("abrirCofrePorRecuperacao: B não recebe o envelope de recuperação de A", async () => {
  const a = await comCofre();
  const b = await comCofre();
  const abrir = (pessoa: Pessoa, vault_id: string) =>
    privada(pessoa, "abrirCofrePorRecuperacao", {
      vault_id,
      verifier: vetor.recuperacao.verifier,
    });

  await recusadaComoAusente(
    a.pessoa,
    () => abrir(b.pessoa, a.vault_id),
    () => abrir(b.pessoa, ambiente.novoId()),
  );

  const daDona = await abrir(a.pessoa, a.vault_id);
  expect(daDona.status).toBe(200);
  expect(daDona.corpo.data).toEqual({ envelope: vetor.recuperacao.envelope });
  expect((await abrir(b.pessoa, b.vault_id)).status).toBe(200);
});

it("bloquearCofre: B não bloqueia o Cofre de A, nem com o passe de A na mão", async () => {
  const a = await comCofre();
  const b = await comCofre();
  const passeDeA = await passe(a.pessoa, a.vault_id);
  const passeDeB = await passe(b.pessoa, b.vault_id);
  const bloquear = (pessoa: Pessoa, vault_id: string, authorization: string) =>
    privada(pessoa, "bloquearCofre", { vault_id, generation: 1, authorization });

  for (const authorization of [passeDeB, passeDeA])
    await recusadaComoAusente(
      a.pessoa,
      () => bloquear(b.pessoa, a.vault_id, authorization),
      () => bloquear(b.pessoa, ambiente.novoId(), authorization),
    );
  expect((await listar(a.pessoa, a.vault_id, passeDeA)).status).toBe(200);
  expect((await listar(b.pessoa, b.vault_id, passeDeB)).status).toBe(200);

  expect((await bloquear(a.pessoa, a.vault_id, passeDeA)).status).toBe(200);
  expect((await listar(a.pessoa, a.vault_id, passeDeA)).status).toBe(403);
  expect((await listar(b.pessoa, b.vault_id, passeDeB)).status).toBe(200);
});
