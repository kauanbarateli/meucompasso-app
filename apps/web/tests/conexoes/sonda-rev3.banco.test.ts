/** REV3-FN-07 · a solução única: quem fica preso, o que se perde e o que acontece nas corridas. */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;
let bancada: Bancada;
beforeEach(async () => {
  bancada = await montarBancada();
});
afterEach(() => bancada?.fechar());

const executar = () => bancada.executor.executar();
const avancar = (ms: number) => bancada.ambiente.relogio.avancar(ms);
const admin = <T = Record<string, unknown>>(texto: string, valores?: unknown[]) =>
  bancada.ambiente.comoAdmin<T>(texto, valores);
const contexto = (pessoa: Pessoa, banco: Contexto["banco"]): Contexto => ({
  banco,
  titular: pessoa.titular,
  fuso: fuso("America/Sao_Paulo"),
  agora: bancada.ambiente.relogio.agora(),
});
const naConta = <T>(pessoa: Pessoa, fazer: (c: Contexto) => Promise<T>) =>
  bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) => fazer(contexto(pessoa, banco)));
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

async function encerrar(pessoa: Pessoa) {
  const linhas = await admin<{ id: Id; version: number }>(
    "SELECT id, version FROM connections WHERE owner_id = $1 AND status <> 'disconnected'",
    [pessoa.titular],
  );
  for (const { id, version } of linhas) await desligar(pessoa, id, version);
  for (let i = 0; i < 3; i += 1) {
    await executar();
    avancar(DIA);
  }
  expect((await bancada.contas(pessoa)).conexoes).toEqual([]);
}
/** Os códigos do banco que o diagnóstico anotou. */
const estados = (falhas: readonly unknown[]) =>
  falhas.map((d) => /"sqlstate":"([0-9A-Z]{5})"/.exec(JSON.stringify(d))?.[1]).join(",");
const vivas = () =>
  bancada.agenda.emitidas.filter((x) => x.includes("-acesso-") && bancada.agenda.aceita(x)).length;

const pendentes = async (a: Pessoa) =>
  (await admin("SELECT id FROM connection_revocations WHERE owner_id=$1", [a.titular])).length;
/** A pessoa tenta ligar; a página de Ajustes abre em seguida e dispara a fila. */
async function tentar(a: Pessoa, nome = "conta-1") {
  const fim = await bancada.conectar(a, AGENDA, { conta: nome });
  await executar();
  return fim.resultado;
}
/** Quantos minutos depois a pessoa consegue ligar, tentando de 10 em 10 minutos. */
async function minutosAteLigar(a: Pessoa, nome: string, limiteEmDias: number) {
  for (let min = 0; min <= limiteEmDias * 24 * 60; min += 10) {
    if ((await tentar(a, nome)) === "conectado") return min;
    avancar(10 * MINUTO);
  }
  return null;
}

it("G0 · controle: com o serviço respondendo, quem não deu permissão liga na segunda", async () => {
  const a = await bancada.pessoa();
  expect((await bancada.conectar(a, AGENDA, { escopos: [] })).resultado).toBe("sem_permissoes");
  await executar();
  expect(await tentar(a)).toBe("conectado");
});

it("G1 · a revogação falhou uma vez: a pessoa liga na tentativa seguinte", async () => {
  const a = await bancada.pessoa();
  bancada.agenda.programar("revogar", "falha");
  await bancada.conectar(a, AGENDA, { escopos: [] });
  await executar();
  expect(await tentar(a)).toBe("conectado");
});

it("G2 · o serviço ficou 12 h sem revogar e voltou: a pessoa liga logo", async () => {
  const a = await bancada.pessoa();
  const revogar = bancada.agenda.revogar;
  bancada.agenda.revogar = async () => {
    throw new Error("fora do ar");
  };
  await bancada.conectar(a, AGENDA, { escopos: [] });
  for (let i = 0; i < 72; i += 1) {
    await executar();
    avancar(10 * MINUTO);
  }
  bancada.agenda.revogar = revogar;
  const espera = await minutosAteLigar(a, "conta-1", 2);
  console.log(`G2 espera depois da volta: ${espera} min`);
  expect(espera).toBeLessThanOrEqual(10);
});

it("G3 · serviço que nunca confirma a revogação de uma credencial: a pessoa ainda liga", async () => {
  const a = await bancada.pessoa();
  const revogar = bancada.agenda.revogar;
  let presa: string | null = null;
  bancada.agenda.revogar = async (credencial, sinal) => {
    presa ??= credencial.acesso;
    if (credencial.acesso === presa) throw new Error("400");
    return revogar(credencial, sinal);
  };
  await bancada.conectar(a, AGENDA, { escopos: [] });
  await executar();
  const resultados = new Set<string>();
  for (let dia = 0; dia < 30; dia += 1) {
    resultados.add(await tentar(a));
    avancar(DIA);
  }
  const vistas = await bancada.contas(a);
  console.log(
    `G3 em 30 dias: ${[...resultados].join(",")}; na tela ${vistas.conexoes.length} conexões; pendentes ${await pendentes(a)}`,
  );
  expect([...resultados]).toContain("conectado");
});

it("G4 · escolheu a conta errada ao reconectar: consegue ligar a outra em seguida", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA, { conta: "pessoal" })).conexao as Id;
  bancada.agenda.programar("revogar", "falha");
  const fim = await bancada.conectar(a, AGENDA, { conta: "trabalho", reconectar: id });
  expect(fim.resultado).toBe("outra_identidade");
  await executar();
  expect(await tentar(a, "trabalho")).toBe("conectado");
});

it("G5 · desconectou, o serviço confirmou, mas a credencial antiga não: volta a ligar", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  const antiga = bancada.agenda.emitidas.at(-2) as string;
  await bancada.conectar(a, AGENDA, { reconectar: id });
  const revogar = bancada.agenda.revogar;
  bancada.agenda.revogar = async (credencial, sinal) => {
    if (credencial.acesso === antiga) throw new Error("400");
    return revogar(credencial, sinal);
  };
  await desligar(a, id, 2);
  await executar();
  expect((await bancada.contas(a)).conexoes).toEqual([]);
  const resultados = new Set<string>();
  for (let dia = 0; dia < 10; dia += 1) {
    resultados.add(await tentar(a));
    avancar(DIA);
  }
  console.log(`G5 em 10 dias: ${[...resultados].join(",")}`);
  expect([...resultados]).toContain("conectado");
});

it("G6 · desconectar enquanto a fila confere a credencial antiga: ela sai logo", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  await bancada.conectar(a, AGENDA, { reconectar: id });
  const { lerComoPessoa } = bancada.ambiente.banco;
  let leituras = 0;
  bancada.ambiente.banco.lerComoPessoa = (async (titular: Id, t: never) => {
    const r = await lerComoPessoa(titular, t);
    leituras += 1;
    if (leituras === 2) {
      bancada.ambiente.banco.lerComoPessoa = lerComoPessoa;
      await desligar(a, id, 2);
    }
    return r;
  }) as typeof lerComoPessoa;
  await executar();
  expect(leituras).toBe(2);
  await executar();
  avancar(10 * MINUTO);
  await executar();
  console.log(`G6 dez minutos depois: vivas=${vivas()} pendentes=${await pendentes(a)}`);
  expect(vivas()).toBe(0);
});

it("G7 · falha ao gravar e o serviço também não revoga na hora: fica à espera na fila", async () => {
  const a = await bancada.pessoa();
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta() });
  const { comoPessoa } = bancada.ambiente.banco;
  const trocar = bancada.agenda.trocar;
  let falhar = false;
  bancada.agenda.trocar = async (...x) => {
    const r = await trocar(...x);
    falhar = true;
    return r;
  };
  bancada.ambiente.banco.comoPessoa = (async (titular: Id, t: never) => {
    if (!falhar) return comoPessoa(titular, t);
    bancada.ambiente.banco.comoPessoa = comoPessoa;
    throw new Error("banco fora do ar");
  }) as typeof comoPessoa;
  bancada.agenda.programar("revogar", "falha");
  expect((await bancada.concluir(a, AGENDA, volta)).resultado).toBe("indisponivel");
  await encerrar(a);
  console.log(
    `G7 vivas=${vivas()} registros=${JSON.stringify(bancada.registros.filter((r) => (r as { codigo: string }).codigo === "revogacao_nao_confirmada"))}`,
  );
  expect(vivas()).toBe(0);
});

it("G8 · corrida: reconectar, renovar, avisar e desconectar ao mesmo tempo", async () => {
  const codigos: string[] = [];
  const resultados: Record<string, number> = {};
  for (let volta = 0; volta < 12; volta += 1) {
    const a = await bancada.pessoa();
    const nome = `g8-${volta}`;
    const id = (await bancada.conectar(a, AGENDA, { conta: nome })).conexao as Id;
    const voltas = [];
    for (let i = 0; i < 3; i += 1) {
      voltas.push(
        bancada.agenda.decidir(await bancada.abrir(a, AGENDA, i ? id : undefined), {
          conta: conta(nome),
        }),
      );
    }
    avancar(59 * MINUTO);
    // Os pedidos valem dez minutos: refaz os que venceram.
    voltas.length = 0;
    for (let i = 0; i < 3; i += 1) {
      voltas.push(
        bancada.agenda.decidir(await bancada.abrir(a, AGENDA, i ? id : undefined), {
          conta: conta(nome),
        }),
      );
    }
    const corrida = await Promise.allSettled([
      executar(),
      bancada.concluir(a, AGENDA, voltas[0] as string),
      naConta(a, (c) =>
        bancada.conexoes.informarOcorrencia(c, id, 1, {
          tipo: "perdeu_autorizacao",
          motivo: "expirada",
        }),
      ),
      bancada.concluir(a, AGENDA, voltas[1] as string),
      executar(),
      volta % 2 ? desligar(a, id, 1) : naConta(a, bancada.conexoes.prepararExclusao),
      bancada.concluir(a, AGENDA, voltas[2] as string),
      executar(),
    ]);
    for (const r of corrida) {
      if (r.status === "rejected")
        codigos.push(String((r.reason as { code?: string }).code ?? r.reason));
      else if (r.value && typeof r.value === "object" && "resultado" in r.value) {
        const { resultado } = r.value as { resultado: string };
        resultados[resultado] = (resultados[resultado] ?? 0) + 1;
      }
    }
    await encerrar(a);
  }
  const falhasDoBanco = bancada.ambiente.diagnosticos.filter((d) =>
    /"sqlstate":"(23|40)/.test(JSON.stringify(d)),
  );
  console.log(
    `G8 ${JSON.stringify(resultados)} rejeitados=${JSON.stringify(codigos)} erros do banco=${JSON.stringify(falhasDoBanco)} vivas=${vivas()}`,
  );
  const mortos = await admin(
    "SELECT entity_type, error_type, error_code FROM jobs WHERE status = 'failed'",
  );
  // No começo da mensagem: o relatório corta os objetos.
  expect(
    { vivas: vivas(), codigos, mortos, banco: falhasDoBanco.length },
    `banco=${estados(falhasDoBanco)} mortos=${JSON.stringify(mortos)}`,
  ).toEqual({
    vivas: 0,
    codigos: [],
    mortos: [],
    banco: 0,
  });
});

it("G9 · banco que não volta: registra só o serviço e o resultado", async () => {
  const a = await bancada.pessoa();
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta("g9") });
  const { comoPessoa } = bancada.ambiente.banco;
  const trocar = bancada.agenda.trocar;
  let falhar = false;
  bancada.agenda.trocar = async (...x) => {
    const r = await trocar(...x);
    falhar = true;
    return r;
  };
  bancada.ambiente.banco.comoPessoa = (async (titular: Id, t: never) => {
    if (falhar) throw new Error("banco fora do ar");
    return comoPessoa(titular, t);
  }) as typeof comoPessoa;
  const resposta = await bancada.voltarNaApi(a, AGENDA, volta);
  bancada.ambiente.banco.comoPessoa = comoPessoa;
  expect(resposta.headers.get("location")).toContain("resultado=indisponivel");
  const ditos = bancada.registros.filter(
    (r) => (r as { codigo: string }).codigo === "revogacao_nao_confirmada",
  );
  expect(ditos).toEqual([
    {
      evento: "conexao",
      nome: AGENDA,
      codigo: "revogacao_nao_confirmada",
      duracao_ms: 0,
      contagem: 1,
    },
  ]);
  const tudo = JSON.stringify([bancada.registros, bancada.ambiente.diagnosticos]);
  for (const x of [a.titular, "g9", ...bancada.agenda.emitidas]) expect(tudo).not.toContain(x);
});

it("G10 · corridas sorteadas: nada vivo, nada duplicado, nenhum erro do banco", async () => {
  let semente = 20261226;
  const sorteio = () => {
    semente = (semente * 1103515245 + 12345) % 2147483648;
    return semente / 2147483648;
  };
  const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  const rejeitados: string[] = [];
  const resultados: Record<string, number> = {};
  let maisDeUm = 0;
  for (let volta = 0; volta < 16; volta += 1) {
    const a = await bancada.pessoa();
    const nome = `g10-${volta}`;
    const id = (await bancada.conectar(a, AGENDA, { conta: nome })).conexao as Id;
    avancar(59 * MINUTO);
    const voltas = await Promise.all(
      [id, undefined, id].map(async (alvo) =>
        bancada.agenda.decidir(await bancada.abrir(a, AGENDA, alvo), { conta: conta(nome) }),
      ),
    );
    for (const operacao of ["renovar", "revogar", "trocar"] as const)
      bancada.agenda.programar(operacao, { esperar: dormir(sorteio() * 60) });
    const passos = [
      executar,
      executar,
      executar,
      ...voltas.map((v) => () => bancada.concluir(a, AGENDA, v)),
      () =>
        naConta(a, (c) =>
          bancada.conexoes.informarOcorrencia(c, id, 1, {
            tipo: "perdeu_autorizacao",
            motivo: "expirada",
          }),
        ),
      async () => {
        const [l] = await admin<{ version: number }>(
          "SELECT version FROM connections WHERE id=$1",
          [id],
        );
        if (l) return desligar(a, id, l.version);
      },
    ];
    const corrida = await Promise.allSettled(
      passos.map(async (passo, i) => {
        // A desconexão chega mais tarde, para pegar as outras no meio.
        await dormir(sorteio() * 60 + (i === passos.length - 1 ? 40 : 0));
        return passo();
      }),
    );
    for (const r of corrida) {
      if (r.status === "rejected") rejeitados.push(String(r.reason?.code ?? r.reason));
      else if (r.value && typeof r.value === "object" && "resultado" in r.value) {
        const { resultado } = r.value as { resultado: string };
        resultados[resultado] = (resultados[resultado] ?? 0) + 1;
      }
    }
    const repetidos = await admin(
      `SELECT 1 FROM jobs WHERE kind='conexoes' AND status IN ('pending','running')
       GROUP BY owner_id, connection_id, entity_type HAVING count(*) > 1`,
    );
    maisDeUm += repetidos.length;
    await encerrar(a);
    for (let i = 0; i < 3; i += 1) {
      avancar(DIA);
      await executar();
    }
  }
  const doBanco = bancada.ambiente.diagnosticos.filter((d) =>
    /"sqlstate":"[0-9A-Z]{5}"/.test(JSON.stringify(d)),
  );
  console.log(
    `G10 ${JSON.stringify(resultados)} rejeitados=${JSON.stringify(rejeitados)} banco=${JSON.stringify(doBanco)} vivas=${vivas()} repetidos=${maisDeUm}`,
  );
  expect(
    { vivas: vivas(), rejeitados, banco: doBanco.length, maisDeUm },
    `banco=${estados(doBanco)} rejeitados=${rejeitados.join(",")}`,
  ).toEqual({
    vivas: 0,
    rejeitados: [],
    banco: 0,
    maisDeUm: 0,
  });
});

it("a revogação já em curso pede que a pessoa tente de novo em instantes", async () => {
  const a = await bancada.pessoa();
  await bancada.conectar(a, AGENDA, { escopos: [] });
  const iniciada = Promise.withResolvers<void>();
  const concluirRevogacao = Promise.withResolvers<void>();
  const revogar = bancada.agenda.revogar;
  bancada.agenda.revogar = async (credencial, sinal) => {
    iniciada.resolve();
    await concluirRevogacao.promise;
    return revogar(credencial, sinal);
  };

  const emCurso = executar();
  try {
    await iniciada.promise;
    expect((await bancada.conectar(a, AGENDA)).resultado).toBe("revogacao_em_curso");
    expect((await bancada.contas(a)).conexoes).toEqual([]);
  } finally {
    concluirRevogacao.resolve();
    await emCurso;
  }
  expect(await tentar(a)).toBe("conectado");
});

it("H4 · a fila pega a revogação enquanto a autorização ainda não confirmou: ela espera e poupa a conta", async () => {
  const a = await bancada.pessoa();
  bancada.agenda.programar("revogar", "falha");
  await bancada.conectar(a, AGENDA, { escopos: [] });
  await executar();
  avancar(5 * MINUTO);
  const retorno = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta() });
  const { comoPessoa } = bancada.ambiente.banco;
  const trocar = bancada.agenda.trocar;
  let trocou = false;
  const decidiu = Promise.withResolvers<void>();
  const confirmar = Promise.withResolvers<void>();
  bancada.agenda.trocar = async (...x) => {
    const r = await trocar(...x);
    trocou = true;
    return r;
  };
  bancada.ambiente.banco.comoPessoa = (async (
    titular: Id,
    trabalho: Parameters<typeof comoPessoa>[1],
  ) => {
    if (!trocou) return comoPessoa(titular, trabalho);
    bancada.ambiente.banco.comoPessoa = comoPessoa;
    return comoPessoa(titular, async (banco) => {
      const r = await trabalho(banco);
      decidiu.resolve();
      await confirmar.promise;
      return r;
    });
  }) as typeof comoPessoa;
  const antes = bancada.agenda.chamadas.revogar;
  const concluindo = bancada.concluir(a, AGENDA, retorno);
  let fila: ReturnType<typeof executar> | undefined;
  let filaTerminou = false;
  try {
    await Promise.race([
      decidiu.promise,
      concluindo.then(() => {
        throw new Error("A autorização terminou antes de aguardar a confirmação.");
      }),
    ]);
    fila = executar().then((resultado) => {
      filaTerminou = true;
      return resultado;
    });
    // Antes do commit, a fila deve ter chegado à trava ou terminado a tentativa.
    await expect
      .poll(async () => {
        if (filaTerminou) return true;
        const bloqueios = await admin(`
        SELECT 1 FROM pg_locks
        WHERE database = (SELECT oid FROM pg_database WHERE datname = current_database())
          AND locktype = 'advisory' AND NOT granted
      `);
        return bloqueios.length > 0;
      })
      .toBe(true);
  } finally {
    confirmar.resolve();
    await Promise.all([concluindo, fila]);
  }
  expect((await concluindo).resultado).toBe("conectado");
  expect(bancada.agenda.chamadas.revogar - antes).toBe(0);
  await encerrar(a);
  expect([vivas(), await pendentes(a)]).toEqual([0, 0]);
});
