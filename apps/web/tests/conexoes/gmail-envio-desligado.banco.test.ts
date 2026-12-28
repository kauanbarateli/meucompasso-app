/**
 * Na montagem que o site usa, com o Google simulado: o envio confirmado e desligado antes de a
 * fila chegar nele termina sem permissão, e não sai.
 */
import { randomBytes } from "node:crypto";
import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../../legal/textos.ts";
import { CONTA, MODULOS } from "../../servidor/montagem.ts";

type Instancia = ReturnType<typeof import("../../servidor/montagem.ts")["montar"]>;

let ambiente: Ambiente;
let a: Pessoa;
let instancia: Instancia;

const cabecalhos = () => ({ ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" });

async function comandar(comando: string, extra: object) {
  const resposta = await instancia.api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: cabecalhos(),
      body: JSON.stringify(a.envelope(comando, { created_at: new Date().toISOString(), ...extra })),
    }),
  );
  const { receipt } = (await resposta.json()) as {
    receipt: { result: string; entity_id: string };
  };
  expect(receipt.result, comando).toBe("applied");
  return receipt.entity_id;
}

async function consultar<T>(consulta: string) {
  const resposta = await instancia.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/${consulta}`, { headers: a.cabecalhos }),
  );
  expect(resposta.status).toBe(200);
  return ((await resposta.json()) as { data: T }).data;
}

const conexaoDoGoogle = async () =>
  (await consultar<{ conexoes: { id: string; version: number }[] }>("contasConectadas"))
    .conexoes[0] as { id: string; version: number };

async function autorizar(pedido: object) {
  const inicio = await instancia.rotasDeConexao.autorizar(
    new Request(`${ORIGEM}/api/conexoes/google/autorizar`, {
      method: "POST",
      headers: cabecalhos(),
      body: JSON.stringify(pedido),
    }),
    "google",
  );
  const { data } = (await inicio.json()) as { data: { endereco: string } };
  const simulado = instancia.simulados.find((item) => item.servico === "google");
  if (!simulado) throw new Error("Sem o Google simulado.");
  const volta = simulado.autorizador.decidir(data.endereco, {
    conta: { id: "conta-1", rotulo: "Conta sintética" },
  });
  await instancia.rotasDeConexao.retorno(
    new Request(volta, { headers: { cookie: a.cookie } }),
    "google",
  );
}

async function rodarTrabalhos() {
  for (let vez = 0; vez < 3; vez += 1) {
    await ambiente.comoAdmin("UPDATE jobs SET run_at = now() WHERE owner_id = $1", [a.titular]);
    await instancia.executor.executar();
  }
}

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  await aceitar(ambiente.banco, a.titular, textosAtuais());

  const { host, port, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://app_service@${host}:${port}/${database}`);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("CONEXOES_CHAVES", `1:${randomBytes(32).toString("base64")}`);
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("GMAIL_SIMULADOR_HABILITADO", "1");
  vi.doMock("next/server", async (original) => ({
    ...(await original<object>()),
    after: () => {},
  }));
  vi.resetModules();
  const [{ register }, montagem] = await Promise.all([
    import("../../instrumentation.desenvolvimento.ts"),
    import("../../servidor/montagem.ts"),
  ]);
  await register();
  instancia = montagem.montar(() => {});
}, 300_000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.fechar();
});

it("confirmado e depois desligado, o envio termina sem permissão e não sai", async () => {
  await autorizar({});
  await rodarTrabalhos();
  const { id } = await conexaoDoGoogle();
  await autorizar({ reconectar: id, finalidade: "gmail" });
  await autorizar({ reconectar: id, finalidade: "gmail_envio" });
  const transporte = instancia.simulados.find((item) => item.servico === "google")?.envioGmail;
  if (!transporte) throw new Error("Sem o envio simulado.");
  const enviar = vi.spyOn(transporte, "enviar");

  const rascunho = await comandar("criarRascunhoGmail", {
    changes: {
      draft: {
        next: {
          connection: id,
          to: ["pessoa@exemplo.invalid"],
          cc: [],
          subject: "Assunto",
          body: "Texto sintético",
          attachments: [],
          thread: null,
          message_id: null,
          references: [],
        },
      },
    },
  });
  const proposta = ambiente.novoId();
  await comandar("proporEnvioGmail", {
    entity_id: proposta,
    changes: { draft_id: { next: rascunho }, draft_version: { next: 1 } },
  });
  const operacao = () =>
    consultar<{ status: string; reason: string | null; version: number; seal: string }>(
      `detalheDaOperacao?id=${proposta}`,
    );
  const visto = await operacao();
  await comandar("confirmarOperacao", {
    entity_id: proposta,
    observed_version: visto.version,
    changes: {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: visto.seal, next: visto.seal },
      expired: { seen: false, next: false },
    },
  });

  await comandar("desligarEnvioDoGmailDoGoogle", {
    entity_id: id,
    observed_version: (await conexaoDoGoogle()).version,
    changes: { gmail_send_enabled: { seen: true, next: false } },
  });
  await rodarTrabalhos();

  expect(await operacao()).toMatchObject({ status: "refused", reason: "no_permission" });
  expect(enviar).not.toHaveBeenCalled();
}, 120_000);
