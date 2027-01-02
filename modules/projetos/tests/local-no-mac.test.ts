/** Projetos gravados no aparelho pelo executor comum, sem serviço. Só dados inventados. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { fuso, instante } from "@app/base/tempo";
import { type Comando, criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { describe, expect, it } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { montarAreaDeTarefas } from "../../tarefas/local.ts";
import {
  respostaDoProjeto,
  respostaDoRegistro,
  respostaDosExcluidos,
  respostaDosItens,
  respostaDosMateriaisRecentes,
  respostaDosProjetos,
  respostaDosRegistros,
  respostaDosVinculos,
  respostaDoVinculo,
} from "../contrato.ts";
import { montarAreaDeProjetos, type TipoNoApp } from "../local.ts";
import { anotacaoVinculavel, areaDeAnotacoes } from "./anotacoes.ts";

const DIA = 24 * 60 * 60 * 1000;

function aparelho(disco = armazemDoMac()) {
  // Segunda-feira, 11h em São Paulo.
  const relogio = relogioControlado(instante("2026-03-16T14:00:00Z"));
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  /** Cada chamada é o app aberto de novo, sobre o mesmo banco. */
  const abrir = (vinculaveis: readonly TipoNoApp[] = [anotacaoVinculavel]) =>
    abrirDadosLocais({
      conta: "neste-mac",
      armazem: disco.porta,
      areas: [
        montarAreaDeTarefas({ excluidasVencem: false }),
        montarAreaDeProjetos(vinculaveis),
        areaDeAnotacoes,
      ],
      relogio,
      fuso: () => fuso("America/Sao_Paulo"),
    });
  const operacao = (
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) => criarOperacao({ command, entity_id, observed_version, changes }, { ids, relogio });
  const enviar = (porta: PortaDeDados, ...pedido: Parameters<typeof operacao>) =>
    porta.enviar(operacao(...pedido));
  async function criado(porta: PortaDeDados, command: string, campos: Record<string, unknown>) {
    const id = ids.novo();
    const recibo = await enviar(porta, command, id, null, novos(campos));
    expect(recibo).toMatchObject({ result: "applied", version: 1 });
    // Cada registro nasce numa hora própria, para a ordem não depender do identificador.
    relogio.avancar(1000);
    return id;
  }
  const projeto = (porta: PortaDeDados, name: string) => criado(porta, "criarProjeto", { name });
  const tarefa = (porta: PortaDeDados, title: string, due_on: string | null = null) =>
    criado(porta, "criarTarefa", { title, description: "", due_on });
  const nota = (porta: PortaDeDados, titulo: string) => criado(porta, "criarAnotacao", { titulo });
  const ligar = (porta: PortaDeDados, projeto: string, alvo: string, kind = "nota") =>
    criado(porta, "vincularRegistro", { project: projeto, kind, target: alvo });
  return { relogio, ids, disco, abrir, operacao, enviar, projeto, tarefa, nota, ligar };
}

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];
const troca = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];
const restauracao = troca("deleted", true, false);

const lista = async (porta: PortaDeDados) =>
  respostaDosProjetos.parse(await porta.consultar("projetos", {}));
const nomes = async (porta: PortaDeDados) => (await lista(porta)).projetos.map((um) => um.nome);
const pagina = async (porta: PortaDeDados, id: string) =>
  respostaDoProjeto.parse(await porta.consultar("detalheDoProjeto", { id }));
const daTarefa = async (porta: PortaDeDados, id: string) =>
  respostaDoVinculo.parse(await porta.consultar("projetoDaTarefa", { id }));
const dasTarefas = async (porta: PortaDeDados) =>
  respostaDosVinculos.parse(await porta.consultar("projetosDasTarefas", {})).vinculos;
const itens = async (porta: PortaDeDados, id: string) =>
  respostaDosItens
    .parse(await porta.consultar("itensDoProjeto", { id }))
    ?.grupos.flatMap((grupo) => grupo.itens);
const escolha = async (porta: PortaDeDados, id: string) =>
  respostaDosRegistros.parse(await porta.consultar("registrosVinculaveis", { id }));
const doRegistro = async (porta: PortaDeDados, alvo: string) =>
  respostaDoRegistro.parse(await porta.consultar("projetosDoRegistro", { tipo: "nota", alvo }));
const materiais = async (porta: PortaDeDados) =>
  respostaDosMateriaisRecentes.parse(await porta.consultar("materiaisRecentes", {})).materiais;
const excluidos = async (porta: PortaDeDados) =>
  respostaDosExcluidos.parse(await porta.consultar("projetosExcluidos", {})).projetos;

describe("Projetos no aparelho", () => {
  it("cria, edita, arquiva e desarquiva, e reabre com tudo", async () => {
    const { abrir, enviar, projeto } = aparelho();
    const porta = abrir();
    const reforma = await projeto(porta, "Reforma da varanda");
    const horta = await projeto(porta, "Horta");

    expect(
      await enviar(porta, "editarProjeto", reforma, 1, {
        ...troca("name", "Reforma da varanda", "Varanda"),
        ...troca("description", "", "Piso e jardineiras"),
        ...troca("cover_scene", null, "farol"),
      }),
    ).toMatchObject({ result: "applied", version: 2 });
    await enviar(porta, "arquivarProjeto", horta, 1, troca("archived", false, true));
    expect((await lista(porta)).projetos).toMatchObject([
      { id: reforma, nome: "Varanda", descricao: "Piso e jardineiras", cena: "farol" },
      { id: horta, arquivado: true, version: 2 },
    ]);
    await enviar(porta, "desarquivarProjeto", horta, 2, troca("archived", true, false));

    const reaberto = abrir();
    expect((await lista(reaberto)).projetos).toMatchObject([
      { nome: "Varanda", version: 2, arquivado: false, capa_id: null, capa_pendente_id: null },
      { nome: "Horta", version: 3, arquivado: false },
    ]);
    expect((await pagina(reaberto, reforma))?.projeto.inicio).toBe("2026-03-16");
    expect(await pagina(reaberto, "00000000-0000-7000-8000-00000000abcd").catch(codigo)).toBe(
      "nao_encontrado",
    );
  });

  it("liga tarefas, e a mesma tarefa não fica em dois projetos", async () => {
    const { abrir, enviar, projeto, tarefa } = aparelho();
    const porta = abrir();
    const a = await projeto(porta, "Mudança");
    const b = await projeto(porta, "Viagem");
    const caixas = await tarefa(porta, "Comprar caixas", "2026-03-20");
    const fretes = await tarefa(porta, "Pedir dois fretes");

    expect(await daTarefa(porta, caixas)).toMatchObject({ version: 1, projeto: null });
    const ligarCaixas = (projeto: string) =>
      enviar(porta, "vincularTarefa", caixas, 1, troca("project", null, projeto));
    expect(await ligarCaixas(a)).toMatchObject({ result: "applied", version: 2 });
    expect(await ligarCaixas(b)).toMatchObject({ result: "conflict" });
    expect(await dasTarefas(porta)).toEqual([{ tarefa: caixas, projeto: a, nome: "Mudança" }]);
    expect((await pagina(porta, a))?.semProjeto).toMatchObject([{ id: fretes, vinculo: 1 }]);

    await enviar(porta, "concluirTarefa", caixas, 1, troca("status", "open", "done"));
    await enviar(porta, "vincularTarefa", fretes, 1, troca("project", null, a));
    const aberta = await pagina(porta, a);
    expect(aberta?.projeto.progresso).toMatchObject({ concluidas: 1, contam: 2, porcentagem: 50 });
    expect(aberta?.tarefas.map((um) => um.id)).toEqual([caixas, fretes]);

    // Trocar é uma mudança só, a partir do que a pessoa via.
    await enviar(porta, "vincularTarefa", caixas, 2, troca("project", a, b));
    expect(await daTarefa(porta, caixas)).toMatchObject({ version: 3, projeto: b });
    await enviar(porta, "vincularTarefa", caixas, 3, troca("project", b, null));
    expect(await daTarefa(porta, caixas)).toMatchObject({ version: 4, projeto: null });
    expect((await pagina(porta, b))?.semProjeto).toMatchObject([]);
  });

  it("recusa ligar a projeto arquivado e tarefa que não existe", async () => {
    const { abrir, ids, enviar, projeto, tarefa } = aparelho();
    const porta = abrir();
    const a = await projeto(porta, "Guardado");
    const t = await tarefa(porta, "Separar papéis");
    await enviar(porta, "arquivarProjeto", a, 1, troca("archived", false, true));

    expect(await enviar(porta, "vincularTarefa", t, 1, troca("project", null, a))).toMatchObject({
      result: "rejected",
      code: "projeto_indisponivel",
    });
    expect(
      await enviar(porta, "vincularTarefa", ids.novo(), 1, troca("project", null, null)),
    ).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  });

  it("liga registros de outro módulo pelo registro de tipos", async () => {
    const { abrir, enviar, projeto, nota, ligar, ids } = aparelho();
    const porta = abrir();
    const a = await projeto(porta, "Estufa");
    const medidas = await nota(porta, "Medidas da estufa");
    const mudas = await nota(porta, "Mudas para pedir");

    expect((await escolha(porta, a))?.tipos).toEqual([{ tipo: "nota", titulo: "Notas" }]);
    const ligacao = await ligar(porta, a, medidas);
    expect(await itens(porta, a)).toMatchObject([
      {
        id: ligacao,
        version: 1,
        alvo: medidas,
        titulo: "Medidas da estufa",
        destino: `/notas?nota=${medidas}`,
        indisponivel: null,
      },
    ]);
    const oferta = (await escolha(porta, a))?.registros;
    expect(oferta?.find((um) => um.id === medidas)?.ligado).toBe(true);
    expect(oferta?.find((um) => um.id === mudas)?.ligado).toBe(false);
    expect((await doRegistro(porta, medidas))?.projetos).toMatchObject([
      { id: a, ligacao: { id: ligacao, version: 1 } },
    ]);
    expect(await materiais(porta)).toMatchObject([
      { id: ligacao, projeto: "Estufa", origem: "Notas", titulo: "Medidas da estufa" },
    ]);

    const recusa = async (kind: string, target: string) =>
      (
        await enviar(porta, "vincularRegistro", ids.novo(), null, {
          ...novos({ project: a, kind, target }),
        })
      ).code;
    expect(await recusa("nota", medidas)).toBe("ja_vinculado");
    expect(await recusa("nota", ids.novo())).toBe("registro_indisponivel");
    // O Cofre não está no registro, como qualquer tipo que o app não entrega.
    expect(await recusa("cofre_item", mudas)).toBe("registro_indisponivel");

    await enviar(porta, "excluirAnotacao", medidas, 1);
    expect(await itens(porta, a)).toMatchObject([
      { titulo: null, destino: null, indisponivel: "excluido" },
    ]);
    expect(await doRegistro(porta, medidas).catch(codigo)).toBe("nao_encontrado");
    expect(await materiais(porta)).toEqual([]);

    // Sem quem leia o tipo, o item fica sem nome.
    expect(await itens(abrir([]), a)).toMatchObject([{ titulo: null, indisponivel: "sem_acesso" }]);
  });

  it("não aceita o Cofre nem tipo repetido no registro", () => {
    const cofre = { ...anotacaoVinculavel, modulo: "cofre" };
    expect(() => montarAreaDeProjetos([cofre])).toThrow("O Cofre nunca é vinculável.");
    expect(() => montarAreaDeProjetos([anotacaoVinculavel, anotacaoVinculavel])).toThrow(
      "repetido",
    );
  });

  it("desliga e refaz o vínculo sem tocar a nota", async () => {
    const { abrir, enviar, projeto, nota, ligar } = aparelho();
    const porta = abrir();
    const a = await projeto(porta, "Aquário");
    const peixes = await nota(porta, "Peixes");
    const ligacao = await ligar(porta, a, peixes);
    const refazer = (versao: number) =>
      enviar(porta, "refazerVinculo", ligacao, versao, troca("removed", true, false));

    expect(await enviar(porta, "desvincularRegistro", ligacao, 1)).toMatchObject({
      result: "applied",
      version: 2,
    });
    expect(await itens(porta, a)).toEqual([]);
    expect(await refazer(2)).toMatchObject({ result: "applied", version: 3 });
    expect(await itens(porta, a)).toMatchObject([{ id: ligacao, version: 3 }]);

    // Ligado de novo por outro caminho, o antigo não volta em dobro.
    await enviar(porta, "desvincularRegistro", ligacao, 3);
    await ligar(porta, a, peixes);
    expect(await refazer(4)).toMatchObject({ result: "rejected", code: "ja_vinculado" });
    expect(await itens(porta, a)).toHaveLength(1);
  });

  it("excluir preserva tarefas e notas, e restaurar só devolve o que ninguém ligou", async () => {
    const { abrir, relogio, enviar, projeto, tarefa, nota, ligar } = aparelho();
    const porta = abrir();
    const velho = await projeto(porta, "Festa");
    const novo = await projeto(porta, "Feira");
    const convites = await tarefa(porta, "Fazer convites");
    const bolo = await tarefa(porta, "Encomendar bolo");
    const ideias = await nota(porta, "Ideias");
    for (const id of [convites, bolo]) {
      await enviar(porta, "vincularTarefa", id, 1, troca("project", null, velho));
    }
    await ligar(porta, velho, ideias);

    expect(await enviar(porta, "excluirProjeto", velho, 1)).toMatchObject({
      result: "applied",
      version: 2,
    });
    expect(await nomes(porta)).toEqual(["Feira"]);
    expect(await dasTarefas(porta)).toEqual([]);
    expect((await doRegistro(porta, ideias))?.projetos).toMatchObject([{ id: novo }]);
    expect(await porta.consultar("listaDeTarefas", {})).toMatchObject({
      tarefas: [{}, {}],
    });

    // Sem prazo: um ano depois ela ainda volta.
    relogio.avancar(400 * DIA);
    expect(await excluidos(porta)).toEqual([{ id: velho, nome: "Festa", version: 2 }]);
    // Enquanto estava fora, uma tarefa foi para outro projeto.
    expect(await daTarefa(porta, convites)).toMatchObject({ version: 2, projeto: null });
    await enviar(porta, "vincularTarefa", convites, 2, troca("project", null, novo));

    expect(await enviar(porta, "restaurarProjeto", velho, 2, restauracao)).toMatchObject({
      result: "applied",
      version: 3,
    });
    expect(await excluidos(porta)).toEqual([]);
    expect((await pagina(porta, velho))?.tarefas.map((um) => um.id)).toEqual([bolo]);
    expect(await daTarefa(porta, convites)).toMatchObject({ projeto: novo });
    expect(await itens(porta, velho)).toMatchObject([{ alvo: ideias }]);
  });

  it("repetir o pedido não faz duas vezes, e a versão antiga não passa por cima", async () => {
    const { abrir, operacao, enviar, projeto, ids, relogio } = aparelho();
    const porta = abrir();
    const pedido = operacao("criarProjeto", ids.novo(), null, novos({ name: "Acervo" }));
    const primeiro = await porta.enviar(pedido);
    expect(await porta.enviar(pedido)).toEqual(primeiro);
    expect(await abrir().enviar(pedido)).toEqual(primeiro);
    expect(await nomes(porta)).toEqual(["Acervo"]);

    // Nascidos no mesmo instante, a ordem dependeria do identificador sorteado.
    relogio.avancar(1000);
    const id = await projeto(porta, "Oficina");
    await enviar(porta, "editarProjeto", id, 1, troca("name", "Oficina", "Oficina nova"));
    expect(
      await enviar(porta, "editarProjeto", id, 1, troca("name", "Oficina", "Outra")),
    ).toMatchObject({ result: "conflict" });
    expect(await enviar(porta, "excluirProjeto", id, 1)).toMatchObject({ result: "conflict" });
    expect(await nomes(porta)).toEqual(["Acervo", "Oficina nova"]);
    expect(
      (await enviar(porta, "editarProjeto", ids.novo(), 1, troca("name", "a", "b"))).code,
    ).toBe("nao_encontrado");
  });

  it("uma queda no meio da gravação não deixa metade", async () => {
    const { abrir, disco, enviar, projeto, tarefa } = aparelho();
    const porta = abrir();
    const a = await projeto(porta, "Telhado");
    const t = await tarefa(porta, "Chamar orçamento");
    const antes = disco.conteudo();

    for (const pedir of [
      () => enviar(abrir(), "vincularTarefa", t, 1, troca("project", null, a)),
      () => enviar(abrir(), "excluirProjeto", a, 1),
      () => enviar(abrir(), "criarProjeto", t, null, novos({ name: "Calha" })),
    ]) {
      disco.falharNaProximaGravacao("no_meio");
      await expect(pedir()).rejects.toThrow();
      expect(disco.conteudo()).toEqual(antes);
    }
    expect(await nomes(abrir())).toEqual(["Telhado"]);
  });

  it("esvaziar apaga só o excluído, em lotes, e termina depois de uma queda", async () => {
    const em = "2026-03-01T12:00:00.000Z";
    const marcas = { changed_at: em, changed_channel: "mac" };
    const linha = (type: string, id: string, version: number, fields: object) =>
      [`copia.${type}~${id}`, { type, entity_id: id, version, fields }] as const;
    const { ids } = aparelho();
    const doProjeto = (name: string, deleted_at: string | null) => ({
      name,
      description: "",
      archived: false,
      cover_id: null,
      cover_scene: null,
      pending_cover_id: null,
      created_at: em,
      deleted_at,
      ...marcas,
    });
    const fica = ids.novo();
    const saem = Array.from({ length: 800 }, () => ids.novo());
    const tarefas = saem.slice(0, 300).map(() => ids.novo());
    const { abrir, disco, enviar } = aparelho(
      armazemDoMac([
        linha("projeto", fica, 1, doProjeto("Fica", null)),
        ...saem.map((id) => linha("projeto", id, 2, doProjeto("Sai", em))),
        ...saem.map((project) =>
          linha("vinculo_de_projeto", ids.novo(), 1, {
            project,
            kind: "nota",
            target: ids.novo(),
            created_at: em,
            removed_at: null,
            ...marcas,
          }),
        ),
        ...tarefas.map((id, indice) =>
          linha("projeto_da_tarefa", id, 2, { project: saem[indice], ...marcas }),
        ),
      ]),
    );
    const porta = abrir();
    const conta = ids.novo();
    const tipos = () => disco.conteudo().map(([id]) => id.split("~")[0]);
    const quantos = (tipo: string) => tipos().filter((um) => um === tipo).length;

    // O primeiro lote entra, e o app cai antes de acabar.
    const pedido = aparelho().operacao("esvaziarProjetosExcluidos", conta, null);
    let gravadas = 0;
    const original = disco.porta.gravar.bind(disco.porta);
    disco.porta.gravar = async (revisao, mudancas) => {
      gravadas += 1;
      if (gravadas === 2) throw new Error("o app fechou");
      return original(revisao, mudancas);
    };
    await expect(porta.enviar(pedido)).rejects.toThrow();
    expect(quantos("copia.projeto")).toBe(1);
    expect(quantos("copia.vinculo_de_projeto")).toBe(600);

    expect(await abrir().enviar(pedido)).toMatchObject({ result: "applied" });
    expect(quantos("copia.projeto")).toBe(1);
    expect(quantos("copia.vinculo_de_projeto")).toBe(0);
    // A linha da tarefa fica, sem projeto, e guarda a versão do vínculo.
    expect(quantos("copia.projeto_da_tarefa")).toBe(300);
    for (const [id, texto] of disco.conteudo()) {
      if (!id.startsWith("copia.projeto_da_tarefa~")) continue;
      expect(JSON.parse(texto)).toMatchObject({ version: 3, fields: { project: null } });
    }
    expect(await enviar(abrir(), "restaurarProjeto", saem[0] ?? "", 2, restauracao)).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
    expect(await nomes(abrir())).toEqual(["Fica"]);
  });
});

function codigo(erro: unknown) {
  return (erro as { codigo?: string }).codigo;
}
