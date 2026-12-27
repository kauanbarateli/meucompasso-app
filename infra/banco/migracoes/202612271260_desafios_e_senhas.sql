-- Guarda só o resumo de provas já gastas, sem conta nem endereço de rede.
CREATE TABLE identity.used_challenge (
  proof_hash text PRIMARY KEY CHECK (length(proof_hash) = 43),
  expires_at timestamptz NOT NULL
);
CREATE INDEX used_challenge_expiration ON identity.used_challenge (expires_at);
ALTER TABLE identity.used_challenge ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.used_challenge TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, DELETE ON identity.used_challenge TO app_service;
CREATE POLICY limpeza_le ON identity.used_challenge FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.used_challenge FOR DELETE TO app_worker
  USING (expires_at < now());
GRANT SELECT (proof_hash, expires_at), DELETE ON identity.used_challenge TO app_worker;

-- Contagem por rede e geral, sem consultar o endereço de recuperação.
CREATE TABLE identity.recovery_network_rate_limit (
  scope text NOT NULL CHECK (scope IN ('general', 'network')),
  subject_hash text NOT NULL,
  window_end timestamptz NOT NULL,
  attempts bigint NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (scope, subject_hash, window_end)
);
CREATE INDEX recovery_network_rate_limit_expiration ON identity.recovery_network_rate_limit (window_end);
ALTER TABLE identity.recovery_network_rate_limit ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.recovery_network_rate_limit TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.recovery_network_rate_limit TO app_service;
CREATE POLICY limpeza_le ON identity.recovery_network_rate_limit FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.recovery_network_rate_limit FOR DELETE TO app_worker
  USING (window_end <= clock_timestamp());
GRANT SELECT (scope, subject_hash, window_end), DELETE ON identity.recovery_network_rate_limit TO app_worker;

-- Os dois contadores são atualizados na mesma transação, mesmo quando se pede desafio.
CREATE FUNCTION identity.count_recovery_network(
  p_day date, p_network text, p_network_limit integer, p_general_limit integer
) RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  instante timestamptz;
  fim timestamptz;
  geral bigint;
  rede bigint := 0;
BEGIN
  -- Serializa a decisão antes de fixar o instante da janela e conferir o dia da chave.
  PERFORM pg_advisory_xact_lock(hashtext('identity.recovery_network_rate_limit'));
  instante := clock_timestamp();
  IF p_day <> (instante AT TIME ZONE 'UTC')::date THEN RETURN 2; END IF;
  IF p_network_limit < 1 OR p_general_limit < 1 THEN RAISE EXCEPTION 'Limite inválido'; END IF;
  fim := (date_trunc('hour', instante AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + interval '1 hour';
  DELETE FROM identity.recovery_network_rate_limit WHERE ctid IN (
    SELECT ctid FROM identity.recovery_network_rate_limit WHERE window_end <= instante
    ORDER BY window_end LIMIT 100 FOR UPDATE SKIP LOCKED
  );
  INSERT INTO identity.recovery_network_rate_limit AS r (scope, subject_hash, window_end, attempts)
    VALUES ('general', 'general', fim, 1)
    ON CONFLICT (scope, subject_hash, window_end) DO UPDATE SET attempts =
      CASE WHEN r.attempts < 9223372036854775807 THEN r.attempts + 1 ELSE r.attempts END
    RETURNING attempts INTO geral;
  IF p_network IS NOT NULL THEN
    INSERT INTO identity.recovery_network_rate_limit AS r (scope, subject_hash, window_end, attempts)
      VALUES ('network', p_network, fim, 1)
      ON CONFLICT (scope, subject_hash, window_end) DO UPDATE SET attempts =
        CASE WHEN r.attempts < 9223372036854775807 THEN r.attempts + 1 ELSE r.attempts END
      RETURNING attempts INTO rede;
  END IF;
  RETURN CASE WHEN geral > p_general_limit OR rede > p_network_limit THEN 1 ELSE 0 END;
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.count_recovery_network(date, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.count_recovery_network(date, text, integer, integer) TO app_service;


-- Tentativas admitidas incluem reservas em curso: duas verificações simultâneas não escapam.
CREATE TABLE identity.password_attempt (
  id uuid PRIMARY KEY,
  account_hash text NOT NULL CHECK (length(account_hash) = 43),
  group_hash text NOT NULL CHECK (length(group_hash) = 43),
  network_hash text CHECK (network_hash IS NULL OR length(network_hash) = 43),
  credential_hash text CHECK (credential_hash IS NULL OR length(credential_hash) = 43),
  created_at timestamptz NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('pending', 'failed', 'succeeded'))
);
CREATE INDEX password_attempt_window ON identity.password_attempt (account_hash, created_at);
CREATE INDEX password_attempt_group ON identity.password_attempt (group_hash, created_at);
CREATE INDEX password_attempt_expiration ON identity.password_attempt (created_at);
ALTER TABLE identity.password_attempt ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.password_attempt TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.password_attempt TO app_service;
CREATE POLICY limpeza_le ON identity.password_attempt FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.password_attempt FOR DELETE TO app_worker
  USING (created_at < clock_timestamp() - interval '15 minutes');
GRANT SELECT (id, created_at), DELETE ON identity.password_attempt TO app_worker;

-- Recusas incrementam um único contador; não alongam a espera e não criam uma linha por rajada.
CREATE TABLE identity.password_denial (
  subject_hash text PRIMARY KEY CHECK (length(subject_hash) = 43),
  attempts bigint NOT NULL CHECK (attempts >= 0),
  blocked_until timestamptz,
  expires_at timestamptz NOT NULL
);
CREATE INDEX password_denial_expiration ON identity.password_denial (expires_at);
ALTER TABLE identity.password_denial ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.password_denial TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.password_denial TO app_service;
CREATE POLICY limpeza_le ON identity.password_denial FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.password_denial FOR DELETE TO app_worker
  USING (expires_at < clock_timestamp());
GRANT SELECT (subject_hash, expires_at), DELETE ON identity.password_denial TO app_worker;

CREATE FUNCTION identity.reserve_password_attempt(
  p_id uuid, p_account text, p_network text, p_credential text,
  p_limit integer, p_aggregate integer, p_solved boolean, p_day date, p_group text
) RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  instante timestamptz;
  par bigint;
  total bigint;
  bloqueio timestamptz;
  resultado integer := 0;
BEGIN
  IF length(p_account) <> 43 OR length(p_group) <> 43 OR p_limit < 1 OR p_aggregate < 1 OR
    (p_network IS NOT NULL AND length(p_network) <> 43) OR
    (p_credential IS NOT NULL AND length(p_credential) <> 43)
  THEN RAISE EXCEPTION 'Limite de senha inválido'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('identity.password_attempt|' || p_account));
  instante := clock_timestamp();
  IF p_day IS NOT NULL AND p_day <> (instante AT TIME ZONE 'UTC')::date THEN RETURN 3; END IF;
  DELETE FROM identity.password_attempt WHERE id IN (
    SELECT id FROM identity.password_attempt WHERE created_at < instante - interval '15 minutes'
      ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED
  );
  DELETE FROM identity.password_denial WHERE subject_hash IN (
    SELECT subject_hash FROM identity.password_denial WHERE expires_at < instante
      ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
  );
  SELECT blocked_until INTO bloqueio FROM identity.password_denial WHERE subject_hash = p_group;
  SELECT count(*) INTO par FROM identity.password_attempt
    WHERE group_hash = p_group AND created_at > instante - interval '15 minutes'
      AND outcome IN ('pending', 'failed');
  -- Sem origem comprovada não se tranca a conta: o agregado pede desafio.
  IF (p_credential IS NOT NULL OR p_network IS NOT NULL) AND
    (bloqueio > instante OR par >= p_limit) THEN resultado := 1; END IF;
  IF resultado = 0 AND p_credential IS NULL THEN
    SELECT count(*) INTO total FROM identity.password_attempt
      WHERE account_hash = p_account AND credential_hash IS NULL
        AND created_at > instante - interval '15 minutes' AND outcome IN ('pending', 'failed');
    IF total > p_aggregate AND NOT p_solved THEN resultado := 2; END IF;
  END IF;
  IF resultado = 0 THEN
    INSERT INTO identity.password_attempt (id, account_hash, group_hash, network_hash, credential_hash, created_at, outcome)
      VALUES (p_id, p_account, p_group, p_network, p_credential, instante, 'pending');
  ELSE
    INSERT INTO identity.password_denial AS d (subject_hash, attempts, expires_at)
      VALUES (p_group, 1, instante + interval '15 minutes')
      ON CONFLICT (subject_hash) DO UPDATE SET
        attempts = CASE WHEN d.attempts < 9223372036854775807 THEN d.attempts + 1 ELSE d.attempts END,
        expires_at = EXCLUDED.expires_at;
  END IF;
  RETURN resultado;
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.reserve_password_attempt(uuid, text, text, text, integer, integer, boolean, date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.reserve_password_attempt(uuid, text, text, text, integer, integer, boolean, date, text) TO app_service;

-- A décima falha fixa a espera; recusas posteriores não a prolongam.
CREATE FUNCTION identity.finish_password_attempt(p_id uuid, p_correct boolean, p_limit integer)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  conta text;
  grupo text;
  instante timestamptz;
  falhas bigint;
BEGIN
  SELECT account_hash INTO conta FROM identity.password_attempt WHERE id = p_id;
  IF conta IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('identity.password_attempt|' || conta));
  instante := clock_timestamp();
  UPDATE identity.password_attempt SET outcome = CASE WHEN p_correct THEN 'succeeded' ELSE 'failed' END
    WHERE id = p_id AND outcome = 'pending' RETURNING group_hash INTO grupo;
  IF grupo IS NULL OR p_correct THEN RETURN; END IF;
  SELECT count(*) INTO falhas FROM identity.password_attempt
    WHERE group_hash = grupo AND outcome = 'failed' AND created_at > instante - interval '15 minutes';
  IF falhas >= p_limit THEN
    INSERT INTO identity.password_denial AS d (subject_hash, attempts, blocked_until, expires_at)
      VALUES (grupo, 0, instante + interval '15 minutes', instante + interval '15 minutes')
      ON CONFLICT (subject_hash) DO UPDATE SET
        blocked_until = CASE WHEN d.blocked_until > instante THEN d.blocked_until ELSE instante + interval '15 minutes' END,
        expires_at = greatest(d.expires_at, instante + interval '15 minutes');
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.finish_password_attempt(uuid, boolean, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.finish_password_attempt(uuid, boolean, integer) TO app_service;

-- O token enfileirado não autoriza troca antes do envio. A fila o mantém vivo sem reativar
-- links revogados, e a limpeza volta a removê-lo quando a mensagem sai ou é cancelada.
ALTER TABLE identity.password_recovery
  ADD COLUMN queued boolean NOT NULL DEFAULT false,
  ADD COLUMN email_queue_id uuid REFERENCES identity.email_outbox (id) ON DELETE SET NULL;
CREATE INDEX password_recovery_queue ON identity.password_recovery (email_queue_id);
GRANT UPDATE (queued, email_queue_id, expires_at) ON identity.password_recovery TO app_service;
GRANT SELECT (email_queue_id) ON identity.password_recovery TO app_worker;
DROP POLICY limpeza_apaga ON identity.password_recovery;
CREATE POLICY limpeza_apaga ON identity.password_recovery FOR DELETE TO app_worker
  USING (email_queue_id IS NULL AND expires_at < now() - interval '24 hours');

-- Origem desconhecida usa contador geral, separado do cadastro e da recuperação.
CREATE FUNCTION identity.count_unknown_login(p_day date, p_limit integer)
RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  instante timestamptz;
  fim timestamptz;
  total bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('identity.unknown_login_rate_limit'));
  instante := clock_timestamp();
  IF p_day <> (instante AT TIME ZONE 'UTC')::date THEN RETURN 2; END IF;
  IF p_limit < 1 THEN RAISE EXCEPTION 'Limite inválido'; END IF;
  fim := (date_trunc('hour', instante AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + interval '1 hour';
  DELETE FROM identity.registration_rate_limit WHERE ctid IN (
    SELECT ctid FROM identity.registration_rate_limit WHERE scope = 'general'
      AND subject_hash = 'entrada-desconhecida' AND window_end <= instante
      ORDER BY window_end LIMIT 100 FOR UPDATE SKIP LOCKED
  );
  INSERT INTO identity.registration_rate_limit AS r (scope, subject_hash, window_end, attempts)
    VALUES ('general', 'entrada-desconhecida', fim, 1)
    ON CONFLICT (scope, subject_hash, window_end) DO UPDATE SET attempts =
      CASE WHEN r.attempts < 9223372036854775807 THEN r.attempts + 1 ELSE r.attempts END
    RETURNING attempts INTO total;
  RETURN CASE WHEN total > p_limit THEN 1 ELSE 0 END;
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.count_unknown_login(date, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.count_unknown_login(date, integer) TO app_service;

-- Reserva o maior tamanho já observado durante o processamento de imagem.
ALTER TABLE public.stored_versions ADD COLUMN quota_reserved_size bigint
  CHECK (quota_reserved_size IS NULL OR quota_reserved_size > 0);
GRANT UPDATE (quota_reserved_size) ON public.stored_versions TO app_person;

-- O teto usa janela móvel de 24 horas. Pedidos em curso contam antes de qualquer alteração;
-- a folga de 30 segundos cobre o prazo máximo da operação se a resposta for perdida.
CREATE TABLE identity.registration_daily_slot (
  id uuid PRIMARY KEY,
  reserved_at timestamptz NOT NULL,
  completed_at timestamptz,
  account_hash text CHECK (account_hash IS NULL OR length(account_hash) = 43)
);
CREATE INDEX registration_daily_slot_expiration ON identity.registration_daily_slot (reserved_at);
CREATE INDEX registration_daily_slot_completed ON identity.registration_daily_slot (completed_at);
CREATE INDEX registration_daily_slot_account ON identity.registration_daily_slot (account_hash, completed_at);
ALTER TABLE identity.registration_daily_slot ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.registration_daily_slot TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.registration_daily_slot TO app_service;
CREATE POLICY limpeza_le ON identity.registration_daily_slot FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.registration_daily_slot FOR DELETE TO app_worker
  USING (coalesce(completed_at, reserved_at) < clock_timestamp() - interval '24 hours 30 seconds');
GRANT SELECT (id, reserved_at, completed_at), DELETE ON identity.registration_daily_slot TO app_worker;

CREATE FUNCTION identity.reserve_registration_day(p_id uuid, p_limit integer)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE instante timestamptz; total bigint;
BEGIN
  IF p_limit < 1 THEN RAISE EXCEPTION 'Teto diário inválido'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('identity.registration_daily_slot'));
  instante := clock_timestamp();
  DELETE FROM identity.registration_daily_slot WHERE id IN (
    SELECT id FROM identity.registration_daily_slot
      WHERE coalesce(completed_at, reserved_at) < instante - interval '24 hours 30 seconds'
      ORDER BY reserved_at LIMIT 100 FOR UPDATE SKIP LOCKED
  );
  SELECT count(*) INTO total FROM identity.registration_daily_slot
    WHERE (completed_at IS NULL AND reserved_at > instante - interval '24 hours 30 seconds')
       OR completed_at > instante - interval '24 hours';
  IF total >= p_limit THEN RETURN false; END IF;
  INSERT INTO identity.registration_daily_slot (id, reserved_at) VALUES (p_id, instante);
  RETURN true;
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.reserve_registration_day(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.reserve_registration_day(uuid, integer) TO app_service;

-- Duas solicitações que acabaram na mesma conta não consomem duas vagas concluídas.
CREATE FUNCTION identity.finish_registration_day(p_id uuid, p_account text, p_created boolean)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE instante timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('identity.registration_daily_slot'));
  instante := clock_timestamp();
  IF NOT p_created OR EXISTS (
    SELECT 1 FROM identity.registration_daily_slot
      WHERE account_hash = p_account AND completed_at > instante - interval '24 hours'
  ) THEN
    DELETE FROM identity.registration_daily_slot WHERE id = p_id AND completed_at IS NULL;
  ELSE
    IF p_account IS NULL OR length(p_account) <> 43 THEN RAISE EXCEPTION 'Conta inválida'; END IF;
    UPDATE identity.registration_daily_slot SET account_hash = p_account, completed_at = instante
      WHERE id = p_id AND completed_at IS NULL;
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.finish_registration_day(uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.finish_registration_day(uuid, text, boolean) TO app_service;
