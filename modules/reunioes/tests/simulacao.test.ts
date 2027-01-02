import { expect, it, vi } from "vitest";
import { comFalhasProgramadas } from "../servidor.ts";

it("aplica falhas somente ao envio e permite consultar a gravação antes de reenviar", async () => {
  const origem = "http://localhost";
  const envio = new Request(`${origem}/api/v1/timbro/transcripts/id`, { method: "PUT" });
  const consulta = new Request(`${origem}/api/v1/timbro/publications/id`);
  const tratar = vi.fn(async () => Response.json({ status: "received" }));
  const simular = comFalhasProgramadas(tratar, [
    "sessao_expirada",
    "limite",
    "indisponivel",
    "resposta_perdida",
  ]);

  expect((await simular(envio)).status).toBe(401);
  expect((await simular(consulta)).status).toBe(200);
  const limite = await simular(envio);
  expect(limite.status).toBe(429);
  expect(limite.headers.get("retry-after")).toBe("2");
  expect((await simular(envio)).status).toBe(503);
  await expect(simular(envio)).rejects.toThrow(TypeError);
  expect(tratar.mock.calls).toHaveLength(2);
  expect(await (await simular(consulta)).json()).toEqual({ status: "received" });
  expect(await (await simular(envio)).json()).toEqual({ status: "received" });
});
