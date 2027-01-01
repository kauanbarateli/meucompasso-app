import { fuso } from "@app/base/tempo";
import { apagarDerivadosDaTranscricao } from "@app/reunioes/servidor";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

it("invalida todos os derivados da transcrição, preserva outra conta e elimina o texto", async () => {
  const [a, b] = await Promise.all([ambiente.pessoa(), ambiente.pessoa()]);
  const id = ambiente.novoId();
  for (const pessoa of [a, b]) {
    await ambiente.comoAdmin(
      "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,'Sintética',now(),'timbro')",
      [pessoa.titular, id],
    );
    await ambiente.comoAdmin(
      "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,$4)",
      [pessoa.titular, id, JSON.stringify(exemplo), Buffer.byteLength(JSON.stringify(exemplo))],
    );
    await ambiente.comoAdmin(
      "INSERT INTO meeting_summary_state (owner_id,id,source_revision,status,changed_at) VALUES ($1,$2,1,'pronto',now())",
      [pessoa.titular, id],
    );
    for (const kind of ["resumo", "outro"])
      await ambiente.comoAdmin(
        "INSERT INTO meeting_derivatives (owner_id,id,transcript_id,source_revision,kind,content,created_at) VALUES ($1,$2,$3,1,$4,$5::jsonb,now())",
        [
          pessoa.titular,
          ambiente.novoId(),
          id,
          kind,
          JSON.stringify({ texto: "marcador sintético" }),
        ],
      );
  }
  await expect(
    ambiente.banco.comoPessoa(a.titular, async (banco) => {
      await apagarDerivadosDaTranscricao(
        { banco, titular: a.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() },
        id,
        2,
      );
      throw new Error("revisão sintética interrompida");
    }),
  ).rejects.toThrow("revisão sintética interrompida");
  expect(
    await ambiente.comoAdmin(
      "SELECT 1 FROM meeting_derivatives WHERE owner_id = $1 AND transcript_id = $2",
      [a.titular, id],
    ),
  ).toHaveLength(2);
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    apagarDerivadosDaTranscricao(
      { banco, titular: a.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() },
      id,
      2,
    ),
  );
  const derivados = await ambiente.comoAdmin<{ owner_id: string; content: unknown }>(
    "SELECT owner_id,content FROM meeting_derivatives WHERE transcript_id = $1",
    [id],
  );
  expect(derivados).toHaveLength(2);
  expect(derivados.every((item) => item.owner_id === b.titular)).toBe(true);
  const [estado] = await ambiente.comoAdmin<{ status: string; source_revision: number }>(
    "SELECT status,source_revision FROM meeting_summary_state WHERE owner_id = $1 AND id = $2",
    [a.titular, id],
  );
  expect(estado).toEqual({ status: "desatualizado", source_revision: 2 });
  await ambiente.comoAdmin("DELETE FROM drive_transcripts WHERE owner_id = $1 AND id = $2", [
    b.titular,
    id,
  ]);
  expect(
    await ambiente.comoAdmin(
      "SELECT 1 FROM meeting_derivatives WHERE owner_id = $1 AND transcript_id = $2",
      [b.titular, id],
    ),
  ).toEqual([]);
});
