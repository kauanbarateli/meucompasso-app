-- Uma geração identifica cada concessão mesmo depois de excluir e recriar.
ALTER TABLE identity.authorized_client ADD COLUMN generation uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid();

-- Uma capacidade nova não vale por um consentimento anterior.
CREATE TABLE identity.approved_client_capability (
  owner_id uuid NOT NULL,
  client_id text NOT NULL,
  capability text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  PRIMARY KEY (owner_id, client_id, capability),
  FOREIGN KEY (owner_id, client_id, capability) REFERENCES identity.client_capability (owner_id, client_id, capability) ON DELETE CASCADE
);
ALTER TABLE identity.approved_client_capability ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.approved_client_capability FORCE ROW LEVEL SECURITY;
CREATE POLICY service_approved_capabilities ON identity.approved_client_capability TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.approved_client_capability TO app_service;

-- Alterações na concessão e nas suas capacidades serializam no mesmo registro.
CREATE FUNCTION identity.bump_authorized_client_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.version := OLD.version + 1;
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    NEW.generation := pg_catalog.gen_random_uuid();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER authorized_client_version BEFORE UPDATE ON identity.authorized_client
FOR EACH ROW EXECUTE FUNCTION identity.bump_authorized_client_version();

CREATE FUNCTION identity.bump_capability_owner_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE identity.authorized_client SET version = version + 1
    WHERE owner_id = OLD.owner_id AND client_id = OLD.client_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE identity.authorized_client SET version = version + 1
    WHERE owner_id = NEW.owner_id AND client_id = NEW.client_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER client_capability_version AFTER INSERT OR UPDATE OR DELETE ON identity.client_capability
FOR EACH ROW EXECUTE FUNCTION identity.bump_capability_owner_version();

-- Revogar invalida o aceite; reativar exige nova confirmação.
CREATE FUNCTION identity.clear_revoked_capabilities() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    DELETE FROM identity.approved_client_capability WHERE owner_id = NEW.owner_id AND client_id = NEW.client_id;
    DELETE FROM identity."oauthAccessToken" WHERE "userId" = NEW.owner_id AND "clientId" = NEW.client_id;
    DELETE FROM identity."oauthRefreshToken" WHERE "userId" = NEW.owner_id AND "clientId" = NEW.client_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER clear_revoked_capabilities AFTER UPDATE OF revoked_at ON identity.authorized_client
FOR EACH ROW EXECUTE FUNCTION identity.clear_revoked_capabilities();

-- Excluir e recriar uma concessão não restaura tokens da concessão anterior.
CREATE FUNCTION identity.clear_deleted_client_tokens() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM identity."oauthAccessToken" WHERE "userId" = OLD.owner_id AND "clientId" = OLD.client_id;
  DELETE FROM identity."oauthRefreshToken" WHERE "userId" = OLD.owner_id AND "clientId" = OLD.client_id;
  RETURN NULL;
END $$;
CREATE TRIGGER clear_deleted_client_tokens AFTER DELETE ON identity.authorized_client
FOR EACH ROW EXECUTE FUNCTION identity.clear_deleted_client_tokens();

-- O resumo do código mantém o vínculo da família de tokens à geração autorizada.
CREATE TABLE identity.authorization_code_grant (
  code_hash text PRIMARY KEY,
  owner_id uuid NOT NULL,
  client_id text NOT NULL,
  generation uuid NOT NULL,
  version integer NOT NULL,
  FOREIGN KEY (owner_id, client_id) REFERENCES identity.authorized_client (owner_id, client_id) ON DELETE CASCADE
);
ALTER TABLE identity.authorization_code_grant ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.authorization_code_grant FORCE ROW LEVEL SECURITY;
CREATE POLICY service_code_grants ON identity.authorization_code_grant TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.authorization_code_grant TO app_service;
