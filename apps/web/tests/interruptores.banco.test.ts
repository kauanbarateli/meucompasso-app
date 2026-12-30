/**
 * OP-04: o interruptor por módulo e por conector (ADR 0076). Os módulos vêm do registro de quem
 * monta, por laço: um módulo novo entra nas provas sem ninguém lembrar de acrescentá-lo.
 */
import { existsSync, readdirSync } from "node:fs";
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { criarApi } from "@app/servidor/api";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import type { AlertaDeOperacao } from "@app/servidor/diagnostico";
import { anotarPrevisoesVencidas, criarInterruptores } from "@app/servidor/interruptores";
import { agendar } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from "vitest";
import { CONTA, comConfigurados, MODULOS, NOMES_DOS_ALVOS } from "../servidor/montagem.ts";

/** O Cofre aberto para a conta do teste: fechado, ele é invisível e o laço não o provaria. */
const REGISTRO = comConfigurados(MODULOS, [criarCofreNoServidor(() => true)]);
const DESLIGAVEIS = REGISTRO.filter((modulo) => !modulo.nuncaDesliga);
const MAIS_DE_UMA_LEITURA = 11_000;

let ambiente: Ambiente;
let pessoa: Pessoa;
let operacao: pg.Client;
let api: ReturnType<typeof criarApi>;
let fontes: Parameters<typeof criarApi>[0];

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: REGISTRO, conta: CONTA });
  pessoa = await ambiente.pessoa();
  operacao = new pg.Client(ambiente.configuracao(inject("banco").usuario));
  await operacao.connect();
  await operacao.query("SET ROLE app_operator");
  fontes = {
    ...ambiente.fontes,
    interruptores: criarInterruptores({
      conexoes: ambiente.banco.conexoes,
      relogio: ambiente.relogio,
      nomes: NOMES_DOS_ALVOS,
    }),
  };
  api = criarApi(fontes);
});

afterAll(async () => {
  await operacao?.end();
  await ambiente?.fechar();
});

const agora = () => new Date(ambiente.relogio.agora());

/** Escreve como o papel de operação escreve: só acrescenta. */
async function virar(acao: "ligar" | "desligar", tipo: string, alvo: string, emHoras = 2) {
  const desligar = acao === "desligar";
  await operacao.query(
    `INSERT INTO operation_switches.changes
       (kind, target, enabled, reason, note, expected_return_at, changed_by)
     VALUES ($1, $2, $3, $4, 'anotacao interna sintetica', $5, 'responsavel')`,
    [
      tipo,
      alvo,
      !desligar,
      desligar ? "defeito" : null,
      desligar ? new Date(agora().getTime() + emHoras * 3_600_000) : null,
    ],
  );
  ambiente.relogio.avancar(MAIS_DE_UMA_LEITURA);
}

async function chamar(pedido: Request) {
  const resposta = await api.tratar(pedido);
  return { status: resposta.status, corpo: await resposta.json() };
}

const comandar = (nome: string, dados?: Record<string, unknown>) =>
  chamar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(pessoa.envelope(nome, dados)),
    }),
  );

/** Consulta com texto livre vem por POST; um corpo vazio basta para chegar ao interruptor. */
const noCorpo = new Set(
  REGISTRO.flatMap((modulo) =>
    Object.entries(modulo.consultas).flatMap(([nome, consulta]) =>
      consulta.entradaNoCorpo ? [nome] : [],
    ),
  ),
);
const consultar = (nome: string) =>
  chamar(
    new Request(
      `${ORIGEM}/api/v1/consultas/${nome}`,
      noCorpo.has(nome)
        ? {
            method: "POST",
            headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
            body: "{}",
          }
        : { headers: pessoa.cabecalhos },
    ),
  );

const contar = async (tabela: string) =>
  Number(
    (await ambiente.comoAdmin<{ total: string }>(`SELECT count(*) AS total FROM ${tabela}`))[0]
      ?.total,
  );

/** Religa tudo o que um teste deixou desligado. */
afterEach(async () => {
  const desligados = await ambiente.comoAdmin<{ kind: string; target: string }>(
    `SELECT kind, target FROM (
       SELECT DISTINCT ON (kind, target) kind, target, enabled
         FROM operation_switches.changes ORDER BY kind, target, id DESC) AS atual
      WHERE NOT enabled`,
  );
  for (const { kind, target } of desligados) await virar("ligar", kind, target);
});

describe("o interruptor alcança todo módulo registrado", () => {
  it("todo módulo com lado servidor está no registro, e só conta e Painel não desligam", () => {
    const pasta = new URL("../../../modules/", import.meta.url);
    const comServidor = readdirSync(pasta).filter((nome) =>
      existsSync(new URL(`${nome}/servidor.ts`, pasta)),
    );
    // `operacoes` mora em `packages/servidor`, e não em `modules/`. O Painel é a tela inicial.
    expect(DESLIGAVEIS.map((modulo) => modulo.id).sort()).toEqual(
      [...comServidor.filter((nome) => !["conta", "painel"].includes(nome)), "operacoes"].sort(),
    );
  });

  it.each(DESLIGAVEIS.map((modulo) => [modulo.id, modulo] as const))(
    "%s: comandos e consultas recusam com o código próprio, sem gravar recibo",
    async (id, modulo) => {
      const recibos = await contar("public.operation_receipts");
      await virar("desligar", "module", id);

      for (const nome of Object.keys(modulo.comandos)) {
        const { status, corpo } = await comandar(nome);
        expect([nome, status, corpo.error?.code]).toEqual([nome, 503, "modulo_desligado"]);
      }
      for (const nome of Object.keys(modulo.consultas)) {
        const { status, corpo } = await consultar(nome);
        expect([nome, status, corpo.error?.code]).toEqual([nome, 503, "modulo_desligado"]);
        expect(corpo.error.message).toContain("Previsão de volta:");
        expect(corpo.error.message).not.toContain("anotacao interna");
      }
      expect(await contar("public.operation_receipts")).toBe(recibos);

      // Conta e os outros módulos seguem.
      expect((await consultar("minhaConta")).status).toBe(200);
      for (const outro of DESLIGAVEIS.filter((candidato) => candidato.id !== id)) {
        for (const nome of Object.keys(outro.consultas)) {
          expect((await consultar(nome)).corpo.error?.code).not.toBe("modulo_desligado");
        }
      }

      await virar("ligar", "module", id);
      for (const nome of Object.keys(modulo.consultas)) {
        expect((await consultar(nome)).corpo.error?.code).not.toBe("modulo_desligado");
      }
    },
  );

  it("o efeito chega em menos de um minuto, sem montar o serviço de novo", async () => {
    const antes = await consultar("tarefasDeHoje");
    expect(antes.status).toBe(200);

    await virar("desligar", "module", "tarefas");

    expect(MAIS_DE_UMA_LEITURA).toBeLessThan(60_000);
    expect((await consultar("tarefasDeHoje")).corpo.error.code).toBe("modulo_desligado");
  });

  it("os arquivos recusam envio e leitura com o Drive desligado", async () => {
    await virar("desligar", "module", "arquivos");

    const resposta = await criarApiDeArquivos(fontes).tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${ambiente.novoId()}`, {
        headers: pessoa.cabecalhos,
      }),
    );

    expect(resposta.status).toBe(503);
    expect((await resposta.json()).error.code).toBe("modulo_desligado");
  });

  it("os trabalhos esperam, sem gastar tentativa, e rodam quando o módulo volta", async () => {
    const comTrabalho = DESLIGAVEIS.filter((modulo) => modulo.trabalho).map((modulo) => modulo.id);
    expect(comTrabalho.length).toBeGreaterThan(0);
    for (const modulo of comTrabalho) {
      await virar("desligar", "module", modulo);
      await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
        agendar(
          { banco, titular: pessoa.titular, fuso: "UTC" as never, agora: ambiente.relogio.agora() },
          { id: ambiente.novoId(), modulo, tipo: "sintetico", entidade: ambiente.novoId() },
        ),
      );
    }
    const executor = criarExecutor(fontes);
    const situacao = () =>
      ambiente.comoAdmin<{ kind: string; status: string; attempts: number }>(
        "SELECT kind, status, attempts FROM public.jobs WHERE entity_type = 'sintetico'",
      );

    await executor.executar();
    expect((await situacao()).map((t) => [t.status, t.attempts])).toEqual(
      comTrabalho.map(() => ["pending", 0]),
    );

    for (const modulo of comTrabalho) await virar("ligar", "module", modulo);
    await executor.executar();
    for (const { kind, attempts } of await situacao()) {
      expect([kind, attempts > 0]).toEqual([kind, true]);
    }
  });
});

describe("o módulo que muda por tabela", () => {
  it("a captura não cria nada em Tarefas desligada, e converte quando ela volta", async () => {
    const id = ambiente.novoId();
    const tarefa = ambiente.novoId();
    const criada = await comandar("criarCaptura", {
      entity_id: id,
      changes: { text: { next: "Ideia sintética" } },
    });
    expect(criada.corpo.receipt?.result).toBe("applied");
    const conversao = {
      entity_id: id,
      observed_version: 1,
      changes: {
        destination_type: { seen: null, next: "tarefa" },
        destination_id: { seen: null, next: tarefa },
        destination_fields: { seen: null, next: "{}" },
      },
    };
    const criadas = () => contar(`tasks WHERE id = '${tarefa}'`);

    await virar("desligar", "module", "tarefas");
    const recibos = await contar("operation_receipts");
    const recusada = await comandar("converterCaptura", conversao);
    expect([recusada.status, recusada.corpo.error?.code]).toEqual([503, "modulo_desligado"]);
    expect([await criadas(), await contar("operation_receipts")]).toEqual([0, recibos]);

    await virar("ligar", "module", "tarefas");
    expect((await comandar("converterCaptura", conversao)).corpo.receipt?.result).toBe("applied");
    expect(await criadas()).toBe(1);
  });
});

describe("quem mexe no interruptor", () => {
  it("conta e cópia dos dados nunca são desligadas, nem pelo banco", async () => {
    const nunca = REGISTRO.filter((modulo) => modulo.nuncaDesliga).map((modulo) => modulo.id);
    // O Painel entra por ser a tela inicial (migração 202612271640).
    expect(nunca.sort()).toEqual(["conta", "exportacao", "modulos", "painel"]);
    for (const alvo of nunca) {
      await expect(
        operacao.query(
          `INSERT INTO operation_switches.changes
             (kind, target, enabled, reason, note, expected_return_at, changed_by)
           VALUES ('module', $1, false, 'defeito', 'x', now(), 'responsavel')`,
          [alvo],
        ),
      ).rejects.toMatchObject({ code: "23514" });
    }
  });

  it("o serviço só lê; a operação só acrescenta, e não escolhe quem o banco diz que foi", async () => {
    const inserir = `INSERT INTO operation_switches.changes
      (kind, target, enabled, note, changed_by) VALUES ('module', 'agenda', true, 'x', 'outra')`;

    await expect(ambiente.banco.conexoes.query(inserir)).rejects.toMatchObject({ code: "42501" });
    await expect(
      ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
        sql`SELECT * FROM operation_switches.changes`.execute(banco),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    for (const proibido of [
      "UPDATE operation_switches.changes SET note = 'y'",
      "DELETE FROM operation_switches.changes",
      `INSERT INTO operation_switches.changes
         (kind, target, enabled, note, changed_by, database_user)
       VALUES ('module', 'agenda', true, 'x', 'outra', 'postgres')`,
    ]) {
      await expect(operacao.query(proibido)).rejects.toMatchObject({ code: "42501" });
    }
  });
});

describe("a previsão vencida", () => {
  it("avisa uma vez a quem opera, e o módulo continua desligado", async () => {
    await virar("desligar", "module", "habitos", 1);
    const vencidas = () =>
      ambiente.banco.comoExecutor((banco) =>
        anotarPrevisoesVencidas(banco, ambiente.relogio.agora()),
      );

    expect(await vencidas()).toEqual([]);
    ambiente.relogio.avancar(2 * 3_600_000);
    expect(await vencidas()).toEqual([{ tipo: "module", alvo: "habitos" }]);
    expect(await vencidas()).toEqual([]);

    const nome = Object.keys(
      REGISTRO.find((m) => m.id === "habitos")?.consultas ?? {},
    )[0] as string;
    const { corpo } = await consultar(nome);
    expect(corpo.error.code).toBe("modulo_desligado");
    expect(corpo.error.message).toContain("A previsão passou");
  });

  it("manda um alerta à operação, uma vez, quando a fila confere", async () => {
    const trabalho = DESLIGAVEIS.find((modulo) => modulo.trabalho && modulo.id !== "agenda");
    const agendarUm = () =>
      ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
        agendar(
          { banco, titular: pessoa.titular, fuso: "UTC" as never, agora: ambiente.relogio.agora() },
          {
            id: ambiente.novoId(),
            modulo: trabalho?.id as string,
            tipo: "sintetico",
            entidade: ambiente.novoId(),
          },
        ),
      );
    const alertas: AlertaDeOperacao[] = [];
    const executor = criarExecutor({
      ...fontes,
      enviarAlerta: (alerta) => {
        alertas.push(alerta);
      },
    });
    await virar("desligar", "module", "agenda", 1);
    ambiente.relogio.avancar(2 * 3_600_000);

    for (let volta = 0; volta < 2; volta++) {
      await agendarUm();
      await executor.executar();
    }

    expect(alertas).toEqual([
      { codigo: "previsao_vencida", contagem: 1, horario: expect.any(String) },
    ]);
  });
});
