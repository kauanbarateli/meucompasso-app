/** O banco recusa estado e salto que o diagrama da arquitetura não tem, venha de onde vier. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pessoa } from "../../testes/ambiente.ts";
import { abrirOperacoes, type Cena, propor } from "./operacoes-apoio.ts";

/** Copiado do diagrama, seta por seta. */
const SETAS = [
  "proposed confirmed",
  "proposed canceled",
  "proposed refused",
  "confirmed executing",
  "confirmed canceled",
  "executing done",
  "executing proposed",
  "executing refused",
  "executing uncertain",
  "uncertain done",
  "uncertain proposed",
  "uncertain manual_review",
  "manual_review done",
  "manual_review proposed",
];

/** Como chegar a cada estado, a partir de uma proposta nova. */
const CAMINHOS: Record<string, string[]> = {
  proposed: [],
  confirmed: ["confirmed"],
  executing: ["confirmed", "executing"],
  done: ["confirmed", "executing", "done"],
  canceled: ["canceled"],
  refused: ["confirmed", "executing", "refused"],
  uncertain: ["confirmed", "executing", "uncertain"],
  manual_review: ["confirmed", "executing", "uncertain", "manual_review"],
};
const ESTADOS = Object.keys(CAMINHOS);

let cena: Cena;
let pessoa: Pessoa;
beforeAll(async () => {
  cena = await abrirOperacoes();
  pessoa = await cena.ambiente.pessoa();
});
afterAll(() => cena?.ambiente.fechar());

/** Direto no banco, como superusuário: nem ele pula o gatilho. */
const mover = (id: string, para: string) =>
  cena.ambiente.comoAdmin(
    `UPDATE external_operations SET status = $1,
       confirmed_at = coalesce(confirmed_at, now()),
       finished_at = CASE WHEN $1 IN ('done', 'canceled', 'refused') THEN now() END
     WHERE id = $2`,
    [para, id],
  );

async function em(estado: string) {
  const id = await propor(cena, pessoa);
  for (const passo of CAMINHOS[estado] ?? []) await mover(id, passo);
  return id;
}

const linha = async (id: string) =>
  (
    await cena.ambiente.comoAdmin<{
      status: string;
      content: unknown;
      revision: number;
      confirmed_at: Date | null;
    }>("SELECT * FROM external_operations WHERE id = $1", [id])
  )[0];

describe.each(ESTADOS)("de %s", (de) => {
  it("só saem as setas do diagrama", async () => {
    const aceitas: string[] = [];
    for (const para of ESTADOS.filter((estado) => estado !== de)) {
      const id = await em(de);
      const erro = await mover(id, para).then(
        () => null,
        (falha) => falha as { constraint?: string },
      );
      if (!erro) aceitas.push(`${de} ${para}`);
      else expect(erro.constraint).toBe("external_operations_transition");
      expect((await linha(id))?.status).toBe(erro ? de : para);
    }
    expect(aceitas).toEqual(SETAS.filter((seta) => seta.startsWith(`${de} `)).sort(porEstado));
  });
});

/** Na ordem em que os destinos são tentados. */
function porEstado(a: string, b: string) {
  const posicao = (seta: string) => ESTADOS.indexOf(seta.split(" ")[1] as string);
  return posicao(a) - posicao(b);
}

it("proposta só é recusada sem confirmação quando a origem deu o motivo", async () => {
  const id = await em("proposed");
  const recusar = (motivo: string | null) =>
    cena.ambiente.comoAdmin(
      `UPDATE external_operations SET status = 'refused', finished_at = now(), reason = $2
       WHERE id = $1`,
      [id, motivo],
    );
  await expect(recusar(null)).rejects.toMatchObject({
    constraint: "external_operations_refusal_reason",
  });
  await expect(recusar("rate_limited")).rejects.toMatchObject({
    constraint: "external_operations_confirmed",
  });
  await recusar("list_changed");
  expect((await linha(id))?.status).toBe("refused");
});

it("confirmada com chamada iniciada não pode ser cancelada por desconexão", async () => {
  const id = await em("confirmed");
  await cena.ambiente.comoAdmin(
    "UPDATE external_operations SET called_at = now(), effect_until = now() WHERE id = $1",
    [id],
  );
  await expect(mover(id, "canceled")).rejects.toMatchObject({
    constraint: "external_operations_transition",
  });
  expect((await linha(id))?.status).toBe("confirmed");
});

it("estado que não existe não entra", async () => {
  const id = await em("proposed");
  await expect(mover(id, "sent")).rejects.toThrow();
  expect((await linha(id))?.status).toBe("proposed");
});

it("nada nasce fora de proposta", async () => {
  await expect(
    cena.ambiente.comoAdmin(
      `INSERT INTO external_operations
         (owner_id, id, kind, provider, connection_id, status, content,
          proposed_at, confirmed_at, changed_at, changed_channel)
       VALUES ($1, $2, 'tarefa.alterar', 'simulador', $2, 'confirmed', '{}',
               now(), now(), now(), 'web')`,
      [pessoa.titular, cena.ambiente.novoId()],
    ),
  ).rejects.toMatchObject({ constraint: "external_operations_transition" });
});

it.each([
  ["content", `content = jsonb_set(content, '{destination}', '"outro"')`],
  ["a conta", "connection_id = gen_random_uuid()"],
  ["o provedor", "provider = 'outro'"],
])("depois de confirmada, %s não muda", async (_nome, mudanca) => {
  const id = await em("confirmed");

  await expect(
    cena.ambiente.comoAdmin(`UPDATE external_operations SET ${mudanca} WHERE id = $1`, [id]),
  ).rejects.toMatchObject({ constraint: "external_operations_transition" });
});

it.each(["done", "canceled", "refused"])("em %s, o texto da pessoa sai do banco", async (fim) => {
  const id = await em(fim);
  expect(await linha(id)).toMatchObject({ content: null });
});

it("voltar a proposta apaga a confirmação e sobe a revisão", async () => {
  const id = await em("uncertain");
  const antes = await linha(id);

  await mover(id, "proposed");

  expect(await linha(id)).toMatchObject({
    confirmed_at: null,
    revision: (antes?.revision ?? 0) + 1,
  });
});
