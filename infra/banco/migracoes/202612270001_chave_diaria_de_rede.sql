-- A chave diária é aleatória e não deriva de um segredo de longa duração.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA identity;
CREATE TABLE identity.daily_network_key (
  key_day date PRIMARY KEY,
  secret bytea NOT NULL CHECK (octet_length(secret) = 32)
);
ALTER TABLE identity.daily_network_key ENABLE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.daily_network_key TO app_service USING (true) WITH CHECK (true);
REVOKE ALL ON identity.daily_network_key FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON identity.daily_network_key TO app_service;

-- O primeiro pedido do dia cria; os outros processos usam a mesma chave.
CREATE FUNCTION identity.network_key_current()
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
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.network_key_current() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.network_key_current() TO app_service;

-- O executor só aciona a remoção; ele não lê a tabela nem a chave.
CREATE FUNCTION identity.discard_expired_network_keys()
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE total bigint;
BEGIN
  DELETE FROM identity.daily_network_key AS k
    WHERE ((k.key_day + 1)::timestamp AT TIME ZONE 'UTC') + interval '1 hour' <= clock_timestamp();
  GET DIAGNOSTICS total = ROW_COUNT;
  RETURN total;
END;
$$;
REVOKE EXECUTE ON FUNCTION identity.discard_expired_network_keys() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.discard_expired_network_keys() TO app_worker;
