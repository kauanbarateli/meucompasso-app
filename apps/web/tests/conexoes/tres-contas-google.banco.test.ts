import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;

beforeEach(async () => {
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  bancada = await montarBancada(undefined, [provedorDoGoogle(google, google.transportar)]);
});
afterEach(() => bancada?.fechar());

async function ligar(pessoa: Pessoa, identidade: string) {
  const endereco = await bancada.abrir(pessoa, "google");
  return bancada.concluir(pessoa, "google", google.decidir(endereco, { conta: conta(identidade) }));
}

it("reserva a última vaga uma vez mesmo com pedidos simultâneos", async () => {
  const pessoa = await bancada.pessoa();
  await ligar(pessoa, "primeira");
  await ligar(pessoa, "segunda");
  const respostas = await Promise.all([
    bancada.iniciarNaApi(pessoa, "google"),
    bancada.iniciarNaApi(pessoa, "google"),
  ]);
  expect(respostas.map((r) => r.status).sort()).toEqual([200, 409]);
  const recusada = respostas.find((r) => r.status === 409);
  expect(await recusada?.json()).toMatchObject({ error: { code: "limite_de_contas" } });
  const aceita = respostas.find((r) => r.status === 200);
  if (!aceita) throw new Error("Faltou a autorização aceita.");
  const endereco = (await aceita.json()).data.endereco as string;
  expect(
    (
      await bancada.concluir(
        pessoa,
        "google",
        google.decidir(endereco, { conta: conta("terceira") }),
      )
    ).resultado,
  ).toBe("conectado");
  expect((await bancada.contas(pessoa)).conexoes).toHaveLength(3);
  expect((await bancada.iniciarNaApi(pessoa, "google")).status).toBe(409);
});

it("libera a reserva vencida e reconhece uma conta já conectada", async () => {
  const pessoa = await bancada.pessoa();
  const primeira = await ligar(pessoa, "primeira");
  await ligar(pessoa, "segunda");
  await bancada.abrir(pessoa, "google");
  bancada.ambiente.relogio.avancar(11 * 60_000);
  const endereco = await bancada.abrir(pessoa, "google");
  const repetida = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(endereco, { conta: conta("primeira") }),
  );
  expect(repetida).toEqual({ resultado: "ja_conectado", conexao: primeira.conexao as Id });
  expect((await bancada.contas(pessoa)).conexoes).toHaveLength(2);
  expect(google.chamadas.revogar).toBe(0);
});

it("desliga apenas a Agenda, apaga sua cópia e não revoga a conta Google", async () => {
  const pessoa = await bancada.pessoa();
  const outra = await bancada.pessoa();
  const conexao = (await ligar(pessoa, "primeira")).conexao as Id;
  await bancada.ambiente.comoAdmin(
    "INSERT INTO connection_permissions(owner_id, connection_id, permission) VALUES ($1, $2, 'outro_servico')",
    [pessoa.titular, conexao],
  );
  await bancada.ambiente.comoAdmin(
    "INSERT INTO google_calendars(owner_id,id,connection_id,external_id,name,changed_at,changed_channel) VALUES ($1,$2,$3,'agenda','Agenda',now(),'web')",
    [pessoa.titular, bancada.ambiente.novoId(), conexao],
  );
  const desligar = async (quem: Pessoa) => {
    const resposta = await bancada.api.tratar(
      new Request("http://localhost:3000/api/v1/comandos", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: quem.cookie,
          "x-app-account": quem.titular,
        },
        body: JSON.stringify({
          contract: "sync/v1",
          operation_id: bancada.ambiente.novoId(),
          entity_id: conexao,
          command: "desligarAgendaDoGoogle",
          after: null,
          observed_version: 1,
          created_at: bancada.ambiente.relogio.agora(),
          changes: { agenda_enabled: { seen: true, next: false } },
        }),
      }),
    );
    return (await resposta.json()).receipt;
  };
  expect(await desligar(outra)).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(await desligar(pessoa)).toMatchObject({ result: "applied" });
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_calendars WHERE owner_id = $1", [
      pessoa.titular,
    ]),
  ).toEqual([]);
  expect(
    await bancada.ambiente.comoAdmin(
      "SELECT permission FROM connection_permissions WHERE owner_id = $1 AND permission = 'outro_servico'",
      [pessoa.titular],
    ),
  ).toHaveLength(1);
  expect(google.chamadas.revogar).toBe(0);
  const parte = bancada.conexoes.modulo.dadosDaConta.partes?.find(
    (item) => item.tipo === "conexoes",
  );
  if (!parte) throw new Error("Faltou a parte das conexões.");
  const pagina = await bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    parte.ler(
      {
        banco,
        titular: pessoa.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: bancada.ambiente.relogio.agora(),
      },
      null,
      20,
    ),
  );
  expect(pagina.linhas).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: conexao,
        disabled_permissions: expect.arrayContaining(["consultar_calendarios"]),
      }),
    ]),
  );
  const parcial = await bancada.abrir(pessoa, "google", conexao);
  await bancada.concluir(
    pessoa,
    "google",
    google.decidir(parcial, { conta: conta("primeira"), escopos: ["openid", "email"] }),
  );
  const completa = await bancada.abrir(pessoa, "google", conexao);
  await bancada.concluir(pessoa, "google", google.decidir(completa, { conta: conta("primeira") }));
  const permissoes = await bancada.ambiente.comoAdmin(
    "SELECT permission, granted, disabled_at IS NOT NULL AS disabled FROM connection_permissions WHERE owner_id=$1 AND connection_id=$2 AND permission LIKE 'consultar_%' ORDER BY permission",
    [pessoa.titular, conexao],
  );
  expect(permissoes).toEqual([
    { permission: "consultar_calendarios", granted: true, disabled: true },
    { permission: "consultar_eventos", granted: true, disabled: true },
  ]);
  await bancada.executor.executar();
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_calendars WHERE owner_id=$1", [
      pessoa.titular,
    ]),
  ).toEqual([]);
});
