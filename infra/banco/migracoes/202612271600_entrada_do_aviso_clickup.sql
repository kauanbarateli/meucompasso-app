-- A entrada anônima do aviso roda como `app_service`, que não usa `public` (papeis.sql). A função
-- que só devolve o titular do canal opaco passa para um esquema próprio, sem abrir `public`.
CREATE SCHEMA channel_entry;
REVOKE ALL ON SCHEMA channel_entry FROM PUBLIC;
GRANT USAGE ON SCHEMA channel_entry TO app_service;
ALTER FUNCTION public.clickup_notice_owner(uuid) SET SCHEMA channel_entry;
