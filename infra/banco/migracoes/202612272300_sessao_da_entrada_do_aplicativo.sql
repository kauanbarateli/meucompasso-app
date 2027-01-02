-- A sessão que a entrada do aplicativo abre só serve para emitir o código (ADR 0141): ninguém
-- recebe o cookie dela. Apagá-la não é a pessoa saindo, e não pode trancar o Cofre em outro lugar.
ALTER TABLE identity."session" ADD COLUMN entrada_do_aplicativo boolean NOT NULL DEFAULT false;
CREATE OR REPLACE TRIGGER invalidate_private_access_on_signout AFTER DELETE ON identity."session"
  FOR EACH ROW WHEN (NOT OLD.entrada_do_aplicativo)
  EXECUTE FUNCTION identity.invalidate_private_access_on_signout();
