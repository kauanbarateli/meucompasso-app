-- O app do Mac como aparelho com vida própria (MC02-02, ADR 0029).
-- Ameaça: um Mac perdido, ou um token copiado, seguir com acesso depois de a pessoa encerrar o
-- aparelho, trocar a senha ou excluir a conta.

-- O cliente do app do Mac. A lista dos aplicativos atendidos é fechada e está no serviço; o
-- retorno é o endereço do próprio computador, com a porta que houver.
INSERT INTO identity."oauthClient" (
  "clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes",
  "requirePKCE", "applicationType", "createdAt", "updatedAt"
) VALUES (
  'app-mac', 'Aplicativo para Mac', '["http://127.0.0.1/retorno"]', 'none',
  '["authorization_code","refresh_token"]', '["code"]', true, 'native', now(), now()
);

-- Um aparelho por conta, aplicativo e instalação. O identificador é o resumo que o serviço
-- calcula; o valor de instalação, que o Mac guarda, não entra no banco.
CREATE TABLE identity.device (
  owner_id uuid NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES identity."oauthClient" ("clientId") ON DELETE CASCADE,
  id text NOT NULL CHECK (length(id) = 43),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  app_version text NOT NULL CHECK (length(app_version) BETWEEN 1 AND 32),
  -- Sobe quando o aparelho é encerrado: a concessão anterior fica para trás de vez.
  generation integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_contact_at timestamptz NOT NULL,
  ended_at timestamptz,
  PRIMARY KEY (owner_id, client_id, id)
);
ALTER TABLE identity.device ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.device FORCE ROW LEVEL SECURITY;
CREATE POLICY service_devices ON identity.device TO app_service USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON identity.device TO app_service;

-- A concessão aponta para o aparelho que a usa. `ended_at` recusa o código que ainda não foi
-- trocado quando todos os aparelhos são encerrados.
ALTER TABLE identity.authorization_code_grant
  ADD COLUMN device_id text,
  ADD COLUMN device_generation integer,
  ADD COLUMN ended_at timestamptz,
  ADD CONSTRAINT grant_device_pair CHECK ((device_id IS NULL) = (device_generation IS NULL)),
  ADD FOREIGN KEY (owner_id, client_id, device_id)
    REFERENCES identity.device (owner_id, client_id, id) ON DELETE CASCADE;
CREATE INDEX authorization_code_grant_device_idx
  ON identity.authorization_code_grant (owner_id, client_id, device_id);

-- Encerra todos os aparelhos de uma conta. A concessão vem primeiro: quem estiver trocando um
-- código termina antes, e o aparelho que dele nascer é encerrado em seguida.
CREATE FUNCTION identity.end_devices(titular uuid) RETURNS integer
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  encerrados integer;
BEGIN
  UPDATE identity.authorization_code_grant SET ended_at = pg_catalog.now()
   WHERE owner_id = titular AND device_id IS NULL AND ended_at IS NULL;
  UPDATE identity.device SET ended_at = pg_catalog.now(), generation = generation + 1
   WHERE owner_id = titular AND ended_at IS NULL;
  GET DIAGNOSTICS encerrados = ROW_COUNT;
  RETURN encerrados;
END $$;
REVOKE EXECUTE ON FUNCTION identity.end_devices(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.end_devices(uuid) TO app_service;

-- Senha nova encerra os aparelhos, por qualquer caminho que a troque.
CREATE FUNCTION identity.end_devices_on_new_password() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM identity.end_devices(NEW."userId");
  RETURN NULL;
END $$;
CREATE TRIGGER end_devices_on_new_password AFTER UPDATE OF password ON identity.account
  FOR EACH ROW WHEN (OLD.password IS DISTINCT FROM NEW.password)
  EXECUTE FUNCTION identity.end_devices_on_new_password();

-- Excluir a conta apaga os aparelhos e o que os aplicativos podiam fazer nela, já, sem esperar
-- o acesso sair na limpeza. Roda como o papel que migra, porque a pessoa não alcança o esquema
-- de identidade; o filtro é o titular da conta apagada.
CREATE FUNCTION identity.forget_devices_of_deleted_account() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM identity.device WHERE owner_id = OLD.owner_id;
  DELETE FROM identity.authorized_client WHERE owner_id = OLD.owner_id;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION identity.forget_devices_of_deleted_account() FROM PUBLIC;
CREATE TRIGGER forget_devices AFTER DELETE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION identity.forget_devices_of_deleted_account();

-- A pessoa lê os aparelhos dela, para exportar, sem alcançar o esquema de identidade.
CREATE FUNCTION current_devices()
  RETURNS TABLE (
    client_id text, id text, name text, app_version text,
    created_at timestamptz, last_contact_at timestamptz, ended_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT d.client_id, d.id, d.name, d.app_version, d.created_at, d.last_contact_at, d.ended_at
      FROM identity.device d
     WHERE d.owner_id = public.current_owner_id()
     ORDER BY d.created_at, d.id
  $$;
REVOKE EXECUTE ON FUNCTION current_devices() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION current_devices() TO app_person;

-- A resposta guardada para repetir uma renovação não dura mais que a janela. A limpeza diária
-- apaga o que sobrou, sem que o executor leia a resposta nem mude prazo.
CREATE FUNCTION identity.discard_rotation_copies() RETURNS bigint
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    WITH apagadas AS (
      UPDATE identity."oauthRefreshToken" SET "rotationReplayResponse" = NULL
       WHERE "rotationReplayResponse" IS NOT NULL AND "rotationReplayExpiresAt" < pg_catalog.now()
      RETURNING 1
    )
    SELECT pg_catalog.count(*) FROM apagadas
  $$;
REVOKE EXECUTE ON FUNCTION identity.discard_rotation_copies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION identity.discard_rotation_copies() TO app_worker;

-- Um pedido de aceite vale uma resposta: confirmar de novo não gera outro código.
CREATE TABLE identity.answered_consent (
  request_hash text PRIMARY KEY CHECK (length(request_hash) = 43),
  expires_at timestamptz NOT NULL
);
ALTER TABLE identity.answered_consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity.answered_consent FORCE ROW LEVEL SECURITY;
CREATE POLICY servico ON identity.answered_consent TO app_service USING (true) WITH CHECK (true);
CREATE POLICY limpeza_le ON identity.answered_consent FOR SELECT TO app_worker USING (true);
CREATE POLICY limpeza_apaga ON identity.answered_consent FOR DELETE TO app_worker
  USING (expires_at < now() - interval '24 hours');
GRANT SELECT, INSERT ON identity.answered_consent TO app_service;
GRANT SELECT (request_hash, expires_at), DELETE ON identity.answered_consent TO app_worker;
