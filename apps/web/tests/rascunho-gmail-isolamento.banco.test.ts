import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import { criarConectorDeEnvioGmail } from "@app/conectores/google/envio-gmail";
import { criarEnvioGmailSimulado } from "@app/conectores/google/simulador-envio-gmail";
import { aceitar } from "@app/conta/servidor";
import { criarOperacoes } from "@app/servidor/operacoes";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { contaQueEnviaGmail } from "../servidor/envio-gmail.ts";
import { CONTA } from "../servidor/montagem.ts";
import { linhasDe, tabelasComTitular } from "./acesso-cruzado-apoio.ts";

let ambiente: Ambiente;
const simulado = criarEnvioGmailSimulado();
beforeAll(async () => {
  const conector = criarConectorDeEnvioGmail({
    transporte: simulado.transporte,
    comAcesso: async () => false,
  });
  const operacoes = criarOperacoes({
    banco: { comoPessoa: (titular, trabalhar) => ambiente.banco.comoPessoa(titular, trabalhar) },
    ids: { novo: () => ambiente.novoId() },
    chave: "chave-sintetica",
    conectores: [conector],
    relogio: async () => ambiente.relogio.agora(),
  });
  const arquivos = criarArquivosNoServidor({
    envioGmail: { operacoes, anexosDisponiveis: true, contaQueEnvia: contaQueEnviaGmail },
  });
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: [CONTA, arquivos, operacoes.modulo] });
});
afterAll(() => ambiente?.fechar());

async function conexao(pessoa: Pessoa) {
  const id = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel)
     VALUES ($1,$2,'google','identidade-sintetica','Conta sintética',now(),now(),'web')`,
    [pessoa.titular, id],
  );
  await ambiente.comoAdmin(
    `INSERT INTO connection_permissions (owner_id,connection_id,permission,granted)
     VALUES ($1,$2,'enviar_gmail',true)`,
    [pessoa.titular, id],
  );
  return id;
}

async function anexo(pessoa: Pessoa) {
  const objeto = ambiente.novoId();
  const versao = ambiente.novoId();
  await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
    await sql`INSERT INTO stored_objects (owner_id,id,purpose,original_name,created_at)
      VALUES (${pessoa.titular},${objeto},'exemplo','sintetico.pdf',now())`.execute(banco);
    const chaves = await sql<{ storage_key: string; kind: string }>`
      INSERT INTO stored_keys (owner_id,object_id,version_id,kind)
      VALUES (${pessoa.titular},${objeto},${versao},'arrival'),
             (${pessoa.titular},${objeto},${versao},'final') RETURNING storage_key, kind`.execute(
      banco,
    );
    const chegada = chaves.rows.find((chave) => chave.kind === "arrival")?.storage_key;
    const final = chaves.rows.find((chave) => chave.kind === "final")?.storage_key;
    if (!chegada || !final) throw new Error("Chaves sintéticas ausentes.");
    await sql`INSERT INTO stored_versions (owner_id,id,object_id,sequence,operation_id,original_name,
      arrival_key,declared_size,declared_sha256,created_at,expires_at)
      VALUES (${pessoa.titular},${versao},${objeto},1,${ambiente.novoId()},'sintetico.pdf',
        ${chegada},1,${Buffer.alloc(32)},now(),now()+interval '15 minutes')`.execute(banco);
    await sql`UPDATE stored_versions SET status='ready',final_key=${final},stored_size=1,
      stored_sha256=${Buffer.alloc(32)},media_type='application/pdf',finished_at=now()
      WHERE owner_id=${pessoa.titular} AND id=${versao}`.execute(banco);
    await sql`INSERT INTO drive_entries (owner_id,id,object_id,name,origin,modified_at,channel)
      VALUES (${pessoa.titular},${objeto},${objeto},'sintetico.pdf','web',now(),'web')`.execute(
      banco,
    );
    await sql`UPDATE stored_objects SET current_version_id=${versao},current_key=${final},current_sequence=1
      WHERE owner_id=${pessoa.titular} AND id=${objeto}`.execute(banco);
  });
  return objeto;
}

it("rascunho de B não envia conexão nem anexo de A, como os inexistentes", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  for (const pessoa of [a, b]) await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const [conexaoA, conexaoB] = [await conexao(a), await conexao(b)];
  const [anexoA, anexoB] = [await anexo(a), await anexo(b)];
  const tabelas = await tabelasComTitular(ambiente);
  const antesDeA = await linhasDe(ambiente, tabelas, a.titular);
  const operacoesDeB = () =>
    ambiente.comoAdmin("SELECT id FROM external_operations WHERE owner_id=$1", [b.titular]);

  async function propor(connection: string, attachment: string) {
    const criado = await b.comando("criarRascunhoGmail", {
      changes: {
        draft: {
          next: {
            connection,
            to: ["pessoa@exemplo.invalid"],
            cc: [],
            subject: "Assunto sintético",
            body: "Texto sintético",
            attachments: [attachment],
            thread: null,
            message_id: null,
            references: [],
          },
        },
      },
    });
    expect(criado.corpo.receipt.result).toBe("applied");
    return b.comando("proporEnvioGmail", {
      changes: {
        draft_id: { next: criado.corpo.receipt.entity_id },
        draft_version: { next: 1 },
      },
    });
  }

  expect(await operacoesDeB()).toEqual([]);
  for (const [conexaoAlheia, anexoAlheio, conexaoAusente, anexoAusente] of [
    [conexaoA, anexoA, ambiente.novoId(), ambiente.novoId()],
    [conexaoA, anexoB, ambiente.novoId(), anexoB],
    [conexaoB, anexoA, conexaoB, ambiente.novoId()],
  ] as const) {
    const alheia = await propor(conexaoAlheia, anexoAlheio);
    const ausente = await propor(conexaoAusente, anexoAusente);
    expect(alheia.status).toBe(ausente.status);
    expect(alheia.corpo.receipt).toMatchObject({
      result: "rejected",
      code: "rascunho_indisponivel",
    });
    expect(ausente.corpo.receipt).toMatchObject({
      result: "rejected",
      code: "rascunho_indisponivel",
    });
    expect(await operacoesDeB()).toEqual([]);
    expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antesDeA);
  }
  expect((await propor(conexaoB, anexoB)).corpo.receipt.result).toBe("applied");
  expect(simulado.contagens().chamadas).toBe(0);
});
