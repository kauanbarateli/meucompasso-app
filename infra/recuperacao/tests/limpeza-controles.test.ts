/**
 * As duas condições que a revisão exigiu antes de existir limpeza de cópias antigas, provadas no
 * código que roda e sem banco. As provas em `docs/provas` exercitam uma reprodução e não entram
 * na verificação do repositório.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { abrirAcervo } from "../acervo.ts";
import { criarArmazem } from "../armazem.ts";
import { prepararExclusoes, registrarExclusao, resumoDaIdentidade } from "../exclusoes.ts";
import { guardarPonto } from "../ponto.ts";
import { publicarCopia } from "../publicacao.ts";
import { criarArmazenamentoSimulado } from "../simulado.ts";

async function amostra() {
  const pasta = await mkdtemp(join(tmpdir(), "limpeza-controles-"));
  onTestFinished(() => rm(pasta, { recursive: true, force: true }));
  const cifra = randomBytes(32);
  const origem = randomUUID();
  const agora = () => new Date("2026-12-29T12:00:00.000Z");
  const armazem = criarArmazem({ pasta, chave: cifra, origem });
  const acervo = criarArmazenamentoSimulado(agora);
  const operacao = { pasta, cifra, origem, acervo, agora };
  await prepararExclusoes(armazem, true);

  /** A posição e a identidade da última exclusão, como a cópia as fixa antes do retrato. */
  async function marco() {
    const { nomes, eventos, inicio, identidadeInicio } = await prepararExclusoes(armazem, false);
    const ultimo = eventos.at(-1);
    return {
      exclusions: nomes,
      exclusion_anchor: {
        number: inicio + eventos.length,
        identity: ultimo ? resumoDaIdentidade(ultimo) : identidadeInicio,
      },
    };
  }

  async function ponto(number: number, capturado: Awaited<ReturnType<typeof marco>>) {
    const full = `completas/base-${number}`;
    armazem.guardar(full, Buffer.from(`Base sintética ${number}`));
    await guardarPonto(
      armazem,
      {
        number,
        origin: origem,
        covered_until: agora().toISOString(),
        marker: `marca-${number}`,
        schema: "esquema",
        capture: "captura",
        full,
        segments: [],
        roles: [],
        files: [],
        ...capturado,
      },
      number === 1 ? null : number - 1,
    );
  }

  const excluir = () =>
    registrarExclusao(
      armazem,
      {
        kind: "record",
        table: "stored_objects",
        owner_id: randomUUID(),
        id: randomUUID(),
        version: "1",
      },
      agora(),
    );

  return { cifra, origem, acervo, operacao, marco, ponto, excluir };
}

it("recusa o acervo que tem índices e não abre nenhum, sem gravar nele", async () => {
  const { cifra, origem, acervo, operacao, marco, ponto } = await amostra();
  await ponto(1, await marco());
  expect(await publicarCopia(operacao)).toMatchObject({ numero: 1, completo: true });
  const indices = (await acervo.listar()).filter((chave) => /-i-\d{12}$/.test(chave));
  expect(indices.length).toBeGreaterThan(0);
  for (const chave of indices) {
    acervo.perder(chave);
    await acervo.gravar({ chave, tamanho: 1, bytes: new Blob(["x"]).stream() });
  }
  const antes = await acervo.listar();

  await expect(abrirAcervo({ acervo, origem, cifra, escritor: true })).rejects.toThrow(
    /índices.*ilegíveis/i,
  );
  await expect(publicarCopia(operacao)).rejects.toThrow(/índices.*ilegíveis/i);
  expect(await acervo.listar()).toEqual(antes);
});

it("recusa o ponto cuja última exclusão tem o mesmo número e outra identidade", async () => {
  const { operacao, marco, ponto, excluir } = await amostra();
  await ponto(1, await marco());
  await publicarCopia(operacao);
  await excluir();
  const certo = await marco();
  await ponto(2, certo);
  expect(await publicarCopia(operacao)).toMatchObject({ numero: 2, completo: true });

  await ponto(3, {
    ...certo,
    exclusion_anchor: { ...certo.exclusion_anchor, identity: "f".repeat(64) },
  });
  await expect(publicarCopia(operacao)).rejects.toThrow(/identidade da exclusão.*diverge/i);
});
