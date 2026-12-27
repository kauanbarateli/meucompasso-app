-- O que a cópia precisa para levar só o que mudou: cada linha gravada ou apagada deixa a
-- chave dela aqui, e a cópia busca o estado atual. Só a chave, nunca o conteúdo.
--
-- Não há cursor: a cópia lê o que está visível, grava no destino e apaga o que leu. Uma
-- transação que confirma depois de outra que começou mais tarde aparece na rodada seguinte.
--
-- Aplicado pelo dono do banco. Para o serviço publicado, vira migração (ADR 0032).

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
    AND n.nspname NOT IN ('information_schema', 'recovery')
    AND NOT (n.nspname = 'identity' AND c.relname IN ('daily_network_key', 'password_attempt', 'password_denial', 'registration_daily_slot'));

CREATE OR REPLACE FUNCTION recovery.install() RETURNS void
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  t record;
BEGIN
  -- A chave diária não é copiada: remova instrumentação deixada por uma versão anterior.
  IF to_regclass('identity.daily_network_key') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS recovery_capture ON identity.daily_network_key;
    DROP TRIGGER IF EXISTS recovery_truncate ON identity.daily_network_key;
    DELETE FROM recovery.changes
      WHERE schema_name = 'identity' AND table_name = 'daily_network_key';
  END IF;
  -- Reservas temporárias de senha e cadastro não entram nos trechos.
  FOR t IN SELECT unnest(ARRAY['password_attempt', 'password_denial', 'registration_daily_slot']) AS nome LOOP
    IF to_regclass(format('identity.%I', t.nome)) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS recovery_capture ON identity.%I', t.nome);
      EXECUTE format('DROP TRIGGER IF EXISTS recovery_truncate ON identity.%I', t.nome);
      DELETE FROM recovery.changes WHERE schema_name = 'identity' AND table_name = t.nome;
    END IF;
  END LOOP;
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
