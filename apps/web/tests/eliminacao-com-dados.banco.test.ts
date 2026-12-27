/**
 * Uma conta com dados em todos os módulos sai inteira e a outra não muda uma linha. As tabelas
 * vêm do banco: uma tabela nova sem exemplar aqui, ou que a exclusão esqueça, reprova.
 */
import { simularRegistroDeExclusoes } from "@app/conectores/simulador-exclusoes";
import { criarEliminacao } from "@app/servidor/eliminacao";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { transacaoDaExclusao } from "../../../packages/servidor/banco.ts";
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import {
  EXEMPLARES_COMPARTILHADOS,
  EXEMPLARES_DO_ESTUDO,
  semearTranscricao,
} from "../../../packages/testes/tests/exemplares.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const DIA = 24 * 60 * 60 * 1000;

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: CONTA,
    modulos: MODULOS,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
});
afterAll(() => ambiente?.fechar());

/**
 * Um envio sem publicação: objeto, chave e versão, ligados como o serviço liga. São três comandos
 * numa transação só: o gatilho da versão procura a chave já gravada, e a referência da chave à
 * versão só é cobrada no fim. Os valores vão no texto porque o driver não separa parâmetro em
 * vários comandos; o titular é o identificador que o próprio teste gerou.
 */
function envio(titular: string, finalidade: string, nome: string) {
  const objeto = `o.owner_id = '${titular}' AND o.purpose = '${finalidade}' AND o.original_name = '${nome}'`;
  return `
    INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
      VALUES ('${titular}', gen_random_uuid(), '${finalidade}', '${nome}', now());
    INSERT INTO stored_keys (owner_id, object_id, version_id, storage_key, kind)
      SELECT o.owner_id, o.id, gen_random_uuid(), gen_random_uuid(), 'arrival'
        FROM stored_objects o WHERE ${objeto};
    INSERT INTO stored_versions (owner_id, id, object_id, sequence, operation_id, original_name,
        arrival_key, declared_size, declared_sha256, created_at, expires_at)
      SELECT k.owner_id, k.version_id, k.object_id, 1, gen_random_uuid(), o.original_name,
             k.storage_key, 1, decode(repeat('ab', 32), 'hex'), now(), now() + interval '10 minutes'
        FROM stored_keys k JOIN stored_objects o ON o.owner_id = k.owner_id AND o.id = k.object_id
       WHERE ${objeto};`;
}

/** `$1` é o titular. */
const EXEMPLARES = [
  `INSERT INTO account_profiles (owner_id, display_name) VALUES ($1, 'Pessoa sintética')
     ON CONFLICT DO NOTHING`,
  `INSERT INTO connection_account_deletions (owner_id, started_at) VALUES ($1, now())`,
  `INSERT INTO module_settings (owner_id, id, module, hidden, disabled, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'habitos', true, false, now(), now(), 'web')`,
  `INSERT INTO projects (owner_id, id, name, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'Projeto sintético', now(), now(), 'web')`,
  `INSERT INTO project_tasks (owner_id, task_id, project_id, version, changed_at, changed_channel)
     SELECT t.owner_id, t.id, p.id, 1, now(), 'web' FROM tasks t JOIN projects p USING (owner_id)
      WHERE t.owner_id = $1 LIMIT 1`,
  `INSERT INTO appearance (owner_id, theme, transparency, reduce_motion, version, changed_at, changed_channel)
     VALUES ($1, 'grafite', false, true, 2, now(), 'web') ON CONFLICT DO NOTHING`,
  `INSERT INTO policy_acceptances (owner_id, document, text_version) VALUES ($1, 'termos', 1)
     ON CONFLICT DO NOTHING`,
  `INSERT INTO draft_keys (owner_id, browser_hash, key_bytes, trusted, expires_at)
     VALUES ($1, repeat('a', 43), decode(repeat('ab', 32), 'hex'), true, now() + interval '1 day')`,
  `INSERT INTO activity_private.useful_activity (owner_id, day, series)
     VALUES ($1, (now() AT TIME ZONE 'UTC')::date, repeat('a', 64)) ON CONFLICT DO NOTHING`,
  `INSERT INTO activity_private.test_accounts (owner_id) VALUES ($1)`,
  `UPDATE account_profiles p
      SET photo_id = (SELECT id FROM stored_objects WHERE owner_id = $1 AND purpose = 'foto_perfil'),
          panel_cover_id = (SELECT id FROM stored_objects WHERE owner_id = $1 AND purpose = 'capa_painel')
    WHERE p.owner_id = $1`,
  `INSERT INTO operation_diagnostics.account_usage (day, account_ref, event, count)
     SELECT current_date, diagnostic_ref, 'consulta', 1 FROM accounts WHERE owner_id = $1
     ON CONFLICT DO NOTHING`,
  `INSERT INTO works (owner_id, id, version, kind, title, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 1, 'book', 'Livro sintético', now(), now(), 'web')`,
  `INSERT INTO progress_entries (owner_id, version, work_id, page_limit, page, read_on, created_at,
       changed_at, changed_channel)
     SELECT owner_id, 1, id, page_limit, 10, current_date, now(), now(), 'web' FROM works WHERE owner_id = $1`,
  `INSERT INTO agenda_events (owner_id, id, version, definition, first_on, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 1, '{}', '2026-03-18', now(), now(), 'web')`,
  `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
     VALUES ($1, gen_random_uuid(), 'ensaio', 'tarefa', gen_random_uuid(), now())`,
  `INSERT INTO task_positions (owner_id, task_id, position)
     SELECT owner_id, id, repeat('4', 32) FROM tasks WHERE owner_id = $1`,
  `INSERT INTO external_operations (owner_id, id, kind, provider, connection_id, content,
       changed_channel, changed_at, proposed_at)
     VALUES ($1, gen_random_uuid(), 'enviar', 'simulado', gen_random_uuid(), '{}', 'web', now(), now())`,
  `INSERT INTO account_exports (owner_id, id, requested_at, source_plan)
     VALUES ($1, gen_random_uuid(), now(), ARRAY['identidade:perfil'])`,
  `INSERT INTO account_export_files (owner_id, export_id, attempt_id, kind, source, position, size)
     SELECT owner_id, id, gen_random_uuid(), 'fragment', 0, 1, 1 FROM account_exports WHERE owner_id = $1`,
  `INSERT INTO account_export_file_plan (owner_id, export_id, position, metadata)
     SELECT owner_id, id, 1, '{"name":"arquivo sintético"}' FROM account_exports WHERE owner_id = $1`,
  `INSERT INTO ai_permissions (owner_id, id, source_module, policy, enabled, version, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'tarefas', 'prova', TRUE, 1, now(), 'web')`,
  `INSERT INTO assistant_proposals (owner_id, id, origin, action, risk, input, dedupe_key, title,
       destination, state, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'assistente', 'tarefas.criar', 'reversivel', '{}',
       'ensaio', 'Proposta sintética', 'Tarefas', 'pendente', now(), now(), 'assistente')`,
  `INSERT INTO study_courses (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 1, '{"name":"Curso sintético","project_id":null,"notebook_id":null,"subjects":[]}',
       false, now(), now(), 'web')`,
  `INSERT INTO study_preferences (owner_id, selected, version, changed_at, changed_channel)
     SELECT owner_id, id, 2, now(), 'web' FROM study_courses WHERE owner_id = $1 LIMIT 1`,
  `INSERT INTO study_plans (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
     SELECT owner_id, id, 1, '{}', false, now(), now(), 'web' FROM study_courses WHERE owner_id = $1 LIMIT 1`,
  `INSERT INTO ai_usage (owner_id, id, month, requested_at, sources, reserved_cents, tokens, cost_cents)
     VALUES ($1, gen_random_uuid(), '2026-03', now(), ARRAY['modulo:tarefas'], 1, 15, 1)`,
  `INSERT INTO habits (owner_id, id, name, started_on, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'Hábito sintético', '2026-03-18', now(), now(), 'web')`,
  `INSERT INTO habit_goals (owner_id, habit_id, effective_from, weekly_target)
     SELECT owner_id, id, '2026-03-16', 3 FROM habits WHERE owner_id = $1`,
  `INSERT INTO habit_marks (owner_id, habit_id, marked_on, created_at)
     SELECT owner_id, id, '2026-03-18', now() FROM habits WHERE owner_id = $1`,
  `INSERT INTO habit_pauses (owner_id, habit_id, reason, starts_on)
     SELECT owner_id, id, 'pause', '2026-03-19' FROM habits WHERE owner_id = $1`,
  `INSERT INTO captures (owner_id, id, version, content, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 1, 'Captura sintética', now(), now(), 'web')`,
  `INSERT INTO notebooks (owner_id, id, version, name, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 1, 'Caderno sintético', now(), now(), 'web')`,
  `INSERT INTO notes (owner_id, id, version, notebook_id, title, content, first_line, created_at,
       changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), 1, id, 'Nota sintética', '{"version":1,"blocks":[]}', '', now(), now(), 'web'
       FROM notebooks WHERE owner_id = $1`,
  `INSERT INTO project_links (owner_id, id, project_id, kind, target_id, created_at, changed_at,
       changed_channel)
     SELECT p.owner_id, gen_random_uuid(), p.id, 'nota', n.id, now(), now(), 'web'
       FROM projects p JOIN notes n USING (owner_id) WHERE p.owner_id = $1 LIMIT 1`,
  `INSERT INTO note_versions (owner_id, id, version, note_id, title, content, written_channel,
       created_at, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), 1, id, 'Versão sintética', '{}', 'web', now(), now(), 'web'
       FROM notes WHERE owner_id = $1`,
  `INSERT INTO notices (owner_id, id, item_type, item_id, mark, due_at, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'tarefa', gen_random_uuid(), '2026-03-18T09:00|na_hora',
             '2026-03-18T12:00:00Z', now(), now(), 'web')`,
  `INSERT INTO notice_choices (owner_id, item_id, item_type, lead, chosen_at, changed_channel)
     SELECT owner_id, item_id, item_type, 'na_hora', now(), 'web' FROM notices WHERE owner_id = $1`,
  `INSERT INTO notice_types (owner_id, id, item_type, enabled, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'tarefa', TRUE, now(), 'web')`,
  `INSERT INTO bills (owner_id, id, name, amount_cents, due_on, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'Energia sintética', 14800, '2026-03-18', now(), now(), 'web')`,
  `INSERT INTO bill_series (owner_id, id, name, amount_cents, direction, frequency, starts_on,
       month_day, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'Internet sintética', 11990, 'pagar', 'mensal', '2026-03-18', 18, now(), now(), 'web')`,
  `INSERT INTO bill_payments (owner_id, id, bill_id, amount_cents, paid_on, created_at)
     SELECT owner_id, gen_random_uuid(), id, amount_cents, '2026-03-17', now() FROM bills WHERE owner_id = $1`,
  `INSERT INTO bank_accounts (owner_id, id, name, kind, initial_cents, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'Corrente sintética', 'corrente', 100000, now(), now(), 'web')`,
  `INSERT INTO ledger_entries (owner_id, id, kind, amount_cents, occurred_on, description,
       account_id, origin, created_at, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), 'saida', 5000, '2026-03-17', 'Almoço sintético', id, 'manual', now(), now(), 'web'
       FROM bank_accounts WHERE owner_id = $1`,
  `INSERT INTO budgets (owner_id, id, month, limits, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), '2026-03', '{"moradia": 90000}', now(), now(), 'web')`,
  `INSERT INTO savings_goals (owner_id, id, name, target_cents, due_on, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'Meta sintética', 100000, '2026-12-31', now(), now(), 'web')`,
  `INSERT INTO goal_contributions (owner_id, id, goal_id, amount_cents, contributed_on, created_at,
       changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), id, 5000, '2026-03-17', now(), now(), 'web'
       FROM savings_goals WHERE owner_id = $1`,
  `INSERT INTO credit_cards (owner_id, id, name, closing_day, due_day, created_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'Cartão sintético', 25, 5, now(), now(), 'web')`,
  `INSERT INTO card_purchases (owner_id, id, card_id, description, category, amount_cents,
       installments, bought_on, created_at, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), id, 'Compra sintética', 'outros', 30000, 1, '2026-03-10', now(), now(), 'web'
       FROM credit_cards WHERE owner_id = $1`,
  `INSERT INTO card_items (owner_id, id, card_id, purchase_id, kind, installment, installments,
       description, category, amount_cents, invoice_month, closes_on, due_on, occurred_on,
       created_at, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), card_id, id, 'parcela', 1, 1, description, category,
            amount_cents, '2026-04', '2026-03-25', '2026-04-05', bought_on, now(), now(), 'web'
       FROM card_purchases WHERE owner_id = $1`,
  `INSERT INTO card_payments (owner_id, id, card_id, ledger_id, linked, amount_cents, paid_on,
       created_at, changed_at, changed_channel)
     SELECT c.owner_id, gen_random_uuid(), c.id, l.id, TRUE, 5000, l.occurred_on, now(), now(), 'web'
       FROM credit_cards c JOIN ledger_entries l USING (owner_id) WHERE c.owner_id = $1 LIMIT 1`,
  `INSERT INTO card_payment_parts (owner_id, payment_id, invoice_month, category, amount_cents)
     SELECT owner_id, id, '2026-04', 'outros', amount_cents FROM card_payments WHERE owner_id = $1`,
  `INSERT INTO money_preferences (owner_id, version, hidden, changed_at, changed_channel)
     VALUES ($1, 2, TRUE, now(), 'web') ON CONFLICT DO NOTHING`,
  `INSERT INTO vaults (owner_id, id, vault_id, version, format, state, kdf, password_salt,
       password_envelope, password_verifier_hash, recovery_envelope, recovery_verifier_hash,
       key_proof_hash, pass_proof_hash, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), gen_random_uuid(), 1, 1, 'unconfirmed', '{}',
       decode(repeat('00', 16), 'hex'), '\\x01'::bytea || decode(repeat('00', 60), 'hex'),
       decode(repeat('00', 32), 'hex'), '\\x01'::bytea || decode(repeat('00', 60), 'hex'),
       decode(repeat('00', 32), 'hex'), decode(repeat('00', 32), 'hex'),
       decode(repeat('00', 32), 'hex'), now(), 'web')`,
  `INSERT INTO vault_retired_ids (owner_id, vault_id) VALUES ($1, gen_random_uuid())`,
  `INSERT INTO connections (owner_id, id, service, external_id, label, connected_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'google', 'conta-' || $1::uuid::text, 'Conta sintética', now(), now(), 'web')`,
  `INSERT INTO connection_permissions (owner_id, connection_id, permission)
     SELECT owner_id, id, 'consultar_calendarios' FROM connections WHERE owner_id = $1`,
  `INSERT INTO google_calendars (owner_id, id, connection_id, external_id, name, visible, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), id, 'calendario', 'Calendário sintético', true, now(), 'web'
       FROM connections WHERE owner_id = $1`,
  `INSERT INTO google_events (owner_id, id, calendar_id, external_id, title, start_day, end_day, changed_at)
     SELECT owner_id, gen_random_uuid(), id, 'evento', 'Evento sintético', '2026-03-16', '2026-03-17', now()
       FROM google_calendars WHERE owner_id = $1`,
  `INSERT INTO google_event_loads (owner_id, calendar_id, generation, connection_generation,
       full_reload, since_at, page_token, payload, started_at)
     SELECT owner_id, id, gen_random_uuid(), 1, true, now(), 'pagina', '[]'::jsonb, now()
       FROM google_calendars WHERE owner_id = $1`,
  `INSERT INTO connection_request_starts (owner_id, id, session_hash, created_at)
     VALUES ($1, gen_random_uuid(), decode(repeat('34', 32), 'hex'), now())`,
  `INSERT INTO connection_requests (owner_id, id, service, connection_id, state_hash, session_hash, created_at, expires_at)
     SELECT owner_id, gen_random_uuid(), service, id, decode(md5($1::uuid::text) || md5($1::uuid::text), 'hex'),
            decode(repeat('34', 32), 'hex'), now(), now() + interval '10 minutes'
       FROM connections WHERE owner_id = $1`,
  `INSERT INTO connection_revocations (owner_id, id, service, external_id)
     VALUES ($1, gen_random_uuid(), 'agenda-simulada', 'outra-conta-sintetica')`,
  `INSERT INTO connection_private.connection_secrets (owner_id, id, key_number, sealed)
     SELECT owner_id, id, 1, decode(repeat('ab', 32), 'hex') FROM connections WHERE owner_id = $1
     UNION ALL
     SELECT owner_id, id, 1, decode(repeat('cd', 32), 'hex') FROM connection_revocations WHERE owner_id = $1`,
  `INSERT INTO identity."oauthConsent" ("clientId", "userId", scopes, "createdAt", "updatedAt")
     SELECT "clientId", $1, '[]', now(), now() FROM identity."oauthClient" ORDER BY "clientId" LIMIT 1`,
  `INSERT INTO identity.client_capability (owner_id, client_id, capability)
     VALUES ($1, 'app-mac', 'tarefas:ler') ON CONFLICT DO NOTHING`,
  `INSERT INTO identity.approved_client_capability (owner_id, client_id, capability)
     VALUES ($1, 'app-mac', 'tarefas:ler') ON CONFLICT DO NOTHING`,
  `INSERT INTO identity.agent_call_rate (owner_id, client_id, minute_start, minute_calls, day, day_calls)
     VALUES ($1, 'app-mac', now(), 1, current_date, 1) ON CONFLICT DO NOTHING`,
  `INSERT INTO identity.password_recovery (token_hash, owner_id, expires_at)
     VALUES (left(md5($1::uuid::text) || md5($1::uuid::text), 43), $1, now() + interval '1 hour')`,
  `INSERT INTO identity.email_confirmation (owner_id, token_hash, code_hash, address_hash, created_at, expires_at)
     VALUES ($1, left(md5($1::uuid::text || 't') || md5($1::uuid::text), 43), repeat('d', 43), repeat('e', 43),
             now(), now() + interval '1 hour')`,
  `INSERT INTO identity.pending_email_change (owner_id, address, requested_at)
     VALUES ($1, $1::uuid::text || '@sintetico.invalid', now())`,
  `INSERT INTO identity.separated_access (user_id, separated_at, expires_at)
     VALUES ($1, now(), now() + interval '30 days')`,
  `INSERT INTO identity.unconfirmed_recovery (token_hash, owner_id, address_hash, expires_at)
     VALUES (left(md5($1::uuid::text || 'u') || md5($1::uuid::text), 43), $1, repeat('e', 43), now() + interval '1 hour')`,
  `INSERT INTO identity.email_outbox (id, owner_id, kind, address_hash, sealed, next_attempt_at, expires_at)
     VALUES (gen_random_uuid(), $1, 'recuperacao', repeat('e', 43), decode('00', 'hex'), now(),
             now() + interval '1 hour')`,
  `INSERT INTO work_notes (owner_id, id, version, work_id, note_id, created_at, changed_at,
       changed_channel)
     SELECT w.owner_id, gen_random_uuid(), 1, w.id, n.id, now(), now(), 'web'
       FROM works w JOIN notes n USING (owner_id) WHERE w.owner_id = $1 LIMIT 1`,
  `INSERT INTO search_entries (owner_id, entity_type, entity_id, title_words, words, changed_at)
     VALUES ($1, 'tarefa', gen_random_uuid(), 'sintetica', 'sintetica', now()) ON CONFLICT DO NOTHING`,
  `INSERT INTO search_recents (owner_id, id, entity_type, entity_id, opened_at)
     VALUES ($1, gen_random_uuid(), 'tarefa', gen_random_uuid(), now())`,
  // O ClickUp fica no fim: os exemplares de cima valem para as conexões que já existem.
  `INSERT INTO connections (owner_id, id, service, external_id, label, connected_at, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'clickup', 'clickup-' || $1::uuid::text, 'Conta sintética', now(), now(), 'web')`,
  `INSERT INTO clickup_task_links (owner_id, id, workspace_id, external_id)
     VALUES ($1, gen_random_uuid(), 'espaco', 'tarefa')`,
  `INSERT INTO clickup_private_notes (owner_id, task_id, version, text, changed_at, changed_channel)
     SELECT owner_id, id, 1, 'Anotação sintética', now(), 'web' FROM clickup_task_links WHERE owner_id = $1`,
  `INSERT INTO clickup_task_positions (owner_id, task_id, position)
     SELECT owner_id, id, repeat('a', 32) FROM clickup_task_links WHERE owner_id = $1`,
  `INSERT INTO clickup_task_access (owner_id, task_id, connection_id, content)
     SELECT l.owner_id, l.id, c.id, '{}' FROM clickup_task_links l JOIN connections c USING (owner_id)
      WHERE l.owner_id = $1 AND c.service = 'clickup'`,
  `INSERT INTO clickup_catalog (owner_id, id, connection_id, workspace_id, kind, external_id, space_id,
       name, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), id, 'espaco', 'list', 'lista', 'area', 'Lista sintética', now(), 'web'
       FROM connections WHERE owner_id = $1 AND service = 'clickup'`,
  `INSERT INTO clickup_loads (owner_id, id, connection_id, workspace_id, generation, assignee_id,
       selected_lists, closed_since, started_at)
     SELECT owner_id, gen_random_uuid(), id, 'espaco', 1, 'pessoa', '[]', now(), now()
       FROM connections WHERE owner_id = $1 AND service = 'clickup'`,
  `INSERT INTO clickup_load_items (owner_id, connection_id, workspace_id, external_id, content)
     SELECT owner_id, connection_id, workspace_id, 'tarefa', '{}' FROM clickup_loads WHERE owner_id = $1`,
  `INSERT INTO clickup_discoveries (owner_id, id, connection_id, generation, started_at)
     SELECT owner_id, gen_random_uuid(), id, 1, now()
       FROM connections WHERE owner_id = $1 AND service = 'clickup'`,
  `INSERT INTO clickup_status_groups (owner_id, id, connection_id, workspace_id, original_status,
       local_group, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), id, 'espaco', 'fazendo', 'in_progress', now(), 'web'
       FROM connections WHERE owner_id = $1 AND service = 'clickup'`,
  `INSERT INTO agenda_google_preferences (owner_id, version, changed_at, changed_channel)
     VALUES ($1, 2, now(), 'web')`,
  `INSERT INTO panel_profiles (owner_id, state, version, changed_at, changed_channel)
     VALUES ($1, '{}', 2, now(), 'web')`,
  `INSERT INTO statement_import_maps (owner_id, account_id, mapping, changed_at)
     SELECT owner_id, id, '{}', now() FROM bank_accounts WHERE owner_id = $1`,
  `INSERT INTO statement_import_batches (owner_id, id, account_id, created_at, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), id, now(), now(), 'web' FROM bank_accounts WHERE owner_id = $1`,
  `INSERT INTO statement_import_rows (owner_id, batch_id, account_id, row_number, occurred_on,
       description, amount_cents, occurrence, action)
     SELECT owner_id, id, account_id, 1, current_date, 'Descrição sintética', -100, 1, 'create'
       FROM statement_import_batches WHERE owner_id = $1`,
  // Por último: apoiam-se nas conexões, no calendário e no vínculo do ClickUp de cima.
  ...EXEMPLARES_COMPARTILHADOS,
  ...EXEMPLARES_DO_ESTUDO,
];

/** Sem titular por desenho: a fila de arquivos a remover e os clientes, que são do serviço. */
const SEM_LINHA_DA_PESSOA = new Set([
  "public.account_erasures",
  "storage_private.removal_queue",
  'identity."oauthClient"',
]);

async function semear(pessoa: Pessoa) {
  const criada = await pessoa.comando("criarTarefa", {
    entity_id: ambiente.novoId(),
    changes: {
      title: { next: "Tarefa sintética" },
      description: { next: "" },
      due_on: { next: null },
    },
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  await mac(ambiente).entrar(pessoa);
  // Antes dos exemplares, que ligam o perfil a estes dois.
  await ambiente.comoAdmin(envio(pessoa.titular, "foto_perfil", "retrato-sintetico.png"));
  await ambiente.comoAdmin(envio(pessoa.titular, "capa_painel", "capa-sintetica.png"));
  for (const sql of EXEMPLARES) await ambiente.comoAdmin(sql, [pessoa.titular]);
  // O documento do Drive e a reunião dele, ligados como a publicação os deixa.
  await semearTranscricao((texto, valores) => ambiente.comoAdmin(texto, valores), pessoa.titular);
}

/** Toda tabela do banco, para varrer por texto: coluna nova ou tabela nova entra sozinha. */
const tabelas = async () =>
  await ambiente.comoAdmin<{ tabela: string; comTitular: boolean }>(
    `SELECT format('%I.%I', n.nspname, c.relname) AS tabela,
              EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND NOT a.attisdropped
                       AND a.attname IN ('owner_id', 'userId', 'user_id', 'account_ref')) AS "comTitular"
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND left(n.nspname, 3) <> 'pg_'
          AND n.nspname NOT IN ('information_schema', 'recovery')
        ORDER BY 1`,
  );

/** As linhas que dizem o valor: o titular, ou a referência com que o consumo dele é contado. */
async function linhasDe(valor: string) {
  const achadas: Record<string, string[]> = {};
  for (const { tabela } of await tabelas()) {
    const linhas = await ambiente.comoAdmin<{ linha: string }>(
      `SELECT t::text AS linha FROM ${tabela} t WHERE position($1 in t::text) > 0 ORDER BY 1`,
      [valor],
    );
    if (linhas.length) achadas[tabela] = linhas.map(({ linha }) => linha);
  }
  return achadas;
}

it("não sobra nada de A, e B fica igual, linha por linha", { timeout: 60_000 }, async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await semear(a);
  await semear(b);
  // Abre a transação de exclusão sintética para provar a política antes do fluxo completo.
  await ambiente.comoAdmin(
    `INSERT INTO account_erasures (owner_id, reason, started_at, retry_at) VALUES ($1, 'pedido', now(), now())`,
    [a.titular],
  );
  // A mesma transação consegue atualizar sua própria linha: a recusa seguinte é da política.
  const controle = await transacaoDaExclusao(ambiente.banco, a.titular, "app_eraser", (banco) =>
    sql<{ owner_id: string }>`UPDATE meeting_search_entries SET owner_id = ${a.titular}
      WHERE owner_id = ${a.titular} RETURNING owner_id`.execute(banco),
  );
  expect(controle.rows).toEqual([{ owner_id: a.titular }]);
  // O papel da exclusão não pode transferir a fala indexada de A para B.
  await expect(
    transacaoDaExclusao(ambiente.banco, a.titular, "app_eraser", (banco) =>
      sql`UPDATE meeting_search_entries SET owner_id = ${b.titular}
          WHERE owner_id = ${a.titular}`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await ambiente.comoAdmin("DELETE FROM account_erasures WHERE owner_id = $1", [a.titular]);

  const referencia = async (pessoa: Pessoa) => {
    const [conta] = await ambiente.comoAdmin<{ ref: string }>(
      "SELECT diagnostic_ref::text AS ref FROM accounts WHERE owner_id = $1",
      [pessoa.titular],
    );
    return (conta as { ref: string }).ref;
  };
  const [refDeA, refDeB] = [await referencia(a), await referencia(b)];
  const antesDeA = { ...(await linhasDe(refDeA)), ...(await linhasDe(a.titular)) };
  const semExemplar = (await tabelas())
    .filter(({ tabela, comTitular }) => comTitular && !SEM_LINHA_DA_PESSOA.has(tabela))
    .map(({ tabela }) => tabela)
    .filter((tabela) => !antesDeA[tabela]);
  expect(semExemplar).toEqual([]);
  const antesDeB = await linhasDe(b.titular);
  // Há índice nas duas contas antes da exclusão; a prova não pode passar por tabela vazia.
  expect(antesDeA["public.meeting_search_entries"]).toHaveLength(1);
  expect(antesDeB["public.meeting_search_entries"]).toHaveLength(1);
  const consumoDeB = await linhasDe(refDeB);
  // Retratos, capas, documentos e exportações: tudo o que tem chave no armazenamento.
  const chaves = (
    await ambiente.comoAdmin<{ chave: string }>(
      `SELECT storage_key AS chave FROM stored_keys WHERE owner_id = $1
       UNION SELECT id FROM account_export_files WHERE owner_id = $1`,
      [a.titular],
    )
  ).map(({ chave }) => chave);
  expect(chaves.length).toBeGreaterThan(1);

  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [a.titular, ambiente.relogio.agora()],
  );
  const eliminacao = criarEliminacao({
    ...ambiente.fontes,
    registrar: () => {},
    registroDeExclusoes: simularRegistroDeExclusoes(),
  });
  ambiente.relogio.avancar(7 * DIA + 60_000);
  await eliminacao.executar();
  // As conexões sintéticas não têm provedor: a revogação esgota o prazo dela.
  ambiente.relogio.avancar(7 * DIA + 60_000);
  await eliminacao.executar();

  expect(await linhasDe(a.titular)).toEqual({});
  expect(
    await ambiente.comoAdmin(
      "SELECT owner_id FROM meeting_search_entries WHERE owner_id IN ($1, $2) ORDER BY owner_id",
      [a.titular, b.titular],
    ),
  ).toEqual([{ owner_id: b.titular }]);
  // Saem pela fila de remoção, que repete o que o armazenamento recusar.
  expect(
    await ambiente.comoAdmin(
      "SELECT owner_id FROM storage_private.removal_queue WHERE storage_key = ANY($1::uuid[])",
      [chaves],
    ),
  ).toEqual(chaves.map(() => ({ owner_id: null })));
  expect(await linhasDe(b.titular)).toEqual(antesDeB);
  expect(await linhasDe(refDeB)).toEqual(consumoDeB);
  // O consumo fica na referência trocada até vencer, sem nada que a ligue de volta a alguém.
  const comAReferencia = Object.keys(await linhasDe(refDeA));
  expect(comAReferencia).toContain("operation_diagnostics.account_usage");
  expect(comAReferencia.filter((tabela) => !tabela.startsWith("operation_diagnostics."))).toEqual(
    [],
  );
});
