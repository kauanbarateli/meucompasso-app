import { expect, it, vi } from "vitest";
import { instante } from "../../../packages/base/tempo.ts";
import { criarSondaDeSaude } from "../../../packages/servidor/diagnostico.ts";
import { executarSonda } from "../sonda.ts";

it.each(["ler", "guardar"] as const)(
  "registra falha ao %s estado e prossegue sem contá-la como falha da página",
  async (etapa) => {
    let contagem = 0;
    let falhar = true;
    const estado = {
      async ler() {
        if (etapa === "ler" && falhar) {
          falhar = false;
          throw new Error("SEGREDO-ESTADO");
        }
        return contagem;
      },
      async guardar(valor: number) {
        if (etapa === "guardar" && falhar) {
          falhar = false;
          throw new Error("SEGREDO-ESTADO");
        }
        contagem = valor;
      },
    };
    const buscar = vi.fn(async () => new Response(null, { status: 503 }));
    const enviarAlerta = vi.fn();
    const registrar = vi.fn();
    const sonda = criarSondaDeSaude({
      endereco: "https://privado.invalid/vivo",
      relogio: { agora: () => instante("2026-12-26T14:00:00.000Z") },
      buscar,
      enviarAlerta,
      estado,
    });
    let volta = 0;
    await executarSonda(sonda, registrar, async () => {
      volta++;
      if (volta === 1) {
        expect(registrar).toHaveBeenCalledExactlyOnceWith({ codigo: "sonda_estado_indisponivel" });
        expect(enviarAlerta).not.toHaveBeenCalled();
        expect(contagem).toBe(0);
      }
      if (volta === 2) {
        expect(contagem).toBe(1);
        expect(enviarAlerta).not.toHaveBeenCalled();
      }
      return volta < 3;
    });
    expect(contagem).toBe(2);
    expect(enviarAlerta).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ codigo: "servico_sem_resposta", contagem: 2 }),
    );
    expect(buscar).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(registrar.mock.calls)).not.toContain("SEGREDO-ESTADO");
    expect(JSON.stringify(registrar.mock.calls)).not.toContain("privado.invalid");
  },
);

it("importar a sonda não inicia o comando nem consulta a página", async () => {
  const argumentos = process.argv.slice();
  const buscar = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(null, { status: 204 }));
  try {
    // Se o bloco principal rodar, falha antes de acessar qualquer arquivo por faltar a origem.
    process.argv.splice(0, process.argv.length, argumentos[0] ?? "node", "sonda.ts");
    vi.resetModules();
    const modulo = await import("../sonda.ts");
    expect(modulo.executarSonda).toBeTypeOf("function");
    expect(buscar).not.toHaveBeenCalled();
  } finally {
    process.argv.splice(0, process.argv.length, ...argumentos);
    buscar.mockRestore();
  }
});
