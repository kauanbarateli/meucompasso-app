-- Ameaça: senha, sessão ou aparelho serem revogados entre a prova e a escrita destrutiva.
-- As linhas confirmadas ficam travadas até o compromisso; nenhum token em claro chega aqui.
CREATE FUNCTION public.confirmar_credencial_da_escrita(
  derivado text, sessao_web uuid, token_hash text, cliente text, aparelho text
) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  titular uuid := public.current_owner_id();
  credencial boolean;
  sessao_valida boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM identity.account c
    WHERE c."userId" = titular AND c."providerId" = 'credential'
      AND c.password = derivado FOR SHARE
  ) INTO credencial;
  IF NOT credencial THEN RETURN false; END IF;
  IF sessao_web IS NOT NULL AND token_hash IS NULL AND cliente IS NULL AND aparelho IS NULL THEN
    SELECT public.confirmar_sessao_atual(sessao_web, clock_timestamp()) INTO sessao_valida;
  ELSIF sessao_web IS NULL AND token_hash IS NOT NULL AND cliente IS NOT NULL AND aparelho IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM identity."oauthAccessToken" t
      JOIN identity."oauthClient" c ON c."clientId" = t."clientId"
      JOIN identity.authorized_client a ON a.owner_id = t."userId" AND a.client_id = t."clientId"
      JOIN identity.authorization_code_grant g ON g.code_hash = t."authorizationCodeId"
        AND g.owner_id = a.owner_id AND g.client_id = a.client_id AND g.generation = a.generation
      JOIN identity.device d ON d.owner_id = g.owner_id AND d.client_id = g.client_id
        AND d.id = g.device_id AND d.generation = g.device_generation
      WHERE t.token = token_hash AND t."userId" = titular AND t."clientId" = cliente
        AND d.id = aparelho AND a.channel = 'mac' AND t."expiresAt" > clock_timestamp()
        AND t.revoked IS NULL AND a.revoked_at IS NULL AND g.ended_at IS NULL
        AND d.ended_at IS NULL AND NOT coalesce(c.disabled, false)
        AND d.last_contact_at > public.referencia_atividade(titular, clock_timestamp()) - interval '30 days'
      FOR SHARE OF t, c, a, g, d
    ) INTO sessao_valida;
  ELSE
    RETURN false;
  END IF;
  RETURN coalesce(sessao_valida, false);
END $$;
REVOKE ALL ON FUNCTION public.confirmar_credencial_da_escrita(text, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirmar_credencial_da_escrita(text, uuid, text, text, text) TO app_person;
