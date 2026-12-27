-- O prazo vem dos gatilhos do armazenamento e de qualquer conferência ainda válida.
CREATE FUNCTION storage_private.prazos_de_remocao(chaves uuid[], corte timestamptz)
  RETURNS TABLE (storage_key uuid, prazo timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT q.storage_key, p.prazo
    FROM storage_private.removal_queue q
    LEFT JOIN public.stored_keys k ON k.owner_id = q.owner_id AND k.storage_key = q.storage_key
    LEFT JOIN public.stored_versions v ON v.owner_id = k.owner_id AND v.id = k.version_id
    CROSS JOIN LATERAL (SELECT greatest(q.remove_after, q.not_before,
      CASE v.status WHEN 'pending' THEN v.expires_at WHEN 'checking' THEN v.checking_until END
    ) AS prazo) p
    WHERE q.owner_id = public.current_owner_id()
      AND (chaves IS NULL OR q.storage_key = ANY(chaves))
      AND (corte IS NULL OR p.prazo <= least(corte, statement_timestamp()))
      AND NOT EXISTS (
        SELECT 1 FROM public.stored_objects o WHERE o.owner_id = q.owner_id AND o.current_key = q.storage_key
      )
  $$;

REVOKE ALL ON FUNCTION storage_private.prazos_de_remocao(uuid[], timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION storage_private.prazos_de_remocao(uuid[], timestamptz) TO app_person;

CREATE INDEX jobs_remocao_viva_idx ON jobs (owner_id, entity_id)
  WHERE kind = 'arquivos' AND entity_type = 'chave' AND status IN ('pending', 'running');
