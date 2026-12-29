/**
 * O tempo dos dois caminhos do cadastro, cem pedidos de cada, intercalados. Mede, não reprova:
 * o número depende da máquina. Rode com `MEDIR_CADASTRO=1`.
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const PEDIDOS = 100;

describe.skipIf(!process.env.MEDIR_CADASTRO)("tempo do cadastro", () => {
  let ambiente: Ambiente;
  beforeAll(async () => {
    ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
    const { host, port, user, database } = ambiente.configuracao("app_service");
    vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
    vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
    vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
    vi.stubEnv("APP_ORIGEM", ORIGEM);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await ambiente?.comoAdmin(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
    );
    await ambiente?.fechar();
  });

  it("e-mail novo e e-mail em uso com outra senha", { timeout: 120_000 }, async () => {
    const { POST } = await import("../app/api/conta/route.ts");
    const usado = `${crypto.randomUUID()}@exemplo.invalid`;
    const medir = async (email: string, senha: string) => {
      const inicio = performance.now();
      const resposta = await POST(
        new Request(`${ORIGEM}/api/conta`, {
          method: "POST",
          headers: { origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({
            nome: "Sintética",
            email,
            senha,
            fuso: "America/Sao_Paulo",
            aceite: textosAtuais(),
          }),
        }),
      );
      await resposta.text();
      return { ms: performance.now() - inicio, status: resposta.status };
    };
    await medir(usado, "senha-sintetica-local");
    const novos: number[] = [];
    const usados: number[] = [];
    // Os primeiros aquecem o processo e não contam.
    for (let i = -5; i < PEDIDOS; i += 1) {
      const novo = await medir(`${crypto.randomUUID()}@exemplo.invalid`, "senha-sintetica-local");
      const repetido = await medir(usado, "outra-senha-sintetica");
      expect([novo.status, repetido.status]).toEqual([200, 409]);
      if (i < 0) continue;
      novos.push(novo.ms);
      usados.push(repetido.ms);
    }
    const resumo = (tempos: number[]) => {
      const ordem = [...tempos].sort((a, b) => a - b);
      const em = (parte: number) =>
        Math.round((ordem[Math.floor(parte * (PEDIDOS - 1))] ?? 0) * 10) / 10;
      return { mediana: em(0.5), p95: em(0.95), minimo: em(0), maximo: em(1) };
    };
    process.stdout.write(
      `MEDIDA novo ${JSON.stringify(resumo(novos))}\nMEDIDA em uso ${JSON.stringify(resumo(usados))}\n`,
    );
  });
});
