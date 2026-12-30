import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { abrirAmbiente, ORIGEM } from "../../testes/ambiente.ts";
import { criarBanco } from "../banco.ts";
import { criarIdentidade } from "../identidade.ts";
import { contaDeTeste } from "./apoio.ts";

const SENHA_A = "Uma frase sintética para a conta A";
const SENHA_B = "Uma frase sintética para a conta B";
let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;

async function abrirAcesso(email: string, senha: string) {
  const titular = await ambiente.identidade.criarAcesso({ nome: "Pessoa sintética", email, senha });
  const cookie = await ambiente.identidade.entrar({ email, senha });
  return { titular, cookie };
}

let a: Awaited<ReturnType<typeof abrirAcesso>>;
let b: Awaited<ReturnType<typeof abrirAcesso>>;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [], conta: contaDeTeste });
  a = await abrirAcesso("a@exemplo.invalid", SENHA_A);
  b = await abrirAcesso("b@exemplo.invalid", SENHA_B);
});
afterAll(() => ambiente?.fechar());

const pedido = (headers?: Record<string, string>) =>
  new Request(`${ORIGEM}/confirmacao-sintetica`, {
    method: "POST",
    ...(headers && { headers }),
  });

const conferir = (senha: string, headers?: Record<string, string>) =>
  ambiente.identidade.confirmarSenha(pedido(headers), senha);

it("confirma a senha da sessão, inclusive em outra forma Unicode, e indica senha errada", async () => {
  const headers = { cookie: a.cookie };
  await expect(conferir(SENHA_A, headers)).resolves.toBe(true);
  await expect(conferir(SENHA_A.normalize("NFD"), headers)).resolves.toBe(true);
  await expect(conferir("outra senha sintética", headers)).resolves.toBe(false);
});

it("usa a conta B do cookie mesmo quando o pedido informa A", async () => {
  const headers = { cookie: b.cookie, "x-app-account": a.titular };
  await expect(conferir(SENHA_A, headers)).resolves.toBe(false);
  await expect(conferir(SENHA_B, headers)).resolves.toBe(true);
});

it("recusa senha acima do máximo e sessão sem cookie, vencida ou por token com códigos próprios", async () => {
  await expect(conferir("x".repeat(129), { cookie: a.cookie })).rejects.toMatchObject({
    codigo: "senha_longa",
  });
  await expect(conferir(SENHA_A)).rejects.toMatchObject({ codigo: "sem_sessao" });
  await expect(
    conferir(SENHA_A, { authorization: "Bearer token-sintetico" }),
  ).rejects.toMatchObject({
    codigo: "canal_nao_permitido",
  });
  const vencido = await abrirAcesso("vencido@exemplo.invalid", SENHA_A);
  await ambiente.comoAdmin(
    `UPDATE identity."session" SET "expiresAt" = now() - interval '1 day' WHERE "userId" = $1`,
    [vencido.titular],
  );
  await expect(conferir(SENHA_A, { cookie: vencido.cookie })).rejects.toMatchObject({
    codigo: "sem_sessao",
  });
});

it("a confirmação não renova a sessão, não abre outra e só devolve o resultado booleano", async () => {
  // Com menos de 29 dias restantes, a leitura comum renovaria o cookie e a linha.
  await ambiente.comoAdmin(
    `UPDATE identity."session" SET "expiresAt" = now() + interval '3 days' WHERE "userId" = $1`,
    [a.titular],
  );
  const sessoes = () =>
    ambiente.comoAdmin(`SELECT id, "expiresAt", "updatedAt" FROM identity."session" ORDER BY id`);
  const antes = await sessoes();
  await expect(conferir(SENHA_A, { cookie: a.cookie })).resolves.toBe(true);
  expect(await sessoes()).toEqual(antes);
  expect(await ambiente.comoAdmin("SELECT 1 FROM operation_receipts")).toEqual([]);
});

it("distingue falha do banco e não registra a senha", async () => {
  const banco = criarBanco(ambiente.configuracao("app_service"));
  const identidade = criarIdentidade({
    conexoes: banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
  });
  await banco.conexoes.end();
  const erro = vi.spyOn(console, "error").mockImplementation(() => {});
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await expect(
      identidade.confirmarSenha(pedido({ cookie: a.cookie }), SENHA_A),
    ).rejects.toMatchObject({ codigo: "indisponivel" });
    expect(erro).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  } finally {
    erro.mockRestore();
    log.mockRestore();
  }
});
