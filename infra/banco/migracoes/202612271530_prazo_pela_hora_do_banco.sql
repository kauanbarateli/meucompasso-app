-- Ameaça: o relógio de quem pede atrasado encurtar a espera, até a exclusão sair sem os sete dias.
-- O prazo nunca começa antes da hora do banco. A marca do pedido continua com o instante recebido,
-- que a desistência compara com o relógio de quem desiste (LG-02, ADR 0070).
CREATE OR REPLACE FUNCTION public.pedir_exclusao_atual(derivado text, sessao uuid, instante timestamptz)
  RETURNS timestamptz
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  prazo timestamptz;
BEGIN
  IF NOT public.confirmar_credencial_atual(derivado, sessao, instante) THEN RETURN NULL; END IF;
  prazo := greatest(instante, clock_timestamp()) + interval '7 days';
  UPDATE public.accounts SET deletion_requested_at = instante, deletion_due_at = prazo
   WHERE owner_id = public.current_owner_id() AND deletion_requested_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN prazo;
END $$;
