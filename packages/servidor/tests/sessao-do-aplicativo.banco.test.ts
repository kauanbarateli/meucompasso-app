/**
 * Operação só do aplicativo: quem passa é o cookie da web e o app instalado da lista fechada,
 * com aparelho vivo. O canal não serve de prova.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { definirServidor } from "../modulo.ts";
import { mac } from "./aparelhos-apoio.ts";
import { abrirAnotacoes, anotacoes, novaAnotacao } from "./apoio.ts";
import { prepararAutorizacao } from "./autorizacao-apoio.ts";

let ambiente: Ambiente;
let app: ReturnType<typeof mac>;

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  app = mac(ambiente);
});
afterAll(() => ambiente?.fechar());

const { capacidade: _escrever, ...criacao } = anotacoes.comandos.criarAnotacao;
const { capacidade: _ler, ...leitura } = anotacoes.consultas.listaDeAnotacoes;

const api = () =>
  criarApi({
    ...ambiente.fontes,
    sessoes: ambiente.identidade,
    modulos: [
      definirServidor({
        ...anotacoes,
        comandos: { criarPrivado: { ...criacao, soNoAplicativo: true } },
        consultas: { listaPrivada: { ...leitura, soNoAplicativo: true } },
      }),
    ],
  });

const com = (acesso: string) => ({ authorization: `Bearer ${acesso}` });

async function ler(cabecalhos: Record<string, string>) {
  const resposta = await api().tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaPrivada`, { headers: cabecalhos }),
  );
  const corpo = (await resposta.json()) as { error?: { code: string } };
  return { status: resposta.status, codigo: corpo.error?.code };
}

async function gravar(pessoa: Pessoa, cabecalhos: Record<string, string>) {
  const resposta = await api().tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(pessoa.envelope("criarPrivado", novaAnotacao("Nota sintética"))),
    }),
  );
  const corpo = (await resposta.json()) as {
    receipt?: { result: string };
    error?: { code: string };
  };
  return { status: resposta.status, codigo: corpo.error?.code, resultado: corpo.receipt?.result };
}

const sessaoDe = (cabecalhos: Record<string, string>) =>
  ambiente.identidade.sessaoDe(
    new Request(`${ORIGEM}/api/v1/consultas/listaPrivada`, { headers: cabecalhos }),
    ambiente.relogio.agora(),
  );

it("o Mac da lista e o cookie da web leem e gravam", async () => {
  const pessoa = await ambiente.pessoa();
  const { acesso } = await app.entrar(pessoa);

  for (const cabecalhos of [com(acesso), pessoa.cabecalhos]) {
    expect(await sessaoDe(cabecalhos)).toMatchObject({ doAplicativo: true });
    expect(await gravar(pessoa, cabecalhos)).toMatchObject({ status: 200, resultado: "applied" });
    expect((await ler(cabecalhos)).status).toBe(200);
  }
});

it("cliente de fora com o canal do Mac gravado à força não passa", async () => {
  const fluxo = await prepararAutorizacao(ambiente);
  const codigo = (await fluxo.obterCodigo()).searchParams.get("code") ?? "";
  const troca = (await (await fluxo.trocar(codigo)).json()) as { access_token?: string };
  const cabecalhos = com(troca.access_token ?? "");

  expect(await sessaoDe(cabecalhos)).toMatchObject({ canal: "mac", doAplicativo: false });
  // Para quem é de fora a operação não existe, tenha a conta o que tiver.
  expect(await ler(cabecalhos)).toEqual({ status: 404, codigo: "nao_encontrado" });
  expect(await gravar(fluxo.a, cabecalhos)).toMatchObject({ status: 400, codigo: "invalido" });
});

const PERDAS: [string, (pessoa: Pessoa, aparelho: string) => Promise<unknown>][] = [
  [
    "aparelho encerrado",
    (pessoa, aparelho) =>
      ambiente.identidade.aparelhos.encerrar(pessoa.titular, "app-mac", aparelho),
  ],
  [
    "geração antiga",
    (pessoa) =>
      ambiente.comoAdmin(
        "UPDATE identity.device SET generation = generation + 1 WHERE owner_id = $1",
        [pessoa.titular],
      ),
  ],
  [
    "concessão revogada",
    (pessoa) =>
      ambiente.comoAdmin(
        "UPDATE identity.authorized_client SET revoked_at = now() WHERE owner_id = $1",
        [pessoa.titular],
      ),
  ],
];

// Estes nem sessão têm: a recusa vem antes da operação.
it.each(PERDAS)("o Mac com %s não lê nem grava", async (_nome, perder) => {
  const pessoa = await ambiente.pessoa();
  const { acesso, aparelho } = await app.entrar(pessoa);
  expect((await ler(com(acesso))).status).toBe(200);

  await perder(pessoa, aparelho);

  expect(await ler(com(acesso))).toEqual({ status: 401, codigo: "sem_sessao" });
  expect(await gravar(pessoa, com(acesso))).toMatchObject({ status: 401, codigo: "sem_sessao" });
});

it("preserva recibo e efeito do primeiro envio ao revogar o acesso durante o lote", async () => {
  const pessoa = await ambiente.pessoa();
  const { acesso, aparelho } = await app.entrar(pessoa);
  const primeiro = pessoa.envelope("criarPrivado", novaAnotacao("Primeira"));
  const segundo = pessoa.envelope("criarPrivado", novaAnotacao("Segunda"));
  const enviar = (envelope: unknown) =>
    api().tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...com(acesso), origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(envelope),
      }),
    );

  const aceita = await enviar(primeiro);
  expect(aceita.status).toBe(200);
  await expect(aceita.json()).resolves.toMatchObject({
    receipt: { operation_id: primeiro.operation_id, result: "applied" },
  });
  await ambiente.identidade.aparelhos.encerrar(pessoa.titular, "app-mac", aparelho);
  const recusada = await enviar(segundo);
  expect(recusada.status).toBe(401);
  await expect(recusada.json()).resolves.toMatchObject({ error: { code: "sem_sessao" } });
  expect(
    await ambiente.comoAdmin(
      "SELECT operation_id FROM operation_receipts WHERE owner_id = $1 ORDER BY recorded_at",
      [pessoa.titular],
    ),
  ).toEqual([{ operation_id: primeiro.operation_id }]);
});
