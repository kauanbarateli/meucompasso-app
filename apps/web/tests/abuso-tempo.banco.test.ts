/**
 * Medição opcional: compara respostas para endereços presentes e ausentes com dados sintéticos.
 * A prova de disponibilidade e os limites são separados; esta medição ainda não foi executada.
 * MEDIR_ABUSO=1 pnpm vitest run apps/web/tests/abuso-tempo.banco.test.ts --maxWorkers=1
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as entrar } from "../app/api/entrar/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

const entregas = vi.hoisted(() => ({ pendentes: new Set<Promise<void>>() }));
vi.mock("next/server.js", async (original) => ({
  ...(await original<typeof import("next/server.js")>()),
  after: (trabalho: unknown) => {
    const tarefa = new Promise<void>((pronto, falhar) => {
      setTimeout(() => {
        try {
          Promise.resolve(typeof trabalho === "function" ? trabalho() : trabalho).then(
            () => pronto(),
            falhar,
          );
        } catch (erro) {
          falhar(erro);
        }
      }, 0);
    });
    entregas.pendentes.add(tarefa);
    void tarefa.then(
      () => entregas.pendentes.delete(tarefa),
      () => entregas.pendentes.delete(tarefa),
    );
  },
}));

const VOLTAS = 60;
const SENHA = "trilha-sintetica-original";
const INCORRETA = "trilha-sintetica-incorreta";
const emailNovo = () => `${crypto.randomUUID()}@exemplo.invalid`;
const enviar = (
  rota: (pedido: Request) => Promise<Response>,
  caminho: string,
  dados: object,
  rede: string,
) =>
  rota(
    new Request(`${ORIGEM}/api/${caminho}`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json", "x-rede-medida": rede },
      body: JSON.stringify(dados),
    }),
  );

async function assentar() {
  do {
    await Promise.all([...entregas.pendentes]);
    await montagem().assentarEntregas();
  } while (entregas.pendentes.size);
}

/** Frequência com que uma duração de conta existente supera uma de conta ausente. */
function acerto({ com, sem }: { com: number[]; sem: number[] }) {
  const pontos = com.flatMap((x) => sem.map((y): number => (x > y ? 1 : x === y ? 0.5 : 0)));
  return pontos.reduce((soma, ponto) => soma + ponto, 0) / pontos.length;
}

describe.skipIf(process.env.MEDIR_ABUSO !== "1")(
  "medida dos limites de entrada e recuperação",
  () => {
    let ambiente: Ambiente;
    beforeAll(async () => {
      ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
      const { host, port, user, database } = ambiente.configuracao("app_service");
      vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
      vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
      vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
      vi.stubEnv("APP_ORIGEM", ORIGEM);
      vi.stubEnv("CABECALHO_DE_REDE", "x-rede-medida");
      vi.stubEnv("NODE_ENV", "development");
      for (const nivel of ["log", "error"] as const)
        vi.spyOn(console, nivel).mockImplementation(() => {});
    });
    afterAll(async () => {
      await assentar();
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
      await ambiente?.comoAdmin(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
      );
      await ambiente?.fechar();
    });

    it("mede a distinção por tempo em entrada e recuperação", { timeout: 180_000 }, async () => {
      vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
      const pares: { com: string; sem: string; rede: string }[] = [];
      for (let indice = 0; indice < VOLTAS + 2; indice++) {
        const com = emailNovo();
        const rede = `198.51.100.${indice + 1}`;
        const criada = await enviar(
          cadastrar,
          "conta",
          {
            nome: "Pessoa sintética",
            email: com,
            senha: SENHA,
            fuso: "UTC",
            aceite: textosAtuais(),
          },
          rede,
        );
        expect(criada.status).toBe(200);
        const { data } = await criada.json();
        await ambiente.comoAdmin(
          'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1',
          [data.conta],
        );
        await assentar();
        pares.push({ com, sem: emailNovo(), rede });
      }
      vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
      for (const [nome, rota] of [
        ["entrar", entrar],
        ["recuperar-senha", recuperar],
      ] as const) {
        const tempos = { com: [] as number[], sem: [] as number[] };
        for (let indice = 0; indice < pares.length; indice++) {
          const par = pares[indice];
          if (!par) throw new Error("Par sintético ausente.");
          const respostas: string[] = [];
          for (const caso of indice % 2 ? (["com", "sem"] as const) : (["sem", "com"] as const)) {
            await assentar();
            const dados =
              nome === "entrar" ? { email: par[caso], senha: INCORRETA } : { email: par[caso] };
            const inicio = performance.now();
            const resposta = await enviar(rota, nome, dados, par.rede);
            const corpo = await resposta.text();
            const duracao = performance.now() - inicio;
            expect(resposta.status).toBe(nome === "entrar" ? 401 : 200);
            respostas.push(corpo);
            if (indice >= 2) tempos[caso].push(duracao);
          }
          expect(respostas[0]).toBe(respostas[1]);
        }
        await assentar();
        const proporcao = acerto(tempos);
        process.stdout.write(`MEDIDA ${nome}: acerto=${(proporcao * 100).toFixed(0)}%\n`);
        expect(proporcao).toBeLessThanOrEqual(0.65);
      }
    });
  },
);
