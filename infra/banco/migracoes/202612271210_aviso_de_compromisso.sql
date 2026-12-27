-- Aviso antes de compromisso (MC28-05): a antecedência geral e as antecedências novas.
ALTER TABLE notice_types ADD COLUMN lead text
  CHECK (lead IN ('5_minutos', '10_minutos', '15_minutos', '30_minutos'));

ALTER TABLE notice_choices DROP CONSTRAINT notice_choices_lead_check;
ALTER TABLE notice_choices ADD CONSTRAINT notice_choices_lead_check CHECK (
  lead IN ('na_hora', '5_minutos', '10_minutos', '15_minutos', '30_minutos', '1_hora', '1_dia', 'padrao')
);
