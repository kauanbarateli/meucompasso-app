-- Toda tabela com dado de pessoa leva a própria versão. As dos avisos nasceram sem ela.
ALTER TABLE clickup_notice_channels ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE clickup_notice_events ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE clickup_notice_watermarks ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE clickup_notice_pending ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE clickup_notice_losses ADD COLUMN version integer NOT NULL DEFAULT 1;
