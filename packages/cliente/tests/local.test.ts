/** O executor do aparelho, com uma área inventada: ele não conhece área nenhuma. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { fuso, instante } from "@app/base/tempo";
import type {
  AreaLocal,
  CamposDaArea,
  ComandoLocal,
  EntidadeLocal,
  Validador,
} from "@app/sync/area";
import type { Recibo } from "@app/sync/protocolo";
import { describe, expect, it } from "vitest";
import { armazemDoMac } from "../../sync/tests/armazem-do-mac.ts";
import { type Comando, criarOperacao, FalhaDeDados, type Operacao } from "../dados.ts";
import { abrirDadosLocais } from "../local.ts";

const texto: Validador<CamposDaArea> = {
  safeParse(valor) {
    const lido = (valor as CamposDaArea).texto;
    return typeof lido === "string" && lido
      ? { success: true, data: { texto: lido } }
      : { success: false };
  },
};

const nota: EntidadeLocal = {
  tipo: "nota",
  ler(leitura, id) {
    const registro = leitura.registro("nota", id);
    if (!registro || registro.fields.apagada) return null;
    return {
      versao: registro.version,
      campos: { texto: registro.fields.texto },
      alteradoEm: instante(String(registro.fields.em)),
      canal: "mac",
    };
  },
  inserir(escrita, id, { versao, campos, agora }) {
    escrita.gravar({
      type: "nota",
      entity_id: id,
      version: versao,
      fields: { texto: String(campos.texto), em: agora },
    });
  },
  atualizar(escrita, id, alteracao) {
    this.inserir(escrita, id, alteracao);
  },
  remover(escrita, id, { versao, agora }) {
    escrita.gravar({
      type: "nota",
      entity_id: id,
      version: versao,
      fields: { apagada: true, em: agora },
    });
  },
};

const notas: AreaLocal = {
  consultas: {
    listaDeNotas: {
      entrada: { safeParse: () => ({ success: true, data: null }) },
      carregar: (leitura) => leitura.registros("nota").filter(({ fields }) => !fields.apagada),
      montar: (linhas) => ({
        notas: (linhas as { fields: { texto: string } }[]).map(({ fields }) => fields.texto).sort(),
      }),
    },
  },
  comandos: {
    criarNota: { operacao: "criar", entidade: nota, campos: texto },
    editarNota: { operacao: "editar", entidade: nota, campos: texto },
    excluirNota: { operacao: "excluir", entidade: nota },
  },
};

function aparelho() {
  const relogio = relogioControlado(instante("2026-03-16T14:00:00Z"));
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const disco = armazemDoMac();
  const abrir = (areas: readonly AreaLocal[] = [notas]) =>
    abrirDadosLocais({
      conta: "neste-mac",
      armazem: disco.porta,
      areas,
      relogio,
      fuso: () => fuso("America/Sao_Paulo"),
    });
  const operacao = (comando: Partial<Comando> & { command: string }): Operacao =>
    criarOperacao(
      { entity_id: ids.novo(), observed_version: null, changes: {}, ...comando },
      { ids, relogio },
    );
  const criar = (valor = "primeira") =>
    operacao({ command: "criarNota", changes: { texto: { next: valor } } });
  const editar = (de: Operacao, versao: number, visto: string, novo: string) =>
    operacao({
      command: "editarNota",
      entity_id: de.entity_id,
      observed_version: versao,
      changes: { texto: { seen: visto, next: novo } },
    });
  return { relogio, ids, disco, abrir, operacao, criar, editar };
}

const lidas = async (porta: ReturnType<typeof abrirDadosLocais>) =>
  ((await porta.consultar("listaDeNotas")) as { notas: string[] }).notas;

const codigo = (esperado: string) => expect.objectContaining({ codigo: esperado });

describe("executor do aparelho", () => {
  it("grava num comando só, com o recibo junto, e reabre com tudo", async () => {
    const { disco, abrir, criar, editar } = aparelho();
    const porta = abrir();
    const criacao = criar();
    expect(await porta.enviar(criacao)).toMatchObject({
      result: "applied",
      version: 1,
      change_number: 1,
    });
    expect(await porta.enviar(editar(criacao, 1, "primeira", "segunda"))).toMatchObject({
      result: "applied",
      version: 2,
      change_number: 2,
    });

    expect(disco.gravacoes).toHaveLength(2);
    for (const gravacao of disco.gravacoes) {
      const ids = gravacao.map((mudanca) => ("id" in mudanca ? mudanca.id : mudanca.tipo));
      expect(ids.some((id) => id.startsWith("copia.nota~"))).toBe(true);
      expect(ids.some((id) => id.startsWith("copia.recibo~"))).toBe(true);
      expect(ids).toContain("marcos");
    }
    expect(await lidas(abrir())).toEqual(["segunda"]);
  });

  it.each(["antes", "no_meio"] as const)(
    "falha %s da gravação deixa o estado anterior inteiro",
    async (falha) => {
      const { disco, abrir, criar, editar } = aparelho();
      const porta = abrir();
      const criacao = criar();
      await porta.enviar(criacao);
      const antes = disco.conteudo();
      const edicao = editar(criacao, 1, "primeira", "segunda");

      disco.falharNaProximaGravacao(falha);
      await expect(porta.enviar(edicao)).rejects.toThrow(FalhaDeDados);
      expect(disco.conteudo()).toEqual(antes);
      expect(await lidas(porta)).toEqual(["primeira"]);
      expect(await lidas(abrir())).toEqual(["primeira"]);

      expect(await porta.enviar(edicao)).toMatchObject({ result: "applied", version: 2 });
      expect(await lidas(porta)).toEqual(["segunda"]);
    },
  );

  it("a falha chega com o código e a frase", async () => {
    const { disco, abrir, criar } = aparelho();
    const porta = abrir();
    disco.falharNaProximaGravacao("antes");
    await expect(porta.enviar(criar())).rejects.toMatchObject({
      codigo: "falha_no_disco",
      message: "Não foi possível salvar neste Mac. Tente de novo.",
    });

    disco.falharAoLer(true);
    await expect(abrir().consultar("listaDeNotas")).rejects.toMatchObject({
      codigo: "falha_no_disco",
      message: "Não foi possível abrir os dados neste Mac.",
    });
    await expect(abrir().enviar(criar())).rejects.toEqual(codigo("falha_no_disco"));
  });

  it("sem resposta do disco, relê e responde o que ficou gravado", async () => {
    const { disco, abrir, criar } = aparelho();
    const porta = abrir();
    const criacao = criar();
    disco.falharNaProximaGravacao("sem_resposta");
    expect(await porta.enviar(criacao)).toMatchObject({ result: "applied", version: 1 });
    expect(await lidas(porta)).toEqual(["primeira"]);

    // A transação seguinte já parte da revisão que o disco tem.
    expect(await porta.enviar(criar("outra"))).toMatchObject({ result: "applied" });
    expect(await lidas(abrir())).toEqual(["outra", "primeira"]);
  });

  it("a operação repetida não grava duas vezes, nem depois de reabrir", async () => {
    const { disco, abrir, criar } = aparelho();
    const porta = abrir();
    const criacao = criar();
    const recibo = await porta.enviar(criacao);
    expect(await porta.enviar(criacao)).toEqual(recibo);
    expect(await abrir().enviar(criacao)).toEqual(recibo);
    expect(disco.gravacoes).toHaveLength(1);

    const outra = { ...criacao, changes: { texto: { next: "outro texto" } } };
    await expect(porta.enviar(outra)).rejects.toEqual(codigo("conflito_de_recibo"));
    expect(await lidas(porta)).toEqual(["primeira"]);
  });

  it("recusa a versão antiga sem mudar o texto, e diz o que vale", async () => {
    const { abrir, operacao, criar, editar } = aparelho();
    const porta = abrir();
    const criacao = criar();
    await porta.enviar(criacao);
    await porta.enviar(editar(criacao, 1, "primeira", "de outra janela"));

    const antiga = (await porta.enviar(editar(criacao, 1, "primeira", "a minha"))) as Recibo;
    expect(antiga).toMatchObject({ result: "conflict", version: 2, change_number: null });
    expect(antiga.conflicts).toEqual([{ field: "texto", current: "de outra janela" }]);
    const exclusao = operacao({
      command: "excluirNota",
      entity_id: criacao.entity_id,
      observed_version: 1,
    });
    expect(await porta.enviar(exclusao)).toMatchObject({ result: "conflict" });
    expect(await lidas(porta)).toEqual(["de outra janela"]);
  });

  it("não reaproveita o identificador de um excluído", async () => {
    const { abrir, operacao, criar } = aparelho();
    const porta = abrir();
    const criacao = criar();
    await porta.enviar(criacao);
    await porta.enviar(
      operacao({ command: "excluirNota", entity_id: criacao.entity_id, observed_version: 1 }),
    );
    const denovo = operacao({
      command: "criarNota",
      entity_id: criacao.entity_id,
      changes: { texto: { next: "de novo" } },
    });
    expect(await porta.enviar(denovo)).toMatchObject({ result: "rejected", code: "invalido" });
    expect(await lidas(porta)).toEqual([]);
  });

  it("envios ao mesmo tempo entram um de cada vez", async () => {
    const { abrir, criar } = aparelho();
    const porta = abrir();
    const recibos = await Promise.all(["a", "b", "c"].map((valor) => porta.enviar(criar(valor))));
    expect(recibos.map(({ change_number }) => change_number)).toEqual([1, 2, 3]);
    expect(await lidas(abrir())).toEqual(["a", "b", "c"]);
  });

  it("recusa o que não é um pedido, o comando e a consulta que ninguém declarou", async () => {
    const { disco, abrir, criar, operacao } = aparelho();
    const porta = abrir();
    await expect(porta.enviar({ ...criar(), entity_id: "1" })).rejects.toEqual(codigo("invalido"));
    await expect(porta.enviar(operacao({ command: "criarTarefa" }))).rejects.toEqual(
      codigo("invalido"),
    );
    await expect(porta.consultar("listaDeTarefas")).rejects.toEqual(codigo("nao_encontrado"));
    expect(disco.gravacoes).toHaveLength(0);
  });

  it("não monta com dois nomes iguais", () => {
    const { abrir } = aparelho();
    expect(() => abrir([notas, notas])).toThrow('Duas áreas declaram "listaDeNotas".');
  });

  it("guarda o tipo do recibo para si", async () => {
    const { abrir, operacao } = aparelho();
    const intrusa: AreaLocal = {
      consultas: {},
      comandos: {
        criarIntrusa: {
          operacao: "criar",
          entidade: { ...nota, tipo: "recibo" },
          campos: texto,
        },
      },
    };
    const pedido = operacao({ command: "criarIntrusa", changes: { texto: { next: "x" } } });
    await expect(abrir([intrusa]).enviar(pedido)).rejects.toThrow("não é de área nenhuma");
  });
});

const marca: EntidadeLocal = {
  ...nota,
  tipo: "marca",
  inserir(escrita, id, { versao, campos }) {
    if (campos.texto === "quebra") throw new Error("quebrou ao gravar a marca");
    escrita.gravar({
      type: "marca",
      entity_id: id,
      version: versao,
      fields: { texto: String(campos.texto) },
    });
  },
};

/** Duas áreas inventadas: anotar grava a nota e, na outra, uma marca. */
/** Um comando que grava junto os comandos pedidos, todos no mesmo identificador. */
const juntando = (...commands: string[]): ComandoLocal => ({
  operacao: "criar",
  entidade: nota,
  campos: texto,
  junto: (_leitura, id, campos) =>
    commands.map((command) => ({
      command,
      entity_id: id,
      observed_version: null,
      changes: { texto: { next: String(campos.texto) } },
    })),
});

const marcas: AreaLocal = {
  consultas: {
    listaDeMarcas: {
      entrada: { safeParse: () => ({ success: true, data: null }) },
      carregar: (leitura) => leitura.registros("marca").map(({ fields }) => fields.texto),
      montar: (textos) => ({ textos }),
    },
  },
  comandos: {
    criarMarca: { operacao: "criar", entidade: marca, campos: texto },
    anotarComMarca: {
      operacao: "criar",
      entidade: nota,
      campos: texto,
      junto: (_leitura, id, campos) => [
        {
          command: "criarMarca",
          entity_id: id,
          observed_version: null,
          changes: { texto: { next: campos.texto === "sem marca" ? "" : String(campos.texto) } },
        },
      ],
    },
    anotarComMarcaRepetida: juntando("criarMarca", "criarMarca"),
    anotarSobreSi: juntando("criarNota"),
  },
};

describe("comando que grava em duas áreas", () => {
  const duas = [notas, marcas] as const;
  const marcadas = async (porta: ReturnType<typeof abrirDadosLocais>) =>
    ((await porta.consultar("listaDeMarcas")) as { textos: string[] }).textos;
  const anotar = (operacao: ReturnType<typeof aparelho>["operacao"], valor: string) =>
    operacao({ command: "anotarComMarca", changes: { texto: { next: valor } } });

  it("grava as duas numa gravação só, com um recibo", async () => {
    const { disco, abrir, operacao } = aparelho();
    const porta = abrir(duas);
    expect(await porta.enviar(anotar(operacao, "primeira"))).toMatchObject({
      result: "applied",
      version: 1,
      change_number: 1,
    });
    expect(disco.gravacoes).toHaveLength(1);
    const ids = disco.gravacoes[0]?.map((mudanca) => ("id" in mudanca ? mudanca.id : ""));
    for (const inicio of ["copia.nota~", "copia.marca~", "copia.recibo~"])
      expect(ids?.filter((id) => id.startsWith(inicio))).toHaveLength(1);
    const reaberta = abrir(duas);
    expect(await lidas(reaberta)).toEqual(["primeira"]);
    expect(await marcadas(reaberta)).toEqual(["primeira"]);
  });

  it("a recusa da outra área não grava nenhuma das duas", async () => {
    const { abrir, operacao } = aparelho();
    const porta = abrir(duas);
    expect(await porta.enviar(anotar(operacao, "sem marca"))).toMatchObject({
      result: "rejected",
      code: "invalido",
      version: null,
      change_number: null,
    });
    expect(await lidas(porta)).toEqual([]);
    expect(await marcadas(porta)).toEqual([]);
  });

  it.each(["anotarComMarcaRepetida", "anotarSobreSi"])(
    "recusa o mesmo registro duas vezes, sem gravar nada: %s",
    async (command) => {
      const { disco, abrir, operacao } = aparelho();
      const porta = abrir(duas);
      const pedido = operacao({ command, changes: { texto: { next: "x" } } });
      await expect(porta.enviar(pedido)).rejects.toThrow("o mesmo registro duas vezes");
      expect(disco.conteudo()).toEqual([]);
    },
  );

  it("a falha no meio não deixa nada pela metade", async () => {
    const { disco, abrir, operacao } = aparelho();
    const porta = abrir(duas);
    await expect(porta.enviar(anotar(operacao, "quebra"))).rejects.toThrow("quebrou");
    expect(disco.conteudo()).toEqual([]);
    expect(await lidas(porta)).toEqual([]);

    const pedido = anotar(operacao, "primeira");
    disco.falharNaProximaGravacao("no_meio");
    await expect(porta.enviar(pedido)).rejects.toEqual(codigo("falha_no_disco"));
    expect(disco.conteudo()).toEqual([]);
    expect(await lidas(porta)).toEqual([]);
    expect(await marcadas(porta)).toEqual([]);
    expect(await porta.enviar(pedido)).toMatchObject({ result: "applied" });
    expect(await marcadas(abrir(duas))).toEqual(["primeira"]);
  });
});

describe("esvaziar", () => {
  /** Apaga uma excluída por lote, para o executor ter de voltar. */
  const lixo = (aoApagar: () => void = () => {}): AreaLocal => ({
    consultas: {},
    comandos: {
      esvaziarNotas: {
        operacao: "esvaziar",
        entidade: nota,
        esvaziar(escrita) {
          const excluidas = escrita.registros("nota").filter(({ fields }) => fields.apagada);
          const [primeira] = excluidas;
          if (primeira) escrita.apagar("nota", primeira.entity_id);
          aoApagar();
          return excluidas.length > 1;
        },
      },
    },
  });
  async function comDuasExcluidas() {
    const feito = aparelho();
    const porta = feito.abrir();
    for (const valor of ["fica", "sai uma", "sai outra"]) {
      const criacao = feito.criar(valor);
      await porta.enviar(criacao);
      if (valor !== "fica")
        await porta.enviar(
          feito.operacao({
            command: "excluirNota",
            entity_id: criacao.entity_id,
            observed_version: 1,
          }),
        );
    }
    const notasNoDisco = () =>
      feito.disco.conteudo().filter(([id]) => id.startsWith("copia.nota~")).length;
    return { ...feito, notasNoDisco, esvaziar: feito.operacao({ command: "esvaziarNotas" }) };
  }

  it("repete os lotes até acabar e guarda um recibo só", async () => {
    const { disco, abrir, notasNoDisco, esvaziar } = await comDuasExcluidas();
    const porta = abrir([notas, lixo()]);
    const antes = disco.gravacoes.length;
    const recibo = await porta.enviar(esvaziar);
    expect(recibo).toMatchObject({ result: "applied", version: null });
    expect(disco.gravacoes).toHaveLength(antes + 2);
    expect(notasNoDisco()).toBe(1);
    expect(await lidas(porta)).toEqual(["fica"]);

    expect(await porta.enviar(esvaziar)).toEqual(recibo);
    expect(disco.gravacoes).toHaveLength(antes + 2);
  });

  it("interrompido no segundo lote, o mesmo pedido termina", async () => {
    const { disco, abrir, notasNoDisco, esvaziar } = await comDuasExcluidas();
    let lotes = 0;
    const porta = abrir([
      notas,
      lixo(() => {
        if (++lotes === 2) disco.falharNaProximaGravacao("antes");
      }),
    ]);
    await expect(porta.enviar(esvaziar)).rejects.toEqual(codigo("falha_no_disco"));
    expect(notasNoDisco()).toBe(2);
    expect(await lidas(porta)).toEqual(["fica"]);

    expect(await porta.enviar(esvaziar)).toMatchObject({ result: "applied" });
    expect(notasNoDisco()).toBe(1);
  });

  it("recusa com versão ou campos, sem apagar", async () => {
    const { abrir, operacao, notasNoDisco } = await comDuasExcluidas();
    const porta = abrir([notas, lixo()]);
    for (const extra of [{ observed_version: 1 }, { changes: { texto: { next: "x" } } }])
      expect(await porta.enviar(operacao({ command: "esvaziarNotas", ...extra }))).toMatchObject({
        result: "rejected",
        code: "invalido",
      });
    expect(notasNoDisco()).toBe(3);
  });
});
