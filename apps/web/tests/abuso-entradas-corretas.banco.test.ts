/**
 * Medida opcional, com dados sintéticos: 25 entradas sequenciais e uma rajada de 20 entradas
 * corretas com as primeiras conferências retidas. A rajada mede o pior caso de reservas em curso.
 * MEDIR_ENTRADAS_CORRETAS=1 pnpm vitest run apps/web/tests/abuso-entradas-corretas.banco.test.ts --maxWorkers=1
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as entrar } from "../app/api/entrar/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

const SENHA = "trilha-sintetica-original";
const REDE = "203.0.113.201";
const enviar = (rota: (pedido: Request) => Promise<Response>, caminho: string, dados: object) =>
  rota(
    new Request(`${ORIGEM}/api/${caminho}`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json", "x-rede-medida": REDE },
      body: JSON.stringify(dados),
    }),
  );

describe.skipIf(process.env.MEDIR_ENTRADAS_CORRETAS !== "1")("medida de entradas corretas", () => {
  let ambiente: Ambiente;
  beforeAll(async () => {
    ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
    const { host, port, user, database } = ambiente.configuracao("app_service");
    vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
    vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
    vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
    vi.stubEnv("APP_ORIGEM", ORIGEM);
    vi.stubEnv("CABECALHO_DE_REDE", "x-rede-medida");
    vi.stubEnv("LIMITE_SENHA_TENTATIVAS", "10");
    vi.stubEnv("LIMITE_SENHA_AGREGADO", "10");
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

  it("mede entradas sequenciais e concorrentes sem estender a espera depois do sucesso", {
    timeout: 180_000,
  }, async () => {
    vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
    const email = `${crypto.randomUUID()}@exemplo.invalid`;
    const criada = await enviar(cadastrar, "conta", {
      nome: "Pessoa sintética",
      email,
      senha: SENHA,
      fuso: "UTC",
      aceite: textosAtuais(),
    });
    expect(criada.status).toBe(200);
    await montagem().assentarEntregas();
    vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
    const inicio = performance.now();
    const sequenciais: number[] = [];
    for (let indice = 0; indice < 25; indice++)
      sequenciais.push((await enviar(entrar, "entrar", { email, senha: SENHA })).status);

    const identidade = montagem().identidade;
    const original = identidade.abrirSessao.bind(identidade);
    const liberar = Promise.withResolvers<void>();
    const retidas: number[] = [];
    const espera = vi.spyOn(identidade, "abrirSessao").mockImplementation(async (dados) => {
      await liberar.promise;
      return original(dados);
    });
    const pendentes = Array.from({ length: 20 }, () =>
      enviar(entrar, "entrar", { email, senha: SENHA }).then((resposta) => {
        retidas.push(resposta.status);
        return resposta.status;
      }),
    );
    try {
      await vi.waitFor(() => expect(retidas.filter((status) => status === 429)).toHaveLength(10), {
        timeout: 60_000,
      });
    } finally {
      liberar.resolve();
    }
    const rajada = await Promise.all(pendentes);
    espera.mockRestore();
    const repetida = await enviar(entrar, "entrar", { email, senha: SENHA });
    const segundos = Math.round((performance.now() - inicio) / 1000);
    process.stdout.write(
      `MEDIDA entradas-corretas sequenciais=${sequenciais.length} sequenciais_barradas=${sequenciais.filter((status) => status !== 200).length} rajada=${rajada.length} simultaneas_admitidas=${rajada.filter((status) => status === 200).length} simultaneas_barradas=${rajada.filter((status) => status === 429).length} repeticao=${repetida.status} segundos=${segundos}\n`,
    );
    expect(sequenciais.every((status) => status === 200)).toBe(true);
    expect(rajada.filter((status) => status === 200)).toHaveLength(10);
    expect(rajada.filter((status) => status === 429)).toHaveLength(10);
    expect(repetida.status).toBe(200);
  });
});
