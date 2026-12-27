import { formatoDaFonte } from "@app/assistente/contrato";
import type { Fonte, FonteDoModulo } from "@app/assistente/dominio";
import { criarAssistente, moduloDoAssistente } from "@app/assistente/servidor";
import type { Id } from "@app/base/identificadores";
import { criarIaSimulada } from "@app/conectores/simulador-ia";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import type { Contexto } from "@app/servidor/modulo";
import { ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { AGENDA, montarBancada } from "./conexoes/apoio.ts";

let bancada: Awaited<ReturnType<typeof montarBancada>>;
beforeAll(async () => {
  bancada = await montarBancada();
});
afterAll(() => bancada?.fechar());

const tarefas = { modulo: "tarefas" } as const;
const biblioteca = { modulo: "biblioteca" } as const;

async function cenario(tetoEmCentavos: number | null = 10) {
  const { ambiente } = bancada;
  const simulador = criarIaSimulada();
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  function montar(
    fontes: readonly FonteDoModulo[] = [tarefas],
    antesDaLeitura?: () => Promise<void>,
    prazoMs = 10_000,
  ) {
    const leitores = fontes.map(({ modulo }) => ({
      modulo,
      titulo: modulo,
      dados: "Texto sintético",
      ler: async () => {
        await antesDaLeitura?.();
        return `texto sintético de ${modulo}`;
      },
    }));
    const assistente = criarAssistente({
      banco: ambiente.banco,
      relogio: ambiente.relogio,
      ids: ambiente.fontes.ids,
      fontes: leitores,
      conexoes: [
        {
          servico: AGENDA,
          permissao: "ver",
          dados: "Eventos sintéticos",
          ler: async (_c, fonte) => `texto de ${fonte.conexao}`,
        },
      ],
      configuracao: {
        fornecedor: "Fornecedor sintético",
        retencao: "Nenhuma no simulador",
        politica: "teste-1",
        tetoEmCentavos,
        provedor: simulador,
        prazoMs,
      },
    });
    const api = criarApi({ ...ambiente.fontes, modulos: [contaNoServidor, assistente.modulo] });
    async function pedido(pessoa: Pessoa, caminho: string, envelope?: unknown) {
      const resposta = await api.tratar(
        new Request(ORIGEM + caminho, {
          headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          ...(envelope !== undefined ? { method: "POST", body: JSON.stringify(envelope) } : {}),
        }),
      );
      expect(resposta.status).toBe(200);
      return resposta.json();
    }
    const consultar = (pessoa: Pessoa) => pedido(pessoa, "/api/v1/consultas/ajustesDeIa");
    async function autorizar(pessoa: Pessoa, fonte: Fonte) {
      const id = ambiente.novoId();
      const resultado = await pedido(
        pessoa,
        "/api/v1/comandos",
        pessoa.envelope("autorizarFonteDaIa", {
          entity_id: id,
          changes: { source: { next: formatoDaFonte(fonte) }, policy: { next: "teste-1" } },
        }),
      );
      expect(resultado.receipt.result).toBe("applied");
      return id;
    }
    const alterar = (pessoa: Pessoa, id: Id, autorizada: boolean, versao: number) =>
      pedido(
        pessoa,
        "/api/v1/comandos",
        pessoa.envelope("alterarFonteDaIa", {
          entity_id: id,
          observed_version: versao,
          changes: {
            enabled: { seen: !autorizada, next: autorizada },
            ...(autorizada && { policy: { seen: "teste-1", next: "teste-1" } }),
          },
        }),
      );
    const gravar = vi.fn(async (_contexto: Contexto, _texto: string) => {});
    const executar = (
      pessoa: Pessoa,
      pedidas: readonly Fonte[],
      destino: (contexto: Contexto, texto: string) => Promise<void> = gravar,
    ) =>
      assistente.executar({
        titular: pessoa.titular,
        fuso: "UTC" as Contexto["fuso"],
        fontes: pedidas.map((fonte) => ({ fonte, registros: [ambiente.novoId()] })),
        interpretar: (texto) => texto,
        gravar: destino,
      });
    return { consultar, autorizar, alterar, executar, gravar, assistente };
  }
  return { ambiente, a, b, montar, simulador };
}

it("envia só a fonte autorizada e a montagem deixa um módulo novo desligado", async () => {
  const { a, montar, simulador } = await cenario();
  await montar().autorizar(a, tarefas);
  const ia = montar([tarefas, biblioteca]);
  expect((await ia.consultar(a)).data.sources).toMatchObject([
    { source: { module: "tarefas" }, authorized: true },
    { source: { module: "biblioteca" }, authorized: false },
  ]);
  expect(await ia.executar(a, [biblioteca])).toMatchObject({ codigo: "sem_fontes" });
  expect(simulador.chamadas).toEqual([]);
  expect(await ia.executar(a, [tarefas, biblioteca])).toMatchObject({
    codigo: "gravado",
    fontes: [tarefas],
  });
  expect(simulador.chamadas).toMatchObject([[{ texto: "texto sintético de tarefas" }]]);
});

it("autoriza uma conta conectada sem enviar dados da outra do mesmo serviço e sem liberar outro titular", async () => {
  const { a, b, montar, simulador } = await cenario();
  await aceitar(bancada.ambiente.banco, a.titular, textosAtuais());
  const pessoa: Awaited<ReturnType<typeof bancada.pessoa>> = {
    ...a,
    entrarDeNovo: async () => pessoa,
  };
  const primeira = await bancada.conectar(pessoa, AGENDA, {
    conta: "primeira",
    escopos: ["eventos.ler"],
  });
  const segunda = await bancada.conectar(pessoa, AGENDA, {
    conta: "segunda",
    escopos: ["eventos.ler"],
  });
  if (!primeira.conexao || !segunda.conexao) throw new Error("Faltam as duas conexões sintéticas.");
  const deA = { conexao: primeira.conexao };
  const outra = { conexao: segunda.conexao };
  expect(deA).not.toEqual(outra);
  const ia = montar();
  const permissao = await ia.autorizar(a, deA);
  expect((await ia.alterar(b, permissao, false, 1)).receipt.code).toBe("nao_encontrado");
  expect(await ia.executar(b, [deA])).toMatchObject({ codigo: "sem_fontes" });
  expect(await ia.executar(a, [deA, outra])).toMatchObject({ codigo: "gravado", fontes: [deA] });
  expect(simulador.chamadas).toMatchObject([[{ texto: `texto de ${deA.conexao}` }]]);
});

it("revogar e autorizar de novo enquanto o provedor responde descarta a resposta anterior", async () => {
  const { a, montar, simulador } = await cenario();
  const ia = montar();
  const permissao = await ia.autorizar(a, tarefas);
  const iniciada = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  simulador.programar({ tipo: "esperar", iniciada: iniciada.resolve, ate: liberar.promise });
  const emCurso = ia.executar(a, [tarefas]);
  try {
    await Promise.race([
      iniciada.promise,
      emCurso.then((resultado) => {
        throw new Error(`A chamada terminou antes de alcançar o simulador: ${resultado.codigo}`);
      }),
    ]);
    expect((await ia.alterar(a, permissao, false, 1)).receipt.result).toBe("applied");
    expect((await ia.alterar(a, permissao, true, 2)).receipt.result).toBe("applied");
  } finally {
    liberar.resolve();
  }
  expect(await emCurso).toMatchObject({ codigo: "descartado" });
  expect(ia.gravar).not.toHaveBeenCalled();
});

it("duas chamadas não gastam o mesmo saldo e formato inválido não chega à gravação", async () => {
  const { a, montar, simulador } = await cenario(1);
  const ia = montar();
  await ia.autorizar(a, tarefas);
  const iniciada = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  simulador.programar({
    tipo: "esperar",
    iniciada: iniciada.resolve,
    ate: liberar.promise,
    depois: "malformada",
  });
  const emCurso = ia.executar(a, [tarefas]);
  try {
    await Promise.race([
      iniciada.promise,
      emCurso.then((resultado) => {
        throw new Error(`A chamada terminou antes de alcançar o simulador: ${resultado.codigo}`);
      }),
    ]);
    expect(await ia.executar(a, [tarefas])).toMatchObject({ codigo: "teto_atingido" });
    expect((await ia.consultar(a)).data.status).toBe("teto_atingido");
  } finally {
    liberar.resolve();
  }
  expect(await emCurso).toMatchObject({ codigo: "resposta_invalida" });
  expect(ia.gravar).not.toHaveBeenCalled();
  expect(simulador.chamadas).toHaveLength(1);
});

it("sem teto a configuração pode ser vista, mas nenhuma chamada sai", async () => {
  const { a, montar, simulador } = await cenario(null);
  const ia = montar();
  await ia.autorizar(a, tarefas);
  expect((await ia.consultar(a)).data.status).toBe("sem_teto");
  expect(await ia.executar(a, [tarefas])).toMatchObject({ codigo: "sem_teto" });
  expect(simulador.chamadas).toEqual([]);
});

it("a montagem rejeita um módulo proibido inclusive se a tipagem for ignorada", () => {
  const montar = () =>
    moduloDoAssistente({
      conexoes: [],
      // @ts-expect-error O módulo do Cofre não pode entrar no catálogo.
      fontes: [{ modulo: "cofre", titulo: "", dados: "" }],
    });
  expect(montar).toThrow("Fonte de inteligência artificial inválida.");
});

it("exporta e exclui permissões e metadados de uso do titular sem expor o conteúdo", async () => {
  const { ambiente, a, b, montar } = await cenario();
  const ia = montar();
  const daConta = ia.assistente.modulo.dadosDaConta;
  const naConta = <T>(titular: Id, executar: (contexto: Contexto) => Promise<T>) =>
    ambiente.banco.comoPessoa(titular, (banco) =>
      executar({
        banco,
        titular,
        fuso: "UTC" as Contexto["fuso"],
        agora: ambiente.relogio.agora(),
      }),
    );
  await ia.autorizar(a, tarefas);
  await ia.autorizar(b, tarefas);
  expect(await ia.executar(a, [tarefas])).toMatchObject({ codigo: "gravado" });
  const exportado = await naConta(a.titular, daConta.exportar);
  expect(exportado).toMatchObject({
    permissoes: [{ source_module: "tarefas" }],
    uso: [{ sources: ["modulo:tarefas"], tokens: "15", cost_cents: "1" }],
  });
  expect(JSON.stringify(exportado)).not.toContain("sintético");
  await naConta(a.titular, daConta.excluir);
  expect(await naConta(a.titular, daConta.exportar)).toEqual({ permissoes: [], uso: [] });
  expect(await naConta(b.titular, daConta.exportar)).toMatchObject({
    permissoes: [{ source_module: "tarefas" }],
    uso: [],
  });
});

it("revogar depois de começar a montar os trechos impede o envio", async () => {
  const { a, montar, simulador } = await cenario();
  const leu = Promise.withResolvers<void>();
  const continuar = Promise.withResolvers<void>();
  const ia = montar([tarefas], async () => {
    leu.resolve();
    await continuar.promise;
  });
  const permissao = await ia.autorizar(a, tarefas);
  const emCurso = ia.executar(a, [tarefas]);
  try {
    await Promise.race([
      leu.promise,
      emCurso.then(({ codigo }) => {
        throw new Error(`A chamada terminou antes da leitura: ${codigo}`);
      }),
    ]);
    expect((await ia.alterar(a, permissao, false, 1)).receipt.result).toBe("applied");
  } finally {
    continuar.resolve();
  }
  expect(await emCurso).toMatchObject({ codigo: "descartado" });
  expect(simulador.chamadas).toEqual([]);
  expect(ia.gravar).not.toHaveBeenCalled();
});

it("a transação da conferência final segura a revogação até concluir a gravação", async () => {
  const { ambiente, a, montar } = await cenario();
  const entrou = Promise.withResolvers<void>();
  const concluir = Promise.withResolvers<void>();
  const ia = montar();
  const permissao = await ia.autorizar(a, tarefas);
  const gravacao = ia.executar(
    a,
    [tarefas],
    vi.fn(async () => {
      entrou.resolve();
      await concluir.promise;
    }),
  );
  let revogacao: ReturnType<typeof ia.alterar> | undefined;
  try {
    await Promise.race([
      entrou.promise,
      gravacao.then(({ codigo }) => {
        throw new Error(`A chamada terminou antes da gravação: ${codigo}`);
      }),
    ]);
    revogacao = ia.alterar(a, permissao, false, 1);
    await expect
      .poll(
        async () =>
          (
            await ambiente.comoAdmin(
              "SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0",
            )
          ).length,
        { timeout: 2_000 },
      )
      .toBe(1);
  } finally {
    concluir.resolve();
    await revogacao;
  }
  expect(await gravacao).toMatchObject({ codigo: "gravado" });
  expect((await revogacao)?.receipt.result).toBe("applied");
  expect(await ia.executar(a, [tarefas])).toMatchObject({ codigo: "sem_fontes" });
});

it.each(["recusa", "demora"] as const)(
  "mantém a reserva quando há %s no provedor",
  async (tipo) => {
    const { a, montar, simulador } = await cenario(1);
    const ia = montar([tarefas], undefined, 25);
    await ia.autorizar(a, tarefas);
    const continuar = Promise.withResolvers<void>();
    simulador.programar(
      tipo === "recusa" ? { tipo: "recusada" } : { tipo: "esperar", ate: continuar.promise },
    );
    try {
      expect(await ia.executar(a, [tarefas])).toMatchObject({ codigo: "provedor_indisponivel" });
    } finally {
      continuar.resolve();
    }
    expect(await ia.executar(a, [tarefas])).toMatchObject({ codigo: "teto_atingido" });
    expect(ia.gravar).not.toHaveBeenCalled();
    expect(simulador.chamadas).toHaveLength(1);
  },
);

it("mantém o acerto de custo mesmo quando a gravação do resultado falha", async () => {
  const { a, montar, simulador } = await cenario(2);
  const ia = montar();
  await ia.autorizar(a, tarefas);
  simulador.reservar = () => 20_000;
  expect(
    await ia.executar(a, [tarefas], async () => {
      throw new Error("Falha sintética na gravação.");
    }),
  ).toMatchObject({ codigo: "indisponivel", fontes: [tarefas] });
  simulador.reservar = () => 10_000;
  expect(await ia.executar(a, [tarefas])).toMatchObject({ codigo: "gravado" });
});
