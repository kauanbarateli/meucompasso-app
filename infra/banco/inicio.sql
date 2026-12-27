-- Só no ambiente local. No serviço publicado, o papel que migra é o dono criado pelo
-- provedor, que também ignora as políticas por linha: por isso ele nunca atende pedido.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_migrator') THEN
    CREATE ROLE app_migrator LOGIN CREATEROLE BYPASSRLS;
  END IF;
END
$$;
