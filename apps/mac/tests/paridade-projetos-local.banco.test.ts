/**
 * O mesmo envelope no serviço e no app local, com o mesmo relógio: o recibo, ou a recusa, e as
 * leituras de Projetos têm de sair iguais. Só dados inventados.
 */
import { fuso } from "@app/base/tempo";
import type { Comando, Operacao } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { montarAreaDeNotas, notaVinculavelNoApp } from "@app/notas/local";
import { notasNoServidor } from "@app/notas/servidor";
import { montarAreaDeProjetos } from "@app/projetos/local";
import { criarProjetosNoServidor } from "@app/projetos/servidor";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import type { Recibo } from "@app/sync/protocolo";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentoDoTexto } from "../../../modules/notas/dominio.ts";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { textosAtuais } from "../../web/legal/textos.ts";

const modulos: ModuloNoServidor[] = [];
modulos.push(
  contaNoServidor,
  tarefasNoServidor,
  criarProjetosNoServidor({ modulos: () => modulos }),
  notasNoServidor,
);

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos, conta: contaNoServidor });
});
afterAll(() => ambiente?.fechar());

/** O número da mudança e o canal são de cada lado; o resto do recibo é o mesmo. */
const comparavel = ({ change_number, last_change, ...recibo }: Recibo) => ({
  ...recibo,
  gravou: change_number !== null,
  last_change: last_change && { at: last_change.at },
});

const visto = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];

async function doisLados() {
  const pessoa: Pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const local = abrirDadosLocais({
    conta: pessoa.titular,
    armazem: armazemDoMac().porta,
    areas: [
      montarAreaDeTarefas({ excluidasVencem: false }),
      montarAreaDeProjetos([notaVinculavelNoApp]),
    ],
    deFora: [montarAreaDeNotas(pastaEmMemoria().porta)],
    relogio: ambiente.relogio,
    fuso: () => fuso("America/Sao_Paulo"),
  });
  const projetos = new Set<string>();
  const tarefas = new Set<string>();
  const notas = new Set<string>();
  const resultados: string[] = [];

  async function noAparelho(pedido: () => Promise<unknown>) {
    try {
      return { resposta: await pedido(), codigo: null };
    } catch (erro) {
      return { resposta: null, codigo: (erro as { codigo: string }).codigo };
    }
  }

  async function mesmaConsulta(
    nome: string,
    parametros: Record<string, string> = {},
    comparado: (dados: never) => unknown = (dados) => dados,
  ) {
    const servidor = await pessoa.consulta(nome, parametros);
    const aqui = await noAparelho(() => local.consultar(nome, parametros));
    if (servidor.status === 200) {
      expect(aqui.codigo, nome).toBeNull();
      expect({ nome, parametros, dados: comparado(aqui.resposta as never) }).toEqual({
        nome,
        parametros,
        dados: comparado(servidor.corpo.data as never),
      });
    } else {
      expect({ nome, parametros, codigo: aqui.codigo }).toEqual({
        nome,
        parametros,
        codigo: servidor.corpo.error.code,
      });
    }
  }

  /** O serviço não promete ordem nesta leitura. */
  const porTarefa = (lido: { vinculos: { tarefa: string }[] }) =>
    [...lido.vinculos].sort((a, b) => a.tarefa.localeCompare(b.tarefa));
  /** O serviço também liga cadernos, que o app local não tem. */
  const soNotas = (lido: { tipos: { tipo: string }[] }) => ({
    ...lido,
    tipos: lido.tipos.filter(({ tipo }) => tipo === "nota"),
  });

  async function mesmasConsultas() {
    await mesmaConsulta("projetos");
    await mesmaConsulta("projetosDasTarefas", {}, porTarefa);
    await mesmaConsulta("materiaisRecentes");
    for (const id of projetos) {
      await mesmaConsulta("detalheDoProjeto", { id });
      await mesmaConsulta("itensDoProjeto", { id });
      await mesmaConsulta("registrosVinculaveis", { id, tipo: "nota" }, soNotas);
    }
    for (const id of tarefas) await mesmaConsulta("projetoDaTarefa", { id });
    for (const alvo of notas) await mesmaConsulta("projetosDoRegistro", { tipo: "nota", alvo });
  }

  async function enviar(envelope: Record<string, unknown>) {
    const servidor = await pessoa.enviar(envelope);
    const aqui = await noAparelho(() => local.enviar(envelope as unknown as Operacao));
    const { command } = envelope;
    if (servidor.corpo.receipt) {
      expect({ command, codigo: aqui.codigo }).toEqual({ command, codigo: null });
      expect({ command, ...comparavel(aqui.resposta as Recibo) }).toEqual({
        command,
        ...comparavel(servidor.corpo.receipt),
      });
    } else {
      expect({ command, codigo: aqui.codigo }).toEqual({
        command,
        codigo: servidor.corpo.error.code,
      });
    }
    resultados.push(servidor.corpo.receipt?.result ?? servidor.corpo.error.code);
    await mesmasConsultas();
    ambiente.relogio.avancar(1000);
  }

  async function passo(
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) {
    const envelope = pessoa.envelope(command, { entity_id, observed_version, changes });
    await enviar(envelope);
    return envelope;
  }

  async function criar(
    conhecidos: Set<string>,
    command: string,
    campos: Record<string, unknown>,
  ) {
    const id = ambiente.novoId();
    conhecidos.add(id);
    const envelope = await passo(command, id, null, novos(campos));
    return { id, envelope };
  }

  const projeto = (name: string) => criar(projetos, "criarProjeto", { name });
  const tarefa = (title: string, due_on: string | null = null) =>
    criar(tarefas, "criarTarefa", { title, description: "", due_on });

  /** O recibo das notas é coberto pelos testes de Notas: aqui elas só precisam existir. */
  async function nota(title: string) {
    const id = ambiente.novoId();
    const envelope = pessoa.envelope("criarNota", {
      entity_id: id,
      observed_version: null,
      changes: novos({ title, content: documentoDoTexto("Texto inventado"), notebook_id: null }),
    });
    expect((await pessoa.enviar(envelope)).corpo.receipt?.result).toBe("applied");
    await local.enviar(envelope as unknown as Operacao);
    notas.add(id);
    ambiente.relogio.avancar(1000);
    return id;
  }

  /** Igualdade entre duas recusas não prova nada: cada cenário diz quantos envios valeram. */
  const aplicados = () => resultados.filter((resultado) => resultado === "applied").length;
  const recusas = () => resultados.filter((resultado) => resultado !== "applied");

  return { enviar, passo, projeto, tarefa, nota, aplicados, recusas };
}

const ligar = (de: string | null, para: string | null) => visto("project", de, para);

describe("Projetos no app local e no serviço", () => {
  it("criam, editam, arquivam, excluem e restauram igual", async () => {
    const { enviar, passo, projeto, tarefa, aplicados } = await doisLados();
    const a = await projeto("Estufa");
    const b = await projeto("Horta");
    await passo("criarProjeto", ambiente.novoId(), null, novos({ name: "" }));
    await passo("criarProjeto", a.id, null, novos({ name: "Outro nome" }));
    const t = await tarefa("Medir o vão", "2026-03-20");
    await passo("vincularTarefa", t.id, 1, ligar(null, a.id));

    await passo("editarProjeto", a.id, 1, visto("name", "Estufa", "Estufa nova"));
    // Versão antiga: o mesmo campo conflita e um campo que não mudou junta.
    await passo("editarProjeto", a.id, 1, visto("name", "Estufa", "Estufa velha"));
    await passo("editarProjeto", a.id, 1, visto("description", "", "no quintal"));
    await passo("editarProjeto", ambiente.novoId(), 1, visto("name", "a", "b"));
    await enviar(a.envelope);
    await enviar({ ...a.envelope, changes: novos({ name: "Trocado" }) });

    await passo("arquivarProjeto", b.id, 1, visto("archived", false, true));
    await passo("arquivarProjeto", b.id, 1, visto("archived", false, true));
    await passo("desarquivarProjeto", b.id, 2, visto("archived", true, false));

    await passo("excluirProjeto", a.id, 1);
    await passo("excluirProjeto", a.id, 3);
    await passo("editarProjeto", a.id, 4, visto("name", "Estufa nova", "excluído não edita"));
    await passo("restaurarProjeto", a.id, 4, visto("deleted", true, false));
    await passo("restaurarProjeto", a.id, 4, visto("deleted", true, false));
    expect(aplicados()).toBeGreaterThanOrEqual(9);
  });

  it("ligam a mesma tarefa a um projeto de cada vez", async () => {
    const { passo, projeto, tarefa, aplicados, recusas } = await doisLados();
    const a = await projeto("Estufa");
    const b = await projeto("Horta");
    const arquivado = await projeto("Galpão");
    await passo("arquivarProjeto", arquivado.id, 1, visto("archived", false, true));
    const t = await tarefa("Regar as mudas");

    await passo("vincularTarefa", t.id, 1, ligar(null, arquivado.id));
    await passo("vincularTarefa", t.id, 1, ligar(null, ambiente.novoId()));
    await passo("vincularTarefa", ambiente.novoId(), 1, ligar(null, a.id));
    await passo("vincularTarefa", t.id, 1, ligar(null, a.id));
    // A segunda ligação partiu da mesma versão.
    await passo("vincularTarefa", t.id, 1, ligar(null, b.id));
    await passo("vincularTarefa", t.id, 2, ligar(a.id, b.id));
    await passo("vincularTarefa", t.id, 3, ligar(b.id, null));
    await passo("vincularTarefa", t.id, 4, ligar(null, a.id));

    await passo("excluirTarefa", t.id, 1);
    await passo("vincularTarefa", t.id, 5, ligar(a.id, null));
    await passo("restaurarTarefa", t.id, 2, visto("deleted", true, false));

    // Restaurar não toma de volta a tarefa que foi ligada a outro.
    await passo("excluirProjeto", a.id, 1);
    await passo("vincularTarefa", t.id, 5, ligar(null, b.id));
    await passo("restaurarProjeto", a.id, 2, visto("deleted", true, false));
    expect(aplicados()).toBeGreaterThanOrEqual(12);
    expect(recusas().length).toBeGreaterThanOrEqual(3);
  });

  it("ligam e desligam registros igual", async () => {
    const { enviar, passo, projeto, nota, aplicados, recusas } = await doisLados();
    const a = await projeto("Estufa");
    const arquivado = await projeto("Galpão");
    await passo("arquivarProjeto", arquivado.id, 1, visto("archived", false, true));
    const medidas = await nota("Medidas da estufa");
    const compras = await nota("Compras da horta");
    const ligacao = (kind: string, target: string, project = a.id) =>
      novos({ project, kind, target });

    const primeira = ambiente.novoId();
    const ligada = await passo("vincularRegistro", primeira, null, ligacao("nota", medidas));
    await enviar(ligada);
    await passo("vincularRegistro", ambiente.novoId(), null, ligacao("nota", compras));
    await passo("vincularRegistro", ambiente.novoId(), null, ligacao("nota", medidas));
    await passo("vincularRegistro", ambiente.novoId(), null, ligacao("nota", ambiente.novoId()));
    await passo("vincularRegistro", ambiente.novoId(), null, ligacao("cofre_item", medidas));
    await passo(
      "vincularRegistro",
      ambiente.novoId(),
      null,
      ligacao("nota", medidas, arquivado.id),
    );

    await passo("desvincularRegistro", primeira, 1);
    await passo("desvincularRegistro", primeira, 2);
    await passo("refazerVinculo", primeira, 2, visto("removed", true, false));
    await passo("desvincularRegistro", primeira, 3);
    // Ligado de novo por outro caminho: refazer o antigo repetiria o par.
    await passo("vincularRegistro", ambiente.novoId(), null, ligacao("nota", medidas));
    await passo("refazerVinculo", primeira, 4, visto("removed", true, false));

    await passo("excluirProjeto", a.id, 1);
    await passo("restaurarProjeto", a.id, 2, visto("deleted", true, false));
    expect(aplicados()).toBeGreaterThanOrEqual(8);
    expect(recusas().length).toBeGreaterThanOrEqual(4);
  });
});
