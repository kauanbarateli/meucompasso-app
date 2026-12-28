import { respostaDoOnboarding } from "@app/conta/contrato";
import { contaNoServidor, excluirDoTitular } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: contaNoServidor, modulos: [contaNoServidor] });
});
afterAll(() => ambiente?.fechar());

it("guarda progresso com recibo e isola as contas", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const anterior = (await a.consulta("onboarding")).corpo.data;
  const resposta = await a.comando("salvarOnboarding", {
    entity_id: anterior.id,
    observed_version: anterior.version,
    changes: {
      current_step: { seen: anterior.current_step, next: "painel" },
      completed_steps: { seen: anterior.completed_steps, next: ["boas_vindas", "perfil"] },
      skipped_steps: { seen: anterior.skipped_steps, next: [] },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  expect((await a.consulta("onboarding")).corpo.data.current_step).toBe("painel");
  expect((await b.consulta("onboarding")).corpo.data.current_step).not.toBe("painel");
  expect(
    (
      await b.comando("salvarOnboarding", {
        entity_id: anterior.id,
        observed_version: anterior.version,
        changes: { current_step: { seen: "painel", next: "contas" } },
      })
    ).corpo.receipt.result,
  ).toBe("rejected");
});

it("guarda o nome preferido, usa na saudação, exporta e exclui só o titular", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const perfil = (await a.consulta("perfilDaConta")).corpo.data;
  const resposta = await a.comando("editarPerfil", {
    entity_id: perfil.id,
    observed_version: perfil.version,
    changes: { preferred_name: { seen: null, next: "Pessoa Sintética" } },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  expect(JSON.stringify(resposta.corpo)).not.toContain("Pessoa Sintética");
  // O nome da conta não muda: o preferido vai na saudação, inteiro.
  expect((await a.consulta("minhaConta")).corpo.data.nome).not.toBe("Pessoa Sintética");
  expect((await a.consulta("perfilDaConta")).corpo.data.preferred_name).toBe("Pessoa Sintética");
  expect((await b.consulta("perfilDaConta")).corpo.data.preferred_name).toBeNull();
  const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    contaNoServidor.dadosDaConta.exportar({ banco, titular: a.titular } as never),
  );
  expect(JSON.stringify(exportado)).toContain("Pessoa Sintética");
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    excluirDoTitular({ banco, titular: a.titular }),
  );
  expect((await b.consulta("perfilDaConta")).corpo.data).not.toBeNull();
});

it("conclui com instante do serviço, recusa listas sobrepostas e exporta o progresso", async () => {
  const pessoa = await ambiente.pessoa();
  const inicial = (await pessoa.consulta("onboarding")).corpo.data;
  expect(inicial).toMatchObject({
    current_step: "boas_vindas",
    completed_steps: [],
    skipped_steps: [],
    finished_at: null,
  });
  const invalido = await pessoa.comando("salvarOnboarding", {
    entity_id: inicial.id,
    observed_version: inicial.version,
    changes: {
      completed_steps: { seen: [], next: ["perfil"] },
      skipped_steps: { seen: [], next: ["perfil"] },
    },
  });
  expect(invalido.corpo.receipt.result).toBe("rejected");
  const aplicado = await pessoa.comando("salvarOnboarding", {
    entity_id: inicial.id,
    observed_version: inicial.version,
    changes: {
      current_step: { seen: "boas_vindas", next: "revisao" },
      finished: { seen: false, next: true },
      completed_steps: { seen: [], next: ["perfil"] },
      skipped_steps: { seen: [], next: ["cofre"] },
    },
  });
  expect(aplicado.corpo.receipt.result).toBe("applied");
  const fim = (await pessoa.consulta("onboarding")).corpo.data;
  expect(fim.finished).toBe(true);
  expect(fim.finished_at).toEqual(expect.any(String));
  expect(fim).toMatchObject({
    current_step: "revisao",
    completed_steps: ["perfil"],
    skipped_steps: ["cofre"],
  });
  const exportado = await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    contaNoServidor.dadosDaConta.exportar({ banco, titular: pessoa.titular } as never),
  );
  expect(exportado.onboarding).toMatchObject({
    current_step: "revisao",
    completed_steps: "perfil",
    skipped_steps: "cofre",
  });
});

it("mostra o convite de retomada uma única vez em todos os aparelhos", async () => {
  const pessoa = await ambiente.pessoa();
  const antes = (await pessoa.consulta("onboarding")).corpo.data;
  expect(antes.resume_seen).toBe(false);
  const marcado = await pessoa.comando("salvarOnboarding", {
    entity_id: antes.id,
    observed_version: antes.version,
    changes: { resume_seen: { seen: false, next: true } },
  });
  expect(marcado.corpo.receipt.result).toBe("applied");
  const depois = (await pessoa.consulta("onboarding")).corpo.data;
  expect(depois).toMatchObject({
    resume_seen: true,
    current_step: antes.current_step,
    completed_steps: antes.completed_steps,
    skipped_steps: antes.skipped_steps,
    finished_at: antes.finished_at,
  });
  const desmarcar = await pessoa.comando("salvarOnboarding", {
    entity_id: antes.id,
    observed_version: depois.version,
    changes: { resume_seen: { seen: true, next: false } },
  });
  expect(desmarcar.corpo.receipt.result).toBe("rejected");
  expect((await pessoa.consulta("onboarding")).corpo.data.resume_seen).toBe(true);
});

it("a linha nasce com a conta e concluir não se desfaz", async () => {
  const pessoa = await ambiente.pessoa();
  const inicial = respostaDoOnboarding.parse((await pessoa.consulta("onboarding")).corpo.data);
  const concluida = await pessoa.comando("salvarOnboarding", {
    entity_id: inicial.id,
    observed_version: inicial.version,
    changes: { finished: { seen: false, next: true } },
  });
  expect(concluida.corpo.receipt.result).toBe("applied");
  const desfeita = await pessoa.comando("salvarOnboarding", {
    entity_id: inicial.id,
    observed_version: inicial.version + 1,
    changes: { finished: { seen: true, next: false } },
  });
  expect(desfeita.corpo.receipt.result).toBe("rejected");
  const fim = respostaDoOnboarding.parse((await pessoa.consulta("onboarding")).corpo.data);
  expect(fim.finished).toBe(true);
  const [vista] = await ambiente.comoAdmin<{ em: string }>(
    "SELECT fields->>'finished_at' AS em FROM sync_account_onboarding WHERE owner_id = $1",
    [pessoa.titular],
  );
  expect(vista?.em).toBe(fim.finished_at);
});
