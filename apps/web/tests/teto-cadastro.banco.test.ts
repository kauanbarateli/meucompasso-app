import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as comecarOutra } from "../app/api/comecar-outra-conta/route.ts";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("CABECALHO_DE_REDE", "x-rede-confiavel");
  vi.stubEnv("DESAFIO_SIMULADO", "sim");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => {
  await montagem().assentarEntregas();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const dados = (email = `${crypto.randomUUID()}@exemplo.invalid`) => ({
  nome: "Pessoa sintética",
  email,
  senha: "trilha-sintetica-original",
  fuso: "UTC",
  aceite: textosAtuais(),
});
const enviar = (rota: (pedido: Request) => Promise<Response>, caminho: string, corpo: object) =>
  rota(
    new Request(`${ORIGEM}/api/${caminho}`, {
      method: "POST",
      headers: {
        origin: ORIGEM,
        "content-type": "application/json",
        "x-rede-confiavel": "203.0.113.211",
      },
      body: JSON.stringify(corpo),
    }),
  );

it("o teto diário reserva vagas em concorrência e não impede repetir uma conta existente", async () => {
  await ambiente.comoAdmin("DELETE FROM identity.registration_daily_slot");
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  vi.stubEnv("TETO_CADASTROS_24H", "2");
  const entradas = Array.from({ length: 5 }, () => dados());
  try {
    const respostas = await Promise.all(
      entradas.map((entrada) => enviar(cadastrar, "conta", entrada)),
    );
    expect(respostas.filter((resposta) => resposta.status === 200)).toHaveLength(2);
    expect(respostas.filter((resposta) => resposta.status === 503)).toHaveLength(3);
    const existente = entradas[respostas.findIndex((resposta) => resposta.status === 200)];
    if (!existente) throw new Error("Conta sintética não encontrada.");
    expect((await enviar(cadastrar, "conta", existente)).status).toBe(200);
  } finally {
    vi.stubEnv("TETO_CADASTROS_24H", "0");
  }
});

it("o teto é conferido antes de separar o endereço ainda não confirmado", async () => {
  await ambiente.comoAdmin("DELETE FROM identity.registration_daily_slot");
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
  const original = dados();
  const criada = await enviar(cadastrar, "conta", original);
  expect(criada.status).toBe(200);
  const titular = (await criada.json()).data.conta as string;
  await montagem().assentarEntregas();
  const token = await montagem().identidade.disputa.emitir(
    original.email,
    montagem().relogio.agora(),
  );
  if (!token) throw new Error("Prova sintética indisponível.");
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  vi.stubEnv("TETO_CADASTROS_24H", "1");
  try {
    expect((await enviar(cadastrar, "conta", dados())).status).toBe(200);
    const resposta = await enviar(comecarOutra, "comecar-outra-conta", {
      token,
      nome: "Outra pessoa sintética",
      senha: "outra-senha-sintetica-longa",
      fuso: "UTC",
      aceite: textosAtuais(),
    });
    expect(resposta.status).toBe(503);
    const [registro] = await ambiente.comoAdmin<{ email: string }>(
      'SELECT email FROM identity."user" WHERE id = $1',
      [titular],
    );
    expect(registro?.email).toBe(original.email);
  } finally {
    vi.stubEnv("TETO_CADASTROS_24H", "0");
  }
});
