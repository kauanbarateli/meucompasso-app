import { fuso } from "@app/base/tempo";
import { definirServidor } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { criarApiDaExclusao } from "../servidor/exclusao.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: CONTA,
    modulos: MODULOS,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
});
afterAll(() => ambiente?.fechar());

it("suspende só o titular sem apagar seus dados e permite retomá-los ao desistir", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const tarefa = ambiente.novoId();
  const criada = await a.comando("criarTarefa", {
    entity_id: tarefa,
    changes: {
      title: { next: "Tarefa sintética preservada" },
      description: { next: "" },
      due_on: { next: null },
    },
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [a.titular, ambiente.relogio.agora()],
  );
  const suspensa = await a.consulta("minhaConta");
  expect(suspensa.status).toBe(403);
  expect(suspensa.corpo).toMatchObject({ error: { code: "conta_suspensa" } });
  expect((await b.consulta("minhaConta")).status).toBe(200);
  const guardadas = await ambiente.comoAdmin<{ id: string }>(
    "SELECT id FROM tasks WHERE owner_id = $1 AND id = $2",
    [a.titular, tarefa],
  );
  expect(guardadas).toEqual([{ id: tarefa }]);
  const desistir = criarApiDaExclusao({
    banco: ambiente.banco,
    identidade: ambiente.identidade,
    relogio: ambiente.relogio,
    origem: ORIGEM,
    aceite: ambiente.fontes,
    exclusaoDisponivel: true,
  });
  const resposta = await desistir(
    new Request(`${ORIGEM}/api/exclusao`, {
      method: "DELETE",
      headers: { ...a.cabecalhos, origin: ORIGEM },
    }),
  );
  expect(resposta.status).toBe(200);
  expect((await a.consulta("minhaConta")).status).toBe(200);
  expect((await a.consulta("listaDeTarefas")).corpo.data.tarefas).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: tarefa })]),
  );
});

it("confirma a senha e só o titular pode desistir durante a espera", async () => {
  const senha = "Uma senha sintética longa para esta prova";
  const titular = await ambiente.identidade.criarAcesso({
    nome: "Pessoa sintética",
    email: "exclusao@exemplo.invalid",
    senha,
  });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    CONTA.criar(banco, { titular, fuso: fuso("America/Fortaleza") }, ambiente.relogio.agora()),
  );
  const cookie = await ambiente.identidade.entrar({ email: "exclusao@exemplo.invalid", senha });
  const outra = await ambiente.pessoa();
  const tratar = criarApiDaExclusao({
    banco: ambiente.banco,
    identidade: ambiente.identidade,
    relogio: ambiente.relogio,
    origem: ORIGEM,
    aceite: ambiente.fontes,
    exclusaoDisponivel: true,
  });
  const pedir = (password: string) =>
    tratar(
      new Request(`${ORIGEM}/api/exclusao`, {
        method: "POST",
        headers: {
          cookie,
          origin: ORIGEM,
          "x-app-account": titular,
          "content-type": "application/json",
        },
        body: JSON.stringify({ senha: password }),
      }),
    );
  expect((await pedir("senha errada")).status).toBe(403);
  const horaDoBanco = async () => {
    const [linha] = await ambiente.comoAdmin<{ agora: Date }>("SELECT clock_timestamp() AS agora");
    return (linha as { agora: Date }).agora.getTime();
  };
  const antes = await horaDoBanco();
  const aceito = await pedir(senha);
  expect(aceito.status).toBe(200);
  // O relógio desta prova está em março: os sete dias contam da hora do banco, e não dele.
  const { data } = (await aceito.json()) as { data: { expires_at: string } };
  const semana = 7 * 24 * 60 * 60 * 1000;
  expect(Date.parse(data.expires_at)).toBeGreaterThanOrEqual(antes + semana);
  expect(Date.parse(data.expires_at)).toBeLessThanOrEqual((await horaDoBanco()) + semana);
  const desistir = (cabecalhos: Record<string, string>) =>
    tratar(
      new Request(`${ORIGEM}/api/exclusao`, {
        method: "DELETE",
        headers: { ...cabecalhos, origin: ORIGEM },
      }),
    );
  expect((await desistir({ ...outra.cabecalhos, "x-app-account": titular })).status).toBe(401);
  expect((await desistir({ cookie, "x-app-account": titular })).status).toBe(200);
  expect((await desistir({ cookie, "x-app-account": titular })).status).toBe(409);
});

it("não toma trabalhos suspensos e retoma depois da desistência", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const gravar = vi.fn(async () => {});
  const modulo = definirServidor({
    id: "sonda-suspensao",
    inventario: [],
    comandos: {},
    consultas: {},
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    trabalho: { gravar },
  });
  const [jobA, jobB] = [ambiente.novoId(), ambiente.novoId()];
  await ambiente.comoAdmin(
    `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
     VALUES ($1,$3,'sonda-suspensao','sonda',$3,$5), ($2,$4,'sonda-suspensao','sonda',$4,$5)`,
    [a.titular, b.titular, jobA, jobB, ambiente.relogio.agora()],
  );
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [a.titular, ambiente.relogio.agora()],
  );
  const executor = criarExecutor({ ...ambiente.fontes, modulos: [modulo] });
  await executor.executar();
  expect(gravar).toHaveBeenCalledTimes(1);
  const [pendente] = await ambiente.comoAdmin<{ status: string; attempts: number }>(
    "SELECT status, attempts FROM jobs WHERE owner_id = $1 AND id = $2",
    [a.titular, jobA],
  );
  expect(pendente).toEqual({ status: "pending", attempts: 0 });
  await ambiente.comoAdmin(
    "UPDATE accounts SET deletion_requested_at = NULL, deletion_due_at = NULL WHERE owner_id = $1",
    [a.titular],
  );
  await executor.executar();
  expect(gravar).toHaveBeenCalledTimes(2);
});

it("desistir conserva o tempo de validade dos aparelhos sem ressuscitar os vencidos ou encerrados", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const pedido = ambiente.relogio.agora();
  const ativos = "a".repeat(43);
  const vencido = "b".repeat(43);
  const encerrado = "c".repeat(43);
  const outro = "d".repeat(43);
  await ambiente.comoAdmin(
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
     VALUES ($1,'app-mac',$3,'Aparelho sintético','1',$7::timestamptz - interval '29 days'),
            ($1,'app-mac',$4,'Aparelho sintético','1',$7::timestamptz - interval '31 days'),
            ($1,'app-mac',$5,'Aparelho sintético','1',$7::timestamptz - interval '1 day'),
            ($2,'app-mac',$6,'Aparelho sintético','1',$7::timestamptz - interval '29 days')`,
    [a.titular, b.titular, ativos, vencido, encerrado, outro, pedido],
  );
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [a.titular, pedido],
  );
  await ambiente.comoAdmin(
    `UPDATE identity.device SET ended_at = $3::timestamptz + interval '2 days'
     WHERE owner_id = $1 AND id = $2`,
    [a.titular, encerrado, pedido],
  );
  ambiente.relogio.avancar(7 * 24 * 60 * 60 * 1000);
  const tratar = criarApiDaExclusao({
    banco: ambiente.banco,
    identidade: ambiente.identidade,
    relogio: ambiente.relogio,
    origem: ORIGEM,
    aceite: ambiente.fontes,
    exclusaoDisponivel: true,
  });
  const desistir = () =>
    tratar(
      new Request(`${ORIGEM}/api/exclusao`, {
        method: "DELETE",
        headers: { ...a.cabecalhos, origin: ORIGEM },
      }),
    );
  expect((await desistir()).status).toBe(200);
  const ler = () =>
    ambiente.comoAdmin<{ id: string; last_contact_at: Date }>(
      "SELECT id, last_contact_at FROM identity.device WHERE owner_id = ANY($1::uuid[]) ORDER BY id",
      [[a.titular, b.titular]],
    );
  const linhas = await ler();
  const data = (id: string) =>
    linhas.find((linha) => linha.id === id)?.last_contact_at.toISOString();
  const dia = 24 * 60 * 60 * 1000;
  expect(data(ativos)).toBe(new Date(Date.parse(pedido) - 22 * dia).toISOString());
  expect(data(vencido)).toBe(new Date(Date.parse(pedido) - 31 * dia).toISOString());
  expect(data(encerrado)).toBe(new Date(Date.parse(pedido) - dia).toISOString());
  expect(data(outro)).toBe(new Date(Date.parse(pedido) - 29 * dia).toISOString());
  expect((await desistir()).status).toBe(409);
  expect(await ler()).toEqual(linhas);
});

it("o Mac que estava no 29º dia renova depois da desistência", async () => {
  const pessoa = await ambiente.pessoa();
  const aplicativo = mac(ambiente);
  const entrada = await aplicativo.entrar(pessoa);
  const pedido = ambiente.relogio.agora();
  await ambiente.comoAdmin(
    "UPDATE identity.device SET last_contact_at = $3::timestamptz - interval '29 days' WHERE owner_id = $1 AND id = $2",
    [pessoa.titular, entrada.aparelho, pedido],
  );
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [pessoa.titular, pedido],
  );
  ambiente.relogio.avancar(7 * 24 * 60 * 60 * 1000);
  const tratar = criarApiDaExclusao({
    banco: ambiente.banco,
    identidade: ambiente.identidade,
    relogio: ambiente.relogio,
    origem: ORIGEM,
    aceite: ambiente.fontes,
    exclusaoDisponivel: true,
  });
  expect((await aplicativo.renovar(entrada.renovacao)).status).toBe(403);
  const resposta = await tratar(
    new Request(`${ORIGEM}/api/exclusao`, {
      method: "DELETE",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM },
    }),
  );
  expect(resposta.status).toBe(200);
  expect((await aplicativo.renovar(entrada.renovacao)).status).toBe(200);
});

it("não prolonga a folga da resposta perdida pela suspensão", async () => {
  const pessoa = await ambiente.pessoa();
  const aplicativo = mac(ambiente);
  const entrada = await aplicativo.entrar(pessoa);
  const nova = await aplicativo.renovar(entrada.renovacao);
  expect(nova.status).toBe(200);
  const pedido = ambiente.relogio.agora();
  const expiradas = await ambiente.comoAdmin<{ id: string }>(
    `UPDATE identity."oauthRefreshToken" SET "rotationReplayExpiresAt" = clock_timestamp() - interval '2 seconds'
     WHERE "userId" = $1 AND revoked IS NOT NULL AND "rotationReplayResponse" IS NOT NULL RETURNING id`,
    [pessoa.titular],
  );
  expect(expiradas).toHaveLength(1);
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [pessoa.titular, pedido],
  );
  ambiente.relogio.avancar(7 * 24 * 60 * 60 * 1000);
  expect((await aplicativo.renovar(entrada.renovacao)).status).toBe(403);
  const [antes] = await ambiente.comoAdmin<{ ended_at: Date | null }>(
    "SELECT ended_at FROM identity.device WHERE owner_id = $1 AND id = $2",
    [pessoa.titular, entrada.aparelho],
  );
  expect(antes?.ended_at).toBeNull();
  const tratar = criarApiDaExclusao({
    banco: ambiente.banco,
    identidade: ambiente.identidade,
    relogio: ambiente.relogio,
    origem: ORIGEM,
    aceite: ambiente.fontes,
    exclusaoDisponivel: true,
  });
  const desistiu = await tratar(
    new Request(`${ORIGEM}/api/exclusao`, {
      method: "DELETE",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM },
    }),
  );
  expect(desistiu.status).toBe(200);
  expect(await aplicativo.renovar(entrada.renovacao)).toMatchObject({
    status: 400,
    erro: "invalid_grant",
  });
  const [aparelho] = await ambiente.comoAdmin<{ ended_at: Date | null }>(
    "SELECT ended_at FROM identity.device WHERE owner_id = $1 AND id = $2",
    [pessoa.titular, entrada.aparelho],
  );
  expect(aparelho?.ended_at).toBeInstanceOf(Date);
});

it("a limpeza conserva recibos e diário da conta suspensa sem segurar os da outra conta", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  for (const pessoa of [a, b]) {
    const resposta = await pessoa.comando("criarTarefa", {
      changes: {
        title: { next: "Tarefa de prova" },
        description: { next: "" },
        due_on: { next: null },
      },
    });
    expect(resposta.corpo.receipt.result).toBe("applied");
  }
  await ambiente.comoAdmin(
    "UPDATE operation_receipts SET recorded_at = '2000-01-01' WHERE owner_id = ANY($1::uuid[])",
    [[a.titular, b.titular]],
  );
  await ambiente.comoAdmin(
    "UPDATE change_log SET changed_at = '2000-01-01' WHERE owner_id = ANY($1::uuid[])",
    [[a.titular, b.titular]],
  );
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days' WHERE owner_id = $1`,
    [a.titular, ambiente.relogio.agora()],
  );
  await criarExecutor({ ...ambiente.fontes, modulos: [] }).limpar();
  const recibos = await ambiente.comoAdmin<{ owner_id: string }>(
    "SELECT owner_id FROM operation_receipts WHERE owner_id = ANY($1::uuid[])",
    [[a.titular, b.titular]],
  );
  const diario = await ambiente.comoAdmin<{ owner_id: string }>(
    "SELECT owner_id FROM change_log WHERE owner_id = ANY($1::uuid[])",
    [[a.titular, b.titular]],
  );
  expect(recibos).toEqual([{ owner_id: a.titular }]);
  expect(diario).toEqual([{ owner_id: a.titular }]);
});

it("não suspende se a sessão termina durante a confirmação da senha", async () => {
  const senha = "Outra senha sintética longa para a prova";
  const email = "exclusao-revogada@exemplo.invalid";
  const titular = await ambiente.identidade.criarAcesso({ nome: "Pessoa sintética", email, senha });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    CONTA.criar(banco, { titular, fuso: fuso("America/Fortaleza") }, ambiente.relogio.agora()),
  );
  const cookie = await ambiente.identidade.entrar({ email, senha });
  const identidade = {
    ...ambiente.identidade,
    async provarSenha(pedido: Request, dono: typeof titular, digitada: string) {
      const prova = await ambiente.identidade.provarSenha(pedido, dono, digitada);
      await ambiente.identidade.sair(pedido);
      return prova;
    },
  };
  const tratar = criarApiDaExclusao({
    banco: ambiente.banco,
    identidade,
    relogio: ambiente.relogio,
    origem: ORIGEM,
    aceite: ambiente.fontes,
    exclusaoDisponivel: true,
  });
  const resposta = await tratar(
    new Request(`${ORIGEM}/api/exclusao`, {
      method: "POST",
      headers: {
        cookie,
        origin: ORIGEM,
        "x-app-account": titular,
        "content-type": "application/json",
      },
      body: JSON.stringify({ senha }),
    }),
  );
  expect(resposta.status).toBe(401);
  const [conta] = await ambiente.comoAdmin<{ deletion_requested_at: Date | null }>(
    "SELECT deletion_requested_at FROM accounts WHERE owner_id = $1",
    [titular],
  );
  expect(conta?.deletion_requested_at).toBeNull();
});

it("um trabalho já tomado para antes de gravar e volta à fila sem consumir tentativa", async () => {
  const pessoa = await ambiente.pessoa();
  const iniciou = Promise.withResolvers<void>();
  const continuar = Promise.withResolvers<void>();
  const gravar = vi.fn(async () => {});
  const modulo = definirServidor({
    id: "sonda-posse-suspensa",
    inventario: [],
    comandos: {},
    consultas: {},
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    trabalho: {
      async preparar() {
        iniciou.resolve();
        await continuar.promise;
      },
      gravar,
    },
  });
  const id = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
     VALUES ($1, $2, 'sonda-posse-suspensa', 'sonda', $2, $3)`,
    [pessoa.titular, id, ambiente.relogio.agora()],
  );
  const executor = criarExecutor({ ...ambiente.fontes, modulos: [modulo] });
  const executando = executor.executar();
  await iniciou.promise;
  try {
    await ambiente.comoAdmin(
      `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
       WHERE owner_id = $1`,
      [pessoa.titular, ambiente.relogio.agora()],
    );
  } finally {
    continuar.resolve();
  }
  await executando;
  expect(gravar).not.toHaveBeenCalled();
  const [trabalho] = await ambiente.comoAdmin<{ status: string; attempts: number }>(
    "SELECT status, attempts FROM jobs WHERE owner_id = $1 AND id = $2",
    [pessoa.titular, id],
  );
  expect(trabalho).toEqual({ status: "pending", attempts: 0 });
  const tratar = criarApiDaExclusao({
    banco: ambiente.banco,
    identidade: ambiente.identidade,
    relogio: ambiente.relogio,
    origem: ORIGEM,
    aceite: ambiente.fontes,
    exclusaoDisponivel: true,
  });
  const resposta = await tratar(
    new Request(`${ORIGEM}/api/exclusao`, {
      method: "DELETE",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM },
    }),
  );
  expect(resposta.status).toBe(200);
  await executor.executar();
  expect(gravar).toHaveBeenCalledTimes(1);
});

it("renovações acima do tamanho do pool terminam com suspensão entre consulta e emissão", async () => {
  const pessoa = await ambiente.pessoa();
  const aplicativo = mac(ambiente, "listaDeTarefas");
  const entradas = [];
  for (let i = 0; i < 11; i++) entradas.push(await aplicativo.entrar(pessoa));

  const conexoes = ambiente.banco.conexoes;
  const consultar = conexoes.query.bind(conexoes);
  let liberar!: () => void;
  let todasLeram!: () => void;
  const espera = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const chegaram = new Promise<void>((resolve) => {
    todasLeram = resolve;
  });
  let leituras = 0;
  const espiar = vi.spyOn(conexoes, "query");
  espiar.mockImplementation((async (texto: string, parametros?: unknown[]) => {
    const resultado = await consultar(texto, parametros);
    if (texto.includes("public.conta_ativa_para_renovacao")) {
      leituras++;
      if (leituras === entradas.length) todasLeram();
      await espera;
    }
    return resultado;
  }) as typeof conexoes.query);

  const emCurso = entradas.map((entrada) => aplicativo.renovar(entrada.renovacao));
  try {
    await Promise.race([
      chegaram,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Renovações não chegaram à barreira.")), 8000),
      ),
    ]);
    const pedido = ambiente.relogio.agora();
    await ambiente.comoAdmin(
      `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days' WHERE owner_id = $1`,
      [pessoa.titular, pedido],
    );
    liberar();
    const pares = await Promise.all(emCurso);
    expect(pares).toHaveLength(11);
    for (const par of pares) {
      expect(par.status).toBe(200);
      expect(await aplicativo.consultar(par.acesso)).toBe(403);
    }
    const tratar = criarApiDaExclusao({
      banco: ambiente.banco,
      identidade: ambiente.identidade,
      relogio: ambiente.relogio,
      origem: ORIGEM,
      aceite: ambiente.fontes,
      exclusaoDisponivel: true,
    });
    expect(
      (
        await tratar(
          new Request(`${ORIGEM}/api/exclusao`, {
            method: "DELETE",
            headers: { ...pessoa.cabecalhos, origin: ORIGEM },
          }),
        )
      ).status,
    ).toBe(200);
    for (const par of pares) expect(await aplicativo.consultar(par.acesso)).toBe(200);
  } finally {
    liberar();
    espiar.mockRestore();
    await Promise.allSettled(emCurso);
  }
});
