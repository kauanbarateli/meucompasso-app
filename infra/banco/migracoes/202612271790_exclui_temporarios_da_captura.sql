-- Atualiza bancos já instalados e remove a captura anterior dos dados temporários.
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
