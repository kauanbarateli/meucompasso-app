import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
});
let inicio: number;
beforeEach(() => {
  inicio = Date.parse(ambiente.relogio.agora());
});
afterEach(() => {
  vi.useRealTimers();
  ambiente.relogio.avancar(inicio - Date.parse(ambiente.relogio.agora()));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

it.each([0, 30])(
  "a ocorrência entrega somente ao endereço confirmado em até %s minutos",
  async (atraso) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(ambiente.relogio.agora()));
    const pessoa = await ambiente.pessoa();
    const [usuario] = await ambiente.comoAdmin<{ email: string }>(
      'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1 RETURNING email',
      [pessoa.titular],
    );
    if (!usuario) throw new Error("Conta sintética ausente.");
    const preferencia = await pessoa.comando("criarPreferenciaDeAviso", {
      entity_id: ambiente.novoId(),
      changes: {
        item_type: { next: "contaapagar" },
        enabled: { next: true },
        email_enabled: { next: true },
      },
    });
    expect(preferencia.corpo.receipt).toMatchObject({ result: "applied" });
    const conta = await pessoa.comando("criarContaAPagar", {
      entity_id: ambiente.novoId(),
      changes: {
        name: { next: "Nome sintético secreto" },
        amount_cents: { next: 14800 },
        due_on: { next: "2026-03-16" },
        alert_time: { next: "17:00" },
      },
    });
    expect(conta.corpo.receipt).toMatchObject({ result: "applied" });
    const executor = criarExecutor({
      ...ambiente.fontes,
      modulos: MODULOS.filter(({ id }) => id === "avisos"),
    });
    await executor.executar();
    const horario = Date.parse("2026-03-16T20:00:00.000Z") + atraso * 60_000;
    ambiente.relogio.avancar(horario - Date.parse(ambiente.relogio.agora()));
    vi.setSystemTime(horario);
    await executor.executar();
    await montagem().despacharEmails();
    await montagem().despacharEmails();
    const mensagens = montagem().caixaDeEmail?.retirar(usuario.email) ?? [];
    expect(mensagens).toHaveLength(1);
    expect(mensagens[0]?.tipo).toBe("aviso");
    expect(mensagens[0]?.assunto).toBe("Você tem um aviso no aplicativo");
    expect(JSON.stringify(mensagens)).not.toContain("Nome sintético secreto");
    expect(JSON.stringify(mensagens)).not.toContain("14800");
  },
);

it.each(["nao_confirmado", "pago", "desligado"] as const)(
  "a reserva não entrega quando o estado muda: %s",
  async (situacao) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(ambiente.relogio.agora()));
    const pessoa = await ambiente.pessoa();
    const [usuario] = await ambiente.comoAdmin<{ email: string }>(
      'UPDATE identity."user" SET "emailVerified" = $2 WHERE id = $1 RETURNING email',
      [pessoa.titular, situacao !== "nao_confirmado"],
    );
    if (!usuario) throw new Error("Conta sintética ausente.");
    const pref = ambiente.novoId();
    const id = ambiente.novoId();
    expect(
      (
        await pessoa.comando("criarPreferenciaDeAviso", {
          entity_id: pref,
          changes: {
            item_type: { next: "contaapagar" },
            enabled: { next: true },
            email_enabled: { next: true },
          },
        })
      ).corpo.receipt,
    ).toMatchObject({ result: "applied" });
    expect(
      (
        await pessoa.comando("criarContaAPagar", {
          entity_id: id,
          changes: {
            name: { next: "Conta sintética" },
            amount_cents: { next: 14800 },
            due_on: { next: "2026-03-16" },
            alert_time: { next: "17:00" },
          },
        })
      ).corpo.receipt,
    ).toMatchObject({ result: "applied" });
    const executor = criarExecutor({
      ...ambiente.fontes,
      modulos: MODULOS.filter(({ id }) => id === "avisos"),
    });
    await executor.executar();
    const horario = Date.parse("2026-03-16T20:00:00.000Z");
    ambiente.relogio.avancar(horario - Date.parse(ambiente.relogio.agora()));
    vi.setSystemTime(horario);
    await executor.executar();
    if (situacao === "pago") {
      expect(
        (
          await pessoa.comando("pagarConta", {
            entity_id: id,
            observed_version: 1,
            changes: { paid_on: { seen: null, next: "2026-03-16" } },
          })
        ).corpo.receipt,
      ).toMatchObject({ result: "applied" });
    }
    if (situacao === "desligado") {
      expect(
        (
          await pessoa.comando("editarPreferenciaDeAviso", {
            entity_id: pref,
            observed_version: 1,
            changes: { email_enabled: { seen: true, next: false } },
          })
        ).corpo.receipt,
      ).toMatchObject({ result: "applied" });
    }
    await montagem().despacharEmails();
    expect(montagem().caixaDeEmail?.retirar(usuario.email) ?? []).toEqual([]);
  },
);
