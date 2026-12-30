/** As medidas de PR-03 que não são as suítes. Cada uma devolve números, sem segredo. */
import { randomBytes, randomFillSync } from "node:crypto";
import { setTimeout as esperar } from "node:timers/promises";
import type pg from "pg";
import { contaNoServidor } from "../../modules/conta/servidor.ts";
import { tarefasNoServidor } from "../../modules/tarefas/servidor.ts";
import { criarGeradorDeIds } from "../../packages/base/gerador-de-ids.ts";
import { fuso, instante } from "../../packages/base/tempo.ts";
import { criarApi } from "../../packages/servidor/api.ts";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { criarIdentidade } from "../../packages/servidor/identidade.ts";
import { conexaoDaSuite } from "../../packages/testes/ambiente.ts";
import type { Acesso } from "./consumo.ts";
import type { Alvo } from "./preparo.ts";
import type { Temporaria } from "./temporaria.ts";

const ms = (desde: number) => Math.round(performance.now() - desde);

const falha = (erro: unknown) => {
  const { code, message } = erro as { code?: string; message?: string };
  return `${code ? `SQLSTATE ${code}: ` : ""}${message ?? String(erro)}`;
};

/** Uma base só das medidas, cópia do modelo, como cada suíte faz a sua. */
export async function criarBaseDeMedida(alvo: Alvo): Promise<string> {
  const base = `medida_${randomBytes(4).toString("hex")}`;
  const administrador = await alvo.conectar(alvo.banco.usuario, alvo.banco.bancoDeManutencao);
  try {
    await administrador.query(
      `CREATE DATABASE ${base} TEMPLATE ${alvo.banco.banco} OWNER app_migrator`,
    );
  } finally {
    await administrador.end();
  }
  return base;
}

/** `SET LOCAL transaction_timeout = 3s`, como o FN-04 usa, pelos dois caminhos. */
export async function limiteDeTransacao(alvo: Alvo, base: string) {
  const casos: Record<string, (conexao: pg.Client) => Promise<void>> = {
    "um comando de 8 s": async (conexao) => {
      await conexao.query("SELECT pg_sleep(8)");
    },
    "dez comandos de 0,8 s": async (conexao) => {
      for (let n = 0; n < 10; n++) await conexao.query("SELECT pg_sleep(0.8)");
    },
    "parada 5 s sem comando": async (conexao) => {
      await esperar(5_000);
      await conexao.query("SELECT 1");
    },
    "controle de 1 s": async (conexao) => {
      await conexao.query("SELECT pg_sleep(1)");
    },
  };
  const caminhos = {
    direta: () => alvo.conectar("app_service", base),
    compartilhada: () => alvo.conectarComoServico(base),
  };
  const linhas = [];
  for (const [caminho, ligar] of Object.entries(caminhos)) {
    for (const [caso, rodar] of Object.entries(casos)) {
      const conexao = await ligar();
      let inicio = performance.now();
      let fim = "confirmou";
      try {
        await conexao.query("BEGIN");
        await conexao.query("SET LOCAL transaction_timeout = '3s'");
        inicio = performance.now();
        await rodar(conexao);
        await conexao.query("COMMIT");
      } catch (erro) {
        fim = `cortada: ${falha(erro)}`;
      }
      const duracaoMs = ms(inicio);
      const conexaoSegue = await conexao.query("SELECT 1").then(
        () => true,
        () => false,
      );
      await conexao.end().catch(() => {});
      linhas.push({ caminho, caso, fim, duracaoMs, conexaoSegue });
    }
    const nova = await ligar();
    const { rows } = await nova.query("SHOW transaction_timeout");
    linhas.push({ caminho, caso: "conexão seguinte", transaction_timeout: rows[0] });
    await nova.end();
  }
  return linhas;
}

/**
 * Duas conexões do serviço disputam a compartilhada. Conta quantas vezes a mesma conexão do
 * cliente caiu em outra do servidor e se sobrou papel ou titular de uma transação anterior.
 */
export async function trocaDeConexao(alvo: Alvo, base: string, rodadas = 20) {
  const a = await alvo.conectarComoServico(base);
  const b = await alvo.conectarComoServico(base);
  const servidores = new Set<number>();
  let trocas = 0;
  let sobras = 0;
  let anterior: number | undefined;

  async function comoPessoa(conexao: pg.Client, titular: string) {
    await conexao.query("BEGIN");
    const { rows } = await conexao.query(
      `SELECT pg_backend_pid() AS pid, current_user AS papel,
              coalesce(current_setting('app.owner_id', true), '') AS titular`,
    );
    const { pid, papel, titular: achado } = rows[0];
    if (papel !== "app_service" || achado !== "") sobras++;
    servidores.add(pid);
    await conexao.query("SET LOCAL ROLE app_person");
    await conexao.query("SELECT set_config('app.owner_id', $1, true)", [titular]);
    return pid as number;
  }

  try {
    for (let n = 0; n < rodadas; n++) {
      // `b` segura uma conexão do servidor enquanto `a` pede outra, e depois inverte.
      await comoPessoa(b, `b${n}`);
      const pid = await comoPessoa(a, `a${n}`);
      if (anterior !== undefined && pid !== anterior) trocas++;
      anterior = pid;
      await a.query("COMMIT");
      await b.query("COMMIT");
      const antes = await comoPessoa(a, `a${n}`);
      if (antes !== anterior) trocas++;
      anterior = antes;
      await a.query("COMMIT");
    }
  } finally {
    await a.end();
    await b.end();
  }
  return { rodadas, conexoesDoServidor: servidores.size, trocas, sobras };
}

/** O que o servidor registraria de uma gravação recusada: só os parâmetros que decidem. */
export async function registroDoServidor(alvo: Alvo) {
  if (!alvo.conectarDono) return { ensaio: "só no Neon" };
  const dono = await alvo.conectarDono();
  const nomes = [
    "log_min_messages",
    "log_min_error_statement",
    "log_error_verbosity",
    "log_statement",
    "log_min_duration_statement",
    "log_parameter_max_length",
    "log_parameter_max_length_on_error",
  ];
  try {
    const { rows: atuais } = await dono.query(
      "SELECT name, setting, context FROM pg_settings WHERE name = ANY($1) ORDER BY 1",
      [nomes],
    );
    const { rows: banco } = await dono.query("SELECT current_database() AS nome");
    const tentativas: Record<string, string> = {};
    for (const [nome, valor] of [
      ["log_parameter_max_length_on_error", "0"],
      ["log_error_verbosity", "terse"],
      ["log_min_error_statement", "panic"],
    ] as const) {
      tentativas[`${nome}=${valor}`] = await dono
        .query(`ALTER DATABASE ${banco[0].nome} SET ${nome} = '${valor}'`)
        .then(() => "aceito", falha);
    }
    return { atuais, tentativas };
  } finally {
    await dono.end();
  }
}

/** Apaga uma linha, volta a branch ao instante anterior e espera a linha reaparecer. */
export async function voltaNoTempo(alvo: Alvo, temporaria: Temporaria) {
  const comoDono = alvo.conectarDono;
  if (!comoDono) return { ensaio: "só no Neon" };
  const dono = await comoDono();
  await dono.query("CREATE TABLE volta (id integer PRIMARY KEY, texto text NOT NULL)");
  await dono.query("INSERT INTO volta VALUES (1, 'fica'), (2, 'apagada')");
  await esperar(5_000);
  const { rows } = await dono.query("SELECT clock_timestamp() AS agora");
  await esperar(5_000);
  await dono.query("DELETE FROM volta WHERE id = 2");
  const linhas = async (conexao: pg.Client) =>
    (await conexao.query("SELECT count(*)::int AS n FROM volta")).rows[0].n as number;
  const depoisDeApagar = await linhas(dono);
  await dono.end();

  const inicio = performance.now();
  await temporaria.voltarAte(rows[0].agora);
  const comandoMs = ms(inicio);
  for (;;) {
    try {
      const conexao = await comoDono();
      const voltaram = await linhas(conexao);
      await conexao.end();
      if (voltaram === 2)
        return { depoisDeApagar, voltaram, comandoMs, linhaDeVoltaMs: ms(inicio) };
    } catch (erro) {
      if (ms(inicio) > 120_000) throw erro;
    }
    if (ms(inicio) > 120_000) throw new Error("A linha não voltou em 120 s.");
    await esperar(500);
  }
}

const ORIGEM = "http://localhost:3000";

/**
 * A API com os módulos da aplicação (`apps/web/servidor/montagem.ts`), sem a fila, com o papel do
 * serviço pelo caminho dele, e a contagem do que o banco mandou pela rede.
 */
export function abrirServico(alvo: Alvo, base: string) {
  const banco = criarBanco(conexaoDaSuite(alvo.banco, "app_service", base));
  const fluxos: { bytesRead: number }[] = [];
  banco.conexoes.on("connect", (cliente) => {
    fluxos.push(
      (cliente as unknown as { connection: { stream: { bytesRead: number } } }).connection.stream,
    );
  });
  const segredo = randomBytes(32).toString("hex");
  const relogio = { agora: () => instante(new Date().toISOString()) };
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const identidade = criarIdentidade({ conexoes: banco.conexoes, segredo, origem: ORIGEM });
  const api = criarApi({
    banco,
    sessoes: identidade,
    conta: contaNoServidor,
    modulos: [contaNoServidor, tarefasNoServidor],
    relogio,
    ids,
    origem: ORIGEM,
    chave: segredo,
    registrar: () => {},
  });

  async function pedir(pedido: Request) {
    const inicio = performance.now();
    const resposta = await api.tratar(pedido);
    const corpo = await resposta.text();
    const demora = ms(inicio);
    if (resposta.status !== 200) throw new Error(`O serviço respondeu ${resposta.status}.`);
    return { demora, corpo: JSON.parse(corpo) };
  }

  async function pessoa() {
    const email = `${randomBytes(8).toString("hex")}@exemplo.invalid`;
    const senha = randomBytes(12).toString("hex");
    const titular = await identidade.criarAcesso({ nome: "Pessoa Sintética", email, senha });
    await banco.comoPessoa(titular, (transacao) =>
      contaNoServidor.criar(
        transacao,
        { titular, fuso: fuso("America/Sao_Paulo") },
        relogio.agora(),
      ),
    );
    const cookie = await identidade.entrar({ email, senha });
    const cabecalhos = { cookie, "x-app-account": titular as string };
    let tarefas = 0;
    // O serviço responde 200 também quando recusa: sem conferir o recibo e a lista, a medida
    // de uma gravação recusada passaria por medida de gravação.
    return {
      tarefas: () => tarefas,
      async consultar() {
        const { demora, corpo } = await pedir(
          new Request(`${ORIGEM}/api/v1/consultas/listaDeTarefas`, { headers: cabecalhos }),
        );
        const vieram = corpo.data.tarefas.length;
        if (vieram !== tarefas) throw new Error(`A lista trouxe ${vieram} de ${tarefas} tarefas.`);
        return demora;
      },
      async gravar() {
        const { demora, corpo } = await pedir(
          new Request(`${ORIGEM}/api/v1/comandos`, {
            method: "POST",
            headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
            body: JSON.stringify({
              contract: "sync/v1",
              command: "criarTarefa",
              operation_id: ids.novo(),
              entity_id: ids.novo(),
              observed_version: null,
              after: null,
              changes: {
                title: { next: `Tarefa sintética ${tarefas + 1}` },
                description: { next: "" },
                due_on: { next: null },
              },
              created_at: relogio.agora(),
            }),
          }),
        );
        const { result, code } = corpo.receipt;
        if (result !== "applied")
          throw new Error(`A gravação não foi aplicada: ${result} ${code}.`);
        tarefas++;
        return demora;
      },
    };
  }

  return {
    pessoa,
    bytesDoBanco: () => fluxos.reduce((soma, fluxo) => soma + fluxo.bytesRead, 0),
    /** A reserva da fila: uma consulta mínima, sem pessoa. */
    reserva: () => banco.conexoes.query("SELECT 1"),
    fechar: () => banco.fechar(),
  };
}

export type Pessoa = Awaited<ReturnType<ReturnType<typeof abrirServico>["pessoa"]>>;

export function fazerAcesso(
  servico: ReturnType<typeof abrirServico>,
  pessoas: readonly Pessoa[],
  { pessoa, tipo }: Acesso,
) {
  if (tipo === "reserva" || pessoa === null) return servico.reserva();
  const quem = pessoas[pessoa] as Pessoa;
  return tipo === "gravar" ? quem.gravar() : quem.consultar();
}

/**
 * Ciclos de dormir e acordar. Cada um espera sem tocar no banco, mede o primeiro pedido e,
 * em seguida, pedidos com o banco de pé. O início do servidor diz se ele de fato dormiu.
 */
export async function dormirEAcordar(
  alvo: Alvo,
  base: string,
  { ciclos, esperaMs, anotar }: { ciclos: number; esperaMs: number; anotar(): void },
) {
  const servico = abrirServico(alvo, base);
  const inicioDoServidor = async () => {
    const conexao = await alvo.conectar(alvo.banco.usuario, base);
    const { rows } = await conexao.query("SELECT pg_postmaster_start_time()::text AS em");
    await conexao.end();
    return rows[0].em as string;
  };
  // Quanto custa ir e voltar desta máquina ao banco, para ler os outros tempos.
  const sonda = await alvo.conectarComoServico(base);
  const voltas: number[] = [];
  for (let n = 0; n < 11; n++) {
    const inicio = performance.now();
    await sonda.query("SELECT 1");
    voltas.push(ms(inicio));
  }
  await sonda.end();
  const idaEVoltaMs = voltas.sort((a, b) => a - b)[5];
  try {
    const eu = await servico.pessoa();
    for (let n = 0; n < 20; n++) await eu.gravar();
    await eu.consultar();
    const noComeco = eu.tarefas();
    let anterior = await inicioDoServidor();
    anotar();

    const resultados = [];
    for (let ciclo = 1; ciclo <= ciclos; ciclo++) {
      await esperar(esperaMs);
      anotar();
      const primeiroMs = await eu.consultar();
      const ligado: number[] = [];
      for (let n = 0; n < 5; n++) ligado.push(await eu.consultar());
      const gravando: number[] = [];
      for (let n = 0; n < 3; n++) gravando.push(await eu.gravar());
      let bytes = servico.bytesDoBanco();
      await eu.consultar();
      const bytesPorConsulta = servico.bytesDoBanco() - bytes;
      bytes = servico.bytesDoBanco();
      await eu.gravar();
      const bytesPorGravacao = servico.bytesDoBanco() - bytes;
      // Passados 10 s parada, o `pg` fecha a conexão: mede o custo de abrir outra, acordado.
      await esperar(Math.min(esperaMs, 12_000));
      const conexaoNovaMs = await eu.consultar();
      const agora = await inicioDoServidor();
      anotar();
      resultados.push({
        ciclo,
        dormiu: agora !== anterior,
        primeiroMs,
        conexaoNovaMs,
        consultaMs: ligado,
        gravacaoMs: gravando,
        bytesPorConsulta,
        bytesPorGravacao,
      });
      anterior = agora;
    }
    const tarefasNaLista = `de ${noComeco} a ${eu.tarefas()}`;
    return { idaEVoltaMs, tarefasNaLista, ciclos: resultados };
  } finally {
    await servico.fechar();
  }
}
