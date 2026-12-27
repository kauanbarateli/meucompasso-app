import type { Id } from "@app/base/identificadores";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGENDA, type Bancada, montarBancada, type Pessoa, TAREFAS } from "./apoio.ts";

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;
let bancada: Bancada;

beforeEach(async () => {
  bancada = await montarBancada();
});
afterEach(() => bancada?.fechar());

async function abrirPar(pessoa: Pessoa) {
  const agenda = await bancada.conectar(pessoa, AGENDA);
  const tarefas = await bancada.conectar(pessoa, TAREFAS);
  expect(agenda.resultado).toBe("conectado");
  expect(tarefas.resultado).toBe("conectado");
  return { agenda: agenda.conexao as Id, tarefas: tarefas.conexao as Id };
}

function despertar() {
  return bancada.executor.atender(
    new Request("http://localhost:3000/api/trabalhos", {
      headers: { authorization: `Bearer ${bancada.ambiente.fontes.chave}` },
    }),
    bancada.ambiente.fontes.chave,
  );
}

async function situacao(pessoa: Pessoa, id: Id) {
  return (await bancada.contas(pessoa)).conexoes.find((conexao) => conexao.id === id);
}

async function cifra(pessoa: Pessoa, id: Id) {
  const [linha] = await bancada.ambiente.comoAdmin<{ sealed: Buffer }>(
    "SELECT sealed FROM connection_private.connection_secrets WHERE owner_id = $1 AND id = $2",
    [pessoa.titular, id],
  );
  return linha?.sealed;
}

describe("renovação por conta conectada", () => {
  it("dois disparos simultâneos só trocam a credencial uma vez em cada provedor", async () => {
    const pessoa = await bancada.pessoa();
    const { agenda, tarefas } = await abrirPar(pessoa);
    const antigas = await Promise.all([cifra(pessoa, agenda), cifra(pessoa, tarefas)]);
    const chamadas = [bancada.agenda.chamadas.renovar, bancada.tarefas.chamadas.renovar];
    bancada.ambiente.relogio.avancar(59 * MINUTO);

    expect((await Promise.all([despertar(), despertar()])).map((r) => r.status)).toEqual([
      204, 204,
    ]);

    expect(bancada.agenda.chamadas.renovar).toBe((chamadas[0] as number) + 1);
    expect(bancada.tarefas.chamadas.renovar).toBe((chamadas[1] as number) + 1);
    expect(await cifra(pessoa, agenda)).not.toEqual(antigas[0]);
    expect(await cifra(pessoa, tarefas)).not.toEqual(antigas[1]);
    expect(await situacao(pessoa, agenda)).toMatchObject({ situacao: "conectado" });
  });

  it.each(["fora_do_contrato", "resposta_perdida"] as const)(
    "%s preserva a credencial, mantém outra conexão ativa e permite retomar",
    async (falha) => {
      const pessoa = await bancada.pessoa();
      const { agenda, tarefas } = await abrirPar(pessoa);
      const antiga = await cifra(pessoa, agenda);
      bancada.agenda.programar("renovar", falha);
      bancada.ambiente.relogio.avancar(59 * MINUTO);

      await despertar();

      expect(await cifra(pessoa, agenda)).toEqual(antiga);
      expect(await situacao(pessoa, agenda)).toMatchObject({ situacao: "atualizacao_atrasada" });
      expect(await situacao(pessoa, tarefas)).toMatchObject({ situacao: "conectado" });
      const retorno = JSON.stringify([await bancada.contas(pessoa), bancada.registros]);
      for (const credencial of [...bancada.agenda.emitidas, ...bancada.tarefas.emitidas]) {
        expect(retorno).not.toContain(credencial);
      }

      bancada.ambiente.relogio.avancar(MINUTO);
      await despertar();

      expect(await cifra(pessoa, agenda)).not.toEqual(antiga);
      expect(await situacao(pessoa, agenda)).toMatchObject({ situacao: "conectado" });
    },
  );

  it.each(["expirada", "recusada", "revogada"] as const)(
    "autorização %s pede reconexão e guarda a cópia por trinta dias",
    async (motivo) => {
      const pessoa = await bancada.pessoa();
      const identidade = `conta-${pessoa.titular}`;
      const fim = await bancada.conectar(pessoa, TAREFAS, { conta: identidade });
      const id = fim.conexao as Id;
      bancada.tarefas.perder(identidade, motivo);
      bancada.ambiente.relogio.avancar(59 * MINUTO);

      await despertar();

      expect(await situacao(pessoa, id)).toMatchObject({ situacao: "precisa_reconectar", motivo });
      bancada.ambiente.relogio.avancar(30 * DIA - 1);
      await despertar();
      const apagou = () => bancada.apagamentos.some((a) => a.conexao === id);
      expect(apagou()).toBe(false);
      bancada.ambiente.relogio.avancar(1);
      await despertar();
      expect(apagou()).toBe(true);
      expect(await situacao(pessoa, id)).toMatchObject({ situacao: "precisa_reconectar", motivo });
    },
  );
});
