// O filtro aceitar uma chave não basta: a regra do banco precisa aceitá-la também, porque uma
// linha recusada leva junto o lote inteiro (TB03-01).
import { instante } from "@app/base/tempo";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { criarGuardaDiagnostica, type Diagnostico } from "../diagnostico.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

it("a recusa de uma revisão é guardada e não leva junto os registros vizinhos", async () => {
  const guarda = criarGuardaDiagnostica({
    banco: ambiente.banco,
    catalogo: { comando: new Set(["publicacaoDeTranscricao"]) },
  });
  const agora = instante("2026-12-27T12:00:00.000Z");
  const doTimbro: Diagnostico = {
    evento: "comando",
    nome: "publicacaoDeTranscricao",
    canal: "timbro",
    codigo: "indisponivel",
    duracao_ms: 12,
    request_id: "00000000-0000-7000-8000-00000000b001",
    contagem: 900,
    revisao: 2,
  };
  const vizinho: Diagnostico = {
    evento: "consulta",
    nome: null,
    canal: "web",
    codigo: "indisponivel",
    duracao_ms: 20,
    request_id: "00000000-0000-7000-8000-00000000b002",
  };
  const falha = await guarda
    .gravar(
      [doTimbro, vizinho].map((registro) => ({ registro, observadoEm: agora })),
      agora,
    )
    .then(
      () => null,
      (erro: unknown) => (erro as { code?: string }).code ?? "sem código",
    );
  expect(falha).toBeNull();
  for (const registro of [doTimbro, vizinho])
    expect(await guarda.localizar(registro.request_id, agora)).toMatchObject([{ registro }]);
});
