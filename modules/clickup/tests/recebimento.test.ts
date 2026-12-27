import { criarRecebedorDeAvisos } from "@app/clickup/servidor";
import { criarCanalSimuladoClickUp } from "@app/conectores/clickup/simulador-de-avisos";
import { expect, it, vi } from "vitest";

it("recusa bytes alterados antes de registrar ou disparar", async () => {
  const provedor = criarCanalSimuladoClickUp();
  const envio = provedor.emitir({ evento: "e", tarefa: "t", sequencia: 1 });
  if (!envio) throw new Error("Falta o aviso sintético.");
  const registrar = vi.fn().mockResolvedValue("gravado");
  const disparar = vi.fn();
  const receber = criarRecebedorDeAvisos({
    localizar: async () => ({ id: "canal", titular: "titular", segredo: provedor.segredo() }),
    registrar,
    disparar,
  });
  const resposta = await receber(
    new Request("https://exemplo.invalid/aviso", {
      method: "POST",
      headers: { "x-signature": envio.assinatura },
      body: new Uint8Array([...envio.bytes, 32]).buffer,
    }),
    "canal",
  );
  expect(resposta.status).toBe(401);
  expect(registrar).not.toHaveBeenCalled();
  expect(disparar).not.toHaveBeenCalled();
});
it("confirma somente depois da gravação e não dispara se ignorado", async () => {
  const provedor = criarCanalSimuladoClickUp();
  const envio = provedor.emitir({ evento: "e", tarefa: "t", sequencia: 1 });
  if (!envio) throw new Error("Falta o aviso sintético.");
  let concluir!: () => void;
  const gravacao = new Promise<"gravado">((resolver) => {
    concluir = () => resolver("gravado");
  });
  const disparar = vi.fn();
  const receber = criarRecebedorDeAvisos({
    localizar: async () => ({ id: "canal", titular: "titular", segredo: provedor.segredo() }),
    registrar: () => gravacao,
    disparar,
  });
  const pedido = receber(
    new Request("https://exemplo.invalid/aviso", {
      method: "POST",
      headers: { "x-signature": envio.assinatura },
      body: new Uint8Array(envio.bytes).buffer,
    }),
    "canal",
  );
  await Promise.resolve();
  expect(disparar).not.toHaveBeenCalled();
  concluir();
  expect((await pedido).status).toBe(204);
  expect(disparar).toHaveBeenCalledOnce();
});
