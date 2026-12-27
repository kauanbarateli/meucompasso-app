import { afterEach, describe, expect, it, vi } from "vitest";
import type { TestProject } from "vitest/node";
import preparar from "../preparar-testes.ts";

afterEach(() => vi.unstubAllEnvs());

describe("preparação das suítes com banco", () => {
  it("se recusa a rodar contra banco que não é local, antes de conectar", async () => {
    vi.stubEnv("DATABASE_URL", "postgresql://dono:falsa@ep-exemplo.sa-east-1.aws.neon.tech/neondb");
    const provide = vi.fn();

    await expect(preparar({ provide } as unknown as TestProject)).rejects.toThrow(/não é local/);
    expect(provide).not.toHaveBeenCalled();
  });
});
