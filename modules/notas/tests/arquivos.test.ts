/** Cadernos e notas em arquivos `.md`, sobre uma pasta em memória. Só dados inventados. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { fuso, instante } from "@app/base/tempo";
import { type Comando, criarOperacao, FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { notasDoMac } from "@app/cliente/mac";
import { describe, expect, it, vi } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import {
  respostaCadernos,
  respostaExcluidas,
  respostaNota,
  respostaNotas,
  respostaVersoes,
} from "../contrato.ts";
import { documentoDoTexto, escreverDocumento } from "../dominio.ts";
import { montarAreaDeNotas } from "../local.ts";
import { pastaEmMemoria } from "./pasta-em-memoria.ts";
import { ponteEmMemoria } from "./ponte-em-memoria.ts";

const AGORA = "2026-03-16T14:00:00.000Z";

function aparelho(pasta = pastaEmMemoria(), disco = armazemDoMac(), agora = AGORA) {
  const relogio = relogioControlado(instante(agora));
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  /** Cada chamada é o app aberto de novo, sobre a mesma pasta e o mesmo banco. */
  const abrir = () =>
    abrirDadosLocais({
      conta: "neste-mac",
      armazem: disco.porta,
      areas: [],
      deFora: [montarAreaDeNotas(pasta.porta)],
      relogio,
      fuso: () => fuso("America/Sao_Paulo"),
    });
  const operacao = (
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Record<string, unknown> = {},
  ) =>
    criarOperacao(
      {
        command,
        entity_id,
        observed_version,
        changes: Object.fromEntries(
          Object.entries(changes).map(([nome, next]) => [nome, { next }]),
        ) as Comando["changes"],
      },
      { ids, relogio },
    );
  const enviar = (porta: PortaDeDados, ...pedido: Parameters<typeof operacao>) =>
    porta.enviar(operacao(...pedido));
  async function criar(porta: PortaDeDados, titulo: string, texto: string, caderno?: string) {
    const id = ids.novo();
    const recibo = await enviar(porta, "criarNota", id, null, {
      title: titulo,
      content: documentoDoTexto(texto),
      notebook_id: caderno ?? null,
    });
    expect(recibo).toMatchObject({ result: "applied", version: 1 });
    return id;
  }
  async function criarCaderno(porta: PortaDeDados, nome: string) {
    const id = ids.novo();
    const recibo = await enviar(porta, "criarCaderno", id, null, { name: nome });
    expect(recibo).toMatchObject({ result: "applied", version: 1 });
    return id;
  }
  return { pasta, disco, ids, abrir, operacao, enviar, criar, criarCaderno };
}

const lista = async (porta: PortaDeDados, filtro: Record<string, string> = {}) =>
  respostaNotas.parse(await porta.consultar("notas", filtro)).items;
const titulos = async (porta: PortaDeDados) =>
  (await lista(porta)).map((nota) => nota.title).sort();
const ler = async (porta: PortaDeDados, id: string) =>
  respostaNota.parse(await porta.consultar("nota", { id }));
const cadernos = async (porta: PortaDeDados) =>
  respostaCadernos.parse(await porta.consultar("cadernos"));
const excluidas = async (porta: PortaDeDados) =>
  respostaExcluidas.parse(await porta.consultar("notasExcluidas")).items;

/** O app no Mac, que lê o que dá e diz o que ficou de fora. */
const noMac = () => {
  const pasta = pastaEmMemoria();
  return aparelho({ ...pasta, porta: pasta.doMac });
};
const nomesDosCadernos = async (porta: PortaDeDados) =>
  (await cadernos(porta)).items.map((caderno) => caderno.name).sort();

const documento = (conteudo: string | null) => JSON.parse(conteudo ?? "null");
const texto = (corrido: string) => documento(documentoDoTexto(corrido));
const arquivo = (id: string, corpo: string) =>
  `---\nid: ${id}\ncriada: ${AGORA}\n---\n\n${corpo}\n`;

describe("Notas em arquivos", () => {
  it("cria, lê, salva, renomeia e arquiva: o arquivo é a nota", async () => {
    const { pasta, abrir, enviar, criar } = aparelho();
    const porta = abrir();
    const id = await criar(porta, "Lista da feira", "Duas dúzias de ovos");
    expect(pasta.caminhos()).toEqual(["Lista da feira.md"]);
    expect(pasta.texto("Lista da feira.md")).toBe(arquivo(id, "Duas dúzias de ovos"));

    const lida = await ler(porta, id);
    expect(lida).toMatchObject({ title: "Lista da feira", version: 1, notebook_id: null });
    expect(documento(lida.content)).toEqual(texto("Duas dúzias de ovos"));
    expect(lida.somente_leitura).toBeUndefined();

    const salvo = await enviar(porta, "salvarNota", id, 1, {
      content: documentoDoTexto("Uma dúzia só"),
    });
    expect(salvo).toMatchObject({ result: "applied", version: 2 });
    expect(pasta.texto("Lista da feira.md")).toBe(arquivo(id, "Uma dúzia só"));

    const renomeada = await enviar(porta, "salvarNota", id, 2, { title: "Feira de sábado" });
    expect(renomeada).toMatchObject({ result: "applied", version: 3 });
    expect(pasta.caminhos()).toEqual(["Feira de sábado.md"]);

    await enviar(porta, "organizarNota", id, 3, { archived: true });
    expect(pasta.texto("Feira de sábado.md")).toContain("\narquivada: true\n");
    expect(await lista(porta)).toEqual([]);
    expect(await lista(porta, { archived: "true" })).toMatchObject([{ id, version: 4 }]);

    await enviar(porta, "organizarNota", id, 4, { archived: false });
    expect(pasta.texto("Feira de sábado.md")).toBe(arquivo(id, "Uma dúzia só"));
    expect(await lista(porta)).toMatchObject([{ id, version: 5 }]);
  });

  it("mostra o que já estava na pasta e só mexe quando a pessoa edita", async () => {
    const { pasta, abrir, enviar } = aparelho();
    const antigo = "---\ntags:\n  - casa\naliases: [vidro]\n---\n\nTrocar o vidro\n";
    pasta.porFora.escrever("Oficina/Janela.md", antigo);
    pasta.porFora.escrever(".obsidian/ajustes.md", "Não é nota");
    pasta.porFora.escrever("anexo.txt", "Nem isto");
    const porta = abrir();

    const [nota, ...outras] = await lista(porta);
    expect(outras).toEqual([]);
    expect(nota).toMatchObject({ title: "Janela", notebook_name: "Oficina" });
    expect((await cadernos(porta)).items).toMatchObject([{ name: "Oficina", total: 1 }]);
    const id = nota?.id as string;
    expect(documento((await ler(porta, id)).content)).toEqual(texto("Trocar o vidro"));
    expect(pasta.escritas).toEqual([]);

    await enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("Trocar o vidro hoje") });
    expect(pasta.texto("Oficina/Janela.md")).toBe(
      `---\ntags:\n  - casa\naliases: [vidro]\nid: ${id}\ncriada: ${AGORA}\n---\n\nTrocar o vidro hoje\n`,
    );
  });

  it("abre só para leitura o que o editor não conhece e o arquivo grande demais", async () => {
    const { pasta, abrir, enviar } = aparelho();
    const tabela = "| peça | medida |\n| --- | --- |\n| porta | 80 |\n";
    const grande = "linha inventada\n\n".repeat(40_000);
    pasta.porFora.escrever("Medidas.md", tabela);
    pasta.porFora.escrever("Enorme.md", grande);
    const porta = abrir();
    const porTitulo = new Map((await lista(porta)).map((n) => [n.title, n.id]));
    const medidas = porTitulo.get("Medidas") as string;

    const lida = await ler(porta, medidas);
    expect(lida.somente_leitura).toBe("markdown");
    expect(lida.content).toBe(escreverDocumento([{ type: "code", text: tabela }]));
    expect((await ler(porta, porTitulo.get("Enorme") as string)).somente_leitura).toBe("grande");

    for (const [comando, mudanca] of [
      ["salvarNota", { content: documentoDoTexto("Por cima") }],
      ["salvarNota", { title: "Outro nome" }],
      ["organizarNota", { archived: true }],
    ] as const) {
      expect(await enviar(porta, comando, medidas, 1, mudanca)).toMatchObject({
        result: "rejected",
        code: "somente_leitura",
      });
    }
    expect(pasta.texto("Medidas.md")).toBe(tabela);
    expect(pasta.texto("Enorme.md")).toBe(grande);
    expect(pasta.escritas).toEqual([]);
  });

  it("dá o caminho do arquivo só de leitura, mesmo quando o título não é o nome", async () => {
    const { pasta, abrir, criar } = aparelho();
    const tabela = "| peça | medida |\n| --- | --- |\n| porta | 80 |\n";
    const cabecalho = '---\ntitulo: "Peças: porta"\n---\n\n';
    pasta.porFora.escrever("Oficina/Peças- porta.md", `${cabecalho}${tabela}`);
    const porta = abrir();
    const [parada] = await lista(porta);

    expect(await ler(porta, parada?.id as string)).toMatchObject({
      title: "Peças: porta",
      somente_leitura: "markdown",
      caminho: "Oficina/Peças- porta.md",
    });

    const editavel = await criar(porta, "Lista", "Texto comum");
    expect((await ler(porta, editavel)).caminho).toBeUndefined();
  });

  it("guarda à parte o texto quando o arquivo mudou por fora, numa cópia só", async () => {
    const { pasta, ids, abrir, operacao, enviar, criar } = aparelho();
    const porta = abrir();
    const id = await criar(porta, "Diário", "Primeira versão");
    pasta.porFora.escrever("Diário.md", arquivo(id, "Escrito em outro app"));

    const pedido = operacao("salvarNota", id, 1, {
      content: documentoDoTexto("Escrito no app"),
    });
    const recibo = await porta.enviar(pedido);
    expect(recibo).toMatchObject({ result: "conflict", code: "guardada_a_parte", version: 2 });
    expect(recibo.message).toContain('"Diário (cópia de conflito)"');
    expect(await porta.enviar(pedido)).toEqual(recibo);
    expect(pasta.texto("Diário.md")).toBe(arquivo(id, "Escrito em outro app"));
    expect(pasta.caminhos()).toEqual(["Diário (cópia de conflito).md", "Diário.md"]);
    expect(pasta.texto("Diário (cópia de conflito).md")).toContain("Escrito no app");

    // O que a tela ainda tinha vai para a mesma cópia.
    const resto = await enviar(porta, "guardarVersaoDaNota", ids.novo(), null, {
      note_id: id,
      title: "Diário",
      content: documentoDoTexto("Escrito no app, e mais um pouco"),
    });
    expect(resto).toMatchObject({ result: "applied" });
    expect(pasta.caminhos()).toEqual(["Diário (cópia de conflito).md", "Diário.md"]);
    expect(pasta.texto("Diário (cópia de conflito).md")).toContain("e mais um pouco");
    expect(await titulos(porta)).toEqual(["Diário", "Diário (cópia de conflito)"]);

    const versoes = respostaVersoes.parse(await porta.consultar("versoesDaNota", { id }));
    expect(versoes.items).toEqual([]);
    expect(documento(versoes.nota?.content ?? null)).toEqual(texto("Escrito em outro app"));
  });

  it("segue o arquivo renomeado ou apagado por fora, sem trazer de volta", async () => {
    const { pasta, abrir, enviar, criar } = aparelho();
    const porta = abrir();
    const id = await criar(porta, "Receita", "Bolo de fubá");

    pasta.porFora.mover("Receita.md", "Doces/Receita de bolo.md");
    expect(await lista(porta)).toMatchObject([
      { id, version: 1, title: "Receita de bolo", notebook_name: "Doces" },
    ]);

    pasta.porFora.apagar("Doces/Receita de bolo.md");
    expect(await lista(porta)).toEqual([]);
    // A pasta continua no disco: o caderno também.
    expect((await cadernos(porta)).items).toMatchObject([{ name: "Doces", total: 0 }]);
    pasta.porFora.apagarPasta("Doces");
    expect((await cadernos(porta)).items).toEqual([]);
    expect(pasta.caminhos()).toEqual([]);

    // Quem ainda estava escrevendo não perde o texto.
    const recibo = await enviar(porta, "salvarNota", id, 1, {
      content: documentoDoTexto("Bolo de milho"),
    });
    expect(recibo).toMatchObject({ result: "conflict", code: "guardada_a_parte" });
    expect(await titulos(porta)).toEqual(["Receita de bolo (cópia de conflito)"]);
  });

  it("põe o que o nome não aceita no cabeçalho e numera o nome repetido", async () => {
    const { pasta, ids, abrir, enviar, criar } = aparelho();
    const porta = abrir();
    const barras = await criar(porta, "a/b: c", "x");
    await criar(porta, "Nota", "um");
    await criar(porta, "Nota", "dois");
    const semNome = await criar(porta, "", "sem título ainda");

    expect(pasta.caminhos()).toEqual(["Nota 2.md", "Nota.md", "Sem título.md", "a-b- c.md"]);
    expect(await titulos(porta)).toEqual(["", "Nota", "Nota 2", "a/b: c"]);
    expect(pasta.texto("a-b- c.md")).toContain('\ntitulo: "a/b: c"\n');
    expect((await ler(porta, barras)).title).toBe("a/b: c");

    await enviar(porta, "salvarNota", semNome, 1, { title: "Agora com nome" });
    expect(pasta.texto("Agora com nome.md")).toBe(arquivo(semNome, "sem título ainda"));

    expect(
      await enviar(porta, "criarNota", ids.novo(), null, {
        title: "",
        content: escreverDocumento([]),
        notebook_id: null,
      }),
    ).toMatchObject({ result: "rejected", code: "nota_vazia" });
  });

  it("exclui para .excluidas, restaura e só apaga quando a pessoa esvazia", async () => {
    const { pasta, ids, abrir, enviar, criar } = aparelho();
    const porta = abrir();
    const id = await criar(porta, "Velha", "um rascunho");

    expect(await enviar(porta, "excluirNota", id, 1)).toMatchObject({ version: 2 });
    expect(pasta.caminhos()).toEqual([".excluidas/Velha.md"]);
    expect(await lista(porta)).toEqual([]);
    expect(await excluidas(porta)).toMatchObject([
      { id, title: "Velha", deleted_at: AGORA, notebook_name: null },
    ]);

    expect(await enviar(porta, "restaurarNota", id, 2, { deleted: false })).toMatchObject({
      version: 3,
    });
    expect(pasta.caminhos()).toEqual(["Velha.md"]);

    await enviar(porta, "excluirNota", id, 3);
    const outra = await criar(porta, "Velha", "outra");
    await enviar(porta, "excluirNota", outra, 1);
    expect(pasta.caminhos()).toEqual([".excluidas/Velha 2.md", ".excluidas/Velha.md"]);

    const esvaziar = await enviar(porta, "esvaziarNotasExcluidas", ids.novo(), null);
    expect(esvaziar).toMatchObject({ result: "applied" });
    expect(pasta.caminhos()).toEqual([]);
    expect(await excluidas(porta)).toEqual([]);
  });

  it("guarda cada caderno numa subpasta: mover, renomear e excluir", async () => {
    const { pasta, abrir, enviar, criar, criarCaderno } = aparelho();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    const segunda = await criarCaderno(porta, "Casa");
    const id = await criar(porta, "Tintas", "branco", casa);
    expect(pasta.caminhos()).toEqual(["Casa/Tintas.md"]);

    await enviar(porta, "organizarNota", id, 1, { notebook_id: segunda });
    expect(pasta.caminhos()).toEqual(["Casa 2/Tintas.md"]);
    // O caderno que ficou vazio continua.
    expect((await cadernos(porta)).items.map((c) => c.total).sort()).toEqual([0, 1]);

    expect(await enviar(porta, "renomearCaderno", segunda, 1, { name: "Lar" })).toMatchObject({
      result: "applied",
      version: 2,
    });
    expect(pasta.caminhos()).toEqual(["Lar/Tintas.md"]);

    await enviar(porta, "excluirCaderno", segunda, 2, { deleted: true, notes_to: "quick" });
    expect(pasta.caminhos()).toEqual(["Tintas.md"]);
    await enviar(porta, "organizarNota", id, 2, { notebook_id: casa });
    await enviar(porta, "excluirCaderno", casa, 1, { deleted: true, notes_to: "trash" });
    expect(pasta.caminhos()).toEqual([".excluidas/Tintas.md"]);
    expect((await cadernos(porta)).items).toEqual([]);
  });

  it("mantém o caderno vazio quando o índice é refeito", async () => {
    const primeiro = aparelho();
    const { pasta, criarCaderno } = primeiro;
    const porta = primeiro.abrir();
    await criarCaderno(porta, "Vazio");
    pasta.porFora.criarPasta("De fora");
    expect(await pasta.porta.pastas()).toEqual(["De fora", "Vazio"]);

    // Banco novo, mesma pasta.
    const outro = aparelho(pasta).abrir();
    expect((await cadernos(outro)).items).toMatchObject([
      { name: "De fora", total: 0 },
      { name: "Vazio", total: 0 },
    ]);
    pasta.porFora.apagarPasta("De fora");
    expect((await cadernos(outro)).items).toMatchObject([{ name: "Vazio" }]);
  });

  it("leva os anexos e as excluídas ao renomear o caderno", async () => {
    const { pasta, abrir, enviar, criar, criarCaderno } = aparelho();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    const um = await criar(porta, "Um", "um", casa);
    const velha = await criar(porta, "Velha", "velha", casa);
    await enviar(porta, "excluirNota", velha, 1);
    pasta.porFora.escrever("Casa/planta.pdf", "desenho inventado");
    pasta.porFora.escrever("Casa/fotos/sala.jpg", "foto inventada");

    expect(await enviar(porta, "renomearCaderno", casa, 1, { name: "Lar" })).toMatchObject({
      result: "applied",
      version: 2,
    });
    expect(pasta.caminhos()).toEqual([
      ".excluidas/Lar/Velha.md",
      "Lar/Um.md",
      "Lar/fotos/sala.jpg",
      "Lar/planta.pdf",
    ]);
    expect((await cadernos(porta)).items).toMatchObject([
      { id: casa, name: "Lar", total: 1 },
      { name: "Lar / fotos", total: 0 },
    ]);
    expect(await lista(porta)).toMatchObject([{ id: um, notebook_id: casa }]);
    expect(await excluidas(porta)).toMatchObject([{ id: velha, notebook_name: "Lar" }]);

    // Só as maiúsculas: a pasta muda de fato, e o índice refeito diz o mesmo.
    expect(await enviar(porta, "renomearCaderno", casa, 2, { name: "LAR" })).toMatchObject({
      result: "applied",
    });
    expect(await pasta.porta.pastas()).toEqual(["LAR", "LAR/fotos"]);
    expect(await lista(porta)).toMatchObject([{ id: um, notebook_id: casa }]);
    expect((await cadernos(aparelho(pasta).abrir())).items).toMatchObject([
      { name: "LAR", total: 1 },
      { name: "LAR / fotos", total: 0 },
    ]);
  });

  it("renomeia a pasta de dentro no mesmo lugar e leva as de dentro junto com a de fora", async () => {
    const { pasta, abrir, enviar } = aparelho();
    pasta.porFora.escrever("Obra/Sótão/Telhas.md", "Contar as telhas\n");
    const porta = abrir();
    const [fora, dentro] = (await cadernos(porta)).items.sort((a, b) =>
      a.name.localeCompare(b.name, "pt-BR"),
    );
    // A pasta de fora não tem nota solta, mas existe no disco.
    expect([fora?.name, dentro?.name]).toEqual(["Obra", "Obra / Sótão"]);

    await enviar(porta, "renomearCaderno", dentro?.id as string, 1, { name: "Porão" });
    expect(pasta.caminhos()).toEqual(["Obra/Porão/Telhas.md"]);

    await enviar(porta, "renomearCaderno", fora?.id as string, 1, { name: "Reforma" });
    expect(pasta.caminhos()).toEqual(["Reforma/Porão/Telhas.md"]);
    expect((await cadernos(porta)).items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: dentro?.id, name: "Reforma / Porão", total: 1 }),
        expect.objectContaining({ id: fora?.id, name: "Reforma", total: 0 }),
      ]),
    );
  });

  it.each(["antes", "depois"] as const)(
    "termina de renomear o caderno que caiu %s de a pasta mudar",
    async (quando) => {
      const { pasta, abrir, operacao, criar, criarCaderno } = aparelho();
      const porta = abrir();
      const casa = await criarCaderno(porta, "Casa");
      await criar(porta, "Um", "um", casa);
      await criar(porta, "Dois", "dois", casa);

      pasta.cair("renomearPasta", quando);
      const pedido = operacao("renomearCaderno", casa, 1, { name: "Lar" });
      await expect(porta.enviar(pedido)).rejects.toMatchObject({ codigo: "sem_resposta" });

      const reaberta = abrir();
      expect((await cadernos(reaberta)).items).toMatchObject([{ id: casa, name: "Lar", total: 2 }]);
      expect(pasta.caminhos()).toEqual(["Lar/Dois.md", "Lar/Um.md"]);
      expect(await reaberta.enviar(pedido)).toMatchObject({ result: "applied" });
    },
  );

  it("termina de levar as excluídas que uma queda deixou no nome antigo", async () => {
    const { pasta, abrir, operacao, enviar, criar, criarCaderno } = aparelho();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    const velha = await criar(porta, "Velha", "velha", casa);
    await enviar(porta, "excluirNota", velha, 1);

    pasta.cair("mover", "antes");
    const pedido = operacao("renomearCaderno", casa, 1, { name: "Lar" });
    await expect(porta.enviar(pedido)).rejects.toMatchObject({ codigo: "sem_resposta" });
    expect(pasta.caminhos()).toEqual([".excluidas/Casa/Velha.md"]);

    const reaberta = abrir();
    expect((await cadernos(reaberta)).items).toMatchObject([{ id: casa, name: "Lar" }]);
    expect(pasta.caminhos()).toEqual([".excluidas/Lar/Velha.md"]);
    expect(await excluidas(reaberta)).toMatchObject([{ id: velha, notebook_name: "Lar" }]);
  });

  it.each(["antes", "depois"] as const)(
    "não duplica o caderno novo que caiu %s de a pasta existir",
    async (quando) => {
      const { pasta, ids, abrir, operacao } = aparelho();
      const porta = abrir();
      const id = ids.novo();
      const pedido = operacao("criarCaderno", id, null, { name: "Casa" });
      pasta.cair("criarPasta", quando);
      await expect(porta.enviar(pedido)).rejects.toMatchObject({ codigo: "sem_resposta" });

      const reaberta = abrir();
      expect(await reaberta.enviar(pedido)).toMatchObject({ result: "applied", version: 1 });
      expect((await cadernos(reaberta)).items).toMatchObject([{ id, name: "Casa" }]);
      expect(await pasta.porta.pastas()).toEqual(["Casa"]);
    },
  );

  it("mantém a pasta e avisa ao excluir um caderno com anexos", async () => {
    const { pasta, abrir, enviar, criar, criarCaderno } = aparelho();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    const id = await criar(porta, "Tintas", "branco", casa);
    pasta.porFora.escrever("Casa/planta.pdf", "desenho inventado");

    const recibo = await enviar(porta, "excluirCaderno", casa, 1, {
      deleted: true,
      notes_to: "trash",
    });
    expect(recibo).toMatchObject({ result: "conflict", code: "pasta_mantida", version: 2 });
    expect(recibo.message).toContain("ainda tem outros arquivos");
    expect(pasta.caminhos()).toEqual([".excluidas/Tintas.md", "Casa/planta.pdf"]);
    expect((await cadernos(porta)).items).toMatchObject([{ id: casa, name: "Casa", total: 0 }]);
    expect(await excluidas(porta)).toMatchObject([{ id }]);

    pasta.porFora.apagar("Casa/planta.pdf");
    expect(
      await enviar(porta, "excluirCaderno", casa, 2, { deleted: true, notes_to: "quick" }),
    ).toMatchObject({ result: "applied" });
    expect((await cadernos(porta)).items).toEqual([]);
    expect(await pasta.porta.pastas()).toEqual([]);
  });

  it("tira do arquivo a data de exclusão, também com o índice refeito", async () => {
    const { pasta, abrir, enviar, criar, criarCaderno } = aparelho();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    pasta.marcarHora("2026-02-01T10:00:00.000Z");
    const solta = await criar(porta, "Solta", "um");
    const doCaderno = await criar(porta, "Do caderno", "dois", casa);
    pasta.porFora.escrever(".excluidas/Antiga.md", "Já estava excluída\n");
    const conteudo = pasta.texto("Solta.md");

    pasta.marcarHora(AGORA);
    await enviar(porta, "excluirNota", solta, 1);
    await enviar(porta, "excluirCaderno", casa, 1, { deleted: true, notes_to: "trash" });
    expect(pasta.texto(".excluidas/Solta.md")).toBe(conteudo);

    const depois = aparelho(pasta, armazemDoMac(), "2026-05-20T08:00:00.000Z").abrir();
    const datas = new Map((await excluidas(depois)).map((n) => [n.id, n.deleted_at]));
    expect(datas.get(solta)).toBe(AGORA);
    expect(datas.get(doCaderno)).toBe(AGORA);
    expect((await excluidas(depois)).find((n) => n.title === "Antiga")?.deleted_at).toBe(
      "2026-02-01T10:00:00.000Z",
    );
  });

  it.each(["antes", "depois"] as const)(
    "conclui ao abrir o texto que caiu %s de chegar ao arquivo",
    async (quando) => {
      const { pasta, abrir, operacao, criar } = aparelho();
      const porta = abrir();
      const id = await criar(porta, "Plano", "versão um");

      pasta.cair("gravar", quando);
      const pedido = operacao("salvarNota", id, 1, { content: documentoDoTexto("versão dois") });
      await expect(porta.enviar(pedido)).rejects.toMatchObject({ codigo: "sem_resposta" });

      const reaberta = abrir();
      expect(await lista(reaberta)).toMatchObject([{ id, version: 2 }]);
      expect(pasta.caminhos()).toEqual(["Plano.md"]);
      expect(pasta.texto("Plano.md")).toBe(arquivo(id, "versão dois"));
      // A tela reenvia o mesmo pedido: nada é feito duas vezes.
      expect(await reaberta.enviar(pedido)).toMatchObject({ result: "applied", version: 2 });
      expect(pasta.caminhos()).toEqual(["Plano.md"]);
    },
  );

  it("não duplica a nota nova quando a confirmação se perde", async () => {
    const { pasta, ids, abrir, operacao } = aparelho();
    const porta = abrir();
    const id = ids.novo();
    const pedido = operacao("criarNota", id, null, {
      title: "Ideia",
      content: documentoDoTexto("uma só"),
      notebook_id: null,
    });
    pasta.cair("gravar", "depois");
    await expect(porta.enviar(pedido)).rejects.toMatchObject({ codigo: "sem_resposta" });

    const reaberta = abrir();
    expect(await reaberta.enviar(pedido)).toMatchObject({ result: "applied", version: 1 });
    expect(await lista(reaberta)).toMatchObject([{ id, title: "Ideia" }]);
    expect(pasta.caminhos()).toEqual(["Ideia.md"]);
  });

  it("termina de trocar o nome que uma queda deixou para trás", async () => {
    const { pasta, abrir, operacao, criar } = aparelho();
    const porta = abrir();
    const id = await criar(porta, "Antigo", "texto");

    pasta.cair("mover", "antes");
    await expect(
      porta.enviar(operacao("salvarNota", id, 1, { title: "Novo" })),
    ).rejects.toMatchObject({ codigo: "sem_resposta" });
    expect(pasta.caminhos()).toEqual(["Antigo.md"]);

    expect(await lista(abrir())).toMatchObject([{ id, title: "Novo" }]);
    expect(pasta.caminhos()).toEqual(["Novo.md"]);
  });

  it("não grava por cima do que mudou por fora enquanto o texto estava pendente", async () => {
    const { pasta, abrir, operacao, criar } = aparelho();
    const porta = abrir();
    const id = await criar(porta, "Carta", "começo");

    pasta.cair("gravar", "antes");
    await expect(
      porta.enviar(operacao("salvarNota", id, 1, { content: documentoDoTexto("daqui") })),
    ).rejects.toMatchObject({ codigo: "sem_resposta" });
    pasta.porFora.escrever("Carta.md", arquivo(id, "de fora"));

    expect(await titulos(abrir())).toEqual(["Carta", "Carta (cópia de conflito)"]);
    expect(pasta.texto("Carta.md")).toBe(arquivo(id, "de fora"));
    expect(pasta.texto("Carta (cópia de conflito).md")).toContain("\ndaqui\n");
  });

  it("refaz o índice a partir da pasta", async () => {
    const primeiro = aparelho();
    const { pasta, enviar, criar, criarCaderno } = primeiro;
    const porta = primeiro.abrir();
    const trabalho = await criarCaderno(porta, "Trabalho");
    await criar(porta, "Reunião", "pauta", trabalho);
    await criar(porta, "a/b", "barra");
    const guardada = await criar(porta, "Guardada", "no arquivo");
    await enviar(porta, "organizarNota", guardada, 1, { archived: true });
    const fora = await criar(porta, "Fora", "excluída");
    await enviar(porta, "excluirNota", fora, 1);

    const resumo = async (aberta: PortaDeDados) => ({
      notas: [...(await lista(aberta)), ...(await lista(aberta, { archived: "true" }))]
        .map(({ id, title, notebook_name, archived }) => ({ id, title, notebook_name, archived }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      excluidas: (await excluidas(aberta)).map(({ id, title }) => ({ id, title })),
      cadernos: (await cadernos(aberta)).items.map(({ name, total }) => ({ name, total })),
    });
    const antes = await resumo(porta);
    const arquivos = pasta.caminhos();
    const gravados = pasta.escritas.length;

    // Banco novo, mesma pasta.
    expect(await resumo(aparelho(pasta).abrir())).toEqual(antes);
    expect(pasta.caminhos()).toEqual(arquivos);
    expect(pasta.escritas).toHaveLength(gravados);
  });

  it("não toma a pasta que sumiu por uma pasta vazia", async () => {
    const { pasta, abrir, enviar, criar } = aparelho();
    const porta = abrir();
    const id = await criar(porta, "Fica", "aqui");

    for (const [estado, codigo] of [
      ["ausente", "pasta_ausente"],
      ["sem_pasta", "sem_pasta"],
    ] as const) {
      pasta.situar(estado);
      await expect(lista(porta)).rejects.toMatchObject({ codigo });
      await expect(lista(porta)).rejects.toBeInstanceOf(FalhaDeDados);
      await expect(
        enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("não vai") }),
      ).rejects.toMatchObject({ codigo });
      await expect(
        enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("não vai") }),
      ).rejects.toBeInstanceOf(FalhaDeDados);
    }

    pasta.situar("disponivel");
    expect(await lista(porta)).toMatchObject([{ id, version: 1, title: "Fica" }]);
    expect(pasta.texto("Fica.md")).toBe(arquivo(id, "aqui"));
  });
});

describe("Notas com parte da pasta sem acesso", () => {
  const porTitulo = async (porta: PortaDeDados) =>
    Object.fromEntries(
      (await lista(porta)).map(({ title, id, version }) => [title, { id, version }]),
    );

  it("guarda notas, cadernos e identificadores até o acesso voltar", async () => {
    const { pasta, ids, abrir, enviar } = noMac();
    pasta.porFora.escrever("Pai/Um.md", "Texto repetido\n");
    pasta.porFora.escrever("Pai/Filho/Dois.md", "Dois\n");
    pasta.porFora.escrever("Pai/Velha.md", "Velha\n");
    pasta.porFora.escrever("Pai2/Três.md", "Três\n");
    pasta.porFora.escrever("Solta.md", "Solta\n");
    pasta.porFora.escrever("Fora.md", "Fora\n");
    const porta = abrir();
    for (const titulo of ["Velha", "Fora"]) {
      const nota = (await porTitulo(porta))[titulo];
      await enviar(porta, "excluirNota", nota?.id as string, 1);
    }
    const antes = await porTitulo(porta);
    const guardadas = (await excluidas(porta)).map((nota) => nota.id);
    const emCadernos = await cadernos(porta);

    pasta.porFora.trancar("Pai");
    pasta.porFora.trancar(".excluidas/Pai");
    pasta.porFora.trancar("Solta.md");
    // Uma remoção de verdade ao lado, e uma nota nova igual a uma das que não se leem.
    pasta.porFora.apagar("Pai2/Três.md");
    pasta.porFora.escrever("Pai2/Cópia.md", "Texto repetido\n");

    const { Três: _, ...restantes } = antes;
    const durante = await porTitulo(porta);
    expect(durante).toMatchObject(restantes);
    expect(Object.keys(durante).sort()).toEqual(["Cópia", "Dois", "Solta", "Um"]);
    expect(durante.Cópia?.id).not.toBe(antes.Um?.id);
    expect(await nomesDosCadernos(porta)).toEqual(["Pai", "Pai / Filho", "Pai2"]);
    expect((await cadernos(porta)).items.map((c) => c.id).sort()).toEqual(
      emCadernos.items.map((c) => c.id).sort(),
    );
    expect((await excluidas(porta)).map((nota) => nota.id).sort()).toEqual([...guardadas].sort());

    // Abre só para leitura, sem texto e com o caminho.
    const fechada = await ler(porta, antes.Um?.id as string);
    expect(fechada).toMatchObject({ somente_leitura: "markdown", caminho: "Pai/Um.md" });
    expect(fechada.content).toBeNull();

    // Esvaziar leva só o que se alcança.
    await enviar(porta, "esvaziarNotasExcluidas", ids.novo(), null);
    expect((await excluidas(porta)).map((nota) => nota.title)).toEqual(["Velha"]);
    expect(pasta.caminhos()).toContain(".excluidas/Pai/Velha.md");

    pasta.porFora.destrancar("Pai");
    pasta.porFora.destrancar(".excluidas/Pai");
    pasta.porFora.destrancar("Solta.md");
    pasta.porFora.escrever("Pai/Um.md", "Mudou por fora\n");
    pasta.porFora.apagar("Pai/Filho/Dois.md");

    const depois = await porTitulo(porta);
    expect(depois.Um).toEqual({ id: antes.Um?.id, version: 2 });
    expect(depois.Solta).toEqual(antes.Solta);
    expect(depois.Dois).toBeUndefined();
    const aberta = await ler(porta, antes.Um?.id as string);
    expect(documento(aberta.content)).toEqual(texto("Mudou por fora"));
    expect(aberta.somente_leitura).toBeUndefined();
  });

  it("não trava as outras notas com um texto pendente onde o acesso caiu", async () => {
    const { pasta, abrir, enviar, criar, criarCaderno } = noMac();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    const id = await criar(porta, "Tintas", "branco", casa);
    await criar(porta, "Recado", "pilhas");

    pasta.cair("gravar", "antes");
    await expect(
      enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("azul") }),
    ).rejects.toMatchObject({ codigo: "sem_resposta" });
    pasta.porFora.trancar("Casa");

    expect(await titulos(porta)).toEqual(["Recado", "Tintas"]);
    expect(await titulos(porta)).toEqual(["Recado", "Tintas"]);

    pasta.porFora.destrancar("Casa");
    expect(documento((await ler(porta, id)).content)).toEqual(texto("azul"));
    expect(pasta.texto("Casa/Tintas.md")).toBe(arquivo(id, "azul"));
  });

  it("cria caderno ao lado de uma pasta sem acesso, sem tomar o nome dela", async () => {
    const { pasta, abrir, criarCaderno } = noMac();
    pasta.porFora.criarPasta("Casa");
    pasta.porFora.trancar("Casa");
    const porta = abrir();

    await criarCaderno(porta, "Casa");

    expect((await pasta.doMac.inventario?.())?.pastas).toEqual(["Casa 2"]);
  });

  it("renomeia o caderno sem mexer nas excluídas que não alcança", async () => {
    const { pasta, abrir, enviar, criar, criarCaderno } = noMac();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    const id = await criar(porta, "Velha", "antiga", casa);
    await enviar(porta, "excluirNota", id, 1);
    pasta.porFora.trancar(".excluidas/Casa");

    const renomeado = await enviar(porta, "renomearCaderno", casa, 1, { name: "Lar" });

    expect(renomeado).toMatchObject({ result: "applied" });
    expect(await nomesDosCadernos(porta)).toEqual(["Lar"]);
    expect((await excluidas(porta)).map((nota) => nota.id)).toEqual([id]);
    expect(pasta.caminhos()).toEqual([".excluidas/Casa/Velha.md"]);
  });
});

describe("Notas com arquivo ou pasta que não aceita gravação", () => {
  const recusa = { codigo: "somente_leitura" };

  it("guarda o texto da nota bloqueada, segue com as outras e grava quando liberada", async () => {
    const { pasta, abrir, operacao, enviar, criar } = noMac();
    const porta = abrir();
    const travada = await criar(porta, "Travada", "original");
    const outra = await criar(porta, "Outra", "pilhas");
    pasta.porFora.proteger("Travada.md");

    const salvar = operacao("salvarNota", travada, 1, { content: documentoDoTexto("digitado") });
    await expect(porta.enviar(salvar)).rejects.toMatchObject(recusa);
    expect(await titulos(porta)).toEqual(["Outra", "Travada"]);
    expect(documento((await ler(porta, outra)).content)).toEqual(texto("pilhas"));
    await expect(porta.enviar(salvar)).rejects.toMatchObject(recusa);
    expect(pasta.texto("Travada.md")).toBe(arquivo(travada, "original"));

    pasta.porFora.liberar("Travada.md");
    expect(await titulos(porta)).toEqual(["Outra", "Travada"]);
    expect(pasta.texto("Travada.md")).toBe(arquivo(travada, "digitado"));

    // A tela reenvia o mesmo pedido e segue escrevendo: sem cópia de conflito.
    expect(await porta.enviar(salvar)).toMatchObject({ result: "applied", version: 1 });
    const depois = await enviar(porta, "salvarNota", travada, 1, {
      content: documentoDoTexto("e mais"),
    });
    expect(depois).toMatchObject({ result: "applied", version: 2 });
    expect(pasta.caminhos()).toEqual(["Outra.md", "Travada.md"]);
  });

  it("reaberto o app, mostra o texto que espera e não o troca pelo do arquivo", async () => {
    const { pasta, abrir, enviar, criar } = noMac();
    const antes = abrir();
    const id = await criar(antes, "Travada", "original");
    pasta.porFora.proteger("Travada.md");
    await expect(
      enviar(antes, "salvarNota", id, 1, { content: documentoDoTexto("digitado") }),
    ).rejects.toMatchObject(recusa);

    const porta = abrir();
    expect(documento((await ler(porta, id)).content)).toEqual(texto("digitado"));
    await expect(enviar(porta, "salvarNota", id, 1, { title: "Solta" })).rejects.toMatchObject(
      recusa,
    );
    const lida = await ler(porta, id);
    expect(lida.title).toBe("Solta");
    expect(documento(lida.content)).toEqual(texto("digitado"));
    await expect(enviar(porta, "organizarNota", id, 1, { archived: true })).rejects.toMatchObject(
      recusa,
    );
    // Voltar ao que o arquivo diz também espera a vez, em vez de parecer salvo.
    await expect(
      enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("original") }),
    ).rejects.toMatchObject(recusa);
    expect(documento((await ler(porta, id)).content)).toEqual(texto("original"));
    await expect(
      enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("final") }),
    ).rejects.toMatchObject(recusa);

    pasta.porFora.liberar("Travada.md");
    expect(await lista(porta, { archived: "true" })).toMatchObject([{ id, title: "Solta" }]);
    expect(pasta.caminhos()).toEqual(["Solta.md"]);
    expect(pasta.texto("Solta.md")).toContain("\narquivada: true\n");
    expect(documento((await ler(porta, id)).content)).toEqual(texto("final"));
  });

  it("espera a pasta sem permissão de gravação, com nota velha e nova", async () => {
    const { pasta, ids, abrir, operacao, enviar, criar, criarCaderno } = noMac();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    const id = await criar(porta, "Tintas", "branco", casa);
    pasta.porFora.proteger("Casa");

    await expect(
      enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("azul") }),
    ).rejects.toMatchObject(recusa);
    const nova = operacao("criarNota", ids.novo(), null, {
      title: "Pincéis",
      content: documentoDoTexto("dois"),
      notebook_id: casa,
    });
    await expect(porta.enviar(nova)).rejects.toMatchObject(recusa);
    await criar(porta, "Recado", "pilhas");
    expect(await titulos(porta)).toEqual(["Recado", "Tintas"]);

    pasta.porFora.liberar("Casa");
    expect(await titulos(porta)).toEqual(["Pincéis", "Recado", "Tintas"]);
    expect(pasta.texto("Casa/Tintas.md")).toBe(arquivo(id, "azul"));
    expect(await porta.enviar(nova)).toMatchObject({ result: "applied", version: 1 });
  });

  it("continua parando tudo quando a falha é da pasta inteira", async () => {
    const { pasta, abrir, enviar, criar } = noMac();
    const porta = abrir();
    const id = await criar(porta, "Travada", "original");
    pasta.porFora.proteger("Travada.md");
    await expect(
      enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("digitado") }),
    ).rejects.toMatchObject(recusa);
    pasta.porFora.liberar("Travada.md");

    pasta.cair("gravar", "antes");
    await expect(titulos(porta)).rejects.toMatchObject({ codigo: "sem_resposta" });

    expect(await titulos(porta)).toEqual(["Travada"]);
    expect(pasta.texto("Travada.md")).toBe(arquivo(id, "digitado"));
  });

  it("tira da fila o caderno que a pasta não deixa criar ou renomear", async () => {
    const { pasta, ids, abrir, enviar, criarCaderno } = noMac();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    pasta.porFora.proteger("Casa");
    pasta.porFora.proteger("Oficina");

    await expect(enviar(porta, "renomearCaderno", casa, 1, { name: "Lar" })).rejects.toMatchObject(
      recusa,
    );
    expect(await nomesDosCadernos(porta)).toEqual(["Casa"]);
    await expect(
      enviar(porta, "criarCaderno", ids.novo(), null, { name: "Oficina" }),
    ).rejects.toMatchObject(recusa);
    expect(await nomesDosCadernos(porta)).toEqual(["Casa"]);

    // Nada ficou para depois: liberar não refaz o que foi recusado.
    pasta.porFora.liberar("Casa");
    pasta.porFora.liberar("Oficina");
    expect(await nomesDosCadernos(porta)).toEqual(["Casa"]);
  });

  it("renomeia o caderno e esvazia sem parar na excluída bloqueada", async () => {
    const { pasta, ids, abrir, enviar, criar, criarCaderno } = noMac();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    const presa = await criar(porta, "Presa", "um", casa);
    const solta = await criar(porta, "Solta", "dois", casa);
    await enviar(porta, "excluirNota", presa, 1);
    await enviar(porta, "excluirNota", solta, 1);
    pasta.porFora.proteger(".excluidas/Casa/Presa.md");

    expect(await enviar(porta, "renomearCaderno", casa, 1, { name: "Lar" })).toMatchObject({
      result: "applied",
    });
    expect(await nomesDosCadernos(porta)).toEqual(["Lar"]);
    expect(pasta.caminhos()).toEqual([".excluidas/Casa/Presa.md", ".excluidas/Lar/Solta.md"]);

    expect(await enviar(porta, "esvaziarNotasExcluidas", ids.novo(), null)).toMatchObject({
      result: "applied",
    });
    expect((await excluidas(porta)).map((nota) => nota.id)).toEqual([presa]);
    expect(pasta.caminhos()).toEqual([".excluidas/Casa/Presa.md"]);
  });
});

describe("Notas: excluir, restaurar e esvaziar", () => {
  it("não regrava a nota que só abre para leitura: a data da exclusão fica no índice", async () => {
    const { pasta, abrir, enviar } = aparelho();
    const tabela = "| peça | medida |\n| --- | --- |\n| porta | 80 |\n";
    const marca = "<div>a</div>\n";
    pasta.porFora.escrever("Tabela.md", tabela);
    pasta.porFora.escrever("Casa/Marca.md", marca);
    const porta = abrir();
    const porTitulo = new Map((await lista(porta)).map((n) => [n.title, n.id]));
    const [casa] = (await cadernos(porta)).items;

    await enviar(porta, "excluirNota", porTitulo.get("Tabela") as string, 1);
    await enviar(porta, "excluirCaderno", casa?.id as string, 1, {
      deleted: true,
      notes_to: "trash",
    });

    expect(pasta.escritas).toEqual([]);
    expect(pasta.texto(".excluidas/Tabela.md")).toBe(tabela);
    expect(pasta.texto(".excluidas/Marca.md")).toBe(marca);
    const datas = (await excluidas(abrir())).map((nota) => nota.deleted_at);
    expect(datas).toEqual([AGORA, AGORA]);
  });

  it("num caderno de dois níveis", async () => {
    const { pasta, ids, abrir, enviar } = noMac();
    pasta.porFora.escrever("Pai/Filho/Um.md", "um\n");
    pasta.porFora.escrever("Pai/Filho/Dois.md", "dois\n");
    const porta = abrir();
    const um = (await lista(porta)).find((nota) => nota.title === "Um")?.id as string;

    await enviar(porta, "excluirNota", um, 1);
    expect((await excluidas(porta))[0]?.notebook_name).toBe("Pai / Filho");
    expect(pasta.caminhos()).toEqual([".excluidas/Pai/Filho/Um.md", "Pai/Filho/Dois.md"]);

    expect(await enviar(porta, "restaurarNota", um, 2, { deleted: false })).toMatchObject({
      result: "applied",
      version: 3,
    });
    expect(pasta.caminhos()).toEqual(["Pai/Filho/Dois.md", "Pai/Filho/Um.md"]);

    const filho = (await cadernos(porta)).items.find((c) => c.name === "Pai / Filho");
    await enviar(porta, "excluirCaderno", filho?.id as string, 1, {
      deleted: true,
      notes_to: "trash",
    });
    expect(await nomesDosCadernos(porta)).toEqual(["Pai"]);
    // As notas do caderno excluído vão para a raiz das excluídas, e voltam para Notas rápidas.
    expect(pasta.caminhos()).toEqual([".excluidas/Dois.md", ".excluidas/Um.md"]);
    await enviar(porta, "restaurarNota", um, 4, { deleted: false });
    expect(pasta.caminhos()).toEqual([".excluidas/Dois.md", "Um.md"]);

    await enviar(porta, "esvaziarNotasExcluidas", ids.novo(), null);
    expect(await excluidas(porta)).toEqual([]);
    expect(pasta.caminhos()).toEqual(["Um.md"]);
  });
});

describe("Notas pela ponte do Mac", () => {
  it("lê em blocos, grava, vê a edição de fora, exclui e esvazia", async () => {
    const janela = new EventTarget();
    vi.stubGlobal("addEventListener", janela.addEventListener.bind(janela));
    vi.stubGlobal("removeEventListener", janela.removeEventListener.bind(janela));
    const pasta = pastaEmMemoria();
    // Passa de um bloco e parte uma letra de dois bytes ao meio.
    const longo = `a${"ç".repeat(200_000)}\n`;
    pasta.porFora.escrever("Longa.md", longo);
    const ponte = ponteEmMemoria(pasta, janela);
    const { abrir, enviar, criar, criarCaderno, ids } = aparelho({
      ...pasta,
      porta: notasDoMac(ponte.canal),
    });
    const porta = abrir();
    expect(ponte.acoes).toEqual([]);

    expect(await lista(porta)).toMatchObject([
      { title: "Longa", first_line: expect.stringMatching(/^aç+$/) },
    ]);
    expect(ponte.acoes.filter((acao) => acao === "ler")).toHaveLength(2);

    const id = await criar(porta, "Recado", "Comprar pilhas");
    expect(pasta.texto("Recado.md")).toBe(arquivo(id, "Comprar pilhas"));

    pasta.porFora.escrever("Recado.md", arquivo(id, "Comprar lâmpadas"));
    const lida = await ler(porta, id);
    expect(documento(lida.content)).toEqual(texto("Comprar lâmpadas"));

    await enviar(porta, "excluirNota", id, lida.version);
    expect(pasta.caminhos()).toEqual([".excluidas/Recado.md", "Longa.md"]);
    expect(await enviar(porta, "esvaziarNotasExcluidas", ids.novo(), null)).toMatchObject({
      result: "applied",
    });
    expect(pasta.caminhos()).toEqual(["Longa.md"]);

    const casa = await criarCaderno(porta, "Casa");
    await criar(porta, "Tintas", "branco", casa);
    await enviar(porta, "renomearCaderno", casa, 1, { name: "Lar" });
    expect(pasta.caminhos()).toEqual(["Lar/Tintas.md", "Longa.md"]);
    await enviar(porta, "excluirCaderno", casa, 2, { deleted: true, notes_to: "quick" });
    expect(pasta.caminhos()).toEqual(["Longa.md", "Tintas.md"]);
    expect(await pasta.porta.pastas()).toEqual([]);
    expect(ponte.acoes).toEqual(
      expect.arrayContaining(["pastas", "criarPasta", "renomearPasta", "removerPasta"]),
    );

    pasta.situar("ausente");
    await expect(lista(porta)).rejects.toMatchObject({ codigo: "pasta_ausente" });
    expect(ponte.acoes.filter((acao) => acao === "observar")).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});

describe("Retomada sem perder uma versão da nota", () => {
  it("separa o que esperava da nova edição feita sobre o texto de fora", async () => {
    const { pasta, abrir, enviar, criar, criarCaderno } = noMac();
    const porta = abrir();
    const casa = await criarCaderno(porta, "Casa");
    const id = await criar(porta, "Plano", "início", casa);
    pasta.porFora.proteger("Casa");
    const salvar = (versao: number, corpo: string) =>
      enviar(porta, "salvarNota", id, versao, { content: documentoDoTexto(corpo) });
    const recusa = { codigo: "somente_leitura" };
    await expect(salvar(1, "primeiro texto")).rejects.toMatchObject(recusa);
    pasta.porFora.escrever("Casa/Plano.md", arquivo(id, "mudança externa"));
    const vista = await ler(porta, id);
    expect(documento(vista.content)).toEqual(texto("mudança externa"));
    await expect(salvar(vista.version, "segundo texto")).rejects.toMatchObject(recusa);
    expect(pasta.texto("Casa/Plano.md")).toBe(arquivo(id, "mudança externa"));
    expect(documento((await ler(abrir(), id)).content)).toEqual(texto("segundo texto"));

    pasta.porFora.liberar("Casa");
    expect(await titulos(abrir())).toEqual(["Plano", "Plano (cópia de conflito)"]);
    expect(pasta.texto("Casa/Plano.md")).toBe(arquivo(id, "segundo texto"));
    expect(pasta.texto("Casa/Plano (cópia de conflito).md")).toContain("\nprimeiro texto\n");
  });

  it("mantém na fila o texto surpreendido por uma edição no instante da troca", async () => {
    const { pasta, abrir, operacao, criar, disco } = noMac();
    const porta = abrir();
    const id = await criar(porta, "Carta", "original");
    const gravar = pasta.porta.gravar;
    vi.spyOn(pasta.porta, "gravar").mockImplementationOnce(async (...args) => {
      pasta.porFora.escrever("Carta.md", arquivo(id, "externo"));
      return gravar(...args);
    });
    const pedido = operacao("salvarNota", id, 1, { content: documentoDoTexto("local") });
    await expect(porta.enviar(pedido)).rejects.toMatchObject({ codigo: "arquivo_mudou" });
    expect(pasta.caminhos()).toEqual(["Carta.md"]);
    const esperando = () =>
      disco.conteudo().some(([chave]) => chave.startsWith("copia.nota_pendente~"));
    expect(esperando()).toBe(true);
    pasta.cair("gravar", "antes");
    await expect(lista(abrir())).rejects.toMatchObject({ codigo: "sem_resposta" });
    expect(esperando()).toBe(true);
    const reaberta = abrir();
    expect(await titulos(reaberta)).toEqual(["Carta", "Carta (cópia de conflito)"]);
    expect(esperando()).toBe(false);
    expect(await reaberta.enviar(pedido)).toMatchObject({ code: "guardada_a_parte" });
    expect(pasta.caminhos()).toHaveLength(2);
    expect(pasta.texto("Carta.md")).toBe(arquivo(id, "externo"));
    expect(pasta.texto("Carta (cópia de conflito).md")).toContain("\nlocal\n");
  });

  it("mantém intacto o texto anterior se a nova edição cai entre dois blocos", async () => {
    const { pasta, abrir, enviar, criar, disco } = noMac();
    const porta = abrir();
    const id = await criar(porta, "Longa", "original");
    pasta.porFora.proteger("Longa.md");
    const salvar = (corpo: string) =>
      enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto(corpo) });
    const inicial = "a".repeat(210_000);
    await expect(salvar(inicial)).rejects.toMatchObject({ codigo: "somente_leitura" });
    const gravar = disco.porta.gravar;
    let blocos = 0;
    vi.spyOn(disco.porta, "gravar").mockImplementation((revisao, mudancas) => {
      const parte = "copia.nota_pendente_parte~";
      if (mudancas.some((m) => m.tipo === "gravar" && m.id.startsWith(parte))) {
        if (++blocos === 2) disco.falharNaProximaGravacao("antes");
      }
      return gravar(revisao, mudancas);
    });
    await expect(salvar("b".repeat(210_000))).rejects.toThrow();
    expect(blocos).toBe(2);
    pasta.porFora.liberar("Longa.md");
    await lista(abrir());
    expect(pasta.texto("Longa.md") === arquivo(id, inicial)).toBe(true);
  });

  it("aceita o reenvio da versão antiga se a confirmação da cópia se perder", async () => {
    const { pasta, abrir, criar, operacao } = noMac();
    const porta = abrir();
    const id = await criar(porta, "Rota", "início");
    pasta.porFora.escrever("Rota.md", arquivo(id, "de fora"));
    const pedido = operacao("salvarNota", id, 1, { content: documentoDoTexto("do app") });
    pasta.cair("gravar", "depois");
    await expect(porta.enviar(pedido)).rejects.toMatchObject({ codigo: "sem_resposta" });
    await expect(abrir().enviar(pedido)).resolves.toMatchObject({ code: "guardada_a_parte" });
    expect(pasta.caminhos()).toEqual(["Rota (cópia de conflito).md", "Rota.md"]);
  });

  it("confere a cópia pelo caminho quando o id em várias linhas é de outro editor", async () => {
    const { pasta, abrir, enviar } = noMac();
    const porta = abrir();
    const topo = "---\nid:\n  - campo externo\n---\n\n";
    pasta.porFora.escrever("Lua.md", `${topo}início\n`);
    const id = (await lista(porta))[0]?.id as string;
    pasta.cair("gravar", "antes");
    await expect(
      enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("do app") }),
    ).rejects.toMatchObject({ codigo: "sem_resposta" });
    pasta.porFora.escrever("Lua.md", `${topo}de fora\n`);
    pasta.cair("gravar", "depois");
    await expect(lista(abrir())).rejects.toMatchObject({ codigo: "sem_resposta" });
    expect(await titulos(abrir())).toEqual(["Lua", "Lua (cópia de conflito)"]);
    const copia = pasta.texto("Lua (cópia de conflito).md");
    expect(copia).toContain("id:\n  - campo externo\n");
    expect(copia).toContain("\ndo app\n");
  });

  it("reconhece a cópia já escrita quando a confirmação se perdeu", async () => {
    const { pasta, abrir, enviar, criar } = noMac();
    const porta = abrir();
    const id = await criar(porta, "Mar", "original");
    pasta.cair("gravar", "antes");
    await expect(
      enviar(porta, "salvarNota", id, 1, { content: documentoDoTexto("meu texto") }),
    ).rejects.toMatchObject({ codigo: "sem_resposta" });
    pasta.porFora.escrever("Mar.md", arquivo(id, "outro texto"));
    pasta.cair("gravar", "depois");
    await expect(lista(abrir())).rejects.toMatchObject({ codigo: "sem_resposta" });
    expect(pasta.caminhos()).toHaveLength(2);
    expect(await titulos(abrir())).toEqual(["Mar", "Mar (cópia de conflito)"]);
    expect(pasta.texto("Mar (cópia de conflito).md")).toContain("\nmeu texto\n");
  });
});
