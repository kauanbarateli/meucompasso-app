-- Sem confirmação, a recusa só vale com o motivo que a releitura deu. Na regra da 202612272000 o
-- motivo vazio passava: comparado com a lista, nulo não dá falso, e o CHECK aceita o que não é falso.
ALTER TABLE external_operations ADD CONSTRAINT external_operations_refusal_reason
  CHECK (status <> 'refused' OR confirmed_at IS NOT NULL OR reason IS NOT NULL) NOT VALID;
