-- As chaves são HMACs: a tabela não guarda endereços ou redes em claro.
CREATE TABLE identity.recovery_rate_limit (
  subject_hash text PRIMARY KEY CHECK (length(subject_hash) = 43),
  accepted_at timestamptz[] NOT NULL,
  attempts bigint NOT NULL CHECK (attempts >= 0),
  allowed boolean NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX recovery_rate_limit_expiration ON identity.recovery_rate_limit (expires_at);
ALTER TABLE identity.recovery_rate_limit ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.recovery_rate_limit TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON identity.recovery_rate_limit TO app_service;
CREATE POLICY limpeza_le ON identity.recovery_rate_limit FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.recovery_rate_limit FOR DELETE TO app_worker
  USING (expires_at < now() - interval '24 hours');
GRANT SELECT (subject_hash, expires_at), DELETE ON identity.recovery_rate_limit TO app_worker;

-- A trava precede a leitura do relógio: todos os cálculos usam o mesmo instante.
CREATE FUNCTION identity.take_recovery_slot(p_subject text, p_limit integer)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  instante timestamptz;
  atuais timestamptz[];
  aceito boolean;
BEGIN
  INSERT INTO identity.recovery_rate_limit
    (subject_hash, accepted_at, attempts, allowed, expires_at)
  VALUES (p_subject, ARRAY[]::timestamptz[], 0, false, clock_timestamp())
  ON CONFLICT (subject_hash) DO UPDATE SET subject_hash = EXCLUDED.subject_hash;
  SELECT accepted_at INTO atuais FROM identity.recovery_rate_limit
    WHERE subject_hash = p_subject FOR UPDATE;
  instante := clock_timestamp();
  SELECT ARRAY(SELECT t FROM unnest(atuais) AS t WHERE t > instante - interval '1 hour')
    INTO atuais;
  aceito := cardinality(atuais) < p_limit;
  UPDATE identity.recovery_rate_limit SET
    accepted_at = CASE WHEN aceito THEN array_append(atuais, instante) ELSE atuais END,
    attempts = CASE WHEN attempts < 9223372036854775807 THEN attempts + 1 ELSE attempts END,
    allowed = aceito,
    expires_at = CASE WHEN aceito THEN instante + interval '1 hour' ELSE expires_at END
  WHERE subject_hash = p_subject;
  RETURN aceito;
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.take_recovery_slot(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.take_recovery_slot(text, integer) TO app_service;
