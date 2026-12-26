import { describe, expect, it } from "vitest";
import { exigirBancoLocal, prepararBancoDoRoteiro } from "../banco-local.ts";

describe("endereço de banco nas suítes", () => {
  it.each([
    ["postgresql://postgres@127.0.0.1:55432/postgres", "127.0.0.1"],
    ["postgres://app_service@localhost:5432/teste", "localhost"],
    ["postgresql://postgres:segredo@[::1]:5432/postgres", "::1"],
  ])("aceita %s", (endereco, host) => {
    expect(exigirBancoLocal(endereco).host).toBe(host);
  });

  it.each([
    "postgresql://dono:senha-falsa@ep-exemplo-123.sa-east-1.aws.neon.tech/neondb?sslmode=require",
    "postgresql://postgres@10.0.0.5:5432/postgres",
    "postgresql://postgres@banco.exemplo.invalid:5432/postgres",
    // Parece local e não é.
    "postgresql://postgres@127.0.0.1.exemplo.invalid:5432/postgres",
    "postgresql://127.0.0.1@exemplo.invalid:5432/postgres",
    // O driver troca o host pelo que vier na consulta do endereço.
    "postgresql://postgres@127.0.0.1:5432/postgres?host=exemplo.invalid",
    "postgresql://postgres@localhost/postgres?hostaddr=10.0.0.5",
    "postgresql://postgres@127.0.0.1,exemplo.invalid:5432/postgres",
    "https://127.0.0.1/postgres",
    "postgresql:///postgres",
    "nao-e-endereco",
    "",
  ])("recusa %j", (endereco) => {
    expect(() => exigirBancoLocal(endereco)).toThrow(/não é local/);
  });

  it("não repete o endereço recusado, que pode ter senha", () => {
    const endereco = "postgresql://dono:senha-falsa@exemplo.invalid/base";
    expect(() => exigirBancoLocal(endereco)).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining("senha-falsa") }),
    );
  });
});

it("a preparação do roteiro recusa base que não é descartável", async () => {
  await expect(
    prepararBancoDoRoteiro("postgresql://postgres@127.0.0.1:5432/conta", "SELECT 1", []),
  ).rejects.toThrow(/base descartável/);
  await expect(
    prepararBancoDoRoteiro(
      "postgresql://postgres@exemplo.invalid:5432/roteiro_123456789abc",
      "SELECT 1",
      [],
    ),
  ).rejects.toThrow(/não é local/);
});
