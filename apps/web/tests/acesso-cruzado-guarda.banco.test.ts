/**
 * Prova entre contas do Cofre, do Assistente e das operações externas, para as entradas cujo
 * pedido genérico da matriz não funcionaria nem para a dona. Em cada caso a conta B tenta
 * primeiro, com sessão própria, e recebe o mesmo que receberia para um identificador que não
 * existe; as linhas de A não mudam; depois A faz o pedido e ele funciona. Só dados sintéticos.
 *
 * Entradas do grupo que já tinham tentativa real de B e não se repetem aqui:
 * `trocarCofrePorRecuperacao` e `confirmarCofre` (cofre.banco.test.ts), `propostasDoAssistente`
 * (propostas.banco.test.ts) e `confirmarOperacao` (packages/servidor, operacoes.banco.test.ts).
 */
import { formatoDaFonte } from "@app/assistente/contrato";
import { criarPropostas } from "@app/assistente/servidor";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import { criarReunioesNoServidor } from "@app/reunioes/servidor";
import { criarApi } from "@app/servidor/api";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import vetores from "../../../docs/provas/PR-08/vetores/cofre-v1.json" with { type: "json" };
import {
  abrirOperacoes,
  type Cena,
  confirmada,
  detalhe,
  mudarSituacao,
} from "../../../packages/servidor/tests/operacoes-apoio.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { criarResumoComIa } from "../servidor/resumo-ia.ts";
import { linhasDe, tabelasComTitular } from "./acesso-cruzado-apoio.ts";

interface Resposta {
  status: number;
  corpo: unknown;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;

/** Situação e corpo sem os identificadores, que mudam de um pedido para o outro. */
const forma = ({ status, corpo }: Resposta) => ({
  status,
  corpo: (JSON.stringify(corpo) ?? "").replace(UUID, "<id>"),
});

const linhasDaConta = async (ambiente: Ambiente, pessoa: Pessoa) =>
  linhasDe(ambiente, await tabelasComTitular(ambiente), pessoa.titular);

/**
 * O pedido de B sobre o que é de A responde como o pedido sobre o que não existe, sem nenhum
 * dos textos de A, e nada de A muda.
 */
async function comoSeNaoExistisse(
  ambiente: Ambiente,
  dona: Pessoa,
  deA: readonly string[],
  sobreA: () => Promise<Resposta>,
  sobreNada: () => Promise<Resposta>,
) {
  const antes = await linhasDaConta(ambiente, dona);
  const alheia = await sobreA();
  const ausente = await sobreNada();
  expect(deA.filter((texto) => JSON.stringify(alheia.corpo).includes(texto))).toEqual([]);
  expect(forma(alheia)).toEqual(forma(ausente));
  expect(await linhasDaConta(ambiente, dona)).toEqual(antes);
  return alheia;
}

const aplicado = { receipt: { result: "applied" } };

describe("Cofre", () => {
  const PROVA_DO_PASSE = "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk";
  const atual = vetores.cofres.a;
  const lista = new Set<string>();
  let ambiente: Ambiente;

  beforeAll(async () => {
    ambiente = await abrirAmbiente({
      modulos: [criarCofreNoServidor((titular) => lista.has(titular))],
      conta: CONTA,
      capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
    });
  });
  afterAll(() => ambiente?.fechar());

  async function naLista() {
    const pessoa = await ambiente.pessoa();
    lista.add(pessoa.titular);
    return pessoa;
  }

  function configurar(pessoa: Pessoa, vault_id: string, entity_id: unknown = ambiente.novoId()) {
    return pessoa.envelope("configurarCofre", {
      entity_id,
      changes: Object.fromEntries(
        Object.entries({
          vault_id,
          format: vetores.format,
          kdf: vetores.kdf,
          password_salt: atual.senha.salt,
          password_envelope: atual.senha.envelope,
          password_verifier_hash: atual.senha.verifier_hash,
          recovery_envelope: atual.recuperacao.envelope,
          recovery_verifier_hash: atual.recuperacao.verifier_hash,
          key_proof_hash: atual.key_proof_hash,
          pass_proof_hash: "d51hZOCXp3K0LrgaFfGtPTXAODGxDqxq3Ic8tvq0yHU",
        }).map(([campo, next]) => [campo, { next }]),
      ),
    });
  }

  const confirmar = (pessoa: Pessoa, id: unknown, vault_id: string) =>
    pessoa.comando("confirmarCofre", {
      entity_id: id,
      observed_version: 1,
      changes: {
        vault_id: { seen: vault_id, next: vault_id },
        revision: { seen: 1, next: 1 },
        state: { seen: "unconfirmed", next: "confirmed" },
      },
    });

  async function comCofre(pessoa: Pessoa) {
    const vault_id = ambiente.novoId() as string;
    const pedido = configurar(pessoa, vault_id);
    expect((await pessoa.enviar(pedido)).corpo).toMatchObject(aplicado);
    expect((await confirmar(pessoa, pedido.entity_id, vault_id)).corpo).toMatchObject(aplicado);
    return { pessoa, vault_id };
  }

  /** Conta com senha conhecida, para a confirmação do recomeço. */
  async function contaComSenha(senha: string): Promise<Pessoa> {
    const modelo = await ambiente.pessoa();
    const email = `${crypto.randomUUID()}@exemplo.invalid`;
    const titular = await ambiente.identidade.criarAcesso({ nome: "Sintética", email, senha });
    await ambiente.banco.comoPessoa(titular, (banco) =>
      CONTA.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
    );
    const cookie = await ambiente.identidade.entrar({ email, senha });
    const cabecalhos = { cookie, "x-app-account": titular as string };
    const enviar: Pessoa["enviar"] = async (operacao) => {
      const resposta = await ambiente.api.tratar(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify(operacao),
        }),
      );
      return {
        status: resposta.status,
        corpo: await resposta.json(),
        cabecalhos: resposta.headers,
      };
    };
    lista.add(titular);
    return {
      ...modelo,
      titular,
      cookie,
      cabecalhos,
      enviar,
      comando: (nome, dados) => enviar(modelo.envelope(nome, dados)),
      // A do modelo iria com a sessão dele, que não está na lista do Cofre.
      consulta: async (nome, parametros = {}) => {
        const resposta = await ambiente.api.tratar(
          new Request(`${ORIGEM}/api/v1/consultas/${nome}?${new URLSearchParams(parametros)}`, {
            headers: cabecalhos,
          }),
        );
        return {
          status: resposta.status,
          corpo: await resposta.json(),
          cabecalhos: resposta.headers,
        };
      },
    };
  }

  async function pedir(pessoa: Pessoa, caminho: string, dados: object): Promise<Resposta> {
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
    return { status: resposta.status, corpo: await resposta.json() };
  }

  async function passe(pessoa: Pessoa, vault_id: string) {
    const resposta = await pedir(pessoa, "privadas/pedirPasseDoCofre", {
      vault_id,
      generation: 1,
      proof: PROVA_DO_PASSE,
    });
    expect(resposta.status).toBe(200);
    return (resposta.corpo as { authorization: string }).authorization;
  }

  const cifrado = (byte: number) => {
    const envelope = Buffer.alloc(285, byte);
    envelope[0] = 1;
    return envelope.toString("base64url");
  };

  it("editarItemDoCofre: B não edita o item de A, nem com o passe do próprio Cofre", async () => {
    const a = await comCofre(await naLista());
    const b = await comCofre(await naLista());
    const passeDeA = await passe(a.pessoa, a.vault_id);
    const passeDeB = await passe(b.pessoa, b.vault_id);
    const item = ambiente.novoId() as string;
    const criar = a.pessoa.envelope("criarItemDoCofre", {
      entity_id: item,
      changes: Object.fromEntries(
        Object.entries({
          vault_id: a.vault_id,
          generation: 1,
          envelope: cifrado(1),
          deleted: false,
        }).map(([campo, next]) => [campo, { next }]),
      ),
    });
    expect(
      (await pedir(a.pessoa, "comandos", { ...criar, authorization: passeDeA })).corpo,
    ).toMatchObject(aplicado);
    const editar = (pessoa: Pessoa, vault_id: string, id: string, authorization: string) =>
      pedir(pessoa, "comandos", {
        ...pessoa.envelope("editarItemDoCofre", {
          entity_id: id,
          observed_version: 1,
          changes: {
            vault_id: { seen: vault_id, next: vault_id },
            generation: { seen: 1, next: 1 },
            envelope: { seen: cifrado(1), next: cifrado(2) },
            deleted: { seen: false, next: false },
          },
        }),
        authorization,
      });

    // Com o Cofre de A no pedido, e depois com o Cofre do próprio B e só o item de A.
    await comoSeNaoExistisse(
      ambiente,
      a.pessoa,
      [cifrado(1)],
      () => editar(b.pessoa, a.vault_id, item, passeDeB),
      () => editar(b.pessoa, ambiente.novoId(), ambiente.novoId(), passeDeB),
    );
    await comoSeNaoExistisse(
      ambiente,
      a.pessoa,
      [cifrado(1)],
      () => editar(b.pessoa, b.vault_id, item, passeDeB),
      () => editar(b.pessoa, b.vault_id, ambiente.novoId(), passeDeB),
    );

    expect((await editar(a.pessoa, a.vault_id, item, passeDeA)).corpo).toMatchObject({
      receipt: { result: "applied", version: 2 },
    });
  });

  it("recomecarCofre: B, com a própria senha, não recomeça o Cofre de A", async () => {
    const senhaDeA = "senha sintética da primeira conta";
    const senhaDeB = "senha sintética da segunda conta";
    const a = await comCofre(await contaComSenha(senhaDeA));
    const b = await comCofre(await contaComSenha(senhaDeB));
    const recomecar = (pessoa: Pessoa, vault_id: string, senha: string) =>
      pessoa.envelope("recomecarCofre", {
        entity_id: vault_id,
        observed_version: 2,
        changes: Object.fromEntries(
          Object.entries({
            vault_id,
            revision: 2,
            generation: 1,
            account_password: senha,
            confirm: true,
          }).map(([campo, next]) => [campo, { seen: null, next }]),
        ),
      });
    // O Cofre de B, com um item e um passe: o pedido errado dele não pode tocar em nada disto.
    const passeDeB = await passe(b.pessoa, b.vault_id);
    const item = b.pessoa.envelope("criarItemDoCofre", {
      changes: Object.fromEntries(
        Object.entries({
          vault_id: b.vault_id,
          generation: 1,
          envelope: cifrado(1),
          deleted: false,
        }).map(([campo, next]) => [campo, { next }]),
      ),
    });
    expect(
      (await pedir(b.pessoa, "comandos", { ...item, authorization: passeDeB })).corpo,
    ).toMatchObject(aplicado);
    const cofreDeB = () =>
      linhasDe(
        ambiente,
        ["public.vaults", "public.vault_items", "public.vault_retired_ids"],
        b.pessoa.titular,
      );
    const antesEmB = await cofreDeB();
    expect(antesEmB["public.vault_items"]).toHaveLength(1);

    await comoSeNaoExistisse(
      ambiente,
      a.pessoa,
      [],
      () => b.pessoa.enviar(recomecar(b.pessoa, a.vault_id, senhaDeB)),
      () => b.pessoa.enviar(recomecar(b.pessoa, ambiente.novoId(), senhaDeB)),
    );
    expect(await cofreDeB()).toEqual(antesEmB);
    expect((await b.pessoa.consulta("situacaoDoCofre")).corpo.data).toMatchObject({
      vault_id: b.vault_id,
      state: "confirmed",
      generation: 1,
    });
    const itens = await pedir(b.pessoa, "privadas/listarItensDoCofre", {
      vault_id: b.vault_id,
      generation: 1,
      authorization: passeDeB,
    });
    expect(itens.corpo).toMatchObject({ data: { items: [{ envelope: cifrado(1) }] } });

    expect((await a.pessoa.enviar(recomecar(a.pessoa, a.vault_id, senhaDeA))).corpo).toMatchObject(
      aplicado,
    );
  });

  it("trocarCofrePorSenha: B não troca as vias do Cofre de A com provas iguais às dele", async () => {
    const a = await comCofre(await naLista());
    const b = await comCofre(await naLista());
    const nova = vetores.cofres.b;
    const trocar = (pessoa: Pessoa, vault_id: string) =>
      pessoa.envelope("trocarCofrePorSenha", {
        entity_id: vault_id,
        observed_version: 2,
        changes: Object.fromEntries(
          Object.entries({
            vault_id,
            revision: 2,
            generation: 1,
            verifier: atual.senha.verifier,
            proof: atual.key_proof,
            password_salt: nova.senha.salt,
            password_envelope: nova.senha.envelope,
            password_verifier_hash: nova.senha.verifier_hash,
            recovery_envelope: nova.recuperacao.envelope,
            recovery_verifier_hash: nova.recuperacao.verifier_hash,
          }).map(([campo, next]) => [campo, { seen: null, next }]),
        ),
      });

    await comoSeNaoExistisse(
      ambiente,
      a.pessoa,
      [],
      () => b.pessoa.enviar(trocar(b.pessoa, a.vault_id)),
      () => b.pessoa.enviar(trocar(b.pessoa, ambiente.novoId())),
    );

    expect((await a.pessoa.enviar(trocar(a.pessoa, a.vault_id))).corpo).toMatchObject({
      receipt: { result: "applied", version: 3 },
    });
  });

  it("configurarCofre: os identificadores de A, usados por B, valem como quaisquer outros", async () => {
    const a = await naLista();
    const comOsDeA = await naLista();
    const comNovos = await naLista();
    const vault_id = ambiente.novoId() as string;
    const pedido = configurar(a, vault_id);
    expect((await a.enviar(pedido)).corpo).toMatchObject(aplicado);

    const resposta = await comoSeNaoExistisse(
      ambiente,
      a,
      [],
      () => comOsDeA.enviar(configurar(comOsDeA, vault_id, pedido.entity_id)),
      () => comNovos.enviar(configurar(comNovos, ambiente.novoId())),
    );
    expect(resposta.corpo).toMatchObject(aplicado);

    expect((await confirmar(a, pedido.entity_id, vault_id)).corpo).toMatchObject(aplicado);
    expect((await comOsDeA.consulta("situacaoDoCofre")).corpo.data.state).toBe("unconfirmed");
  });
});

describe("Assistente", () => {
  const POLITICA = "teste-1";
  const SEGREDO = "Zircônio: só da conta A";
  let ambiente: Ambiente;
  let api: ReturnType<typeof criarApi>;
  let propostas: ReturnType<typeof criarPropostas>;

  beforeAll(async () => {
    ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
    type Provedor = NonNullable<Parameters<typeof criarResumoComIa>[0]["configuracao"]>["provedor"];
    // Responde citando exatamente o que recebeu: se chegar registro de A a B, ele aparece.
    const provedor: Provedor = {
      reservar: () => 10_000,
      async chamar(trechos) {
        const referencias = trechos.flatMap(({ tipo, fonte, registro }) =>
          tipo === "conteudo" && fonte && registro ? [{ fonte, id: registro }] : [],
        );
        const texto = "Encontrei isto no que você guardou.";
        return {
          texto: JSON.stringify({ texto, referencias, contagem: null }),
          tokensEntrada: 10,
          tokensSaida: 5,
          custoEmMilionesimos: 200,
        };
      },
    };
    const ia = criarResumoComIa({
      banco: ambiente.banco,
      conta: CONTA,
      aceitesExigidos: {},
      relogio: ambiente.relogio,
      ids: ambiente.fontes.ids,
      configuracao: {
        fornecedor: "Simulador",
        retencao: "Nenhuma",
        politica: POLITICA,
        tetoEmCentavos: 1000,
        provedor,
      },
    });
    const base: ModuloNoServidor[] = [
      ...MODULOS.filter(({ id }) => id !== "reunioes" && id !== "assistente"),
      criarReunioesNoServidor(ia.prever),
    ];
    propostas = criarPropostas({ modulos: base, ids: ambiente.fontes.ids });
    const modulos: ModuloNoServidor[] = [
      ...base,
      ia.moduloComPerguntas({
        modulos: base,
        ids: ambiente.fontes.ids,
        seguidores: () => modulos,
        acoesDisponiveis: propostas.acoesDisponiveis,
        registrarPropostas: propostas.registrarPropostas,
        apagarPropostasDaConversa: propostas.apagarPropostasDaConversa,
      }),
    ];
    api = criarApi({ ...ambiente.fontes, modulos });
  });
  afterAll(() => ambiente?.fechar());

  async function pedir(pessoa: Pessoa, caminho: string, corpo?: unknown): Promise<Resposta> {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/${caminho}`, {
        method: corpo ? "POST" : "GET",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        ...(corpo ? { body: JSON.stringify(corpo) } : {}),
      }),
    );
    return { status: resposta.status, corpo: await resposta.json() };
  }
  const comando = (pessoa: Pessoa, nome: string, dados: Record<string, unknown>) =>
    pedir(pessoa, "comandos", pessoa.envelope(nome, dados));
  const dadoDe = (resposta: Resposta) => (resposta.corpo as { data: unknown }).data;

  const autorizar = (pessoa: Pessoa, fonte: Parameters<typeof formatoDaFonte>[0]) =>
    comando(pessoa, "autorizarFonteDaIa", {
      entity_id: ambiente.novoId(),
      changes: { source: { next: formatoDaFonte(fonte) }, policy: { next: POLITICA } },
    });

  async function conexao(pessoa: Pessoa, servico: string, permissao: string) {
    const id = ambiente.novoId();
    await ambiente.comoAdmin(
      `INSERT INTO connections (owner_id, id, service, external_id, label, connected_at,
         changed_at, changed_channel)
       VALUES ($1, $2, $3, 'conta-sintetica', 'Conta sintética', now(), now(), 'web')`,
      [pessoa.titular, id, servico],
    );
    await ambiente.comoAdmin(
      "INSERT INTO connection_permissions (owner_id, connection_id, permission) VALUES ($1, $2, $3)",
      [pessoa.titular, id, permissao],
    );
    return id;
  }

  /** Uma conta com o calendário do Google e a fonte das reuniões autorizada. */
  async function comCalendario() {
    const pessoa = await ambiente.pessoa();
    const google = await conexao(pessoa, "google", "consultar_eventos");
    const calendario = ambiente.novoId();
    await ambiente.comoAdmin(
      `INSERT INTO google_calendars (owner_id, id, connection_id, external_id, name, changed_at,
         changed_channel)
       VALUES ($1, $2, $3, 'trabalho-sintetico', 'Trabalho', now(), 'web')`,
      [pessoa.titular, calendario, google],
    );
    expect((await autorizar(pessoa, { modulo: "arquivos" })).corpo).toMatchObject(aplicado);
    return { pessoa, calendario };
  }
  const escopo = (calendario: Id) =>
    JSON.stringify({ calendar_id: calendario, name: "marina", tasks: "all" });

  it("autorizarFonteDaIa: B não autoriza a conta conectada de A", async () => {
    const a = await ambiente.pessoa();
    const b = await ambiente.pessoa();
    const deA = await conexao(a, "clickup", "consultar_tarefas");

    await comoSeNaoExistisse(
      ambiente,
      a,
      ["Conta sintética"],
      () => autorizar(b, { conexao: deA }),
      () => autorizar(b, { conexao: ambiente.novoId() }),
    );

    expect((await autorizar(a, { conexao: deA })).corpo).toMatchObject(aplicado);
  });

  it("criarRegraPessoal: B não liga regra sobre o calendário de A", async () => {
    const a = await comCalendario();
    const b = await comCalendario();
    const criar = (pessoa: Pessoa, calendario: Id) =>
      comando(pessoa, "criarRegraPessoal", {
        entity_id: ambiente.novoId(),
        changes: {
          model: { next: "reunioes.promessas" },
          scope: { next: escopo(calendario) },
        },
      });

    await comoSeNaoExistisse(
      ambiente,
      a.pessoa,
      ["Trabalho"],
      () => criar(b.pessoa, a.calendario),
      () => criar(b.pessoa, ambiente.novoId()),
    );
    expect(dadoDe(await pedir(b.pessoa, "consultas/regrasPessoais"))).toMatchObject({ rules: [] });

    expect((await criar(a.pessoa, a.calendario)).corpo).toMatchObject(aplicado);
  });

  it("previaDaRegra: B não vê o que a regra faria no calendário de A", async () => {
    const a = await comCalendario();
    const b = await comCalendario();
    // Uma transcrição de A naquele calendário, ainda sem procura: é o dado que a prévia conta.
    const documento = ambiente.novoId();
    await ambiente.comoAdmin(
      `INSERT INTO drive_entries (owner_id, id, name, modified_at, channel)
       VALUES ($1, $2, $3, now(), 'timbro')`,
      [a.pessoa.titular, documento, SEGREDO],
    );
    const transcricao = JSON.stringify({
      revision: 1,
      startedAt: "2026-03-16T13:00:00Z",
      speakers: [{ id: "marina", label: "Marina", labelStatus: "confirmed" }],
      utterances: [
        {
          id: ambiente.novoId(),
          speakerId: "marina",
          startMs: 0,
          endMs: 500,
          text: SEGREDO,
          flags: [],
        },
      ],
    });
    await ambiente.comoAdmin(
      `INSERT INTO drive_transcripts (owner_id, id, content, stored_size)
       VALUES ($1, $2, $3::jsonb, $4)`,
      [a.pessoa.titular, documento, transcricao, Buffer.byteLength(transcricao)],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_event_links (owner_id, document_id, calendar_id, occurrence_key,
         occurrence_version, starts_at, ends_at, changed_at, changed_channel)
       VALUES ($1, $2, $3, $4, '1', '2026-03-16T13:00:00Z', '2026-03-16T14:00:00Z', now(), 'web')`,
      [a.pessoa.titular, documento, a.calendario, documento],
    );
    const prever = (pessoa: Pessoa, calendario: Id) =>
      pedir(pessoa, "consultas/previaDaRegra", {
        model: "reunioes.promessas",
        scope: escopo(calendario),
      });

    await comoSeNaoExistisse(
      ambiente,
      a.pessoa,
      [SEGREDO],
      () => prever(b.pessoa, a.calendario),
      () => prever(b.pessoa, ambiente.novoId()),
    );

    expect(dadoDe(await prever(a.pessoa, a.calendario))).toMatchObject({ without_search: 1 });
  });

  it("desfazerProposta: B não desfaz a proposta que A confirmou", async () => {
    const a = await ambiente.pessoa();
    const b = await ambiente.pessoa();
    const id = ambiente.novoId();
    await ambiente.banco.comoPessoa(a.titular, (banco) =>
      propostas.propor(
        {
          banco,
          titular: a.titular,
          fuso: fuso("America/Sao_Paulo"),
          agora: ambiente.relogio.agora(),
          temCapacidade: () => false,
        },
        { id, origem: { tipo: "assistente" }, acao: "tarefas.criar", entrada: { titulo: SEGREDO } },
      ),
    );
    const daLista = async () => {
      const dado = dadoDe(await pedir(a, "consultas/propostasDoAssistente")) as {
        proposals: { id: string; version: number; seal: string; status: string }[];
      };
      const achada = dado.proposals.find((item) => item.id === id);
      if (!achada) throw new Error("Falta a proposta.");
      return achada;
    };
    const pendente = await daLista();
    expect(
      (
        await comando(a, "confirmarProposta", {
          entity_id: id,
          observed_version: pendente.version,
          changes: {
            status: { seen: "pendente", next: "confirmada" },
            seal: { seen: null, next: pendente.seal },
          },
        })
      ).corpo,
    ).toMatchObject(aplicado);
    const { version } = await daLista();
    const desfazer = (pessoa: Pessoa, alvo: Id) =>
      comando(pessoa, "desfazerProposta", {
        entity_id: alvo,
        observed_version: version,
        changes: { status: { seen: "confirmada", next: "desfeita" } },
      });

    await comoSeNaoExistisse(
      ambiente,
      a,
      [SEGREDO],
      () => desfazer(b, id),
      () => desfazer(b, ambiente.novoId()),
    );

    expect((await desfazer(a, id)).corpo).toMatchObject(aplicado);
  });

  it("perguntaLivre: o identificador da conversa de A, usado por B, não traz nada de A", async () => {
    const a = await ambiente.pessoa();
    const b = await ambiente.pessoa();
    for (const pessoa of [a, b])
      expect((await autorizar(pessoa, { modulo: "notas" })).corpo).toMatchObject(aplicado);
    expect(
      (
        await comando(a, "criarNota", {
          entity_id: ambiente.novoId(),
          changes: {
            title: { next: "Tipografia" },
            content: { next: documentoDoTexto(SEGREDO) },
            notebook_id: { next: null },
          },
        })
      ).corpo,
    ).toMatchObject(aplicado);
    // A nota só é achada depois que a fila da busca a põe no índice.
    await criarExecutor({
      ...ambiente.fontes,
      modulos: MODULOS.filter(({ id }) => id === "busca"),
    }).executar();
    const perguntar = (pessoa: Pessoa, id: Id) =>
      pedir(pessoa, "consultas/perguntaLivre", {
        id,
        pergunta: "O que anotei sobre tipografia?",
      });
    const conversas = async (pessoa: Pessoa) =>
      dadoDe(await pedir(pessoa, "consultas/conversasDoAssistente")) as {
        conversas: { id: string; resposta: { referencias: unknown[] } | null }[];
      };
    const conversa = ambiente.novoId();
    expect(dadoDe(await perguntar(a, conversa))).toMatchObject({ situacao: "gravado" });
    expect((await conversas(a)).conversas[0]?.resposta?.referencias).toHaveLength(1);

    await comoSeNaoExistisse(
      ambiente,
      a,
      [SEGREDO],
      () => perguntar(b, conversa),
      () => perguntar(b, ambiente.novoId()),
    );
    const deB = await conversas(b);
    expect(JSON.stringify(deB)).not.toContain(SEGREDO);
    expect(deB.conversas.map(({ resposta }) => resposta?.referencias)).toEqual([[], []]);

    // O mesmo pedido de A devolve a conversa que já existia.
    expect(dadoDe(await perguntar(a, conversa))).toMatchObject({
      situacao: "respondida",
      id: conversa,
    });
  });
});

describe("operações externas", () => {
  const HORA = 60 * 60_000;
  /** O relógio de teste parte daqui. */
  const ENVIADA = Date.parse("2026-03-16T14:00:00.000Z");
  /** Prazo de início, tempo da chamada e prazo do conector. */
  const SOMA = 10_000 + 30_000 + 3 * HORA;
  let cena: Cena;
  let a: Pessoa;
  let b: Pessoa;

  beforeAll(async () => {
    cena = await abrirOperacoes();
  });
  beforeEach(async () => {
    await cena.ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM external_operations");
    a = await cena.ambiente.pessoa();
    b = await cena.ambiente.pessoa();
    cena.novoSimulador({ gravaAteMs: 3 * HORA });
  });
  afterAll(() => cena?.ambiente.fechar());

  const irAte = (instante: number) =>
    cena.ambiente.relogio.avancar(instante - Date.parse(cena.ambiente.relogio.agora()));

  /** A operação de A a conferir à mão, já passado o prazo em que o provedor ainda gravaria. */
  async function aConferir() {
    irAte(ENVIADA);
    cena.simulador.programar("grava_tarde");
    cena.simulador.programarConferencia("falha", "falha", "falha", "falha", "falha");
    const id = await confirmada(cena, a);
    await cena.executar();
    for (const minutos of [1, 5, 15, 60]) {
      cena.ambiente.relogio.avancar(minutos * 60_000);
      await cena.executar();
    }
    expect((await detalhe(a, id)).status).toBe("manual_review");
    irAte(ENVIADA + SOMA + 1);
    return id;
  }

  async function provar(
    comando: "encerrarOperacao" | "reproporOperacao",
    next: "done" | "proposed",
  ) {
    const id = await aConferir();
    const { version, content } = await detalhe(a, id);
    const decidir = (alvo: string) =>
      b.comando(comando, {
        entity_id: alvo,
        observed_version: version,
        changes: { status: { seen: "manual_review", next } },
      });

    await comoSeNaoExistisse(
      cena.ambiente,
      a,
      [content.title, content.account],
      () => decidir(id),
      () => decidir(cena.ambiente.novoId()),
    );

    expect((await mudarSituacao(a, id, comando, next)).corpo).toMatchObject(aplicado);
    expect((await detalhe(a, id)).status).toBe(next);
  }

  it("encerrarOperacao: B não encerra a operação de A que está a conferir", () =>
    provar("encerrarOperacao", "done"));

  it("reproporOperacao: B não propõe de novo a operação de A", () =>
    provar("reproporOperacao", "proposed"));
});
