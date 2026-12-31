-- A reclamação de um aviso tem o próprio prazo. Com as duas supressões no endereço, expires_at é a
-- que acaba por último, e aqui fica o fim da geral. Vazio: a geral acaba em expires_at.
ALTER TABLE identity.email_suppression ADD COLUMN general_until timestamptz;
