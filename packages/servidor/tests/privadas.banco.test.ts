/** A rota genérica é exercitada pelo serviço com duas contas sintéticas. */

import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { simularRegistroDeExclusoes } from "@app/conectores/simulador-exclusoes";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi, Recusa } from "../api.ts";
import { criarEliminacao } from "../eliminacao.ts";
import { executarComando } from "../lib/comando.ts";
import { lerEnvelope } from "../lib/envelope.ts";
import { type Campos, type Contexto, definirServidor, type Transacao } from "../modulo.ts";
import { abrirAnotacoes, anotacoes, contaDeTeste } from "./apoio.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;
let conferencias = 0;
let validacoesDeProva = 0;
let validacoesDoComando = 0;
let pausaDaProva: (() => Promise<void>) | undefined;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  pessoa = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const comandoOriginal = anotacoes.comandos.criarAnotacao;
const { capacidade: _capacidade, ...comandoSemCapacidade } = comandoOriginal;
const recursoDoComando = z.strictObject({
  label: z.string(),
  secret: z.string(),
  resource_id: z.string().uuid(),
  generation: z.number().int().positive(),
});
const entidadeProtegida = {
  ...comandoOriginal.entidade,
  async inserir(
    contexto: Parameters<typeof comandoOriginal.entidade.inserir>[0],
    id: Parameters<typeof comandoOriginal.entidade.inserir>[1],
    alteracao: Parameters<typeof comandoOriginal.entidade.inserir>[2],
  ) {
    const { resource_id: _recurso, generation: _geracao, ...campos } = alteracao.campos;
    await comandoOriginal.entidade.inserir(contexto, id, { ...alteracao, campos });
  },
};
const modulo = definirServidor({
  ...anotacoes,
  comandos: {
    ...anotacoes.comandos,
    criarProtegido: {
      ...comandoSemCapacidade,
      soNoAplicativo: true,
      entidade: entidadeProtegida,
      campos: recursoDoComando,
      passe: {
        grupo: "sintetico",
        campoRecurso: "resource_id",
        campoGeracao: "generation",
        validadeSegundos: 300,
      },
    },
    editarExato: {
      ...comandoSemCapacidade,
      operacao: "editar",
      soNoAplicativo: true,
      campos: z.strictObject({ label: z.string() }),
      versaoExata: true,
    },
    criarComTentativa: {
      ...comandoSemCapacidade,
      soNoAplicativo: true,
      entidade: {
        ...entidadeProtegida,
        async inserir(
          contexto: Parameters<typeof comandoOriginal.entidade.inserir>[0],
          id: Parameters<typeof comandoOriginal.entidade.inserir>[1],
          alteracao: Parameters<typeof comandoOriginal.entidade.inserir>[2],
        ) {
          const { proof: _prova, ...campos } = alteracao.campos;
          await entidadeProtegida.inserir(contexto, id, { ...alteracao, campos });
        },
      },
      campos: recursoDoComando.extend({ proof: z.string() }),
      async impedimento(_contexto: Contexto, _id: Id, campos: Campos) {
        validacoesDoComando++;
        if (campos.proof === "queda") throw new Error("queda-sintetica");
        if (campos.proof !== "certa") throw new Recusa("sem_permissao");
        return null;
      },
      sigilosos: ["proof", "secret"],
      tentativas: {
        grupo: "sintetico",
        via: "senha",
        campoRecurso: "resource_id",
        limite: 5,
        esperaInicialSegundos: 60,
        esperaMaximaSegundos: 3600,
      },
      invalidarPasses: { grupo: "sintetico", campoRecurso: "resource_id" },
    },
    trocarSintetico: {
      ...comandoSemCapacidade,
      soNoAplicativo: true,
      entidade: entidadeProtegida,
      campos: recursoDoComando,
      invalidarPasses: { grupo: "sintetico", campoRecurso: "resource_id" },
    },
  },
  privadas: {
    lerSintetico: {
      soNoAplicativo: true,
      entrada: z.strictObject({ marcador: z.string() }),
      executar: async (_contexto, entrada: { marcador: string }) => ({
        recebido: entrada.marcador,
      }),
    },
    conferirSintetico: {
      soNoAplicativo: true,
      entrada: z.strictObject({ resource_id: z.string().uuid(), proof: z.string() }),
      tentativas: {
        grupo: "sintetico",
        via: "senha",
        campoRecurso: "resource_id",
        limite: 5,
        esperaInicialSegundos: 60,
        esperaMaximaSegundos: 3600,
      },
      executar: async (_contexto, entrada: { resource_id: string; proof: string }) => {
        conferencias++;
        if (entrada.proof === "queda") throw new Error("queda-sintetica");
        if (entrada.proof !== "correta") throw new Recusa("sem_permissao");
        return { comprovada: true, dados: { aberta: true } };
      },
    },
    validarProvaSintetica: {
      soNoAplicativo: true,
      entrada: z.strictObject({
        resource_id: z.string().uuid(),
        proof: z.string().refine(() => {
          validacoesDeProva++;
          return false;
        }),
      }),
      tentativas: {
        grupo: "sintetico",
        via: "recuperacao",
        campoRecurso: "resource_id",
        limite: 5,
        esperaInicialSegundos: 60,
        esperaMaximaSegundos: 3600,
      },
      executar: async () => ({ aberta: true }),
    },
    abrirSintetico: {
      soNoAplicativo: true,
      entrada: z.strictObject({
        resource_id: z.string().uuid(),
        generation: z.number().int().positive(),
        proof: z.string(),
      }),
      passe: {
        grupo: "sintetico",
        campoRecurso: "resource_id",
        campoGeracao: "generation",
        validadeSegundos: 300,
      },
      executar: async (
        _contexto,
        entrada: { resource_id: string; generation: number; proof: string },
      ) => {
        if (entrada.proof !== "correta") throw new Recusa("sem_permissao");
        return { comprovada: true, dados: { aberta: true } };
      },
    },
    conferirAtrasado: {
      soNoAplicativo: true,
      entrada: z.strictObject({ resource_id: z.string().uuid() }),
      tentativas: {
        grupo: "sintetico",
        via: "senha",
        campoRecurso: "resource_id",
        limite: 5,
        esperaInicialSegundos: 60,
        esperaMaximaSegundos: 3600,
      },
      executar: async () => {
        if (!pausaDaProva) throw new Error("Sinal sintético ausente.");
        await pausaDaProva();
        return { comprovada: true, dados: { aberta: true } };
      },
    },
    abrirAtrasado: {
      soNoAplicativo: true,
      entrada: z.strictObject({
        resource_id: z.string().uuid(),
        generation: z.number().int().positive(),
      }),
      passe: {
        grupo: "sintetico",
        campoRecurso: "resource_id",
        campoGeracao: "generation",
        validadeSegundos: 300,
      },
      executar: async () => {
        if (!pausaDaProva) throw new Error("Sinal sintético ausente.");
        await pausaDaProva();
        return { comprovada: true, dados: { aberta: true } };
      },
    },
    recusarSemExcecao: {
      soNoAplicativo: true,
      entrada: z.strictObject({
        resource_id: z.string().uuid(),
        generation: z.number().int().positive(),
      }),
      tentativas: {
        grupo: "sintetico",
        via: "senha",
        campoRecurso: "resource_id",
        limite: 5,
        esperaInicialSegundos: 60,
        esperaMaximaSegundos: 3600,
      },
      passe: {
        grupo: "sintetico",
        campoRecurso: "resource_id",
        campoGeracao: "generation",
        validadeSegundos: 300,
      },
      executar: async () => ({ comprovada: false }),
    },
    lerComPasseSintetico: {
      soNoAplicativo: true,
      entrada: z.strictObject({
        resource_id: z.string().uuid(),
        generation: z.number().int().positive(),
        authorization: z.string(),
      }),
      exigirPasse: {
        grupo: "sintetico",
        campoRecurso: "resource_id",
        campoGeracao: "generation",
        campoAutorizacao: "authorization",
        validadeSegundos: 300,
      },
      executar: async () => {
        if (pausaDaProva) await pausaDaProva();
        return { dado: "conteudo-sintetico" };
      },
    },
    bloquearSintetico: {
      soNoAplicativo: true,
      entrada: z.strictObject({
        resource_id: z.string().uuid(),
        generation: z.number().int().positive(),
        authorization: z.string(),
      }),
      bloquear: {
        grupo: "sintetico",
        campoRecurso: "resource_id",
        campoGeracao: "generation",
        campoAutorizacao: "authorization",
        validadeSegundos: 300,
      },
      executar: async () => ({ bloqueada: true }),
    },
    tentarGravarSintetico: {
      soNoAplicativo: true,
      entrada: z.strictObject({}),
      executar: async (contexto) => {
        await sql`UPDATE test_notes SET label = 'não deveria gravar'`.execute(
          contexto.banco as Transacao,
        );
        return { mudou: true };
      },
    },
    falharSintetico: {
      soNoAplicativo: true,
      entrada: z.strictObject({}),
      executar: async () => {
        throw new Error("marcador-de-erro-do-banco");
      },
    },
  },
});

const requisicao = (nome: string, body: unknown, metodo = "POST", titular = pessoa) =>
  new Request(`${ORIGEM}/api/v1/privadas/${nome}`, {
    method: metodo,
    headers: { ...titular.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
    ...(metodo === "POST" && { body: JSON.stringify(body) }),
  });

it("comando limitado recusa execução direta sem reserva", async () => {
  const envelope = lerEnvelope(
    pessoa.envelope("criarComTentativa", {
      changes: {
        label: { next: "sintético" },
        secret: { next: "" },
        resource_id: { next: ambiente.novoId() },
        generation: { next: 1 },
        proof: { next: "certa" },
      },
    }),
  );
  if (!envelope) throw new Error("Envelope sintético inválido.");
  const antes = validacoesDoComando;
  await expect(
    ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      executarComando(
        {
          envelope,
          comando: modulo.comandos.criarComTentativa,
          contexto: {
            banco,
            titular: pessoa.titular,
            fuso: fuso("UTC"),
            agora: ambiente.relogio.agora(),
          },
          canal: "web",
          cliente: "sintetico",
        },
        { ...ambiente.fontes, modulos: [modulo] },
      ),
    ),
  ).rejects.toMatchObject({ codigo: "sem_permissao" });
  expect(validacoesDoComando).toBe(antes);
});

it("comando reserva antes da prova e devolve recibo anterior mesmo após bloquear", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const recurso = ambiente.novoId();
  const pedido = (proof: string) =>
    pessoa.envelope("criarComTentativa", {
      changes: {
        label: { next: "sintético" },
        secret: { next: "" },
        resource_id: { next: recurso },
        generation: { next: 1 },
        proof: { next: proof },
      },
    });
  const enviar = (operacao: ReturnType<typeof pedido>) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(operacao),
      }),
    );
  validacoesDoComando = 0;
  const certa = pedido("certa");
  const primeira = await enviar(certa);
  expect(await primeira.clone().json()).toMatchObject({ receipt: { result: "applied" } });
  for (let n = 0; n < 5; n++) {
    const errada = await enviar(pedido("errada"));
    expect(errada.status).toBe(403);
    expect(await errada.json()).toMatchObject({ error: { code: "sem_permissao" } });
  }
  const limite = await enviar(pedido("errada"));
  expect(limite.status).toBe(403);
  expect(validacoesDoComando).toBe(6);
  const repetida = await enviar(certa);
  expect(repetida.status).toBe(200);
  const respostaComRecibo = z.object({ receipt: z.unknown() });
  expect(respostaComRecibo.parse(await repetida.json()).receipt).toEqual(
    respostaComRecibo.parse(await primeira.json()).receipt,
  );
  expect(validacoesDoComando).toBe(6);
});

it("repetir um recibo respeita a desativação escolhida pela pessoa", async () => {
  const titular = await ambiente.pessoa();
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const recurso = ambiente.novoId();
  const operacao = titular.envelope("criarComTentativa", {
    changes: {
      label: { next: "sintético" },
      secret: { next: "" },
      resource_id: { next: recurso },
      generation: { next: 1 },
      proof: { next: "certa" },
    },
  });
  const enviar = () =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...titular.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(operacao),
      }),
    );
  expect((await enviar()).status).toBe(200);
  await ambiente.banco.comoPessoa(titular.titular, async (banco) => {
    await sql`INSERT INTO module_settings (owner_id, id, module, disabled, created_at, changed_at, changed_channel)
      VALUES (${titular.titular}, ${ambiente.novoId()}, 'anotacoes', true, now(), now(), 'web')`.execute(
      banco,
    );
  });
  const bloqueada = await enviar();
  expect(bloqueada.status).toBe(409);
  expect(await bloqueada.json()).toMatchObject({ error: { code: "modulo_desativado" } });
});

it("comando e operação privada compartilham o contador da mesma via", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const recurso = ambiente.novoId();
  validacoesDoComando = 0;
  for (let n = 0; n < 4; n++) {
    const operacao = pessoa.envelope("criarComTentativa", {
      changes: {
        label: { next: "sintético" },
        secret: { next: "" },
        resource_id: { next: recurso },
        generation: { next: 1 },
        proof: { next: "errada" },
      },
    });
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(operacao),
      }),
    );
    expect(resposta.status).toBe(403);
  }
  const quinta = await api.tratar(
    requisicao("conferirSintetico", { resource_id: recurso, proof: "errada" }),
  );
  expect(quinta.status).toBe(403);
  const antes = conferencias;
  const bloqueada = await api.tratar(
    requisicao("conferirSintetico", { resource_id: recurso, proof: "correta" }),
  );
  expect(bloqueada.status).toBe(403);
  expect(conferencias).toBe(antes);
  expect(validacoesDoComando).toBe(4);
});

it("cem comandos simultâneos só deixam cinco provas chegarem à conferência", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const recurso = ambiente.novoId();
  validacoesDoComando = 0;
  const respostas = await Promise.all(
    Array.from({ length: 100 }, () => {
      const operacao = pessoa.envelope("criarComTentativa", {
        changes: {
          label: { next: "sintético" },
          secret: { next: "" },
          resource_id: { next: recurso },
          generation: { next: 1 },
          proof: { next: "errada" },
        },
      });
      return api.tratar(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify(operacao),
        }),
      );
    }),
  );
  expect(validacoesDoComando).toBe(5);
  expect(respostas.filter((resposta) => resposta.status === 403)).toHaveLength(100);
});

it("queda na conferência do comando não devolve a tentativa", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const recurso = ambiente.novoId();
  const operacao = pessoa.envelope("criarComTentativa", {
    changes: {
      label: { next: "sintético" },
      secret: { next: "" },
      resource_id: { next: recurso },
      generation: { next: 1 },
      proof: { next: "queda" },
    },
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(operacao),
    }),
  );
  expect(resposta.status).toBe(503);
  const linhas = await ambiente.comoAdmin<{ failures: number }>(
    "SELECT failures FROM private_access_attempts WHERE owner_id = $1 AND resource_id = $2",
    [pessoa.titular, recurso],
  );
  expect(linhas).toEqual([{ failures: 1 }]);
});

it("edição de versão exata recusa observação antiga mesmo com o campo visto atualizado", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const criada = pessoa.envelope("criarAnotacao", {
    changes: { label: { next: "primeira" }, secret: { next: "" } },
  });
  expect((await pessoa.enviar(criada)).corpo.receipt.result).toBe("applied");
  async function editar(seen: string, next: string) {
    return api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(
          pessoa.envelope("editarExato", {
            entity_id: criada.entity_id,
            observed_version: 1,
            changes: { label: { seen, next } },
          }),
        ),
      }),
    );
  }
  expect(await (await editar("primeira", "segunda")).json()).toMatchObject({
    receipt: { result: "applied", version: 2 },
  });
  expect(await (await editar("segunda", "terceira")).json()).toMatchObject({
    receipt: { result: "conflict", version: 2 },
  });
});

it("a junta não alcança operação privada nem comando protegido por passe ou tentativa", async () => {
  const criada = pessoa.envelope("criarAnotacao", {
    changes: { label: { next: "antes da junta" }, secret: { next: "" } },
  });
  expect((await pessoa.enviar(criada)).corpo.receipt.result).toBe("applied");
  const alvo = ambiente.novoId();
  const recurso = ambiente.novoId();
  for (const nome of ["lerSintetico", "criarProtegido", "criarComTentativa"]) {
    const comJunta = definirServidor({
      ...modulo,
      comandos: {
        ...modulo.comandos,
        // Mesmo uma declaração equivocada não abre um caminho sem passe.
        criarProtegido: { ...modulo.comandos.criarProtegido, podeSerJunto: true },
        criarComTentativa: { ...modulo.comandos.criarComTentativa, podeSerJunto: true },
        editarComJunta: {
          ...anotacoes.comandos.editarAnotacao,
          junto: async () => ({
            comando: nome,
            entityId: alvo,
            changes: {
              label: { next: "não gravar" },
              secret: { next: "" },
              resource_id: { next: recurso },
              generation: { next: 1 },
              proof: { next: "certa" },
            },
          }),
        },
      },
    });
    const api = criarApi({ ...ambiente.fontes, modulos: [comJunta] });
    const envelope = pessoa.envelope("editarComJunta", {
      entity_id: criada.entity_id,
      observed_version: 1,
      changes: { label: { seen: "antes da junta", next: "não alterar" } },
    });
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(envelope),
      }),
    );
    expect(resposta.ok).toBe(false);
    const corpo = await resposta.json();
    expect(corpo).not.toHaveProperty("receipt");
    if (nome === "criarProtegido" || nome === "criarComTentativa") {
      expect(resposta.status).toBe(403);
      expect(corpo).toMatchObject({ error: { code: "sem_permissao" } });
    }
    const linhas = await ambiente.comoAdmin<{ id: string; label: string }>(
      "SELECT id, label FROM test_notes WHERE owner_id = $1 AND id = ANY($2::uuid[])",
      [pessoa.titular, [criada.entity_id, alvo]],
    );
    expect(linhas).toEqual([{ id: criada.entity_id, label: "antes da junta" }]);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM operation_receipts WHERE operation_id = $1", [
        envelope.operation_id,
      ]),
    ).toHaveLength(0);
  }
});

it("sessão e aceite vêm antes de revelar o nome ou o método de uma operação privada", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const pendente = criarApi({
    ...ambiente.fontes,
    modulos: [modulo],
    aceitesExigidos: { termoSintetico: 1 },
  });
  const fechado = criarApi({
    ...ambiente.fontes,
    modulos: [{ ...modulo, liberado: () => false }],
    aceitesExigidos: { termoSintetico: 1 },
  });
  for (const nome of ["lerSintetico", "nomeAusente"]) {
    for (const metodo of ["GET", "POST"]) {
      const semCookie = new Request(`${ORIGEM}/api/v1/privadas/${nome}`, {
        method: metodo,
        headers: { origin: ORIGEM },
      });
      expect((await api.tratar(semCookie)).status).toBe(401);
      for (const servico of [pendente, fechado]) {
        const resposta = await servico.tratar(requisicao(nome, {}, metodo));
        expect(resposta.status).toBe(403);
        expect(await resposta.json()).toMatchObject({ error: { code: "aceite_pendente" } });
      }
    }
  }
  expect((await api.tratar(requisicao("lerSintetico", {}, "GET"))).status).toBe(404);
  expect((await api.tratar(requisicao("nomeAusente", {}))).status).toBe(404);
});

it("recebe só POST, devolve dados sem recibo e não registra o corpo nem o erro", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const inicio = ambiente.diagnosticos.length;
  const resposta = await api.tratar(requisicao("lerSintetico", { marcador: "entrada-sintetica" }));
  expect(resposta.status).toBe(200);
  expect(resposta.headers.get("cache-control")).toBe("no-store");
  expect(await resposta.json()).toMatchObject({ data: { recebido: "entrada-sintetica" } });
  expect((await api.tratar(requisicao("lerSintetico", {}, "GET"))).status).toBe(404);
  const erro = await api.tratar(requisicao("falharSintetico", {}));
  expect(erro.status).toBe(503);
  const visivel = JSON.stringify([await erro.json(), ambiente.diagnosticos.slice(inicio)]);
  expect(visivel).not.toContain("entrada-sintetica");
  expect(visivel).not.toContain("marcador-de-erro-do-banco");
});

it("a operação reservada é indistinguível de ausente para cliente de fora", async () => {
  const api = criarApi({
    ...ambiente.fontes,
    modulos: [modulo],
    sessoes: {
      sessaoDe: async () => ({
        titular: pessoa.titular,
        cliente: "sintetico",
        canal: "agente",
        doAplicativo: false,
        capacidades: new Set(["lerSintetico"]),
      }),
    },
  });
  const primeira = await api.tratar(requisicao("lerSintetico", { marcador: "sintetico" }));
  const ausente = await api.tratar(requisicao("naoExiste", { marcador: "sintetico" }));
  expect(primeira.status).toBe(404);
  expect(ausente.status).toBe(primeira.status);
  const respostaDeErro = z.object({ error: z.unknown() });
  expect(respostaDeErro.parse(await primeira.json()).error).toEqual(
    respostaDeErro.parse(await ausente.json()).error,
  );
});

it("cem tentativas simultâneas reservam antes de conferir e só cinco alcançam a prova", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  conferencias = 0;
  const respostas = await Promise.all(
    Array.from({ length: 100 }, () =>
      api.tratar(requisicao("conferirSintetico", { resource_id, proof: "errada" })),
    ),
  );
  expect(respostas.every((resposta) => resposta.status === 403)).toBe(true);
  expect(conferencias).toBe(5);
});

it("falhar depois de reservar não devolve a tentativa", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  conferencias = 0;
  for (let vez = 0; vez < 5; vez++) {
    expect(
      (await api.tratar(requisicao("conferirSintetico", { resource_id, proof: "queda" }))).status,
    ).toBe(503);
  }
  expect(
    (await api.tratar(requisicao("conferirSintetico", { resource_id, proof: "queda" }))).status,
  ).toBe(403);
  expect(conferencias).toBe(5);
});

it("passe de A não vale para B, outra sessão ou depois de troca", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const senha = "frase sintética para teste do passe";
  const titular = await ambiente.identidade.criarAcesso({ nome: "Sintética", email, senha });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    contaDeTeste.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
  );
  const cookieA = await ambiente.identidade.entrar({ email, senha });
  const cookieOutraSessao = await ambiente.identidade.entrar({ email, senha });
  const b = await ambiente.pessoa();
  const recurso = ambiente.novoId();
  const headers = (cookie: string, conta: string) => ({
    cookie,
    "x-app-account": conta,
    origin: ORIGEM,
    "content-type": "application/json",
  });
  const abertura = await api.tratar(
    new Request(`${ORIGEM}/api/v1/privadas/abrirSintetico`, {
      method: "POST",
      headers: headers(cookieA, titular),
      body: JSON.stringify({ resource_id: recurso, generation: 1, proof: "correta" }),
    }),
  );
  expect(abertura.status).toBe(200);
  const { authorization } = z.object({ authorization: z.string() }).parse(await abertura.json());
  const comando = (nome: string, cookie: string, conta: string, passe: string) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: headers(cookie, conta),
        body: JSON.stringify({
          ...pessoa.envelope(nome),
          authorization: passe,
          changes: {
            label: { next: "anotação sintética" },
            secret: { next: "" },
            resource_id: { next: recurso },
            generation: { next: 1 },
          },
        }),
      }),
    );
  expect((await comando("criarProtegido", b.cookie, b.titular, authorization)).status).toBe(403);
  expect((await comando("criarProtegido", cookieOutraSessao, titular, authorization)).status).toBe(
    403,
  );
  const criada = await comando("criarProtegido", cookieA, titular, authorization);
  expect(await criada.json()).toMatchObject({ receipt: { result: "applied" } });
  const registrados = await ambiente.comoAdmin(
    "SELECT to_jsonb(p)::text AS registro FROM private_access_passes p WHERE owner_id = $1",
    [titular],
  );
  expect(registrados).toHaveLength(1);
  expect(JSON.stringify(registrados)).not.toContain(authorization);
  const troca = await comando("trocarSintetico", cookieA, titular, authorization);
  expect(await troca.json()).toMatchObject({ receipt: { result: "applied" } });
  expect((await comando("criarProtegido", cookieA, titular, authorization)).status).toBe(403);
});

it("uma leitura atrasada não entrega dados depois do bloqueio do passe", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  const pedido = { resource_id, generation: 1 };
  const emitida = await api.tratar(requisicao("abrirSintetico", { ...pedido, proof: "correta" }));
  const authorization = z
    .object({ authorization: z.string() })
    .parse(await emitida.json()).authorization;
  let chegou = () => {};
  let liberar = () => {};
  const iniciada = new Promise<void>((resolve) => {
    chegou = resolve;
  });
  const suspensa = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  pausaDaProva = async () => {
    chegou();
    await suspensa;
  };
  try {
    const leitura = api.tratar(requisicao("lerComPasseSintetico", { ...pedido, authorization }));
    await iniciada;
    const bloqueio = await api.tratar(
      requisicao("bloquearSintetico", { ...pedido, authorization }),
    );
    expect(bloqueio.status).toBe(200);
    liberar();
    const resposta = await leitura;
    expect(resposta.status).toBe(403);
    expect(await resposta.text()).not.toContain("conteudo-sintetico");
    expect(
      (await api.tratar(requisicao("lerComPasseSintetico", { ...pedido, authorization }))).status,
    ).toBe(403);
  } finally {
    liberar();
    pausaDaProva = undefined;
  }
});

it("troca durante a conferência não cria passe para a época anterior", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  let chegou = () => {};
  let liberar = () => {};
  const iniciada = new Promise<void>((resolve) => {
    chegou = resolve;
  });
  const suspensa = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  pausaDaProva = async () => {
    chegou();
    await suspensa;
  };
  try {
    const aberta = api.tratar(requisicao("abrirAtrasado", { resource_id, generation: 1 }));
    await iniciada;
    const pedido = pessoa.envelope("trocarSintetico", {
      changes: {
        label: { next: "troca sintética" },
        secret: { next: "" },
        resource_id: { next: resource_id },
        generation: { next: 1 },
      },
    });
    const troca = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(pedido),
      }),
    );
    expect(await troca.json()).toMatchObject({ receipt: { result: "applied" } });
    liberar();
    expect((await aberta).status).toBe(403);
  } finally {
    liberar();
    pausaDaProva = undefined;
  }
});

it("bloquear exige o passe e invalida os demais passes do recurso", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  const abrir = () =>
    api.tratar(requisicao("abrirSintetico", { resource_id, generation: 1, proof: "correta" }));
  const lerPasse = async (r: Response) =>
    z.object({ authorization: z.string() }).parse(await r.json()).authorization;
  const primeiro = await lerPasse(await abrir());
  const segundo = await lerPasse(await abrir());
  const bloqueio = await api.tratar(
    requisicao("bloquearSintetico", { resource_id, generation: 1, authorization: primeiro }),
  );
  expect(bloqueio.status).toBe(200);
  const repetido = await api.tratar(
    requisicao("bloquearSintetico", { resource_id, generation: 1, authorization: segundo }),
  );
  expect(repetido.status).toBe(403);
  expect(
    await ambiente.comoAdmin(
      "SELECT 1 FROM private_access_passes WHERE owner_id = $1 AND resource_id = $2",
      [pessoa.titular, resource_id],
    ),
  ).toHaveLength(0);
});

it("o mesmo comando protegido aceita um passe novo e devolve o mesmo recibo", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  const abrir = () =>
    api.tratar(requisicao("abrirSintetico", { resource_id, generation: 1, proof: "correta" }));
  const lerPasse = async (r: Response) =>
    z.object({ authorization: z.string() }).parse(await r.json()).authorization;
  const primeiro = await lerPasse(await abrir());
  const segundo = await lerPasse(await abrir());
  const envelope = pessoa.envelope("criarProtegido", {
    changes: {
      label: { next: "item sintético" },
      secret: { next: "" },
      resource_id: { next: resource_id },
      generation: { next: 1 },
    },
  });
  const enviar = (authorization: string) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ ...envelope, authorization }),
      }),
    );
  const primeira = await enviar(primeiro);
  const repetida = await enviar(segundo);
  const lerRecibo = z.object({ receipt: z.unknown() });
  expect(repetida.status).toBe(200);
  expect(lerRecibo.parse(await repetida.json()).receipt).toEqual(
    lerRecibo.parse(await primeira.json()).receipt,
  );
});

it("a operação privada não consegue gravar dados de produto mesmo contornando os tipos", async () => {
  pessoa = await ambiente.pessoa();
  await pessoa.comando("criarAnotacao", {
    changes: { label: { next: "original" }, secret: { next: "" } },
  });
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resposta = await api.tratar(requisicao("tentarGravarSintetico", {}));
  expect(resposta.status).toBe(503);
  expect((await pessoa.consulta("listaDeAnotacoes")).corpo.data.anotacoes).toEqual(["original"]);
});

it("o esquema também só confere a prova depois de reservar a tentativa", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  validacoesDeProva = 0;
  const respostas = await Promise.all(
    Array.from({ length: 100 }, () =>
      api.tratar(requisicao("validarProvaSintetica", { resource_id, proof: "errada" })),
    ),
  );
  expect(respostas.every((resposta) => resposta.status === 403)).toBe(true);
  expect(validacoesDeProva).toBe(5);
});

it("excluir a conta apaga só os seus contadores, épocas e passes", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const [a, b] = await Promise.all([ambiente.pessoa(), ambiente.pessoa()]);
  const recurso = ambiente.novoId();
  for (const titular of [a, b]) {
    expect(
      (
        await api.tratar(
          requisicao(
            "conferirSintetico",
            { resource_id: recurso, proof: "errada" },
            "POST",
            titular,
          ),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await api.tratar(
          requisicao(
            "abrirSintetico",
            { resource_id: recurso, generation: 1, proof: "correta" },
            "POST",
            titular,
          ),
        )
      ).status,
    ).toBe(200);
  }
  const tabelas = ["private_access_attempts", "private_access_epochs", "private_access_passes"];
  for (const tabela of tabelas) {
    expect(
      await ambiente.comoAdmin(`SELECT 1 FROM ${tabela} WHERE owner_id = $1`, [a.titular]),
    ).not.toHaveLength(0);
    expect(
      await ambiente.comoAdmin(`SELECT 1 FROM ${tabela} WHERE owner_id = $1`, [b.titular]),
    ).not.toHaveLength(0);
  }
  // A conta só sai pelo serviço de exclusão: o papel da pessoa não a apaga (ADR 0070).
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2::timestamptz - interval '8 days',
       deletion_due_at = $2::timestamptz - interval '1 day' WHERE owner_id = $1`,
    [a.titular, ambiente.relogio.agora()],
  );
  const registros: string[] = [];
  await criarEliminacao({
    ...ambiente.fontes,
    modulos: [modulo],
    registrar: ({ nome, codigo }) => registros.push(`${nome}:${codigo}`),
    registroDeExclusoes: simularRegistroDeExclusoes(),
  }).executar();
  expect(registros).toContain("exclusao_conta:ok");
  for (const tabela of tabelas) {
    expect(
      await ambiente.comoAdmin(`SELECT 1 FROM ${tabela} WHERE owner_id = $1`, [a.titular]),
    ).toHaveLength(0);
    expect(
      await ambiente.comoAdmin(`SELECT 1 FROM ${tabela} WHERE owner_id = $1`, [b.titular]),
    ).not.toHaveLength(0);
  }
});

it("prova errada, limite e passe vencido têm a mesma recusa", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  const errada = await api.tratar(
    requisicao("conferirSintetico", { resource_id, proof: "errada" }),
  );
  for (let vez = 1; vez < 5; vez++) {
    await api.tratar(requisicao("conferirSintetico", { resource_id, proof: "errada" }));
  }
  const limitada = await api.tratar(
    requisicao("conferirSintetico", { resource_id, proof: "errada" }),
  );
  const aberta = await api.tratar(
    requisicao("abrirSintetico", { resource_id, generation: 1, proof: "correta" }),
  );
  const passe = z.object({ authorization: z.string() }).parse(await aberta.json()).authorization;
  await ambiente.comoAdmin(
    "UPDATE private_access_passes SET expires_at = now() - interval '1 second' WHERE owner_id = $1 AND resource_id = $2",
    [pessoa.titular, resource_id],
  );
  const vencida = await api.tratar(
    requisicao("bloquearSintetico", { resource_id, generation: 1, authorization: passe }),
  );
  const lerErro = z.object({ error: z.unknown() });
  expect([errada.status, limitada.status, vencida.status]).toEqual([403, 403, 403]);
  const erros = await Promise.all(
    [errada, limitada, vencida].map(async (r) => lerErro.parse(await r.json()).error),
  );
  expect(erros[1]).toEqual(erros[0]);
  expect(erros[2]).toEqual(erros[0]);
});

it("vias distintas têm contadores separados e a espera seguinte aumenta", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  conferencias = 0;
  validacoesDeProva = 0;
  for (let vez = 0; vez < 5; vez++) {
    await api.tratar(requisicao("conferirSintetico", { resource_id, proof: "errada" }));
  }
  expect(
    (await api.tratar(requisicao("conferirSintetico", { resource_id, proof: "errada" }))).status,
  ).toBe(403);
  expect(conferencias).toBe(5);
  await api.tratar(requisicao("validarProvaSintetica", { resource_id, proof: "errada" }));
  expect(validacoesDeProva).toBe(1);
  await ambiente.comoAdmin(
    "UPDATE private_access_attempts SET blocked_until = now() - interval '1 second' WHERE owner_id = $1 AND resource_id = $2 AND channel = 'senha'",
    [pessoa.titular, resource_id],
  );
  await api.tratar(requisicao("conferirSintetico", { resource_id, proof: "errada" }));
  expect(conferencias).toBe(6);
  await api.tratar(requisicao("conferirSintetico", { resource_id, proof: "errada" }));
  expect(conferencias).toBe(6);
  const [espera] = await ambiente.comoAdmin<{ segundos: number }>(
    "SELECT extract(epoch from (blocked_until - clock_timestamp())) AS segundos FROM private_access_attempts WHERE owner_id = $1 AND resource_id = $2 AND channel = 'senha'",
    [pessoa.titular, resource_id],
  );
  expect(Number(espera?.segundos)).toBeGreaterThan(110);
  expect(Number(espera?.segundos)).toBeLessThanOrEqual(120);
});

it("acerto atrasado depois da troca não zera o contador da nova época", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  let chegou = () => {};
  let liberar = () => {};
  const iniciada = new Promise<void>((resolve) => {
    chegou = resolve;
  });
  const suspensa = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  pausaDaProva = async () => {
    chegou();
    await suspensa;
  };
  try {
    const atrasada = api.tratar(requisicao("conferirAtrasado", { resource_id }));
    await iniciada;
    const pedido = pessoa.envelope("trocarSintetico", {
      changes: {
        label: { next: "troca sintética" },
        secret: { next: "" },
        resource_id: { next: resource_id },
        generation: { next: 1 },
      },
    });
    const troca = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(pedido),
      }),
    );
    expect(await troca.json()).toMatchObject({ receipt: { result: "applied" } });
    liberar();
    expect((await atrasada).status).toBe(403);
    const [registro] = await ambiente.comoAdmin<{ failures: number }>(
      "SELECT failures FROM private_access_attempts WHERE owner_id = $1 AND resource_id = $2 AND channel = 'senha'",
      [pessoa.titular, resource_id],
    );
    expect(registro?.failures).toBe(1);
  } finally {
    liberar();
    pausaDaProva = undefined;
  }
});

it("sessão, origem, aceite e tamanho do corpo são exigidos antes da operação", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const semSessao = new Request(`${ORIGEM}/api/v1/privadas/lerSintetico`, {
    method: "POST",
    headers: { origin: ORIGEM, "content-type": "application/json" },
    body: JSON.stringify({ marcador: "sintetico" }),
  });
  expect((await api.tratar(semSessao)).status).toBe(401);
  const outraOrigem = new Request(`${ORIGEM}/api/v1/privadas/lerSintetico`, {
    method: "POST",
    headers: {
      ...pessoa.cabecalhos,
      origin: "https://outro.exemplo.invalid",
      "content-type": "application/json",
    },
    body: JSON.stringify({ marcador: "sintetico" }),
  });
  expect((await api.tratar(outraOrigem)).status).toBe(403);
  const semAceite = criarApi({
    ...ambiente.fontes,
    modulos: [modulo],
    aceitesExigidos: { termoSintetico: 1 },
  });
  expect(
    (await semAceite.tratar(requisicao("lerSintetico", { marcador: "sintetico" }))).status,
  ).toBe(403);
  expect(
    (await api.tratar(requisicao("lerSintetico", { marcador: "x".repeat(300_000) }))).status,
  ).toBe(400);
});

it("sair de uma sessão invalida os passes das outras sessões da conta", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const senha = "senha sintética da saída";
  const titular = await ambiente.identidade.criarAcesso({ nome: "Sintética", email, senha });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    contaDeTeste.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
  );
  const primeira = await ambiente.identidade.entrar({ email, senha });
  const segunda = await ambiente.identidade.entrar({ email, senha });
  const resource_id = ambiente.novoId();
  const cabecalhos = (cookie: string) => ({
    cookie,
    "x-app-account": titular,
    origin: ORIGEM,
    "content-type": "application/json",
  });
  const abrir = await api.tratar(
    new Request(`${ORIGEM}/api/v1/privadas/abrirSintetico`, {
      method: "POST",
      headers: cabecalhos(segunda),
      body: JSON.stringify({ resource_id, generation: 1, proof: "correta" }),
    }),
  );
  const passe = z.object({ authorization: z.string() }).parse(await abrir.json()).authorization;
  await ambiente.identidade.sair(new Request(ORIGEM, { headers: { cookie: primeira } }));
  const bloqueio = await api.tratar(
    new Request(`${ORIGEM}/api/v1/privadas/bloquearSintetico`, {
      method: "POST",
      headers: cabecalhos(segunda),
      body: JSON.stringify({ resource_id, generation: 1, authorization: passe }),
    }),
  );
  expect(bloqueio.status).toBe(403);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM private_access_passes WHERE owner_id = $1", [titular]),
  ).toHaveLength(0);
});

it("uma recusa devolvida pela operação não emite passe nem apaga a tentativa", async () => {
  const api = criarApi({ ...ambiente.fontes, modulos: [modulo] });
  const resource_id = ambiente.novoId();
  const resposta = await api.tratar(
    requisicao("recusarSemExcecao", { resource_id, generation: 1 }),
  );
  expect(resposta.status).toBe(403);
  expect(JSON.stringify(await resposta.json())).not.toContain("authorization");
  const tentativas = await ambiente.comoAdmin<{ failures: number }>(
    "SELECT failures FROM private_access_attempts WHERE owner_id = $1 AND resource_id = $2",
    [pessoa.titular, resource_id],
  );
  expect(tentativas.map(({ failures }) => failures)).toEqual([1]);
  expect(
    await ambiente.comoAdmin(
      "SELECT 1 FROM private_access_passes WHERE owner_id = $1 AND resource_id = $2",
      [pessoa.titular, resource_id],
    ),
  ).toHaveLength(0);
});
