/** REV-FN-07 · o que acontece quando a fila esgota as oito tentativas, e as gerações. */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa, TAREFAS } from "./apoio.ts";

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;
const ESPERAS = [1, 5, 15, 30, 60, 180, 360];
let bancada: Bancada;
beforeEach(async () => {
  bancada = await montarBancada();
});
afterEach(() => bancada?.fechar());

const executar = () => bancada.executor.executar();
const avancar = (ms: number) => bancada.ambiente.relogio.avancar(ms);
const falhas = (n: number) => Array.from({ length: n }, () => "falha" as const);
const situacao = async (pessoa: Pessoa, id: Id) =>
  (await bancada.contas(pessoa)).conexoes.find((c) => c.id === id)?.situacao ?? "sumiu";
function naConta<T>(pessoa: Pessoa, fazer: (contexto: Contexto) => Promise<T>) {
  return bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    fazer({
      banco,
      titular: pessoa.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );
}
async function desligar(pessoa: Pessoa, id: Id, versao = 1) {
  const resposta = await bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: bancada.ambiente.novoId(),
        entity_id: id,
        command: "desconectarServico",
        after: null,
        observed_version: versao,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { connected: { seen: true, next: false } },
      }),
    }),
  );
  return (await resposta.json()).receipt;
}
async function esgotar() {
  await executar();
  for (const minutos of ESPERAS) {
    avancar(minutos * MINUTO);
    await executar();
  }
}

it("S1 · onze horas de provedor fora: a revogação tem de continuar tentando", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  const acesso = bancada.agenda.emitidas.at(-2) as string;
  bancada.agenda.programar("revogar", ...falhas(8));
  await desligar(a, id);
  await esgotar();
  // Daqui em diante o provedor responde.
  for (let dia = 0; dia < 7; dia += 1) {
    avancar(DIA);
    await executar();
  }
  await desligar(a, id, 2);
  await executar();
  await bancada.conectar(a, AGENDA);
  for (let i = 0; i < 3; i += 1) {
    await naConta(a, bancada.conexoes.prepararExclusao);
    avancar(DIA);
    await executar();
  }
  expect(await situacao(a, id)).toBe("sumiu");
  expect(bancada.agenda.aceita(acesso)).toBe(false);
});

it("S2 · onze horas de provedor fora: a renovação tem de voltar sozinha", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  bancada.agenda.programar("renovar", ...falhas(8));
  avancar(59 * MINUTO);
  await esgotar();
  for (let dia = 0; dia < 7; dia += 1) {
    avancar(DIA);
    await executar();
  }
  expect(await situacao(a, id)).toBe("conectado");
});

it("S3 · a cópia vencida que falhou oito vezes tem de sair", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  bancada.agenda.perder("conta-1", "revogada");
  avancar(59 * MINUTO);
  await executar();
  avancar(30 * DIA);
  const push = bancada.apagamentos.push;
  bancada.apagamentos.push = () => {
    throw new Error("banco ocupado");
  };
  await esgotar();
  bancada.apagamentos.push = push;
  for (let dia = 0; dia < 7; dia += 1) {
    avancar(DIA);
    await executar();
  }
  expect(bancada.apagamentos.some((x) => x.conexao === id)).toBe(true);
});

it("S4 · a geração do conteúdo tem de servir no preparar de um conector, que só lê", async () => {
  const a = await bancada.pessoa();
  const conexao = (await bancada.conectar(a, TAREFAS)).conexao as Id;
  const lida = await bancada.ambiente.banco
    .lerComoPessoa(a.titular, (banco) =>
      bancada.conexoes.geracaoDoConteudo(
        {
          banco,
          titular: a.titular,
          fuso: fuso("America/Sao_Paulo"),
          agora: bancada.ambiente.relogio.agora(),
        },
        { conexao, permissao: "ver" },
      ),
    )
    .catch((erro: Error & { code?: string }) => `${erro.code} ${erro.message}`);
  expect(lida).toBe(1);
});

it("S5 · renovação em curso ao desconectar, com provedor que responde 200 a credencial velha (RFC 7009)", async () => {
  const a = await bancada.pessoa();
  let viva: string | null = null;
  const espera = Promise.withResolvers<void>();
  const trocar = bancada.tarefas.trocar;
  let renovou = 0;
  Object.assign(bancada.tarefas, {
    async trocar(...p: Parameters<typeof trocar>) {
      const r = await trocar(...p);
      if (r.situacao === "concedido") viva = r.renovacao;
      return r;
    },
    async renovar(r: string) {
      renovou += 1;
      await espera.promise;
      if (r !== viva) return { situacao: "precisa_reconectar", motivo: "expirada" };
      viva = "segredo-simulado-renovacao-nova";
      return {
        situacao: "renovado",
        acesso: "segredo-simulado-acesso-novo",
        renovacao: viva,
        validadeSegundos: 3600,
      };
    },
    async revogar({ renovacao }: { renovacao: string | null }) {
      if (renovacao === viva) viva = null;
    },
  });
  const id = (await bancada.conectar(a, TAREFAS)).conexao as Id;
  avancar(59 * MINUTO);
  const emCurso = executar();
  await vi.waitFor(() => expect(renovou).toBe(1));
  await desligar(a, id);
  espera.resolve();
  await emCurso;
  await executar();
  expect(await situacao(a, id)).toBe("sumiu");
  expect(viva === null).toBe(true);
});

it("S6 · desconectar de novo: a versão do recibo é a do banco", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  bancada.agenda.programar("revogar", ...falhas(8));
  await desligar(a, id);
  const dois = await desligar(a, id, 2);
  const [linha] = await bancada.ambiente.comoAdmin<{ version: number }>(
    "SELECT version FROM connections WHERE id = $1",
    [id],
  );
  expect(dois.version).toBe(linha?.version);
});

it("S7 · reconectar com renovação em curso: a credencial nova fica", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, TAREFAS)).conexao as Id;
  const cifra = async () =>
    (
      await bancada.ambiente.comoAdmin<{ sealed: Buffer }>(
        "SELECT sealed FROM connection_private.connection_secrets WHERE id = $1",
        [id],
      )
    )[0]?.sealed;
  const espera = Promise.withResolvers<void>();
  bancada.tarefas.programar("renovar", { esperar: espera.promise });
  avancar(59 * MINUTO);
  const emCurso = executar();
  await vi.waitFor(() => expect(bancada.tarefas.chamadas.renovar).toBe(1));
  expect((await bancada.conectar(a, TAREFAS, { reconectar: id })).resultado).toBe("conectado");
  const nova = await cifra();
  espera.resolve();
  await emCurso;
  expect(await cifra()).toEqual(nova);
  // E a renovação seguinte da geração nova continua marcada.
  avancar(59 * MINUTO);
  await executar();
  expect(await cifra()).not.toEqual(nova);
  expect(await situacao(a, id)).toBe("conectado");
});

it("S8 · dois trabalhos de renovação vencidos da mesma conexão: uma chamada só", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, TAREFAS)).conexao as Id;
  await bancada.conectar(a, TAREFAS, { reconectar: id });
  await bancada.conectar(a, TAREFAS, { reconectar: id });
  avancar(59 * MINUTO);
  await Promise.all([executar(), executar(), executar()]);
  expect(bancada.tarefas.chamadas.renovar).toBe(1);
});

it("S9 · queda entre o provedor e a gravação: a posse vence e outro retoma", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, TAREFAS)).conexao as Id;
  avancar(59 * MINUTO);
  const { comoPessoa } = bancada.ambiente.banco;
  let renovou = false;
  const renovar = bancada.tarefas.renovar;
  bancada.tarefas.renovar = async (...p) => {
    const r = await renovar(...p);
    renovou = true;
    return r;
  };
  bancada.ambiente.banco.comoPessoa = (async (titular: Id, t: never) => {
    if (renovou) throw new Error("processo morreu");
    return comoPessoa(titular, t);
  }) as typeof comoPessoa;
  await executar();
  bancada.ambiente.banco.comoPessoa = comoPessoa;
  avancar(5 * MINUTO);
  await executar();
  expect(await situacao(a, id)).toBe("conectado");
});

it("S10 · desconectar uma conta não derruba a autorização de outra conta do mesmo serviço", async () => {
  const a = await bancada.pessoa();
  const um = (await bancada.conectar(a, AGENDA)).conexao as Id;
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta("conta-2") });
  await desligar(a, um);
  const fim = await bancada.concluir(a, AGENDA, volta);
  expect(fim.resultado).toBe("conectado");
});

it("S11 · o pedido vencido e o verificador saem na limpeza", async () => {
  const a = await bancada.pessoa();
  await bancada.abrir(a, AGENDA);
  avancar(400 * DIA);
  await bancada.executor.limpar();
  const linhas = await bancada.ambiente.comoAdmin(
    "SELECT 1 FROM connection_requests UNION ALL SELECT 2 FROM connection_private.connection_secrets",
  );
  expect(linhas).toEqual([]);
});

it("S12 · credencial que não vence, retirada na origem: alguém tem de poder avisar", async () => {
  const a = await bancada.pessoa();
  const trocar = bancada.agenda.trocar;
  bancada.agenda.trocar = async (...p) => {
    const r = await trocar(...p);
    return r.situacao === "concedido" ? { ...r, validadeSegundos: null } : r;
  };
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  bancada.agenda.perder("conta-1", "revogada");
  const ler: import("@app/servidor/modulo").Ler = (consulta) =>
    bancada.ambiente.banco.lerComoPessoa(a.titular, (banco) =>
      consulta({
        banco,
        titular: a.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: bancada.ambiente.relogio.agora(),
      }),
    );
  let avisou = false;
  const chamada = await bancada.conexoes.comAcessoDoConector(
    ler,
    { conexao: id, permissao: "ver" },
    async (acesso, geracao) => {
      expect(bancada.agenda.aceita(acesso)).toBe(false);
      avisou = await naConta(a, (ctx) =>
        bancada.conexoes.informarOcorrencia(ctx, id, geracao, {
          tipo: "perdeu_autorizacao",
          motivo: "revogada",
        }),
      );
    },
  );
  expect(chamada).toBe(true);
  expect(avisou).toBe(true);
  expect(
    await ler((ctx) => bancada.conexoes.geracaoDoConteudo(ctx, { conexao: id, permissao: "ver" })),
  ).toBeNull();
  expect(await situacao(a, id)).toBe("precisa_reconectar");
});

it("S13 · seis conexões de um provedor renovam sem se bloquear", async () => {
  const a = await bancada.pessoa();
  for (let i = 0; i < 6; i += 1) await bancada.conectar(a, AGENDA, { conta: `s13-${i}` });
  avancar(59 * MINUTO);
  await Promise.all([executar(), executar()]);
  const contas = await bancada.contas(a);
  expect(contas.conexoes.map((c) => c.situacao)).toEqual(Array(6).fill("conectado"));
  expect(bancada.agenda.chamadas.renovar).toBe(6);
});

it("a exclusão da conta elimina a credencial após sete dias sem confirmação", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  bancada.agenda.programar("revogar", ...falhas(40));
  expect(await naConta(a, bancada.conexoes.prepararExclusao)).toBe(false);
  avancar(7 * DIA - 1);
  expect(await naConta(a, bancada.conexoes.prepararExclusao)).toBe(false);
  expect(await situacao(a, id)).toBe("desconectando");
  avancar(1);
  expect(await naConta(a, bancada.conexoes.prepararExclusao)).toBe(true);
  expect(await situacao(a, id)).toBe("sumiu");
  expect(
    await bancada.ambiente.comoAdmin(
      "SELECT 1 FROM connection_private.connection_secrets WHERE owner_id = $1 AND id = $2",
      [a.titular, id],
    ),
  ).toEqual([]);
  expect(bancada.registros).toContainEqual(
    expect.objectContaining({
      nome: AGENDA,
      codigo: "revogacao_nao_confirmada",
    }),
  );
});
