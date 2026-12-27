import { fuso } from "@app/base/tempo";
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { criarApi } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import vetores from "../../../docs/provas/PR-08/vetores/cofre-v1.json" with { type: "json" };
import { CONTA } from "../servidor/montagem.ts";

const lista = new Set<string>();
let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let fora: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [criarCofreNoServidor((titular) => lista.has(titular))],
    conta: CONTA,
  });
  [a, b, fora] = await Promise.all([ambiente.pessoa(), ambiente.pessoa(), ambiente.pessoa()]);
  lista.add(a.titular);
  lista.add(b.titular);
});
afterAll(() => ambiente?.fechar());

function configurar(pessoa: Pessoa, vaultId = ambiente.novoId()) {
  const { a: vetor } = vetores.cofres;
  return pessoa.envelope("configurarCofre", {
    changes: Object.fromEntries(
      Object.entries({
        vault_id: vaultId,
        format: vetores.format,
        kdf: vetores.kdf,
        password_salt: vetor.senha.salt,
        password_envelope: vetor.senha.envelope,
        password_verifier_hash: vetor.senha.verifier_hash,
        recovery_envelope: vetor.recuperacao.envelope,
        recovery_verifier_hash: vetor.recuperacao.verifier_hash,
        key_proof_hash: vetor.key_proof_hash,
        pass_proof_hash: "d51hZOCXp3K0LrgaFfGtPTXAODGxDqxq3Ic8tvq0yHU",
      }).map(([campo, valor]) => [campo, { next: valor }]),
    ),
  });
}

function confirmar(pessoa: Pessoa, id: unknown, cofre: string, revisao = 1) {
  return pessoa.comando("confirmarCofre", {
    entity_id: id,
    observed_version: revisao,
    changes: {
      vault_id: { seen: cofre, next: cofre },
      revision: { seen: revisao, next: revisao },
      state: { seen: "unconfirmed", next: "confirmed" },
    },
  });
}

describe("API privada do Cofre", () => {
  it.each([
    { nome: "web", canal: "web", doAplicativo: true, geral: true },
    { nome: "Mac reconhecido", canal: "mac", doAplicativo: true, geral: false },
    { nome: "Mac de fora", canal: "mac", doAplicativo: false, geral: false },
    { nome: "Timbro", canal: "timbro", doAplicativo: false, geral: false },
    { nome: "agente", canal: "agente", doAplicativo: false, geral: false },
  ] as const)(
    "$nome respeita a origem da sessão nas três entradas da API",
    async ({ canal, doAplicativo, geral }) => {
      const pessoa = await ambiente.pessoa();
      lista.add(pessoa.titular);
      const sessao = {
        titular: pessoa.titular,
        canal,
        cliente: "sintetico",
        doAplicativo,
        capacidades: geral
          ? ("todas" as const)
          : new Set(["conta.ler", "configurarCofre", "confirmarCofre", "situacaoDoCofre"]),
      };
      const api = criarApi({
        ...ambiente.fontes,
        modulos: [...ambiente.fontes.modulos, CONTA],
        sessoes: { sessaoDe: async () => sessao },
      });
      const pedido = configurar(pessoa);
      const consulta = (nome: string) => new Request(`${ORIGEM}/api/v1/consultas/${nome}`);
      const comando = (command: string) =>
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({ ...pedido, command }),
        });
      const adicional = (nome: string) =>
        api.tratar(consulta("minhaConta"), { consultasAdicionais: [nome] });
      if (doAplicativo) {
        expect((await api.tratar(consulta("situacaoDoCofre"))).status).toBe(200);
        expect((await adicional("situacaoDoCofre")).status).toBe(200);
        expect(await (await api.tratar(comando("configurarCofre"))).json()).toMatchObject({
          receipt: { result: "applied" },
        });
        return;
      }
      const resumo = async (resposta: Response) => ({
        status: resposta.status,
        corpo: (await resposta.text()).replace(/"request_id":"[^"]+"/u, '"request_id":"-"'),
      });
      const inicio = ambiente.diagnosticos.length;
      expect(await resumo(await api.tratar(consulta("situacaoDoCofre")))).toEqual(
        await resumo(await api.tratar(consulta("consultaAusente"))),
      );
      for (const nome of ["configurarCofre", "confirmarCofre"]) {
        expect(await resumo(await api.tratar(comando(nome)))).toEqual(
          await resumo(await api.tratar(comando("comandoAusente"))),
        );
      }
      expect(await resumo(await adicional("situacaoDoCofre"))).toEqual(
        await resumo(await adicional("consultaAusente")),
      );
      const nomes = ambiente.diagnosticos.slice(inicio).map(({ nome }) => nome);
      for (const privado of ["situacaoDoCofre", "configurarCofre", "confirmarCofre"]) {
        expect(nomes).not.toContain(privado);
      }
    },
  );

  it("fecha por padrão e responde igual a operações ausentes fora da lista", async () => {
    const resposta = await fora.consulta("situacaoDoCofre");
    expect(resposta.status).toBe(404);
    expect(resposta.corpo.error).toEqual((await fora.consulta("consultaAusente")).corpo.error);
    const inicio = ambiente.diagnosticos.length;
    const envelope = configurar(fora);
    const foraDaLista = await fora.enviar(envelope);
    const ausente = await fora.enviar({ ...envelope, command: "comandoAusente" });
    expect(foraDaLista.status).toBe(400);
    expect(foraDaLista.corpo.error).toEqual(ausente.corpo.error);
    expect(foraDaLista.corpo.receipt).toBeUndefined();
    expect(ambiente.diagnosticos.slice(inicio).map(({ nome }) => nome)).toEqual([null, null]);
    const fechada = criarApi({ ...ambiente.fontes, modulos: [criarCofreNoServidor()] });
    expect(
      (
        await fechada.tratar(
          new Request(`${ORIGEM}/api/v1/consultas/situacaoDoCofre`, {
            headers: a.cabecalhos,
          }),
        )
      ).status,
    ).toBe(404);
  });

  it("confirma só a configuração atual e invalida a chave anterior na retomada", async () => {
    expect((await a.consulta("situacaoDoCofre")).corpo.data).toEqual({ state: "empty" });
    const antigo = ambiente.novoId();
    const atual = ambiente.novoId();
    const primeira = configurar(a, antigo);
    const segunda = configurar(a, atual);
    const gravacao = await a.enviar(primeira);
    expect(gravacao.corpo.receipt).toMatchObject({ result: "applied", version: 1 });
    expect((await a.enviar(primeira)).corpo.receipt).toEqual(gravacao.corpo.receipt);
    expect((await a.consulta("situacaoDoCofre")).corpo.data).toEqual({
      vault_id: antigo,
      format: 1,
      kdf: vetores.kdf,
      password_salt: vetores.cofres.a.senha.salt,
      state: "unconfirmed",
      revision: 1,
      generation: 1,
    });
    expect((await a.enviar(segunda)).corpo.receipt).toMatchObject({ result: "applied" });
    expect((await confirmar(a, primeira.entity_id, antigo)).corpo.receipt).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
    expect((await a.enviar(configurar(a, antigo))).corpo.receipt.code).toBe("cofre_repetido");
    expect((await a.enviar(configurar(a, atual))).corpo.receipt.code).toBe("cofre_repetido");
    expect((await confirmar(a, segunda.entity_id, atual, 2)).corpo.receipt.result).not.toBe(
      "applied",
    );
    expect((await b.consulta("situacaoDoCofre")).corpo.data).toEqual({ state: "empty" });
    expect((await confirmar(b, segunda.entity_id, atual)).corpo.receipt.code).toBe(
      "nao_encontrado",
    );
    expect((await a.consulta("situacaoDoCofre")).corpo.data.state).toBe("unconfirmed");
    expect((await confirmar(a, segunda.entity_id, atual)).corpo.receipt).toMatchObject({
      result: "applied",
      version: 2,
    });
    expect((await a.consulta("situacaoDoCofre")).corpo.data.state).toBe("confirmed");
    expect((await a.enviar(configurar(a))).corpo.receipt.code).toBe("cofre_ja_existe");
    expect(
      await ambiente.comoAdmin("SELECT vault_id FROM vault_retired_ids WHERE owner_id = $1", [
        a.titular,
      ]),
    ).toEqual([{ vault_id: antigo }]);
  });

  it("a exclusão limpa as configurações e os identificadores aposentados daquela conta", async () => {
    const pessoa = await ambiente.pessoa();
    lista.add(pessoa.titular);
    await pessoa.enviar(configurar(pessoa));
    await pessoa.enviar(configurar(pessoa));
    const outra = await ambiente.pessoa();
    lista.add(outra.titular);
    await outra.enviar(configurar(outra));
    const { dadosDaConta } = criarCofreNoServidor();
    const exportado = await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      dadosDaConta.exportar({
        banco,
        titular: pessoa.titular,
        fuso: fuso("UTC"),
        agora: ambiente.relogio.agora(),
      }),
    );
    expect(exportado).toEqual({
      state: "unconfirmed",
      reason: expect.stringContaining("envelopes cifrados"),
    });
    await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      dadosDaConta.excluir({
        banco,
        titular: pessoa.titular,
        fuso: fuso("UTC"),
        agora: ambiente.relogio.agora(),
      }),
    );
    expect((await pessoa.consulta("situacaoDoCofre")).corpo.data).toEqual({ state: "empty" });
    expect((await outra.consulta("situacaoDoCofre")).corpo.data.state).toBe("unconfirmed");
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM vault_retired_ids WHERE owner_id = $1", [
        pessoa.titular,
      ]),
    ).toEqual([]);
  });
});
