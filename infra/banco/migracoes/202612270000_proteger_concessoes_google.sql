-- O servidor só recebe uma resposta booleana; nenhum dado de outra conta sai desta função.
-- O chamador toma antes a trava transacional das concessões Google, em comando separado.
CREATE FUNCTION google_concessao_protegida(identidade text, pedido_excluido uuid)
  RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT public.current_owner_id() IS NULL
      OR EXISTS (
        SELECT 1 FROM public.connections c
        WHERE c.service = 'google' AND c.status <> 'disconnected'
          AND (identidade IS NULL OR c.external_id = identidade)
      )
      OR EXISTS (
        SELECT 1 FROM public.connection_requests r
        WHERE r.service = 'google'
          AND (pedido_excluido IS NULL OR r.owner_id <> public.current_owner_id() OR r.id <> pedido_excluido)
      )
  $$;
REVOKE EXECUTE ON FUNCTION google_concessao_protegida(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION google_concessao_protegida(text, uuid) TO app_person;
