import { randomBytes } from "node:crypto";
import { criarSegredos, lerChaves } from "@app/servidor/segredos";
import { expect, it } from "vitest";
import { AGENDA, montarBancada, TAREFAS } from "./apoio.ts";

it("retoma a troca de chave e renova as duas conexões ativas com a chave nova", async () => {
  const antiga = `1:${randomBytes(32).toString("base64")}`;
  const nova = `2:${randomBytes(32).toString("base64")}`;
  const chaves = lerChaves(`${antiga},${nova}`);
  const segredos = criarSegredos(chaves);
  const bancada = await montarBancada(segredos);
  try {
    const pessoa = await bancada.pessoa();
    expect((await bancada.conectar(pessoa, AGENDA)).resultado).toBe("conectado");
    expect((await bancada.conectar(pessoa, TAREFAS)).resultado).toBe("conectado");
    const numeros = async () =>
      (
        await bancada.ambiente.comoAdmin<{ key_number: number }>(
          "SELECT key_number FROM connection_private.connection_secrets WHERE owner_id = $1 ORDER BY key_number",
          [pessoa.titular],
        )
      ).map(({ key_number }) => key_number);
    expect(await numeros()).toEqual([1, 1]);

    chaves.atual = 2;
    const banco = bancada.ambiente.banco;
    let transacoes = 0;
    await expect(
      segredos.trocarChave({
        ...banco,
        comoPessoa(titular, fazer) {
          if (++transacoes === 2) return Promise.reject(new Error("Interrupção do ensaio."));
          return banco.comoPessoa(titular, fazer);
        },
      }),
    ).rejects.toThrow("Interrupção do ensaio.");
    expect(await numeros()).toEqual([1, 2]);
    expect((await bancada.contas(pessoa)).conexoes.map(({ situacao }) => situacao)).toEqual([
      "conectado",
      "conectado",
    ]);

    await expect(segredos.trocarChave(banco)).resolves.toEqual({ trocadas: 1, ilegiveis: 0 });
    chaves.porNumero = lerChaves(nova).porNumero;
    bancada.ambiente.relogio.avancar(59 * 60_000);
    await bancada.executor.executar();

    expect(await numeros()).toEqual([2, 2]);
    expect(bancada.agenda.chamadas.renovar).toBe(1);
    expect(bancada.tarefas.chamadas.renovar).toBe(1);
    expect((await bancada.contas(pessoa)).conexoes.map(({ situacao }) => situacao)).toEqual([
      "conectado",
      "conectado",
    ]);
  } finally {
    await bancada.fechar();
  }
});
