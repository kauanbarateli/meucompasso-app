/** OP-04: a tela aberta mostra o aviso na próxima consulta, e ele some quando a área volta. */
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { FalhaDeDados } from "../dados.ts";
import { frasesDeDesligamento } from "../interface.tsx";

const FRASE = "Tarefas está fora do ar por um tempo.";

it("diz a frase do serviço enquanto a consulta olhada estiver desligada", async () => {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const resposta = vi.fn(async (): Promise<string> => "em dia");
  const olhar = (nome: string) =>
    new QueryObserver(cliente, { queryKey: [nome], queryFn: () => resposta() });
  const frases = () => frasesDeDesligamento(cliente.getQueryCache());

  const tarefas = olhar("tarefasDeHoje");
  const parar = tarefas.subscribe(() => {});
  await vi.waitFor(() => expect(tarefas.getCurrentResult().data).toBe("em dia"));
  expect(frases()).toEqual([]);

  resposta.mockRejectedValue(new FalhaDeDados("modulo_desligado", FRASE));
  await tarefas.refetch();
  expect(frases()).toEqual([FRASE]);
  // O que já estava na tela continua lá.
  expect(tarefas.getCurrentResult().data).toBe("em dia");

  resposta.mockResolvedValue("de volta");
  await tarefas.refetch();
  expect(frases()).toEqual([]);

  resposta.mockRejectedValue(new FalhaDeDados("indisponivel", "Outra falha."));
  await tarefas.refetch();
  expect(frases()).toEqual([]);

  resposta.mockRejectedValue(new FalhaDeDados("modulo_desligado", FRASE));
  await tarefas.refetch();
  parar();
  // Saiu da tela: o aviso não a segue.
  expect(frases()).toEqual([]);
});
