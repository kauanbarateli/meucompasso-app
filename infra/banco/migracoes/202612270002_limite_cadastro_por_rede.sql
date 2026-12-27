-- A chave é criada e apagada apenas pelas funções fechadas, nunca por inserção arbitrária.
REVOKE INSERT, DELETE ON identity.daily_network_key FROM app_service;
DROP POLICY servico ON identity.daily_network_key;
CREATE POLICY servico ON identity.daily_network_key FOR SELECT TO app_service USING (true);

CREATE TABLE identity.registration_rate_limit (
  scope text NOT NULL CHECK (scope IN ('general', 'network')),
  subject_hash text NOT NULL,
  window_end timestamptz NOT NULL,
  attempts bigint NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (scope, subject_hash, window_end)
);
CREATE INDEX registration_rate_limit_expiration ON identity.registration_rate_limit (window_end);
ALTER TABLE identity.registration_rate_limit ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.registration_rate_limit TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.registration_rate_limit TO app_service;
CREATE POLICY limpeza_le ON identity.registration_rate_limit FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.registration_rate_limit FOR DELETE TO app_worker
  USING (window_end <= clock_timestamp());
GRANT SELECT (scope, subject_hash, window_end), DELETE ON identity.registration_rate_limit TO app_worker;

-- Os dois contadores são atualizados na mesma transação, mesmo quando se pede desafio.
CREATE FUNCTION identity.count_registration(
  p_day date, p_network text, p_network_limit integer, p_general_limit integer
) RETURNS integer LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  instante timestamptz;
  fim timestamptz;
  geral bigint;
  rede bigint := 0;
BEGIN
  -- Serializa a decisão antes de fixar o instante da janela e conferir o dia da chave.
  PERFORM pg_advisory_xact_lock(hashtext('identity.registration_rate_limit'));
  instante := clock_timestamp();
  IF p_day <> (instante AT TIME ZONE 'UTC')::date THEN RETURN 2; END IF;
  IF p_network_limit < 1 OR p_general_limit < 1 THEN RAISE EXCEPTION 'Limite inválido'; END IF;
  fim := (date_trunc('hour', instante AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + interval '1 hour';
  DELETE FROM identity.registration_rate_limit WHERE ctid IN (
    SELECT ctid FROM identity.registration_rate_limit WHERE window_end <= instante
    ORDER BY window_end LIMIT 100 FOR UPDATE SKIP LOCKED
  );
  INSERT INTO identity.registration_rate_limit AS r (scope, subject_hash, window_end, attempts)
    VALUES ('general', 'general', fim, 1)
    ON CONFLICT (scope, subject_hash, window_end) DO UPDATE SET attempts =
      CASE WHEN r.attempts < 9223372036854775807 THEN r.attempts + 1 ELSE r.attempts END
    RETURNING attempts INTO geral;
  IF p_network IS NOT NULL THEN
    INSERT INTO identity.registration_rate_limit AS r (scope, subject_hash, window_end, attempts)
      VALUES ('network', p_network, fim, 1)
      ON CONFLICT (scope, subject_hash, window_end) DO UPDATE SET attempts =
        CASE WHEN r.attempts < 9223372036854775807 THEN r.attempts + 1 ELSE r.attempts END
      RETURNING attempts INTO rede;
  END IF;
  RETURN CASE WHEN geral > p_general_limit OR rede > p_network_limit THEN 1 ELSE 0 END;
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.count_registration(date, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.count_registration(date, text, integer, integer) TO app_service;

-- Nunca entregue um detalhe do banco que possa conter a chave gerada.
CREATE OR REPLACE FUNCTION identity.network_key_current()
RETURNS TABLE(key_day date, secret bytea)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  hoje date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  esquema text;
  gerada bytea;
BEGIN
  SELECT n.nspname INTO STRICT esquema FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pgcrypto';
  EXECUTE format('SELECT %I.gen_random_bytes($1)', esquema) INTO gerada USING 32;
  INSERT INTO identity.daily_network_key (key_day, secret)
    VALUES (hoje, gerada) ON CONFLICT ON CONSTRAINT daily_network_key_pkey DO NOTHING;
  DELETE FROM identity.daily_network_key AS k
    WHERE ((k.key_day + 1)::timestamp AT TIME ZONE 'UTC') + interval '1 hour' <= clock_timestamp();
  RETURN QUERY SELECT k.key_day, k.secret FROM identity.daily_network_key AS k WHERE k.key_day = hoje;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Chave diária de rede indisponível' USING ERRCODE = 'P0001';
END;
$$;
