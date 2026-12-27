-- O que a cópia precisa para levar só o que mudou: cada linha gravada ou apagada deixa a
-- chave dela aqui, e a cópia busca o estado atual. Só a chave, nunca o conteúdo.
--
-- Não há cursor: a cópia lê o que está visível, grava no destino e apaga o que leu. Uma
-- transação que confirma depois de outra que começou mais tarde aparece na rodada seguinte.
--
-- A captura acompanha as tabelas existentes no momento da migração (ADR 0032).

CREATE SCHEMA IF NOT EXISTS recovery;
REVOKE ALL ON SCHEMA recovery FROM PUBLIC;

CREATE TABLE IF NOT EXISTS recovery.changes (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  schema_name text NOT NULL,
  table_name text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Nulo: a tabela foi esvaziada de uma vez, e só uma cópia completa dá conta.
  key jsonb
);

-- Até onde o destino recebeu. Se o banco voltar no tempo, isto volta junto e a cópia percebe.
CREATE TABLE IF NOT EXISTS recovery.state (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  last_point text NOT NULL
);

-- A identidade entra no dump e acompanha todas as partes do mesmo acervo.
CREATE TABLE IF NOT EXISTS recovery.origin (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  id uuid NOT NULL DEFAULT gen_random_uuid()
);

-- Quem grava é o papel do serviço ou da pessoa, que não enxerga este esquema: por isso a
-- função roda como o dono.
CREATE OR REPLACE FUNCTION recovery.capture() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  old_key jsonb;
  new_key jsonb;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT jsonb_object_agg(c, to_jsonb(OLD) -> c) INTO old_key FROM unnest(TG_ARGV) AS c;
    INSERT INTO recovery.changes (schema_name, table_name, key)
      VALUES (TG_TABLE_SCHEMA, TG_TABLE_NAME, old_key);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT jsonb_object_agg(c, to_jsonb(NEW) -> c) INTO new_key FROM unnest(TG_ARGV) AS c;
    IF new_key IS DISTINCT FROM old_key THEN
      INSERT INTO recovery.changes (schema_name, table_name, key)
        VALUES (TG_TABLE_SCHEMA, TG_TABLE_NAME, new_key);
    END IF;
  END IF;
  -- O aviso é entregue só se a transação confirmar; não carrega chaves nem conteúdo.
  PERFORM pg_notify('recovery_pending', '');
  RETURN NULL;
END
$$;

CREATE OR REPLACE FUNCTION recovery.capture_truncate() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  INSERT INTO recovery.changes (schema_name, table_name) VALUES (TG_TABLE_SCHEMA, TG_TABLE_NAME);
  -- O aviso é entregue só se a transação confirmar; não carrega chaves nem conteúdo.
  PERFORM pg_notify('recovery_pending', '');
  RETURN NULL;
END
$$;

-- Tabelas que a cópia tem de acompanhar, com a chave de cada uma. `captured` diz se os dois
-- gatilhos estão ligados: tabela nova sem eles faz a cópia parar, em vez de sair incompleta.
CREATE OR REPLACE VIEW recovery.tables AS
  SELECT n.nspname AS schema_name, c.relname AS table_name,
    (SELECT array_agg(a.attname::text ORDER BY k.position)
       FROM pg_index i
       CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, position)
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
       WHERE i.indrelid = c.oid AND i.indisprimary) AS key_columns,
    (SELECT count(*) = 2 FROM pg_trigger t
       WHERE t.tgrelid = c.oid AND t.tgenabled = 'A'
         AND ((t.tgname = 'recovery_capture' AND t.tgfoid = 'recovery.capture()'::regprocedure)
           OR (t.tgname = 'recovery_truncate' AND t.tgfoid = 'recovery.capture_truncate()'::regprocedure))
     ) AS captured,
    (SELECT string_agg(format('%s:%s:%s:%s', t.oid, t.xmin, p.oid, p.xmin), ',' ORDER BY t.tgname)
       FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
       WHERE t.tgrelid = c.oid AND t.tgname IN ('recovery_capture', 'recovery_truncate')
     ) AS capture_stamp
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND n.nspname NOT LIKE 'pg\_%'
    AND n.nspname NOT IN ('information_schema', 'recovery');

CREATE OR REPLACE FUNCTION recovery.install() RETURNS void
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT * FROM recovery.tables WHERE NOT captured LOOP
    IF t.key_columns IS NULL THEN
      RAISE EXCEPTION 'table %.% has no primary key', t.schema_name, t.table_name;
    END IF;
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER recovery_capture AFTER INSERT OR UPDATE OR DELETE ON %I.%I '
      'FOR EACH ROW EXECUTE FUNCTION recovery.capture(%s)',
      t.schema_name, t.table_name,
      (SELECT string_agg(quote_literal(c), ', ') FROM unnest(t.key_columns) AS c));
    EXECUTE format(
      'CREATE OR REPLACE TRIGGER recovery_truncate AFTER TRUNCATE ON %I.%I '
      'FOR EACH STATEMENT EXECUTE FUNCTION recovery.capture_truncate()',
      t.schema_name, t.table_name);
    EXECUTE format('ALTER TABLE %I.%I ENABLE ALWAYS TRIGGER recovery_capture', t.schema_name, t.table_name);
    EXECUTE format('ALTER TABLE %I.%I ENABLE ALWAYS TRIGGER recovery_truncate', t.schema_name, t.table_name);
  END LOOP;
END
$$;

SELECT recovery.install();

-- A operação recebe só instante e contagem, sem acesso às chaves capturadas.
CREATE OR REPLACE FUNCTION recovery.copy_backlog()
RETURNS TABLE(oldest_at timestamptz, changes bigint)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT min(recorded_at), count(*) FROM recovery.changes
$$;
REVOKE ALL ON FUNCTION recovery.copy_backlog() FROM PUBLIC;
GRANT USAGE ON SCHEMA recovery TO app_worker;
GRANT EXECUTE ON FUNCTION recovery.copy_backlog() TO app_worker;

-- O interruptor é operacional, separado de contas e acessível só ao executor para leitura.
CREATE TABLE recovery.copy_control (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  protection_enabled boolean NOT NULL DEFAULT true
);
INSERT INTO recovery.copy_control DEFAULT VALUES;
GRANT SELECT ON recovery.copy_control TO app_worker;

-- Episódios da cópia usam a mesma entrega do diagnóstico, sem conteúdo de pessoa.
CREATE TABLE recovery.copy_episodes (
  code text PRIMARY KEY CHECK (code IN ('copia_atrasada', 'copia_incidente')),
  active boolean NOT NULL DEFAULT false
);
INSERT INTO recovery.copy_episodes (code) VALUES ('copia_atrasada'), ('copia_incidente');
CREATE TABLE recovery.copy_alerts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL REFERENCES recovery.copy_episodes(code),
  count integer NOT NULL CHECK (count > 0),
  observed_at timestamptz NOT NULL
);
GRANT SELECT, UPDATE (active) ON recovery.copy_episodes TO app_worker;
GRANT SELECT, INSERT, DELETE ON recovery.copy_alerts TO app_worker;
GRANT USAGE ON SEQUENCE recovery.copy_alerts_id_seq TO app_worker;

-- A pessoa vê apenas um booleano; a trilha e as chaves continuam inacessíveis.
CREATE OR REPLACE FUNCTION recovery.write_blocked() RETURNS boolean
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT c.protection_enabled AND EXISTS (
    SELECT 1 FROM recovery.changes WHERE recorded_at <= clock_timestamp() - interval '54 minutes'
  ) FROM recovery.copy_control c WHERE c.only_row
$$;
REVOKE ALL ON FUNCTION recovery.write_blocked() FROM PUBLIC;
GRANT USAGE ON SCHEMA recovery TO app_person;
GRANT EXECUTE ON FUNCTION recovery.write_blocked() TO app_person;
