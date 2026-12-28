/**
 * Quem grava em Conexões trava primeiro o contador do titular. O comando já fazia assim: quem
 * fazia o contrário esperava o comando, e o comando esperava por ele.
 */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { type Contexto, travarContadorDeMudancas } from "@app/servidor/modulo";
import { sql } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
beforeEach(async () => {
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  bancada = await montarBancada(undefined, [provedorDoGoogle(google, google.transportar)]);
});
afterEach(() => bancada?.fechar());

const admin = <T = Record<string, unknown>>(texto: string, valores?: unknown[]) =>
  bancada.ambiente.comoAdmin<T>(texto, valores);
const contexto = (titular: Id, banco: Contexto["banco"]): Contexto => ({
  banco,
  titular,
  fuso: fuso("America/Sao_Paulo"),
  agora: bancada.ambiente.relogio.agora(),
});
const naConta = <T>(pessoa: Pessoa, fazer: (c: Contexto) => Promise<T>) =>
  bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    fazer(contexto(pessoa.titular, banco)),
  );

async function ligada(servico = AGENDA) {
  const pessoa = await bancada.pessoa();
  const endereco = await bancada.abrir(pessoa, servico);
  const provedor = servico === AGENDA ? bancada.agenda : google;
  const volta = provedor.decidir(endereco, { conta: conta() });
  const id = (await bancada.concluir(pessoa, servico, volta)).conexao as Id;
  const versao = (await bancada.contas(pessoa)).conexoes[0]?.version as number;
  // A linha do contador já existe: assim a espera por ela é em fila.
  await naConta(pessoa, travarContadorDeMudancas);
  return { pessoa, id, versao };
}

async function desconectar(pessoa: Pessoa, id: Id, versao: number) {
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
  return ((await resposta.json()) as { receipt?: { result: string } }).receipt?.result;
}

async function esperarNaTrava(quantos: number) {
  for (let i = 0; i < 200; i += 1) {
    const [linha] = await admin<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if ((linha?.n ?? 0) >= quantos) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error(`Menos de ${quantos} à espera.`);
}

/**
 * Ambos esperam pelo contador. Antes de soltá-lo, o titular da trava também toma a trava de
 * Conexões: se o outro a segurou antes do contador, surge 40P01 independentemente da ordem
 * em que o banco acordaria os dois. Com as travas certas, qualquer resultado pode vencer.
 */
async function emFila<A, B>(titular: Id, comando: () => Promise<A>, outro: () => Promise<B>) {
  let soltar = () => {};
  const solto = new Promise<void>((ok) => {
    soltar = ok;
  });
  let avisar = () => {};
  const preso = new Promise<void>((ok) => {
    avisar = ok;
  });
  const contador = bancada.ambiente.banco.comoPessoa(titular, async (banco) => {
    await travarContadorDeMudancas(contexto(titular, banco));
    avisar();
    await solto;
    // A mesma ordem do produto, sem usar a fila dos dois concorrentes como garantia.
    await sql`SELECT pg_advisory_xact_lock(hashtext('connections'), hashtext(${titular}))`.execute(
      banco,
    );
  });
  await preso;
  let primeiro: Promise<A>;
  let segundo: Promise<B>;
  try {
    primeiro = comando();
    await esperarNaTrava(1);
    segundo = outro();
    await esperarNaTrava(2);
  } finally {
    soltar();
    await contador;
  }
  return Promise.allSettled([primeiro, segundo]);
}

const doBanco = () =>
  bancada.ambiente.diagnosticos.flatMap(
    (d) => /"sqlstate":"([0-9A-Z]{5})"/.exec(JSON.stringify(d))?.[1] ?? [],
  );

it("o trabalho não segura a própria linha enquanto espera o contador", async () => {
  const { pessoa, id, versao } = await ligada();
  bancada.ambiente.relogio.avancar(59 * 60_000);

  const [comando, fila] = await emFila(
    pessoa.titular,
    () => desconectar(pessoa, id, versao),
    () => bancada.executor.executar(),
  );

  const falhas = await admin(
    "SELECT entity_type, error_code FROM jobs WHERE error_code IS NOT NULL",
  );
  expect(
    { comando, fila: fila.status, banco: doBanco(), falhas },
    `banco=${doBanco().join(",")} falhas=${JSON.stringify(falhas)}`,
  ).toEqual({
    comando: { status: "fulfilled", value: "applied" },
    fila: "fulfilled",
    banco: [],
    falhas: [],
  });
});

it("a volta da autorização não segura a conta enquanto espera o contador", async () => {
  const { pessoa, id, versao } = await ligada("google");
  const calendario = bancada.ambiente.novoId();
  const evento = bancada.ambiente.novoId();
  await admin(
    `INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,changed_at,changed_channel)
     VALUES ($1,$2,$3,'calendario-sintetico','Calendário sintético',now(),'web')`,
    [pessoa.titular, calendario, id],
  );
  await admin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,changed_at)
     VALUES ($1,$2,$3,'evento-sintetico','Evento sintético',now())`,
    [pessoa.titular, evento, calendario],
  );
  expect(
    await admin("SELECT id FROM google_events WHERE owner_id=$1 AND id=$2", [
      pessoa.titular,
      evento,
    ]),
  ).toHaveLength(1);
  const volta = google.decidir(await bancada.abrir(pessoa, "google", id), { conta: conta() });

  // A autorização não escreve a conexão no diário. Uma sonda só deste teste observa a versão
  // e o contador na própria transação, antes de o comando registrar sua mudança.
  const sufixo = bancada.ambiente.novoId().replaceAll("-", "");
  const tabela = `prova_travas_${sufixo}`;
  const funcao = `observar_travas_${sufixo}`;
  const gatilho = `observar_${sufixo}`;
  await admin(
    `CREATE TABLE public.${tabela} (situacao text NOT NULL, versao integer NOT NULL, contador bigint NOT NULL)`,
  );
  try {
    await admin(`CREATE FUNCTION public.${funcao}() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
      BEGIN
        IF NEW.owner_id = '${pessoa.titular}'::uuid AND NEW.id = '${id}'::uuid THEN
          INSERT INTO public.${tabela} (situacao, versao, contador)
          SELECT NEW.status, NEW.version, last_change FROM public.change_counters WHERE owner_id=NEW.owner_id;
        END IF;
        RETURN NEW;
      END $$`);
    await admin(`CREATE TRIGGER ${gatilho} AFTER UPDATE ON public.connections
      FOR EACH ROW EXECUTE FUNCTION public.${funcao}()`);

    const impasses = async () => {
      const [linha] = await admin<{ total: string }>(
        `SELECT pg_stat_get_db_deadlocks(oid)::text AS total FROM pg_database WHERE datname=current_database()`,
      );
      return Number(linha?.total ?? 0);
    };
    const antes = await impasses();
    const [comando, retorno] = await emFila(
      pessoa.titular,
      () => desconectar(pessoa, id, versao),
      () => bancada.concluir(pessoa, "google", volta),
    );

    expect(comando).toEqual({ status: "fulfilled", value: "applied" });
    expect(retorno.status, String((retorno as PromiseRejectedResult).reason)).toBe("fulfilled");
    if (retorno.status !== "fulfilled") throw new Error("Retorno da autorização falhou.");
    if (retorno.value.resultado === "indisponivel") {
      // A autorização trata o erro do banco. Espere a estatística publicar a causa da falha.
      await new Promise((ok) => setTimeout(ok, 1100));
      expect(await impasses(), "Banco registrou impasse SQLSTATE 40P01").toBe(antes);
    }
    expect(["descartado", "conectado"]).toContain(retorno.value.resultado);
    expect(doBanco(), `banco=${doBanco().join(",")}`).toEqual([]);

    const estados = await admin<{ situacao: string; versao: number; contador: string }>(
      `SELECT situacao, versao, contador::text FROM public.${tabela} ORDER BY versao`,
    );
    const diario = await admin<{ change_number: string; entity_version: number }>(
      `SELECT change_number::text, entity_version FROM change_log
       WHERE owner_id=$1 AND entity_type='conexao' AND entity_id=$2 ORDER BY change_number`,
      [pessoa.titular, id],
    );
    expect(estados.at(-1)?.situacao).toBe("disconnected");
    const ultima = diario.at(-1);
    expect(ultima).toBeDefined();
    expect(ultima?.entity_version).toBe(estados.at(-1)?.versao);
    if (retorno.value.resultado === "conectado") {
      const autorizada = estados.find(({ situacao }) => situacao === "active");
      expect(autorizada).toBeDefined();
      expect(estados.at(-1)?.versao).toBeGreaterThan(autorizada?.versao ?? Infinity);
      expect(BigInt(ultima?.change_number ?? "0")).toBeGreaterThan(
        BigInt(autorizada?.contador ?? "0"),
      );
    } else {
      expect(estados.map(({ situacao }) => situacao)).toEqual(["disconnected"]);
    }

    expect(
      await admin("SELECT status FROM connections WHERE owner_id=$1 AND id=$2", [
        pessoa.titular,
        id,
      ]),
    ).toEqual([{ status: "disconnected" }]);
    expect(
      await admin("SELECT id FROM connection_requests WHERE owner_id=$1 AND consumed_at IS NULL", [
        pessoa.titular,
      ]),
    ).toEqual([]);
    expect(
      await admin(
        `SELECT s.id FROM connection_private.connection_secrets s
       WHERE s.owner_id=$1 AND NOT EXISTS (
         SELECT 1 FROM connection_revocations r WHERE r.owner_id=s.owner_id AND r.id=s.id
       ) AND NOT EXISTS (
         SELECT 1 FROM connections c JOIN jobs j ON j.owner_id=c.owner_id AND j.connection_id=c.id
         WHERE c.owner_id=s.owner_id AND c.id=s.id AND c.status='disconnected'
           AND j.kind='conexoes' AND j.entity_type='revogarConexao' AND j.status IN ('pending','running')
       )`,
        [pessoa.titular],
      ),
    ).toEqual([]);
    expect(
      await admin("SELECT id FROM google_calendars WHERE owner_id=$1 AND connection_id=$2", [
        pessoa.titular,
        id,
      ]),
    ).toEqual([]);
    expect(
      await admin("SELECT id FROM google_events WHERE owner_id=$1 AND id=$2", [
        pessoa.titular,
        evento,
      ]),
    ).toEqual([]);
  } finally {
    await admin(`DROP TRIGGER IF EXISTS ${gatilho} ON public.connections`);
    await admin(`DROP FUNCTION IF EXISTS public.${funcao}()`);
    await admin(`DROP TABLE IF EXISTS public.${tabela}`);
  }
});

it("a preparação da exclusão não segura a conta enquanto espera o contador", async () => {
  // Só a conta do Google leva eventos ao sair, e é por eles que a preparação chega ao diário.
  const { pessoa, id, versao } = await ligada("google");

  const [comando, preparo] = await emFila(
    pessoa.titular,
    () => desconectar(pessoa, id, versao),
    () => naConta(pessoa, bancada.conexoes.prepararExclusao),
  );

  expect(comando).toEqual({ status: "fulfilled", value: "applied" });
  expect(preparo.status, String((preparo as PromiseRejectedResult).reason)).toBe("fulfilled");
});

it("a limpeza pelo prazo não segura a conta enquanto espera o contador", async () => {
  const { pessoa, id, versao } = await ligada();

  const [comando, limpeza] = await emFila(
    pessoa.titular,
    () => desconectar(pessoa, id, versao),
    () => naConta(pessoa, async (c) => bancada.conexoes.modulo.excluidos?.apagarAnteriores(c)),
  );

  expect(comando).toEqual({ status: "fulfilled", value: "applied" });
  expect(limpeza.status, String((limpeza as PromiseRejectedResult).reason)).toBe("fulfilled");
});
