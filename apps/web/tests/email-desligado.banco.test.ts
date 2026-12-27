/** Remetente vazio desliga só o e-mail: o resto do serviço abre. Só dado sintético. */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

let ambiente: Ambiente;
const registros: string[] = [];

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("EMAIL_REMETENTE", "");
  vi.spyOn(console, "log").mockImplementation((linha) => void registros.push(String(linha)));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const enviar = (rota: (pedido: Request) => Promise<Response>, caminho: string, dados: object) =>
  rota(
    new Request(`${ORIGEM}/api/${caminho}`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(dados),
    }),
  );

it("com o remetente vazio, o cadastro abre e o diagnóstico diz o motivo", async () => {
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const criada = await enviar(cadastrar, "conta", {
    nome: "Pessoa sintética",
    email,
    senha: "trilha-sintetica-original",
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  const pedida = await enviar(recuperar, "recuperar-senha", { email });

  expect([criada.status, pedida.status]).toEqual([200, 200]);
  expect(montagem().correio).toBeNull();
  expect(registros).toContainEqual(expect.stringContaining('"codigo":"remetente_invalido"'));
});
