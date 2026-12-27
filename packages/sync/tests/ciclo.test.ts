import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { criarCicloDeSincronizacao } from "../ciclo.ts";
import { cenario, motorCom, tarefaNova, titulosNoServidor } from "./apoio.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("um Mac em segundo plano consulta no máximo duas vezes em uma hora sem mudanças", async () => {
  const mundo = cenario();
  const receber = vi.fn();
  const motor = motorCom(mundo, (direto) => ({
    receber: receber.mockImplementation(direto.receber),
  }));
  const ciclo = criarCicloDeSincronizacao(motor);
  ciclo.segundoPlano(true);
  // A chamada agendada para 60 min já pertence à hora seguinte. A carga vazia de
  // abertura faz dois pedidos: a primeira varredura e a conferência.
  await vi.advanceTimersByTimeAsync(3_599_999);
  expect(receber).toHaveBeenCalledTimes(2);
  ciclo.encerrar();
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(receber).toHaveBeenCalledTimes(2);
});

test("um Mac aberto e sem mudanças limita as consultas durante oito horas", async () => {
  const mundo = cenario();
  const receber = vi.fn();
  const motor = motorCom(mundo, (direto) => ({
    receber: receber.mockImplementation(direto.receber),
  }));
  const ciclo = criarCicloDeSincronizacao(motor);
  await vi.advanceTimersByTimeAsync(8 * 60 * 60_000);
  expect(receber.mock.calls.length).toBeLessThanOrEqual(12);
  ciclo.encerrar();
});

test("retoma a mesma criação após fechar o app e perder a resposta", async () => {
  const mundo = cenario();
  const mac = mundo.aparelho("conta-a");
  mac.rede.fora = true;
  const anterior = criarCicloDeSincronizacao(mac.motor);
  const { operationId } = await anterior.registrar({
    command: "criarTarefa",
    changes: tarefaNova("Comprar passagens"),
  });
  expect(await mac.titulos()).toEqual(["Comprar passagens"]);
  anterior.encerrar();
  await vi.advanceTimersByTimeAsync(2_000);

  mac.reiniciar();
  mac.rede.fora = false;
  mac.rede.perderEnvios = 1;
  const reaberto = criarCicloDeSincronizacao(mac.motor);
  await vi.advanceTimersByTimeAsync(0);
  expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Comprar passagens"]);
  reaberto.encerrar();

  mac.reiniciar();
  const seguinte = criarCicloDeSincronizacao(mac.motor);
  await seguinte.retomar();
  expect(mundo.servidor.efeitos("conta-a")).toEqual([operationId]);
  expect((await mac.motor.visao()).pendencias).toEqual([]);
  seguinte.encerrar();
});

test("espera antes de reenviar com indisponibilidade e só retoma o aceite por um sinal", async () => {
  const mundo = cenario();
  let recusa: "indisponivel" | "aceite_pendente" | undefined = "indisponivel";
  const vistos: string[] = [];
  const motor = motorCom(mundo, (direto) => ({
    async enviar(pedido) {
      vistos.push(...pedido.commands.map((comando) => comando.operation_id));
      return recusa
        ? {
            contract: pedido.contract,
            request_id: pedido.request_id,
            error: { code: recusa, message: "" },
          }
        : direto.enviar(pedido);
    },
  }));
  const ciclo = criarCicloDeSincronizacao(motor);
  const { operationId } = await ciclo.registrar({
    command: "criarTarefa",
    changes: tarefaNova("Rascunho guardado"),
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(vistos).toEqual([operationId]);
  await vi.advanceTimersByTimeAsync(1_999);
  expect(vistos).toEqual([operationId]);
  recusa = "aceite_pendente";
  await vi.advanceTimersByTimeAsync(1);
  expect(vistos).toEqual([operationId, operationId]);
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(vistos).toEqual([operationId, operationId]);
  expect((await motor.visao()).pendencias).toHaveLength(1);

  recusa = undefined;
  await ciclo.retomar();
  expect(mundo.servidor.efeitos("conta-a")).toEqual([operationId]);
  ciclo.encerrar();
});

test("retomar durante uma rodada que falha inicia outra sem esperar o próximo foco", async () => {
  let terminar!: (resultado: { situacao: "sem_rede" }) => void;
  const primeira = new Promise<{ situacao: "sem_rede" }>((resolve) => {
    terminar = resolve;
  });
  const sincronizar = vi
    .fn()
    .mockReturnValueOnce(primeira)
    .mockResolvedValue({ situacao: "em_dia" });
  const mundo = cenario();
  const ciclo = criarCicloDeSincronizacao({ ...motorCom(mundo), sincronizar });
  const retomada = ciclo.retomar();
  terminar({ situacao: "sem_rede" });
  await retomada;
  expect(sincronizar).toHaveBeenCalledTimes(2);
  ciclo.encerrar();
});
