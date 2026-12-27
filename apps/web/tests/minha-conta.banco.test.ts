/**
 * `minhaConta`: nome, e-mail e fuso da pessoa da sessão, e de mais ninguém. O nome e o e-mail
 * saem do esquema da identidade por uma função do banco, a única porta do papel da pessoa.
 */
import { criarApi } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let emailDeA: string;
let emailDeB: string;

const batizar = async (pessoa: Pessoa, nome: string) => {
  const [linha] = await ambiente.comoAdmin<{ email: string }>(
    `UPDATE identity."user" SET name = $2 WHERE id = $1 RETURNING email`,
    [pessoa.titular, nome],
  );
  return linha?.email ?? "";
};

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa({ fuso: "America/Manaus" });
  b = await ambiente.pessoa({ fuso: "Europe/Lisbon" });
  emailDeA = await batizar(a, "Ana Sintética");
  emailDeB = await batizar(b, "Bruno Sintético");
});
afterAll(() => ambiente?.fechar());

/** Uma transação no papel pedido, como o serviço a abre, com o titular que se quiser. */
async function noPapel(papel: string, titular: string | null, texto: string) {
  const conexao = await ambiente.banco.conexoes.connect();
  try {
    await conexao.query("BEGIN");
    await conexao.query(`SET LOCAL ROLE ${papel}`);
    if (titular) await conexao.query("SELECT set_config('app.owner_id', $1, true)", [titular]);
    return (await conexao.query(texto)).rows;
  } finally {
    await conexao.query("ROLLBACK");
    conexao.release();
  }
}

const PERFIL = "SELECT * FROM current_owner_profile()";

it("cada pessoa recebe o próprio nome, e-mail e fuso", async () => {
  expect((await a.consulta("minhaConta")).corpo.data).toEqual({
    nome: "Ana Sintética",
    email: emailDeA,
    emailConfirmado: false,
    trocaEmailPendente: false,
    fuso: "America/Manaus",
    aparencia: { theme: "sistema", transparency: true, reduce_motion: false, version: 1 },
  });
  expect((await b.consulta("minhaConta")).corpo.data).toEqual({
    nome: "Bruno Sintético",
    email: emailDeB,
    emailConfirmado: false,
    trocaEmailPendente: false,
    fuso: "Europe/Lisbon",
    aparencia: { theme: "sistema", transparency: true, reduce_motion: false, version: 1 },
  });
});

it("não há parâmetro que escolha a pessoa", async () => {
  const resposta = await b.consulta("minhaConta", { id: a.titular, titular: a.titular });

  expect(JSON.stringify(resposta.corpo)).not.toContain(emailDeA);
  expect(resposta.corpo.data.email).toBe(emailDeB);
});

it("a função devolve só nome e e-mail, só do titular, e nada sem ele", async () => {
  expect(await noPapel("app_person", a.titular, PERFIL)).toEqual([
    { name: "Ana Sintética", email: emailDeA },
  ]);
  expect(await noPapel("app_person", null, PERFIL)).toEqual([]);
});

it.each(["app_person", "app_worker"])("%s não lê a tabela da identidade", async (papel) => {
  await expect(noPapel(papel, a.titular, `SELECT * FROM identity."user"`)).rejects.toMatchObject({
    code: "42501",
  });
});

it("só o papel da pessoa executa a função", async () => {
  await expect(noPapel("app_worker", a.titular, PERFIL)).rejects.toMatchObject({ code: "42501" });
  const [funcao] = await ambiente.comoAdmin(
    `SELECT prosecdef AS definidora, proconfig AS configuracao,
            (SELECT array_agg(grantee::regrole::text ORDER BY 1) FROM aclexplode(proacl)
              WHERE privilege_type = 'EXECUTE' AND grantee <> proowner) AS executam
       FROM pg_proc WHERE oid = 'public.current_owner_profile()'::regprocedure`,
  );
  expect(funcao).toEqual({
    definidora: true,
    configuracao: ["search_path=pg_catalog, pg_temp"],
    executam: ["app_person"],
  });
});

it("cliente autorizado sem a capacidade da conta não lê", async () => {
  const api = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "agente",
        cliente: "cliente-sintetico",
        doAplicativo: false,
        capacidades: new Set(["tarefas.ler", "tarefas.escrever"]),
      }),
    },
  });

  const resposta = await api.tratar(new Request(`${ORIGEM}/api/v1/consultas/minhaConta`));

  expect(resposta.status).toBe(403);
  expect(await resposta.text()).not.toContain(emailDeA);
});

it("nome e e-mail não vão para o diagnóstico", async () => {
  await a.consulta("minhaConta");

  const registrado = JSON.stringify(ambiente.diagnosticos);
  expect(registrado).toContain("minhaConta");
  expect(registrado).not.toContain(emailDeA);
  expect(registrado).not.toContain("Ana Sintética");
});

it("cada conta recebe somente o estado de confirmação do próprio endereço", async () => {
  await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
    a.titular,
  ]);
  try {
    expect((await a.consulta("minhaConta")).corpo.data.emailConfirmado).toBe(true);
    expect((await b.consulta("minhaConta")).corpo.data.emailConfirmado).toBe(false);
  } finally {
    await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = false WHERE id = $1', [
      a.titular,
    ]);
  }
});

it("não expõe o endereço interno de uma conta separada", async () => {
  await ambiente.comoAdmin('UPDATE identity."user" SET email = $2 WHERE id = $1', [
    a.titular,
    "aleatorio-sintetico@separada.invalid",
  ]);
  await ambiente.comoAdmin(
    "INSERT INTO identity.separated_access (user_id, separated_at, expires_at) VALUES ($1, now(), now() + interval '30 days')",
    [a.titular],
  );
  try {
    const resposta = await a.consulta("minhaConta");
    expect(resposta.corpo.data.email).toBeNull();
    expect(JSON.stringify(resposta.corpo)).not.toContain("@separada.invalid");
    expect((await b.consulta("minhaConta")).corpo.data.email).toBe(emailDeB);
  } finally {
    await ambiente.comoAdmin("DELETE FROM identity.separated_access WHERE user_id = $1", [
      a.titular,
    ]);
    await ambiente.comoAdmin('UPDATE identity."user" SET email = $2 WHERE id = $1', [
      a.titular,
      emailDeA,
    ]);
  }
});
