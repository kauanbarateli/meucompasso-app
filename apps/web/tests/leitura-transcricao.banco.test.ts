import { abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

it("lê somente a transcrição da conta, preserva o texto e recusa outra conta", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const id = ambiente.novoId();
  const conteudo = {
    ...exemplo,
    utterances: exemplo.utterances.map((fala, i) =>
      i === 0 ? { ...fala, text: "<script>texto sintético</script>" } : fala,
    ),
  };
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião sintética', now(), 'timbro')",
    [a.titular, id],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, $4)",
    [a.titular, id, JSON.stringify(conteudo), Buffer.byteLength(JSON.stringify(conteudo))],
  );
  const cabecalho = await a.consulta("detalheDaTranscricao", { id });
  expect(cabecalho.status).toBe(200);
  expect(cabecalho.corpo.data).toMatchObject({
    title: conteudo.title,
    speakers: conteudo.speakers,
  });
  const pagina = await a.consulta("trechosDaTranscricao", { id, offset: "0" });
  expect(pagina.status).toBe(200);
  expect(pagina.corpo.data.items).toContainEqual(
    expect.objectContaining({ kind: "fala", text: "<script>texto sintético</script>" }),
  );
  expect((await b.consulta("detalheDaTranscricao", { id })).status).toBe(404);
  expect((await b.consulta("trechosDaTranscricao", { id, offset: "0" })).status).toBe(404);
  const aparelho = "a".repeat(43);
  await ambiente.comoAdmin(
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
     VALUES ($1, 'timbro', $2, 'Aparelho sintético', '0.1.0', now())`,
    [a.titular, aparelho],
  );
  const encerramento = await a.comando("encerrarConexaoDeTranscricao", {
    changes: { device_id: { next: aparelho } },
  });
  expect(encerramento.corpo.receipt.result).toBe("applied");
  expect((await a.consulta("detalheDaTranscricao", { id })).status).toBe(200);
  expect(
    (await a.consulta("trechosDaTranscricao", { id, offset: "0" })).corpo.data.items,
  ).toContainEqual(
    expect.objectContaining({ kind: "fala", text: "<script>texto sintético</script>" }),
  );
  await ambiente.comoAdmin(
    "UPDATE drive_entries SET trash_id = id, deleted_at = now() WHERE owner_id = $1 AND id = $2",
    [a.titular, id],
  );
  expect((await a.consulta("detalheDaTranscricao", { id })).status).toBe(404);
});

it("divide uma fala extensa e preserva todos os caracteres", async () => {
  const pessoa = await ambiente.pessoa();
  const id = ambiente.novoId();
  const texto = "á🟦".repeat(9000);
  const fala = exemplo.utterances[0];
  if (!fala) throw new Error("Exemplo sem fala.");
  const conteudo = { ...exemplo, utterances: [{ ...fala, text: texto }], gaps: [] };
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião longa', now(), 'timbro')",
    [pessoa.titular, id],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, $4)",
    [pessoa.titular, id, JSON.stringify(conteudo), Buffer.byteLength(JSON.stringify(conteudo))],
  );
  const pagina = await pessoa.consulta("trechosDaTranscricao", { id, offset: "0" });
  expect(pagina.status).toBe(200);
  expect(pagina.corpo.data.items.map((item: { text: string }) => item.text).join("")).toBe(texto);
  expect(pagina.corpo.data.items.length).toBeGreaterThan(1);
});

it("ordena transcrições pela data de início da reunião", async () => {
  const pessoa = await ambiente.pessoa();
  const antiga = ambiente.novoId();
  const recente = ambiente.novoId();
  for (const [id, name, startedAt] of [
    [antiga, "A reunião antiga", "2026-01-01T12:00:00Z"],
    [recente, "Z reunião recente", "2026-02-01T12:00:00Z"],
  ]) {
    const conteudo = { ...exemplo, startedAt };
    await ambiente.comoAdmin(
      "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, $3, now(), 'timbro')",
      [pessoa.titular, id, name],
    );
    await ambiente.comoAdmin(
      "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, $4)",
      [pessoa.titular, id, JSON.stringify(conteudo), Buffer.byteLength(JSON.stringify(conteudo))],
    );
  }
  const resposta = await pessoa.consulta("drive");
  expect(resposta.status).toBe(200);
  expect(resposta.corpo.data.items.map((item: { id: string }) => item.id)).toEqual([
    recente,
    antiga,
  ]);
});

it("paginação preserva a ordem e todos os trechos além de uma página", async () => {
  const pessoa = await ambiente.pessoa();
  const id = ambiente.novoId();
  const modelo = exemplo.utterances[0];
  if (!modelo) throw new Error("Exemplo sem fala.");
  const utterances = Array.from({ length: 205 }, (_, indice) => ({
    ...modelo,
    id: `00000000-0000-4000-8000-${String(indice + 1).padStart(12, "0")}`,
    startMs: indice * 1000,
    endMs: indice * 1000 + 900,
    text: `Fala sintética ${indice + 1}`,
  }));
  const conteudo = { ...exemplo, utterances, gaps: [] };
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião paginada', now(), 'timbro')",
    [pessoa.titular, id],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, $4)",
    [pessoa.titular, id, JSON.stringify(conteudo), Buffer.byteLength(JSON.stringify(conteudo))],
  );
  const primeira = await pessoa.consulta("trechosDaTranscricao", { id, offset: "0" });
  expect(primeira.status).toBe(200);
  expect(primeira.corpo.data.items).toHaveLength(200);
  expect(primeira.corpo.data.nextOffset).toBe(200);
  const segunda = await pessoa.consulta("trechosDaTranscricao", { id, offset: "200" });
  expect(segunda.status).toBe(200);
  expect(segunda.corpo.data.nextOffset).toBeNull();
  expect(
    [...primeira.corpo.data.items, ...segunda.corpo.data.items].map(
      (item: { text: string }) => item.text,
    ),
  ).toEqual(utterances.map(({ text }) => text));
});
