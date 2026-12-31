-- Papéis do pedido. Nenhum deles é dono de tabela nem pode ignorar políticas. A senha do
-- serviço, onde houver, é definida fora do repositório.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_service') THEN
    CREATE ROLE app_service LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_person') THEN
    CREATE ROLE app_person NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;

-- O serviço só chega às tabelas de pessoa assumindo o papel dela, dentro da transação.
GRANT app_person TO app_service WITH INHERIT FALSE, SET TRUE;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO app_person;

-- Titular da transação. Sem ele, nenhuma política deixa passar linha alguma.
CREATE FUNCTION current_owner_id() RETURNS uuid
  LANGUAGE sql STABLE
  SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('app.owner_id', true), '')::uuid $$;
