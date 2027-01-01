/**
 * A massa sintética que a recuperação e a exclusão da conta semeiam igual, para uma tabela nova
 * entrar nas duas de uma vez. A cópia, a restauração e a exclusão são conferidas linha a linha:
 * tabela vazia passaria sem provar nada.
 */
import transcricaoSintetica from "../../../contracts/timbro/v1/transcricao.exemplo.json" with {
  type: "json",
};

/** Entradas válidas para consultas cujo contrato não se reduz a tipos JSON simples. */
export function entradaSinteticaDaConsulta(
  nome: string,
  id: string,
): Record<string, unknown> | null {
  switch (nome) {
    case "previaDoPlano":
      return {
        pedido: JSON.stringify({
          course_id: id,
          subject_id: id,
          exam_on: "2026-03-20",
          minutes_per_day: 30,
          weekdays: [1],
          from: 540,
          to: 600,
          removed: [],
          plan_id: null,
        }),
      };
    case "mesDaAgenda":
    case "semanaDaAgenda":
      return { date: "2026-03-16" };
    case "previaDosAvisos":
      return { fuso: "America/Sao_Paulo" };
    case "transcricaoDaOcorrencia":
      return { calendario: id, ocorrencia: "ocorrencia-sintetica" };
    case "trechosDaTranscricao":
      return { id, offset: 0 };
    case "candidatosDeVinculoDeTranscricao":
    case "detalheDaTranscricao":
    case "resumoDaReuniao":
    case "sugestoesDaReuniao":
      return { id };
    default:
      return null;
  }
}

/** A conexão entra nessa tabela durante a exclusão; sua linha pertence à conta. */
export async function semearExclusaoDasConexoes(sql: Executar, titular: string) {
  await sql(
    `INSERT INTO connection_account_deletions (owner_id, started_at)
    VALUES ($1, now()) ON CONFLICT (owner_id) DO NOTHING`,
    [titular],
  );
}

/** Marcador sintético independente de uma transcrição, para provar a separação dos titulares. */
export const EXEMPLAR_DE_RETIRADA = `INSERT INTO meeting_withdrawals (owner_id, session_id, withdrawn_at)
  VALUES ($1, gen_random_uuid(), now())`;

/** O estudo que conta no hábito, com o curso e o hábito de que depende. Só da conta `$1`. */
export const EXEMPLARES_DO_ESTUDO: readonly string[] = [
  `INSERT INTO study_courses (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
     SELECT a.owner_id, gen_random_uuid(), 1, '{"name":"Curso sintético","project_id":null,"notebook_id":null,"subjects":[]}', false, now(), now(), 'web'
       FROM accounts a WHERE a.owner_id = $1
        AND NOT EXISTS (SELECT 1 FROM study_courses c WHERE c.owner_id = a.owner_id)`,
  `INSERT INTO habits (owner_id, id, name, started_on, created_at, changed_at, changed_channel)
     SELECT a.owner_id, gen_random_uuid(), 'Hábito sintético', '2026-03-18', now(), now(), 'web'
       FROM accounts a WHERE a.owner_id = $1
        AND NOT EXISTS (SELECT 1 FROM habits h WHERE h.owner_id = a.owner_id)`,
  `INSERT INTO study_sessions (owner_id, id, version, state, created_at, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), 1, json_build_object(
       'course_id', id, 'subject_id', gen_random_uuid(), 'lesson_id', NULL, 'plan_id', NULL,
       'planned_id', NULL, 'day', '2026-03-16', 'status', 'concluida', 'accumulated_ms', 0,
       'started_at', NULL, 'minutes', 30, 'note', 'Sintética')::text,
       now(), now(), 'web' FROM study_courses WHERE owner_id = $1 ORDER BY id LIMIT 1`,
  `INSERT INTO habit_contributions
       (owner_id, reference, habit_id, day, source, created_at, changed_at)
     SELECT owner_id, gen_random_uuid(), id, '2026-03-19', 'study', now(), now()
       FROM habits WHERE owner_id = $1 ORDER BY id LIMIT 1`,
  `INSERT INTO study_habit_links (owner_id, course_id, habit_id, changed_at, changed_channel)
     SELECT c.owner_id, c.id, h.id, now(), 'web'
       FROM study_courses c JOIN habits h ON h.owner_id = c.owner_id
      WHERE c.owner_id = $1 ORDER BY c.id, h.id LIMIT 1
     ON CONFLICT DO NOTHING`,
];

type Executar = (texto: string, valores?: unknown[]) => Promise<unknown>;

/** As duas linhas de cada titular para provar cópia, isolamento e exclusão. */
export const EXEMPLARES_DO_ASSISTENTE: readonly string[] = [
  `INSERT INTO assistant_conversations
    (owner_id,id,question,state,response,created_at,changed_at,changed_channel)
    VALUES ($1,gen_random_uuid(),'Pergunta sintética','respondida',
      '{"texto":"Resposta sintética","referencias":[],"contagem":null}',now(),now(),'assistente')`,
  `INSERT INTO assistant_conversation_withdrawals (owner_id,conversation_id,withdrawn_at,recorded_at)
    VALUES ($1,gen_random_uuid(),now(),now())`,
];

/** `$1` é o titular, que já tem conexão Google, calendário e vínculo do ClickUp. */
export const EXEMPLARES_COMPARTILHADOS: readonly string[] = [
  `INSERT INTO gmail_drafts (owner_id, id, content, version, changed_at, channel)
    VALUES ($1, gen_random_uuid(), '{"connection":"00000000-0000-4000-8000-000000000001","to":["pessoa@exemplo.invalid"],"cc":[],"subject":"Sintético","body":"Rascunho sintético","attachments":[],"thread":null,"message_id":null,"references":[]}'::jsonb, 1, now(), 'web')`,
  `INSERT INTO project_clickup_tasks (owner_id, task_id, project_id, version, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), id, 1, now(), 'web' FROM projects WHERE owner_id = $1`,
  `INSERT INTO project_delegations (owner_id, id, task_id, connection_id, project_id, recipients, removed_self, created_at, confirmed_at, version)
     SELECT owner_id, gen_random_uuid(), task_id, gen_random_uuid(), project_id, '["Pessoa sintética"]'::jsonb, true, now(), now(), 1 FROM project_clickup_tasks WHERE owner_id = $1`,
  ...EXEMPLARES_DO_ASSISTENTE,
  `INSERT INTO google_drive_items (owner_id, id, connection_id, external_id, created_at, changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), id, 'arquivo-da-copia', now(), now(), 'web'
       FROM connections WHERE owner_id = $1 AND service = 'google'`,
  `INSERT INTO drive_copies (owner_id, id, connection_id, item_id, generation, source_version,
       format, name, object_id, version_id, final_operation_id, status, reason, created_at,
       changed_at, changed_channel)
     SELECT owner_id, gen_random_uuid(), id, gen_random_uuid(), 1, '1', 'original',
       'Cópia sintética.pdf', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'falhou',
       'origem_mudou', now(), now(), 'web'
       FROM connections WHERE owner_id = $1 AND service = 'google'`,
  `INSERT INTO shortcut_choices (owner_id, combos, version, changed_at, changed_channel)
     VALUES ($1, '{"tarefas.nova":null}', 2, now(), 'web')`,
  `INSERT INTO clickup_notice_channels (owner_id, id, connection_id, workspace_id, generation, health, checked_at)
       SELECT owner_id, gen_random_uuid(), id, 'espaco-sintetico', 1, 'active', now()
       FROM connections WHERE owner_id = $1 AND service = 'google'`,
  `INSERT INTO connection_private.connection_secrets (owner_id, id, key_number, sealed)
       SELECT owner_id, id, 1, decode(repeat('ef', 32), 'hex') FROM clickup_notice_channels WHERE owner_id = $1`,
  `INSERT INTO clickup_notice_events (owner_id, channel_id, event_id, task_id, sequence, received_at)
       SELECT owner_id, id, 'aviso-sintetico', 'tarefa-sintetica', 2, now()
       FROM clickup_notice_channels WHERE owner_id = $1`,
  `INSERT INTO clickup_notice_watermarks (owner_id, channel_id, task_id, sequence)
       SELECT owner_id, id, 'tarefa-sintetica', 2 FROM clickup_notice_channels WHERE owner_id = $1`,
  `INSERT INTO clickup_notice_pending (owner_id, channel_id, task_id, sequence)
       SELECT owner_id, id, 'tarefa-sintetica', 2 FROM clickup_notice_channels WHERE owner_id = $1`,
  `INSERT INTO clickup_notice_losses (owner_id, task_id, connection_id, lost_at)
       SELECT l.owner_id, l.id, c.id, now() FROM clickup_task_links l
       JOIN connections c ON c.owner_id = l.owner_id AND c.service = 'google' WHERE l.owner_id = $1`,
  `INSERT INTO vault_items (owner_id, item_id, version, envelope, changed_at, changed_channel)
       VALUES ($1, gen_random_uuid(), 1, decode('01' || repeat('00', 284), 'hex'), now(), 'web')`,
  `INSERT INTO private_access_attempts (owner_id, scope, resource_id, channel, failures)
       VALUES ($1, 'sintetico', gen_random_uuid(), 'senha', 1)`,
  `INSERT INTO private_access_epochs (owner_id, scope, resource_id)
       VALUES ($1, 'sintetico', gen_random_uuid())`,
  `INSERT INTO private_access_passes
       (owner_id, scope, resource_id, generation, epoch, session_hash, pass_hash, expires_at)
       VALUES ($1, 'sintetico', gen_random_uuid(), 1, gen_random_uuid(), repeat('a', 43),
               decode(repeat('ab', 32), 'hex'), now() + interval '5 minutes')`,
  `INSERT INTO meeting_calendar_rules (owner_id,id,calendar_id,enabled,changed_at,changed_channel)
    SELECT owner_id,gen_random_uuid(),id,true,now(),'web' FROM google_calendars WHERE owner_id=$1 LIMIT 1`,
  `INSERT INTO personal_rules (owner_id,id,model,scope,status,armed_at,created_at,changed_at,changed_channel)
    VALUES ($1,gen_random_uuid(),'reunioes.promessas','{"name":"Pessoa sintética"}','ativa',now(),now(),now(),'web')`,
  `INSERT INTO personal_rule_runs (owner_id,id,rule_id,source_id,created_at,changed_at,changed_channel)
    SELECT owner_id,gen_random_uuid(),id,gen_random_uuid(),now(),now(),'trabalho' FROM personal_rules WHERE owner_id=$1`,
  `INSERT INTO personal_rule_items (owner_id,id,rule_id,run_id,key,title,record_id,status,created_at,changed_at,changed_channel)
    SELECT owner_id,gen_random_uuid(),rule_id,id,gen_random_uuid(),'Tarefa sintética',gen_random_uuid(),'criada',now(),now(),'trabalho'
      FROM personal_rule_runs WHERE owner_id=$1`,
  `INSERT INTO meeting_occurrence_refs
    (owner_id,id,rule_id,rule_version,device_id,occurrence_key,occurrence_version,starts_at,ends_at,expires_at)
    SELECT owner_id,gen_random_uuid(),id,version,repeat('a',43),'evento-sintetico','v1',now(),now(),now()+interval '30 days'
    FROM meeting_calendar_rules WHERE owner_id=$1 LIMIT 1`,
];

export async function semearTranscricao(sql: Executar, titular: string) {
  await sql(
    `
    WITH entrada AS (
      INSERT INTO drive_entries (owner_id, id, name, modified_at, channel)
      VALUES ($1, gen_random_uuid(), 'Transcrição sintética da recuperação', now(), 'timbro')
      RETURNING owner_id, id
    ), documento AS (
      INSERT INTO drive_transcripts (owner_id, id, content, stored_size)
      SELECT owner_id, id, $2::jsonb, octet_length($2::text) FROM entrada
      RETURNING owner_id, id
    ), derivados AS (
      INSERT INTO meeting_derivatives (owner_id, id, transcript_id, source_revision, kind, content, created_at)
      SELECT owner_id, gen_random_uuid(), id, 1, 'resumo', '{"pontos":[]}'::jsonb, now() FROM documento
    ), indice_de_falas AS (
      INSERT INTO meeting_search_entries (owner_id, transcript_id, id, source_revision, words)
      SELECT owner_id, id, gen_random_uuid(), 1, ' fala sintetica' FROM documento
    ), estado_do_resumo AS (
      INSERT INTO meeting_summary_state (owner_id, id, source_revision, status, changed_at)
      SELECT owner_id, id, 1, 'pronto', now() FROM documento
    ), estado_das_sugestoes AS (
      INSERT INTO meeting_suggestion_state (owner_id, id, source_revision, status, changed_at)
      SELECT owner_id, id, 1, 'pronto', now() FROM documento
    ), decisao_de_sugestao AS (
      INSERT INTO meeting_suggestion_decisions (owner_id, id, version, transcript_id, utterance_id,
        utterance_print, ordinal, status, source_revision, changed_at, changed_channel)
      SELECT owner_id, gen_random_uuid(), 2, id, 'fala-sintetica', repeat('a', 64), 0, 'recusada', 1,
             now(), 'web' FROM documento
    ), publicacao AS (
      INSERT INTO meeting_publications
        (owner_id, id, session_id, client_id, mode, notice_version, authorized_at, document_id, digest)
      SELECT owner_id, $3, $4, 'timbro-sintetico', 'manual', '1', now(), id,
             decode(repeat('01', 32), 'hex')
      FROM documento
      RETURNING owner_id, client_id, id, document_id
    ), trabalho AS (
      INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
      SELECT owner_id, gen_random_uuid(), 'reunioes', 'transcricao', document_id, now() FROM publicacao
    ), retirada AS (
      INSERT INTO meeting_withdrawals (owner_id, session_id, withdrawn_at)
      SELECT owner_id, gen_random_uuid(), now() FROM publicacao
    )
    INSERT INTO meeting_delivery_keys (owner_id, client_id, id, publication_id, received_at)
    SELECT owner_id, client_id, gen_random_uuid(), id, now() FROM publicacao
  `,
    [
      titular,
      JSON.stringify(transcricaoSintetica),
      transcricaoSintetica.publicationId,
      transcricaoSintetica.sessionId,
    ],
  );
  // O vínculo escolhido à mão, para quem tem calendário.
  await sql(
    `INSERT INTO meeting_event_links
    (owner_id,document_id,calendar_id,occurrence_key,occurrence_version,starts_at,ends_at,changed_at,changed_channel)
    SELECT t.owner_id,t.id,c.id,'evento-sintetico','v1',now(),now(),now(),'web'
    FROM drive_transcripts t JOIN google_calendars c ON c.owner_id=t.owner_id WHERE t.owner_id=$1 LIMIT 1`,
    [titular],
  );
}

/** `titular` recebe o que depende de uma conta certa; o resto vai para a primeira que houver. */
export async function semearExemplares(sql: Executar, titular: string) {
  // As tabelas que a API desse ensaio não aciona ainda precisam de um exemplar.
  for (const texto of [
    `INSERT INTO draft_keys (owner_id, browser_hash, key_bytes, trusted, expires_at)
       SELECT owner_id, repeat('a', 43), decode(repeat('ab', 32), 'hex'), true, now() + interval '1 day'
       FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO activity_private.action_series (series, commands)
       VALUES (repeat('a', 64), ARRAY['criarTarefa'])`,
    `INSERT INTO activity_private.active_people_daily (series, day, active_people)
       VALUES (repeat('a', 64), (now() AT TIME ZONE 'UTC')::date, 1)`,
    `INSERT INTO operation_diagnostics.events (request_id, event, code, observed_at, server_error, record)
       VALUES (gen_random_uuid(), 'consulta', 'indisponivel', now(), true, '{}'::jsonb)`,
    `UPDATE operation_diagnostics.episodes SET active = true WHERE code = 'erros_do_servidor'`,
    `INSERT INTO operation_diagnostics.alerts (code, count, observed_at)
       VALUES ('erros_do_servidor', 5, now())`,
    `INSERT INTO operation_diagnostics.account_usage (day, account_ref, event, count)
       SELECT current_date, diagnostic_ref, 'consulta', 1 FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO operation_diagnostics.usage_totals (day, event, name, module, channel, code, count, duration_ms)
       VALUES (current_date, 'consulta', 'listaSintetica', 'sintetico', 'web', 'ok', 1, 10)`,
    `INSERT INTO identity.jwks ("publicKey", "privateKey", "createdAt")
       VALUES ('chave pública sintética', 'chave privada sintética', now())`,
    `INSERT INTO identity."oauthResource" (identifier, name)
       VALUES ('recurso-sintetico', 'Recurso sintético')`,
    `INSERT INTO identity."oauthClientResource" ("clientId", "resourceId")
       SELECT "clientId", 'recurso-sintetico' FROM identity."oauthClient"`,
    `INSERT INTO identity."oauthConsent" ("clientId", "userId", scopes, "createdAt", "updatedAt")
       SELECT "clientId", (SELECT owner_id FROM accounts ORDER BY owner_id LIMIT 1), '[]', now(), now()
         FROM identity."oauthClient"`,
    `INSERT INTO identity."oauthClientAssertion" ("expiresAt") VALUES (now() + interval '1 hour')`,
    `INSERT INTO identity.password_recovery (token_hash, owner_id, expires_at)
       SELECT repeat('r', 43), owner_id, now() + interval '1 hour'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.email_confirmation
       (owner_id, token_hash, code_hash, address_hash, created_at, expires_at)
       SELECT owner_id, repeat('c', 43), repeat('d', 43), repeat('e', 43), now(), now() + interval '1 hour'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.email_delivery_rate (address_hash, kind, created_at)
       VALUES (repeat('e', 43), 'confirmacao', now())`,
    `INSERT INTO identity.pending_email_change (owner_id, address, requested_at)
       SELECT owner_id, 'novo@sintetico.invalid', now() FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.separated_access (user_id, separated_at, expires_at)
       SELECT owner_id, now(), now() + interval '30 days' FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.unconfirmed_recovery (token_hash, owner_id, address_hash, expires_at)
       SELECT repeat('u', 43), owner_id, repeat('e', 43), now() + interval '1 hour'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.email_outbox
         (id, owner_id, kind, address_hash, sealed, next_attempt_at, expires_at)
       SELECT gen_random_uuid(), owner_id, 'recuperacao', repeat('e', 43), decode('00', 'hex'),
         now(), now() + interval '1 hour' FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.email_sent (id, address_hash, kind, sent_at)
       VALUES (gen_random_uuid(), repeat('e', 43), 'recuperacao', now())`,
    `INSERT INTO identity.email_suppression (address_hash, reason, expires_at)
       VALUES (repeat('s', 43), 'devolvido', now() + interval '1 day')`,
    `INSERT INTO identity.email_count (day, outcome, total) VALUES ('2026-03-16', 'enviado', 1)`,
    `INSERT INTO operation_switches.changes (kind, target, enabled, note, changed_by)
       VALUES ('module', 'agenda', true, 'ensaio sintetico', 'responsavel')`,
    `INSERT INTO operation_switches.overdue_alerts (change_id, alerted_at)
       SELECT id, now() FROM operation_switches.changes LIMIT 1`,
    `INSERT INTO account_erasures (owner_id, reason, started_at, retry_at)
       SELECT owner_id, 'pedido', now(), now() FROM accounts ORDER BY owner_id DESC LIMIT 1`,
    `INSERT INTO identity.deleted_account_tokens (token_hash, expires_at)
       VALUES (repeat('t', 43), now() + interval '1 day')`,
    `INSERT INTO identity.password_attempt (id, account_hash, group_hash, network_hash, created_at, outcome)
       VALUES (gen_random_uuid(), repeat('a', 43), repeat('g', 43), repeat('b', 43), now(), 'failed')`,
    `INSERT INTO identity.password_denial (subject_hash, attempts, expires_at)
       VALUES (repeat('a', 43), 1, now() + interval '15 minutes')`,
    `INSERT INTO identity.used_challenge (proof_hash, expires_at)
       VALUES (repeat('p', 43), now() + interval '5 minutes')`,
    `INSERT INTO identity.recovery_rate_limit (subject_hash, accepted_at, attempts, allowed, expires_at)
       VALUES (repeat('h', 43), ARRAY[now()], 1, true, now() + interval '1 hour')`,
    `INSERT INTO identity.recovery_network_rate_limit (scope, subject_hash, window_end, attempts)
       VALUES ('network', repeat('q', 43), now() + interval '1 hour', 1)`,
    `INSERT INTO identity.registration_rate_limit (scope, subject_hash, window_end, attempts)
       VALUES ('network', repeat('n', 43), now() + interval '1 hour', 1)`,
    `INSERT INTO identity.answered_consent (request_hash, expires_at)
       VALUES (repeat('a', 43), now() + interval '10 minutes')`,
    `INSERT INTO identity.agent_call_rate
       (owner_id, client_id, minute_start, minute_calls, day, day_calls)
       SELECT owner_id, client_id, now(), 1, current_date, 1
         FROM identity.authorized_client ORDER BY owner_id, client_id LIMIT 1`,
    // O aparelho do app, que o ajudante de aparelho autorizado não cria.
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
       SELECT owner_id, 'app-mac', repeat('b', 43), 'Mac sintético', '1.0.0', now()
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO task_positions (owner_id, task_id, position)
       SELECT owner_id, id, repeat('4', 32) FROM tasks ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO study_courses (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, '{"name":"Curso sintético","project_id":null,"notebook_id":null,"subjects":[]}', false, now(), now(), 'web'
         FROM tasks ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO study_preferences (owner_id, selected, version, changed_at, changed_channel)
       SELECT owner_id, id, 2, now(), 'web' FROM study_courses ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO study_plans (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
       SELECT owner_id, id, 1, jsonb_build_object(
         'course_id', id, 'subject_id', gen_random_uuid(), 'exam_on', '2026-03-20',
         'minutes_per_day', 30, 'weekdays', jsonb_build_array(1), 'from', 540, 'to', 600,
         'removed', jsonb_build_array(), 'sessions', jsonb_build_array()
       )::text, false, now(), now(), 'web' FROM study_courses ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO projects (owner_id, id, name, description, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Projeto sintético', 'Descrição sintética', now(), now(), 'web'
         FROM tasks ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO project_tasks (owner_id, task_id, project_id, version, changed_at, changed_channel)
       SELECT t.owner_id, t.id, p.id, 2, now(), 'web'
         FROM tasks t JOIN projects p ON p.owner_id = t.owner_id ORDER BY t.id LIMIT 1`,
    `INSERT INTO project_links
         (owner_id, id, project_id, kind, target_id, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'nota', gen_random_uuid(), now(), now(), 'web'
         FROM projects ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO work_notes
         (owner_id, id, version, work_id, note_id, chapter, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, id, gen_random_uuid(), 4, now(), now(), 'web'
         FROM works ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
       SELECT owner_id, gen_random_uuid(), 'ensaio', 'tarefa', id, now() FROM tasks LIMIT 1`,
    `INSERT INTO external_operations
         (owner_id, id, kind, provider, connection_id, content, changed_channel, changed_at, proposed_at)
       SELECT owner_id, gen_random_uuid(), 'enviar', 'simulado', gen_random_uuid(), '{}', 'web', now(), now()
         FROM accounts LIMIT 1`,
    `INSERT INTO account_exports (owner_id, id, requested_at, source_plan)
       SELECT owner_id, gen_random_uuid(), now(), ARRAY['identidade:perfil'] FROM accounts LIMIT 1`,
    `INSERT INTO account_export_files (owner_id, export_id, attempt_id, kind, source, position, size)
       SELECT owner_id, id, gen_random_uuid(), 'fragment', 0, 1, 1 FROM account_exports LIMIT 1`,
    `INSERT INTO account_export_file_plan (owner_id, export_id, position, metadata)
       SELECT owner_id, id, 1, '{"name":"arquivo sintético"}' FROM account_exports LIMIT 1`,

    `INSERT INTO ai_permissions (owner_id, id, source_module, policy, enabled, version,
         changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'tarefas', 'prova', TRUE, 1, now(), 'web'
         FROM accounts LIMIT 1`,
    `INSERT INTO ai_usage (owner_id, id, month, requested_at, sources, reserved_cents,
         tokens, cost_cents)
       SELECT owner_id, gen_random_uuid(), '2026-03', now(), ARRAY['modulo:tarefas'], 1, 15, 1
         FROM accounts LIMIT 1`,
    `INSERT INTO assistant_proposals (owner_id, id, origin, action, risk, input, dedupe_key, title,
         destination, state, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'assistente', 'tarefas.criar', 'reversivel', '{}',
         'ensaio', 'Proposta sintética', 'Tarefas', 'pendente', now(), now(), 'assistente'
         FROM accounts LIMIT 1`,
    `INSERT INTO storage_private.removal_queue (storage_key, remove_after)
       VALUES (gen_random_uuid(), now() + interval '1 day')`,
    `INSERT INTO habits (owner_id, id, name, started_on, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Hábito sintético', '2026-03-18', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO habit_goals (owner_id, habit_id, effective_from, weekly_target)
       SELECT owner_id, id, '2026-03-16', 3 FROM habits`,
    `INSERT INTO module_settings (owner_id, id, module, hidden, disabled, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'habitos', TRUE, FALSE, now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO search_entries (owner_id, entity_type, entity_id, title_words, words, changed_at)
       SELECT owner_id, 'tarefa', id, ' sintetica', ' sintetica', now()
         FROM tasks ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO search_recents (owner_id, id, entity_type, entity_id, opened_at)
       SELECT owner_id, gen_random_uuid(), 'tarefa', id, now()
         FROM tasks ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO habit_marks (owner_id, habit_id, marked_on, created_at)
       SELECT owner_id, id, '2026-03-18', now() FROM habits`,
    `INSERT INTO habit_pauses (owner_id, habit_id, reason, starts_on)
       SELECT owner_id, id, 'pause', '2026-03-19' FROM habits`,
    `INSERT INTO captures
         (owner_id, id, version, content, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, 'Captura sintética', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO notebooks
         (owner_id, id, version, name, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, 'Caderno sintético', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO notes
         (owner_id, id, version, notebook_id, title, content, first_line, created_at, changed_at,
          changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, id, 'Nota sintética', '{"version":1,"blocks":[]}', '',
              now(), now(), 'web'
         FROM notebooks LIMIT 1`,
    `INSERT INTO note_versions
         (owner_id, id, version, note_id, title, content, written_channel, created_at, changed_at,
          changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, id, 'Versão sintética', '{"version":1,"blocks":[]}',
              'web', now(), now(), 'web'
         FROM notes LIMIT 1`,
    `INSERT INTO notices (owner_id, id, item_type, item_id, mark, due_at, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'tarefa', gen_random_uuid(), '2026-03-18T09:00|na_hora',
              '2026-03-18T12:00:00Z', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO notice_choices (owner_id, item_id, item_type, lead, chosen_at, changed_channel)
       SELECT owner_id, item_id, item_type, 'na_hora', now(), 'web' FROM notices`,
    `INSERT INTO notice_types (owner_id, id, item_type, enabled, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'tarefa', TRUE, now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO bills (owner_id, id, name, amount_cents, due_on, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Energia sintética', 14800, '2026-03-18', now(), now(),
              'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO bill_series (owner_id, id, name, amount_cents, direction, frequency, starts_on,
         month_day, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Internet sintética', 11990, 'pagar', 'mensal',
              '2026-03-18', 18, now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO bill_payments (owner_id, id, bill_id, amount_cents, paid_on, created_at)
       SELECT owner_id, gen_random_uuid(), id, amount_cents, '2026-03-17', now() FROM bills`,
    `INSERT INTO bank_accounts (owner_id, id, name, kind, initial_cents, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Corrente sintética', 'corrente', 100000, now(), now(),
              'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO ledger_entries (owner_id, id, kind, amount_cents, occurred_on, description,
         account_id, origin, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'saida', 5000, '2026-03-17', 'Almoço sintético', id,
              'manual', now(), now(), 'web'
         FROM bank_accounts`,
    `INSERT INTO budgets (owner_id, id, month, limits, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), '2026-03', '{"moradia": 90000}', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO savings_goals (owner_id, id, name, target_cents, due_on, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Meta sintética', 100000, '2026-12-31', now(), now(),
              'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO goal_contributions (owner_id, id, goal_id, amount_cents, contributed_on,
         created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 5000, '2026-03-17', now(), now(), 'web'
         FROM savings_goals`,
    `INSERT INTO credit_cards (owner_id, id, name, closing_day, due_day, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Cartão sintético', 25, 5, now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO card_purchases (owner_id, id, card_id, description, category, amount_cents,
         installments, bought_on, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'Compra sintética', 'outros', 30000, 1,
              '2026-03-10', now(), now(), 'web'
         FROM credit_cards`,
    `INSERT INTO card_items (owner_id, id, card_id, purchase_id, kind, installment, installments,
         description, category, amount_cents, invoice_month, closes_on, due_on, occurred_on,
         created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), card_id, id, 'parcela', 1, 1, description, category,
              amount_cents, '2026-04', '2026-03-25', '2026-04-05', bought_on, now(), now(), 'web'
         FROM card_purchases`,
    `INSERT INTO card_payments (owner_id, id, card_id, ledger_id, linked, amount_cents, paid_on,
         created_at, changed_at, changed_channel)
       SELECT c.owner_id, gen_random_uuid(), c.id, l.id, TRUE, 5000, l.occurred_on, now(), now(),
              'web'
         FROM credit_cards c JOIN ledger_entries l USING (owner_id) LIMIT 1`,
    `INSERT INTO card_payment_parts (owner_id, payment_id, invoice_month, category, amount_cents)
       SELECT owner_id, id, '2026-04', 'outros', amount_cents FROM card_payments`,
    `INSERT INTO statement_import_maps (owner_id, account_id, mapping, changed_at, ofx_bank_id, ofx_branch_id, ofx_account_id)
       SELECT owner_id, id, '{"data":"dia_mes_ano"}'::jsonb, now(), '001', '123', '007' FROM bank_accounts`,
    `INSERT INTO statement_import_batches
         (owner_id, id, account_id, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, now(), now(), 'web' FROM bank_accounts`,
    `INSERT INTO statement_import_rows
         (owner_id, batch_id, account_id, row_number, occurred_on, description, amount_cents,
          occurrence, action, entry_id, entry_version, ofx_bank_id, ofx_branch_id, ofx_account_id, ofx_fitid)
       SELECT owner_id, id, account_id, 1, '2026-03-17', 'Extrato sintético', -5000, 1,
              'create', NULL, NULL, '001', '123', '007', 'fitid-sintetico' FROM statement_import_batches`,
    `INSERT INTO money_preferences (owner_id, version, hidden, changed_at, changed_channel)
       SELECT owner_id, 2, TRUE, now(), 'web' FROM accounts ORDER BY owner_id LIMIT 1`,
    `UPDATE migrations.applied SET applied_at = applied_at + interval '1 second'
       WHERE name = (SELECT min(name) FROM migrations.applied)`,
  ]) {
    await sql(texto);
  }

  // A cópia trata as credenciais como bytes opacos. Os bytes do ensaio são sintéticos.
  const envelope = Buffer.alloc(61);
  envelope[0] = 1;
  await sql(
    `INSERT INTO vaults (
       owner_id, id, vault_id, version, format, state, kdf, password_salt,
       password_envelope, password_verifier_hash, recovery_envelope, recovery_verifier_hash,
       key_proof_hash, pass_proof_hash, changed_at, changed_channel
     ) VALUES ($1, gen_random_uuid(), gen_random_uuid(), 1, 1, 'unconfirmed', '{}',
               $2, $3, $4, $3, $4, $4, $4, now(), 'web')`,
    [titular, Buffer.alloc(16), envelope, Buffer.alloc(32)],
  );
  for (const texto of [
    `INSERT INTO activity_private.useful_activity (owner_id, day, series)
       VALUES ($1, (now() AT TIME ZONE 'UTC')::date, repeat('a', 64))`,
    `INSERT INTO activity_private.test_accounts (owner_id) VALUES ($1)`,
    `INSERT INTO vault_retired_ids (owner_id, vault_id) VALUES ($1, gen_random_uuid())`,
    `INSERT INTO connections
       (owner_id, id, service, external_id, label, connected_at, changed_at, changed_channel)
       VALUES ($1, gen_random_uuid(), 'google', 'conta-da-copia',
               'Conta sintética para a cópia', now(), now(), 'web')`,
    // ClickUp: aqui só importa cada tabela levar uma linha, e a conexão já criada serve a todas.
    `INSERT INTO clickup_task_links (owner_id, id, workspace_id, external_id)
       VALUES ($1, gen_random_uuid(), 'espaco-sintetico', 'tarefa-externa')`,
    `INSERT INTO clickup_task_access (owner_id, task_id, connection_id, content)
       SELECT l.owner_id, l.id, c.id, '{}'::jsonb
         FROM clickup_task_links l JOIN connections c USING (owner_id) WHERE l.owner_id = $1`,
    `INSERT INTO clickup_task_positions (owner_id, task_id, position)
       SELECT owner_id, id, repeat('4', 32) FROM clickup_task_links WHERE owner_id = $1`,
    `INSERT INTO clickup_private_notes (owner_id, task_id, version, text, changed_at, changed_channel)
       SELECT owner_id, id, 1, 'anotação sintética', now(), 'web' FROM clickup_task_links WHERE owner_id = $1`,
    `INSERT INTO clickup_catalog
       (owner_id, id, connection_id, workspace_id, kind, external_id, space_id, name, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'espaco-sintetico', 'list', 'lista-sintetica',
              'area-sintetica', 'Lista sintética', now(), 'web'
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO clickup_loads
       (owner_id, id, connection_id, workspace_id, generation, assignee_id, selected_lists, closed_since, started_at)
       SELECT owner_id, gen_random_uuid(), id, 'espaco-sintetico', 1, 'pessoa-sintetica', '[]'::jsonb,
              now(), now()
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO clickup_load_items (owner_id, connection_id, workspace_id, external_id, content)
       SELECT owner_id, connection_id, workspace_id, 'tarefa-externa', '{}'::jsonb
         FROM clickup_loads WHERE owner_id = $1`,
    `INSERT INTO clickup_discoveries (owner_id, id, connection_id, generation, started_at)
       SELECT owner_id, gen_random_uuid(), id, 1, now() FROM connections WHERE owner_id = $1`,
    `INSERT INTO clickup_status_groups
       (owner_id, id, connection_id, workspace_id, original_status, local_group, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'espaco-sintetico', 'aberta', 'open', now(), 'web'
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO connection_permissions (owner_id, connection_id, permission)
       SELECT owner_id, id, 'consultar_calendarios' FROM connections WHERE owner_id = $1`,
    `INSERT INTO google_calendars
       (owner_id, id, connection_id, external_id, name, visible, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'calendario-da-copia', 'Calendário sintético',
              true, now(), 'web'
         FROM connections WHERE owner_id = $1 AND service = 'google'`,
    `INSERT INTO google_events (owner_id, id, calendar_id, external_id, title, start_day, end_day, changed_at, attendees_verified)
       SELECT owner_id, gen_random_uuid(), id, 'evento-da-copia', 'Evento sintético', '2026-03-16', '2026-03-17', now(), true
         FROM google_calendars WHERE owner_id = $1`,
    `INSERT INTO agenda_google_preferences (owner_id,version,own_visible,hidden_connections,categories,changed_at,changed_channel)
       SELECT owner_id, 2, true, ARRAY[id], '{"convite-sintetico":"work"}'::jsonb, now(), 'web' FROM connections WHERE owner_id = $1 LIMIT 1`,
    `INSERT INTO google_event_loads (owner_id, calendar_id, generation, connection_generation, full_reload, since_at, page_token, payload, started_at)
       SELECT owner_id, id, gen_random_uuid(), 1, true, now(), 'pagina-sintetica', '[{"title":"Evento temporário"}]'::jsonb, now()
         FROM google_calendars WHERE owner_id = $1`,
    `INSERT INTO connection_requests
       (owner_id, id, service, connection_id, state_hash, session_hash, created_at, expires_at, finalidade)
       SELECT owner_id, gen_random_uuid(), service, id, decode(repeat('12', 32), 'hex'),
              decode(repeat('34', 32), 'hex'), now(), now() + interval '10 minutes', 'fotos'
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO connection_request_starts (owner_id, id, session_hash, created_at)
       SELECT owner_id, gen_random_uuid(), decode(repeat('34', 32), 'hex'), now()
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO connection_revocations (owner_id, id, service, external_id)
       VALUES ($1, gen_random_uuid(), 'agenda-simulada', 'outra-conta-sintetica')`,
    `INSERT INTO connection_private.connection_secrets (owner_id, id, key_number, sealed)
       SELECT owner_id, id, 1, decode(repeat('ab', 32), 'hex')
         FROM connections WHERE owner_id = $1
       UNION ALL
       SELECT owner_id, id, 1, decode(repeat('cd', 32), 'hex')
         FROM connection_revocations WHERE owner_id = $1
       UNION ALL
       SELECT owner_id, id, 1, decode(repeat('ef', 32), 'hex')
         FROM connection_requests WHERE owner_id = $1`,
    `INSERT INTO connection_account_deletions (owner_id, started_at)
       SELECT owner_id, now() FROM accounts WHERE owner_id <> $1 LIMIT 1`,
    `INSERT INTO panel_profiles (owner_id, state, version, changed_at, changed_channel)
     VALUES ($1, '{"selected":"01990000-0000-7000-8000-000000000001","profiles":[]}', 2, now(), 'web')`,
    `INSERT INTO appearance
       (owner_id, theme, transparency, reduce_motion, version, changed_at, changed_channel)
     VALUES ($1, 'grafite', false, true, 2, now(), 'web')`,
    `INSERT INTO menu_preferences
       (owner_id, format, menu_shortcuts, collapsed_groups, summaries, version, changed_at,
        changed_channel)
     VALUES ($1, 'borda', ARRAY['painel', 'cofre'], ARRAY['pessoal'], false, 2, now(), 'web')`,
    `INSERT INTO habit_characters
       (owner_id, haircut, hair_color, glasses, tone, shirt, visible, version, changed_at,
        changed_channel)
     VALUES ($1, 'cachos', 'ruivo', 'sem', 'tom_3', 'verde', false, 2, now(), 'web')`,
    ...EXEMPLARES_DO_ESTUDO,
    // A recuperação recebe um titular específico, que pode não ser o dono da primeira tarefa.
    `INSERT INTO projects (owner_id, id, name, description, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Projeto do titular sintético', 'Descrição sintética', now(), now(), 'web'
         FROM accounts WHERE owner_id = $1
           AND NOT EXISTS (SELECT 1 FROM projects WHERE owner_id = $1)`,
    // Por último: apoiam-se na conexão, no calendário e no vínculo do ClickUp de cima.
    ...EXEMPLARES_COMPARTILHADOS,
  ]) {
    await sql(texto, [titular]);
  }

  await semearTranscricao(sql, titular);
}
