/**
 * O que os testes e o ensaio gravam na origem, só com dado inventado. As exclusões são
 * escritas tabela por tabela, à parte do código que as reaplica: é o que permite comparar.
 */
import { createHash, randomBytes, randomFillSync } from "node:crypto";
import { exigidos } from "../../apps/web/legal/textos.ts";
import { criarAgendaNoServidor } from "../../modules/agenda/servidor.ts";
import { arquivosNoServidor } from "../../modules/arquivos/servidor.ts";
import {
  criarPropostas,
  moduloDoAssistente,
  operacoesDasConversas,
} from "../../modules/assistente/servidor.ts";
import { criarBibliotecaNoServidor } from "../../modules/biblioteca/servidor.ts";
import { contaNoServidor } from "../../modules/conta/servidor.ts";
import { tarefasNoServidor } from "../../modules/tarefas/servidor.ts";
import { criarGeradorDeIds } from "../../packages/base/gerador-de-ids.ts";
import { instante } from "../../packages/base/tempo.ts";
import { criarApi } from "../../packages/servidor/api.ts";
import { criarApiDeArquivos } from "../../packages/servidor/arquivos.ts";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { criarIdentidade } from "../../packages/servidor/identidade.ts";
import type { ModuloNoServidor } from "../../packages/servidor/modulo.ts";
import type { BancoLocal } from "../../packages/testes/banco-local.ts";
import { MODULO_DE_TESTE } from "../../packages/testes/modulo.ts";
import { SENHA_SINTETICA } from "../banco/sementes.ts";
import type { Servidor } from "./servidor.ts";
import type { criarArmazenamentoSimulado } from "./simulado.ts";

const ORIGEM = "http://localhost:3000";

export async function sql<T = Record<string, unknown>>(
  servidor: Servidor,
  texto: string,
  valores: unknown[] = [],
): Promise<T[]> {
  const conexao = await servidor.conectar();
  try {
    return (await conexao.query(texto, valores)).rows as T[];
  } finally {
    await conexao.end();
  }
}

export const NOVA_TAREFA = `INSERT INTO tasks (owner_id, id, title, created_at, changed_at, changed_channel)
  SELECT owner_id, gen_random_uuid(), $1, now(), now(), 'web' FROM accounts ORDER BY owner_id LIMIT 1`;

/** Muitas tarefas com um quilobyte de texto cada, para a cópia ter tamanho. */
export const volume = (servidor: Servidor, quantas: number) =>
  sql(
    servidor,
    `INSERT INTO tasks (owner_id, id, title, description, created_at, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), 'volume ' || n, repeat(md5(n::text), 32), now(), now(), 'web'
       FROM (SELECT owner_id FROM accounts ORDER BY owner_id LIMIT 1) AS a, generate_series(1, $1) AS n`,
    [quantas],
  );

/** Os titulares das contas A e B, nesta ordem. */
export async function titulares(servidor: Servidor) {
  const linhas = await sql<{ id: string }>(
    servidor,
    `SELECT id FROM identity."user" ORDER BY email`,
  );
  return linhas.map((linha) => linha.id);
}

/** Um aparelho autorizado, com o que a pessoa aceitou, um token e um link de senha pendente. */
export async function aparelho(servidor: Servidor, titular: string) {
  const cliente = `mac-${randomBytes(6).toString("hex")}`;
  await sql(
    servidor,
    `INSERT INTO identity."oauthClient" ("clientId", "redirectUris", scopes)
    VALUES ($1, '[]', '[]')`,
    [cliente],
  );
  for (const texto of [
    `INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'mac')`,
    `INSERT INTO identity.client_capability (owner_id, client_id, capability)
       VALUES ($1, $2, 'tarefas.ler'), ($1, $2, 'tarefas.escrever')`,
    `INSERT INTO identity.approved_client_capability (owner_id, client_id, capability)
       VALUES ($1, $2, 'tarefas.ler'), ($1, $2, 'tarefas.escrever')`,
    `INSERT INTO identity."oauthRefreshToken" (token, "clientId", "userId", "expiresAt", "createdAt", scopes)
       VALUES ('resumo-' || $2, $2, $1, now() + interval '30 days', now(), '[]')`,
    `INSERT INTO identity."oauthAccessToken" (token, "clientId", "userId", "expiresAt", "createdAt", scopes)
       VALUES ('acesso-' || $2, $2, $1, now() + interval '1 hour', now(), '[]')`,
    `INSERT INTO identity.authorization_code_grant (code_hash, owner_id, client_id, generation, version)
       VALUES ('codigo-' || $2, $1, $2, gen_random_uuid(), 1)`,
    `INSERT INTO identity.verification (identifier, value, "expiresAt")
       VALUES ('reset-password:' || $2, $1::text, now() + interval '1 hour')`,
  ]) {
    await sql(servidor, texto, [titular, cliente]);
  }
  return cliente;
}

export const revogar = (servidor: Servidor, cliente: string) =>
  sql(servidor, "UPDATE identity.authorized_client SET revoked_at = now() WHERE client_id = $1", [
    cliente,
  ]);

/** Encerra todas as sessões da pessoa e devolve os identificadores. */
export async function encerrarSessoes(servidor: Servidor, titular: string) {
  const linhas = await sql<{ id: string }>(
    servidor,
    `DELETE FROM identity.session WHERE "userId" = $1 RETURNING id`,
    [titular],
  );
  return linhas.map((linha) => linha.id);
}

export async function excluirConta(servidor: Servidor, titular: string) {
  const conexao = await servidor.conectar();
  try {
    const {
      rows: [atividade],
    } = await conexao.query<{ conserva: boolean }>(`
      SELECT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = to_regclass('public.accounts')
        AND tgname = 'archive_activity_before_deletion' AND tgenabled IN ('O', 'A')) AS conserva
    `);
    // Numa transação: objeto, versão e chave se citam.
    await conexao.query("BEGIN");
    for (const texto of [
      `UPDATE stored_objects SET current_version_id = NULL, current_key = NULL,
              current_sequence = NULL WHERE owner_id = $1`,
      "DELETE FROM meeting_delivery_keys WHERE owner_id = $1",
      "DELETE FROM meeting_publications WHERE owner_id = $1",
      "DELETE FROM meeting_withdrawals WHERE owner_id = $1",
      "DELETE FROM drive_transcripts WHERE owner_id = $1",
      "DELETE FROM drive_copies WHERE owner_id = $1",
      "DELETE FROM drive_entries WHERE owner_id = $1",
      "UPDATE account_profiles SET photo_id = NULL, panel_cover_id = NULL WHERE owner_id = $1",
      "DELETE FROM stored_versions WHERE owner_id = $1",
      "DELETE FROM stored_keys WHERE owner_id = $1",
      "DELETE FROM stored_objects WHERE owner_id = $1",
      "DELETE FROM jobs WHERE owner_id = $1",
      "DELETE FROM used_identifiers WHERE owner_id = $1",
      "DELETE FROM change_log WHERE owner_id = $1",
      ...(!atividade?.conserva ? ["DELETE FROM operation_receipts WHERE owner_id = $1"] : []),
      "DELETE FROM change_counters WHERE owner_id = $1",
      // Também sem cascata: o que veio do ClickUp sai antes da conexão, que sai com a conta.
      "DELETE FROM clickup_notice_losses WHERE owner_id = $1",
      "DELETE FROM clickup_notice_events WHERE owner_id = $1",
      "DELETE FROM clickup_notice_watermarks WHERE owner_id = $1",
      "DELETE FROM clickup_notice_pending WHERE owner_id = $1",
      "DELETE FROM connection_private.connection_secrets WHERE owner_id = $1 AND id IN (SELECT id FROM clickup_notice_channels WHERE owner_id = $1)",
      "DELETE FROM clickup_notice_channels WHERE owner_id = $1",
      "DELETE FROM clickup_status_groups WHERE owner_id = $1",
      "DELETE FROM clickup_discoveries WHERE owner_id = $1",
      "DELETE FROM clickup_load_items WHERE owner_id = $1",
      "DELETE FROM clickup_loads WHERE owner_id = $1",
      "DELETE FROM clickup_catalog WHERE owner_id = $1",
      "DELETE FROM clickup_task_access WHERE owner_id = $1",
      "DELETE FROM clickup_private_notes WHERE owner_id = $1",
      "DELETE FROM clickup_task_positions WHERE owner_id = $1",
      "DELETE FROM clickup_task_links WHERE owner_id = $1",
      // Sem cascata: os vínculos saem antes da tarefa e do projeto.
      "DELETE FROM project_links WHERE owner_id = $1",
      "DELETE FROM project_tasks WHERE owner_id = $1",
      "DELETE FROM project_clickup_tasks WHERE owner_id = $1",
      "DELETE FROM project_delegations WHERE owner_id = $1",
      "DELETE FROM projects WHERE owner_id = $1",
      "DELETE FROM tasks WHERE owner_id = $1",
      "DELETE FROM work_notes WHERE owner_id = $1",
      "DELETE FROM progress_entries WHERE owner_id = $1",
      "DELETE FROM works WHERE owner_id = $1",
      "DELETE FROM accounts WHERE owner_id = $1",
      `DELETE FROM identity."user" WHERE id = $1`,
    ]) {
      await conexao.query(texto, [titular]);
    }
    await conexao.query("COMMIT");
  } finally {
    await conexao.end();
  }
}

function servico(banco: BancoLocal, segredo = randomBytes(32).toString("hex")) {
  const conexao = criarBanco({
    host: banco.host,
    port: banco.porta,
    user: "app_service",
    password: banco.senha,
    database: banco.banco,
  });
  const identidade = criarIdentidade({ conexoes: conexao.conexoes, segredo, origem: ORIGEM });
  return { conexao, identidade, segredo };
}

/** Entra na conta pela biblioteca de login, como o serviço faz, e devolve o cookie. */
export async function entrar(banco: BancoLocal, email: string, segredo?: string) {
  const { conexao, identidade } = servico(banco, segredo);
  try {
    return await identidade.entrar({ email, senha: SENHA_SINTETICA });
  } finally {
    await conexao.fechar();
  }
}

type ComandoSintetico = {
  command: string;
  entity_id?: string;
  observed_version?: number;
  changes?: Record<string, { next: unknown }>;
};

async function comandosPelaApi(
  banco: BancoLocal,
  pessoa: { email: string; titular: string },
  modulos: readonly ModuloNoServidor[],
  comandos: readonly ComandoSintetico[],
) {
  const { conexao, identidade, segredo } = servico(banco);
  try {
    const cookie = await identidade.entrar({ email: pessoa.email, senha: SENHA_SINTETICA });
    const relogio = { agora: () => instante(new Date().toISOString()) };
    const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
    const api = criarApi({
      banco: conexao,
      sessoes: identidade,
      conta: contaNoServidor,
      aceitesExigidos: exigidos(),
      modulos: [contaNoServidor, ...modulos],
      relogio,
      ids,
      origem: ORIGEM,
      chave: segredo,
      registrar: () => {},
    });
    const versoes = [];
    for (const comando of comandos) {
      const resposta = await api.tratar(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: {
            cookie,
            "x-app-account": pessoa.titular,
            origin: ORIGEM,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            contract: "sync/v1",
            operation_id: ids.novo(),
            entity_id: ids.novo(),
            observed_version: null,
            after: null,
            changes: {},
            created_at: relogio.agora(),
            ...comando,
          }),
        }),
      );
      const { receipt } = (await resposta.json()) as {
        receipt?: { result: string; version: number; code?: string };
      };
      if (receipt?.result !== "applied")
        throw new Error(
          `Comando sintético recusado: ${comando.command} (${receipt?.code ?? resposta.status}).`,
        );
      versoes.push(receipt.version);
    }
    return versoes;
  } finally {
    await conexao.fechar();
  }
}

/** Exclui pela mesma API do produto e devolve a versão que o serviço gravou no recibo. */
export async function excluirTarefaPelaApi(
  banco: BancoLocal,
  email: string,
  tarefa: { owner_id: string; id: string; version: string },
) {
  const [versao] = await comandosPelaApi(
    banco,
    { email, titular: tarefa.owner_id },
    [tarefasNoServidor],
    [{ command: "excluirTarefa", entity_id: tarefa.id, observed_version: Number(tarefa.version) }],
  );
  return String(versao);
}

/** Exclui pela API para usar o recibo, como nas exclusões de tarefas e arquivos. */
export async function excluirConversaPelaApi(
  banco: BancoLocal,
  pessoa: { email: string; titular: string },
  id: string,
) {
  const politica = { fontes: [], conexoes: [] };
  const assistente = moduloDoAssistente(politica);
  const operacoes = operacoesDasConversas(politica, criarPropostas());
  const modulo = {
    ...assistente,
    comandos: { ...assistente.comandos, ...operacoes.comandos },
    consultas: { ...assistente.consultas, ...operacoes.consultas },
  };
  const [versao] = await comandosPelaApi(
    banco,
    pessoa,
    [modulo],
    [{ command: "apagarConversaDoAssistente", entity_id: id, observed_version: 1 }],
  );
  return versao;
}

/** A pasta exercita o Drive, e a página inicial cria o primeiro registro de leitura. */
export async function semearDriveELivro(
  banco: BancoLocal,
  pessoa: { email: string; titular: string },
) {
  await comandosPelaApi(
    banco,
    pessoa,
    [arquivosNoServidor, criarBibliotecaNoServidor({ notas: () => undefined })],
    [
      {
        command: "criarPasta",
        changes: { name: { next: "Pasta sintética" }, parent_id: { next: null } },
      },
      {
        command: "criarLivro",
        changes: {
          title: { next: "Livro sintético" },
          author: { next: null },
          edition: { next: null },
          page_count: { next: 240 },
          initial_page: { next: 84 },
        },
      },
    ],
  );
}

export async function semearAgenda(banco: BancoLocal, pessoa: { email: string; titular: string }) {
  await comandosPelaApi(
    banco,
    pessoa,
    [criarAgendaNoServidor(() => {})],
    [
      {
        command: "criarEvento",
        changes: {
          title: { next: "Compromisso sintético" },
          category: { next: "personal" },
          quando: {
            next: {
              schedule: {
                date: "2026-03-16",
                time_zone: "America/Sao_Paulo",
                time: "09:00",
                duration_minutes: 30,
              },
              recurrence: null,
            },
          },
        },
      },
    ],
  );
}

/** O serviço reconhece este cookie? */
export async function reconhece(banco: BancoLocal, segredo: string, cookie: string) {
  const { conexao, identidade } = servico(banco, segredo);
  try {
    const pedido = new Request(ORIGEM, { headers: { cookie } });
    return (await identidade.sessaoDe(pedido, instante(new Date().toISOString()))) !== null;
  } finally {
    await conexao.fechar();
  }
}

/** Um PDF mínimo que passa na conferência do serviço. */
export const pdf = (texto: string) => Buffer.from(`%PDF-1.4\n% ${texto}\n%%EOF\n`);

/**
 * Envia um arquivo pelo caminho do produto: pede, grava no armazenamento e confirma. Sem
 * confirmar, fica só a chegada.
 */
export async function enviarArquivo(
  banco: BancoLocal,
  armazenamento: ReturnType<typeof criarArmazenamentoSimulado>,
  {
    email,
    conteudo,
    objeto,
    confirmar = true,
    finalidade = "documento",
  }: {
    email: string;
    conteudo: Buffer;
    objeto?: string;
    confirmar?: boolean;
    finalidade?: "documento" | "capa_painel";
  },
) {
  const { conexao, identidade, segredo } = servico(banco);
  try {
    const cookie = await identidade.entrar({ email, senha: SENHA_SINTETICA });
    const relogio = { agora: () => instante(new Date().toISOString()) };
    const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
    const {
      rows: [dono],
    } = await conexao.conexoes.query<{ id: string }>(
      `SELECT id FROM identity."user" WHERE email = $1`,
      [email],
    );
    if (!dono) throw new Error("Conta sintética não encontrada.");
    const api = criarApiDeArquivos({
      banco: conexao,
      sessoes: identidade,
      conta: contaNoServidor,
      aceitesExigidos: exigidos(),
      modulos: [
        contaNoServidor,
        {
          ...MODULO_DE_TESTE,
          id: "ensaio",
          dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
          finalidadesDeArquivo: {
            documento: { tamanhoMaximo: 1_000_000, tipos: ["application/pdf"], imagem: false },
          },
        },
      ],
      relogio,
      ids,
      origem: ORIGEM,
      chave: segredo,
      registrar: () => {},
      armazenamento: armazenamento.paraTitular(dono.id),
    });
    const enviar = async (caminho: string, dados: object) => {
      const resposta = await api.tratar(
        new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
          method: "POST",
          headers: {
            cookie,
            "x-app-account": dono.id,
            origin: ORIGEM,
            "content-type": "application/json",
          },
          body: JSON.stringify(dados),
        }),
      );
      if (!resposta.ok) throw new Error(`${caminho}: ${await resposta.text()}`);
      return ((await resposta.json()) as { data: Record<string, unknown> }).data;
    };
    const pedido = await enviar("pedir", {
      operation_id: ids.novo(),
      ...(objeto ? { object_id: objeto } : {}),
      purpose: finalidade,
      name: finalidade === "documento" ? "sintetico.pdf" : "sintetico.png",
      size: conteudo.length,
      sha256: createHash("sha256").update(conteudo).digest("hex"),
    });
    const chegada = await armazenamento.atender(
      new Request(pedido.upload_url as string, {
        method: "PUT",
        headers: pedido.upload_headers as Record<string, string>,
        body: new Uint8Array(conteudo),
      }),
    );
    if (!chegada.ok) throw new Error("O envio sintético não chegou.");
    const feito = { objeto: pedido.id as string, versao: pedido.version_id as string };
    if (confirmar) {
      await enviar("finalizar", {
        operation_id: ids.novo(),
        id: feito.objeto,
        version_id: feito.versao,
      });
    }
    return feito;
  } finally {
    await conexao.fechar();
  }
}
