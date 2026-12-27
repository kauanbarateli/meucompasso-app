/** O Mac sem rede monta Projetos como o serviço, com o que a rota de recebimento lhe entregou. */
import type { Id } from "@app/base/identificadores";
import { fuso as validarFuso } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { notasNoServidor } from "@app/notas/servidor";
import { criarProjetosNoServidor } from "@app/projetos/servidor";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  cadernoVinculavelNoAparelho,
  notaVinculavelNoAparelho,
} from "../../../modules/notas/local.ts";
import {
  detalheDoProjeto,
  itensDoProjeto,
  leituraDosProjetosDoMotor,
  projetoDaTarefa,
  projetos,
  projetosDasTarefas,
  projetosDoRegistro,
  registrosVinculaveis,
} from "../../../modules/projetos/local.ts";
import type { RegistroLocal } from "../../../packages/sync/motor.ts";
import { textosAtuais } from "../../web/legal/textos.ts";

const TIPOS = ["tarefa", "caderno", "nota", "projeto", "projeto_da_tarefa", "vinculo_de_projeto"];
const DIA = 24 * 60 * 60 * 1000;
const REGISTRO = [notaVinculavelNoAparelho, cadernoVinculavelNoAparelho];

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

async function pessoaComAceite() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  return pessoa;
}

type Mudanca = { type: string; entity_id: string; version: number } & (
  | { operation: "upsert"; fields: RegistroLocal["fields"] }
  | { operation: "delete" }
);

async function receber(pessoa: Pessoa, cursor: string | null, types = TIPOS) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({
        contract: "sync/v1",
        request_id: ambiente.novoId(),
        cursor,
        types,
      }),
    }),
  );
  expect(resposta.status).toBe(200);
  return (await resposta.json()) as { status: string; cursor: string; changes: Mudanca[] };
}

/** A cópia como o motor a guarda: por tipo e identificador. */
function copia() {
  const registros = new Map<string, RegistroLocal>();
  return {
    aplicar(mudancas: readonly Mudanca[]) {
      for (const mudanca of mudancas) {
        const chave = `${mudanca.type}~${mudanca.entity_id}`;
        if (mudanca.operation === "delete") registros.delete(chave);
        else {
          const { type, entity_id, version, fields } = mudanca;
          registros.set(chave, { type, entity_id, version, fields });
        }
      }
    },
    leitura: () =>
      leituraDosProjetosDoMotor({
        registros: [...registros.values()].map((registro) => ({
          ...registro,
          epoca: null,
          apos: null,
          situacao: "em_dia" as const,
        })),
        pendencias: [],
      }),
  };
}

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }])) as never;

async function aplicar(pessoa: Pessoa, comando: string, dados: Record<string, unknown>) {
  const resposta = await pessoa.comando(comando, dados);
  expect(resposta.corpo.receipt?.result, comando).toBe("applied");
}
async function criar(pessoa: Pessoa, comando: string, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  await aplicar(pessoa, comando, { entity_id: id, changes: novos(campos) });
  return id;
}
const ligar = (pessoa: Pessoa, tarefa: Id, project: Id | null, visto: Id | null, versao = 1) =>
  aplicar(pessoa, "vincularTarefa", {
    entity_id: tarefa,
    observed_version: versao,
    changes: { project: { seen: visto, next: project } },
  });

const porTarefa = (lido: { vinculos: { tarefa: string }[] }) =>
  [...lido.vinculos].sort((a, b) => a.tarefa.localeCompare(b.tarefa));

it("a cópia abastecida pela rota mostra os mesmos projetos que o serviço, só da conta", async () => {
  const a = await pessoaComAceite();
  const b = await pessoaComAceite();
  const aurora = await criar(a, "criarProjeto", { name: "Aurora" });
  const antigo = await criar(a, "criarProjeto", { name: "Antigo" });
  const some = await criar(a, "criarProjeto", { name: "Some" });
  const alheio = await criar(b, "criarProjeto", { name: "Só da conta B" });
  const tarefa = (title: string, due_on: string | null) =>
    criar(a, "criarTarefa", { title, description: "", due_on });
  const entrega = await tarefa("Entrega", "2026-03-20");
  const feita = await tarefa("Feita", null);
  const solta = await tarefa("Solta", "2026-03-18");
  const excluida = await tarefa("Excluída", null);
  for (const id of [entrega, feita, excluida]) await ligar(a, id, aurora, null);
  const nota = await criar(a, "criarNota", {
    title: "Ata",
    content: JSON.stringify({ version: 1, blocks: [] }),
    notebook_id: null,
  });
  await criar(a, "criarCaderno", { name: "Reuniões" });
  const ligacao = await criar(a, "vincularRegistro", {
    project: aurora,
    kind: "nota",
    target: nota,
  });
  await aplicar(a, "arquivarProjeto", {
    entity_id: antigo,
    observed_version: 1,
    changes: { archived: { seen: false, next: true } },
  });

  const mac = copia();
  const carga = await receber(a, null);
  expect(carga.status).toBe("ok");
  expect(carga.changes.map(({ entity_id }) => entity_id)).not.toContain(alheio);
  mac.aplicar(carga.changes);

  // O dia seguinte entra pelo diário: conclusão, ligação, exclusões e o vínculo desfeito.
  ambiente.relogio.avancar(DIA);
  await aplicar(a, "concluirTarefa", {
    entity_id: feita,
    observed_version: 1,
    changes: { status: { seen: "open", next: "done" } },
  });
  await ligar(a, solta, aurora, null);
  await aplicar(a, "excluirTarefa", { entity_id: excluida, observed_version: 1 });
  await aplicar(a, "excluirProjeto", { entity_id: some, observed_version: 1 });
  await aplicar(a, "desvincularRegistro", { entity_id: ligacao, observed_version: 1 });
  const outra = await criar(a, "vincularRegistro", { project: aurora, kind: "nota", target: nota });
  const depois = await receber(a, carga.cursor);
  expect(depois.status).toBe("ok");
  mac.aplicar(depois.changes);

  const quando = { agora: ambiente.relogio.agora(), fuso: validarFuso("America/Sao_Paulo") };
  const doServico = async (nome: string, parametros?: Record<string, string>) =>
    (await a.consulta(nome, parametros)).corpo.data;
  const leitura = await mac.leitura();

  expect(await projetos(leitura, quando)).toEqual(await doServico("projetos"));
  for (const id of [aurora, antigo]) {
    expect(await detalheDoProjeto(leitura, { id }, quando)).toEqual(
      await doServico("detalheDoProjeto", { id }),
    );
  }
  for (const id of [entrega, feita, solta]) {
    expect(await projetoDaTarefa(leitura, { id })).toEqual(
      await doServico("projetoDaTarefa", { id }),
    );
  }
  expect(porTarefa(await projetosDasTarefas(leitura))).toEqual(
    porTarefa(await doServico("projetosDasTarefas")),
  );
  const itens = await itensDoProjeto(leitura, { id: aurora }, REGISTRO);
  expect(itens).toEqual(await doServico("itensDoProjeto", { id: aurora }));
  expect(itens?.grupos[0]?.itens.map(({ id }) => id)).toEqual([outra]);
  expect(await registrosVinculaveis(leitura, { id: aurora }, REGISTRO)).toEqual(
    await doServico("registrosVinculaveis", { id: aurora }),
  );
  const cadernos = await registrosVinculaveis(leitura, { id: aurora, tipo: "caderno" }, REGISTRO);
  expect(cadernos?.registros.map(({ titulo }) => titulo)).toEqual(["Reuniões"]);
  expect(cadernos).toEqual(
    await doServico("registrosVinculaveis", { id: aurora, tipo: "caderno" }),
  );
  expect(await projetosDoRegistro(leitura, { tipo: "nota", alvo: nota }, REGISTRO)).toEqual(
    await doServico("projetosDoRegistro", { tipo: "nota", alvo: nota }),
  );
  for (const id of [some, alheio]) {
    expect(await detalheDoProjeto(leitura, { id }, quando)).toBeNull();
  }
});

it("o app que não pede projetos não os recebe, e passar a pedir refaz a carga", async () => {
  const a = await pessoaComAceite();
  const id = await criar(a, "criarProjeto", { name: "Aurora" });

  const antigo = await receber(a, null, ["tarefa"]);
  expect(antigo.changes).toEqual([]);
  expect((await receber(a, antigo.cursor)).status).toBe("cursor_expired");
  expect((await receber(a, null)).changes).toMatchObject([{ entity_id: id, type: "projeto" }]);
});

it("a escolha de cadernos mantém no Mac a ordem de criação e o desempate do serviço", async () => {
  const pessoa = await pessoaComAceite();
  const projeto = await criar(pessoa, "criarProjeto", { name: "Projeto sintético" });
  const primeiro = await criar(pessoa, "criarCaderno", { name: "Primeiro" });
  const empate = await criar(pessoa, "criarCaderno", { name: "Mesmo instante" });
  ambiente.relogio.avancar(1_000);
  const ultimo = await criar(pessoa, "criarCaderno", { name: "Mais novo" });

  const conferir = async () => {
    const copiaLocal = copia();
    copiaLocal.aplicar((await receber(pessoa, null)).changes);
    const local = await registrosVinculaveis(
      await copiaLocal.leitura(),
      { id: projeto, tipo: "caderno" },
      REGISTRO,
    );
    const online = (await pessoa.consulta("registrosVinculaveis", { id: projeto, tipo: "caderno" }))
      .corpo.data;
    expect(local).toEqual(online);
    expect(local?.registros.map(({ id }) => id)).toEqual([...[primeiro, empate].sort(), ultimo]);
  };
  await conferir();
  ambiente.relogio.avancar(1_000);
  await aplicar(pessoa, "renomearCaderno", {
    entity_id: ultimo,
    observed_version: 1,
    changes: { name: { seen: "Mais novo", next: "Mais novo renomeado" } },
  });
  await conferir();
});
