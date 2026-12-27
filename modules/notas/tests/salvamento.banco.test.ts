/**
 * O salvamento da tela contra o serviço de verdade, com a mesma nota aberta em dois aparelhos.
 * Só a rede entre os dois é simulada. Cada caso já gravou por cima do texto do outro aparelho ou
 * inventou um conflito com o próprio.
 */
import { FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { documentoDoTexto } from "../dominio.ts";
import { criarSalvamento } from "../lib/salvamento.ts";
import { notasNoServidor } from "../servidor.ts";

// biome-ignore lint/suspicious/noExplicitAny: envelopes sintéticos da sonda.
type Qualquer = any;

const ANTES = documentoDoTexto("Antes");
let ambiente: Ambiente;
let pessoa: Pessoa;
let id: string;

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, notasNoServidor],
    conta: contaNoServidor,
  });
});
afterAll(() => ambiente?.fechar());
beforeEach(async () => {
  pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, { privacidade: 1, termos: 1 });
  id = ambiente.novoId();
  const { corpo } = await pessoa.comando("criarNota", {
    entity_id: id,
    changes: { title: { next: "" }, content: { next: ANTES }, notebook_id: { next: null } },
  });
  expect(corpo.receipt).toMatchObject({ result: "applied", version: 1 });
});

/** A mesma nota aberta na versão 1, cada vez em um aparelho ou aba. */
function aparelho() {
  const rede = { modo: "normal" as "normal" | "perde_a_resposta" | "guarda_na_fila" };
  const fila: Qualquer[] = [];
  const salvamento = criarSalvamento({
    nota: { id, version: 1, title: "", content: ANTES, notebook_id: null },
    operar: (comando, depoisDe) =>
      ({ ...pessoa.envelope(comando.command, { ...comando }), after: depoisDe }) as Qualquer,
    async enviar(operacao) {
      if (rede.modo === "guarda_na_fila") {
        fila.push(operacao);
        throw new FalhaGuardadaNaFila(operacao.entity_id);
      }
      const { corpo } = await pessoa.enviar(operacao);
      if (rede.modo === "perde_a_resposta") {
        throw new FalhaDeDados("sem_resposta", "Sem resposta.");
      }
      return corpo.receipt;
    },
    novaVersao: () => ambiente.novoId(),
    aoMudar() {},
  });
  const escrever = async (texto: string, title = "") => {
    salvamento.digitar({ title, content: documentoDoTexto(texto) });
    await salvamento.salvarJa();
  };
  return { rede, fila, salvamento, escrever };
}

const textoGuardado = async () => (await pessoa.consulta("nota", { id })).corpo.data.content;

async function novoCaderno() {
  const caderno = ambiente.novoId();
  await pessoa.comando("criarCaderno", {
    entity_id: caderno,
    changes: { name: { next: "Sintético" } },
  });
  return caderno;
}

it("quem partiu da versão antiga não grava por cima", async () => {
  const [um, outro] = [aparelho(), aparelho()];
  await um.escrever("Texto novo do outro aparelho");

  await outro.escrever("Antes, com uma vírgula");

  expect(await textoGuardado()).toBe(documentoDoTexto("Texto novo do outro aparelho"));
  expect(outro.salvamento.problema()?.tipo).toBe("mudou");
});

it.each(["arquivar", "mover"])(
  "%s numa tela antiga não dá passe para gravar por cima do texto novo",
  async (acao) => {
    const [um, outro] = [aparelho(), aparelho()];
    await um.escrever("Texto novo do outro aparelho");

    if (acao === "arquivar") await outro.salvamento.arquivar(true);
    else await outro.salvamento.mover(await novoCaderno());
    await outro.escrever("Antes, com uma vírgula");

    expect(await textoGuardado()).toBe(documentoDoTexto("Texto novo do outro aparelho"));
  },
);

it("escrever o mesmo título que já está lá não dá passe para gravar por cima do texto", async () => {
  const [um, outro] = [aparelho(), aparelho()];
  await um.escrever("Texto novo do outro aparelho", "Ata");

  await outro.escrever("Antes", "Ata");
  await outro.escrever("Antes, com uma vírgula", "Ata");

  expect(await textoGuardado()).toBe(documentoDoTexto("Texto novo do outro aparelho"));
});

it("perder a resposta ao mover não vira conflito com o próprio texto", async () => {
  const { rede, salvamento, escrever } = aparelho();
  rede.modo = "perde_a_resposta";
  await salvamento.mover(await novoCaderno());
  rede.modo = "normal";

  await escrever("Continuo escrevendo");

  expect(salvamento.problema()).toBeNull();
  expect(await textoGuardado()).toBe(documentoDoTexto("Continuo escrevendo"));
});

it("arquivar depois de um envio da fila não vira conflito com o próprio texto", async () => {
  const { rede, fila, salvamento, escrever } = aparelho();
  rede.modo = "guarda_na_fila";
  await escrever("Escrito sem internet");
  rede.modo = "normal";
  for (const operacao of fila) {
    expect((await pessoa.enviar(operacao)).corpo.receipt.result).toBe("applied");
  }

  expect(await salvamento.arquivar(true)).toBeNull();
  await escrever("Escrito sem internet, e mais");

  expect(salvamento.problema()).toBeNull();
  expect(await textoGuardado()).toBe(documentoDoTexto("Escrito sem internet, e mais"));
});
