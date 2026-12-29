-- Contadores e passes são técnicos: não guardam provas nem conteúdo da pessoa.
CREATE TABLE private_access_attempts (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope ~ '^[a-z][a-zA-Z0-9_-]{0,63}$'),
  resource_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel ~ '^[a-z][a-zA-Z0-9_-]{0,63}$'),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  blocked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version integer NOT NULL DEFAULT 1 CHECK (version = 1),
  PRIMARY KEY (owner_id, scope, resource_id, channel)
);

-- A época serializa emissão, uso e invalidação, inclusive se a leitura chegar atrasada.
CREATE TABLE private_access_epochs (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope ~ '^[a-z][a-zA-Z0-9_-]{0,63}$'),
  resource_id uuid NOT NULL,
  epoch uuid NOT NULL DEFAULT gen_random_uuid(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  version integer NOT NULL DEFAULT 1 CHECK (version = 1),
  PRIMARY KEY (owner_id, scope, resource_id)
);

CREATE TABLE private_access_passes (
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope ~ '^[a-z][a-zA-Z0-9_-]{0,63}$'),
  resource_id uuid NOT NULL,
  generation integer NOT NULL CHECK (generation > 0),
  epoch uuid NOT NULL,
  session_hash text NOT NULL CHECK (session_hash ~ '^[A-Za-z0-9_-]{43}$'),
  pass_hash bytea NOT NULL CHECK (octet_length(pass_hash) = 32),
  expires_at timestamptz NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version = 1),
  PRIMARY KEY (owner_id, scope, pass_hash)
);

ALTER TABLE private_access_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_access_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON private_access_attempts TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON private_access_attempts TO app_person;
CREATE POLICY limpeza ON private_access_attempts FOR DELETE TO app_worker
  USING (updated_at < now() - interval '2 days' AND (blocked_until IS NULL OR blocked_until < now()));
CREATE POLICY limpeza_le ON private_access_attempts FOR SELECT TO app_worker USING (true);
GRANT SELECT (updated_at, blocked_until), DELETE ON private_access_attempts TO app_worker;

ALTER TABLE private_access_epochs ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_access_epochs FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON private_access_epochs TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON private_access_epochs TO app_person;
CREATE POLICY limpeza ON private_access_epochs FOR DELETE TO app_worker
  USING (updated_at < now() - interval '2 days');
CREATE POLICY limpeza_le ON private_access_epochs FOR SELECT TO app_worker USING (true);
GRANT SELECT (updated_at), DELETE ON private_access_epochs TO app_worker;

ALTER TABLE private_access_passes ENABLE ROW LEVEL SECURITY;
ALTER TABLE private_access_passes FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON private_access_passes TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));
GRANT SELECT, INSERT, UPDATE, DELETE ON private_access_passes TO app_person;
CREATE POLICY limpeza ON private_access_passes FOR DELETE TO app_worker
  USING (expires_at < now() - interval '2 days');
CREATE POLICY limpeza_le ON private_access_passes FOR SELECT TO app_worker USING (true);
GRANT SELECT (expires_at), DELETE ON private_access_passes TO app_worker;

-- Uma saída ou encerramento de aparelho invalida todos os passes da conta. A época também muda
-- para que uma conferência em voo não possa emitir um passe antigo depois do encerramento.
CREATE FUNCTION identity.invalidate_private_access(titular uuid) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.private_access_epochs SET epoch = gen_random_uuid(), updated_at = clock_timestamp()
    WHERE owner_id = titular;
  DELETE FROM public.private_access_passes WHERE owner_id = titular;
END $$;
REVOKE EXECUTE ON FUNCTION identity.invalidate_private_access(uuid) FROM PUBLIC;

CREATE FUNCTION identity.invalidate_private_access_on_signout() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM identity.invalidate_private_access(OLD."userId");
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION identity.invalidate_private_access_on_signout() FROM PUBLIC;
CREATE TRIGGER invalidate_private_access_on_signout AFTER DELETE ON identity."session"
  FOR EACH ROW EXECUTE FUNCTION identity.invalidate_private_access_on_signout();

CREATE FUNCTION identity.invalidate_private_access_on_device_end() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM identity.invalidate_private_access(OLD.owner_id);
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION identity.invalidate_private_access_on_device_end() FROM PUBLIC;
CREATE TRIGGER invalidate_private_access_on_device_end AFTER UPDATE OF ended_at ON identity.device
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL)
  EXECUTE FUNCTION identity.invalidate_private_access_on_device_end();
