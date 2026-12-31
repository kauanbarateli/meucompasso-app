-- A escolha de desligar continua guardada mesmo se o Google retirar uma permissão depois.
ALTER TABLE connection_permissions ADD COLUMN granted boolean NOT NULL DEFAULT true;
ALTER TABLE connection_permissions ADD CONSTRAINT connection_permissions_disabled_or_granted
  CHECK (granted OR disabled_at IS NOT NULL);
