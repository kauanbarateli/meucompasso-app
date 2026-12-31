-- Qual versão de cada texto a pessoa aceitou, e quando (LG-03). Nada de endereço de rede nem
-- de navegador.
CREATE TABLE policy_acceptances (
  -- A cascata é o único caminho que apaga: roda como dona da tabela, e não como a pessoa.
  owner_id uuid NOT NULL REFERENCES accounts (owner_id) ON DELETE CASCADE,
  document text NOT NULL CHECK (document ~ '^[a-z_]+$'),
  text_version integer NOT NULL CHECK (text_version >= 1),
  version integer NOT NULL DEFAULT 1,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  -- Aceitar de novo a mesma versão não cria outra linha: vale o primeiro instante.
  PRIMARY KEY (owner_id, document, text_version)
);

ALTER TABLE policy_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_acceptances FORCE ROW LEVEL SECURITY;
CREATE POLICY titular ON policy_acceptances TO app_person
  USING (owner_id = (SELECT current_owner_id()))
  WITH CHECK (owner_id = (SELECT current_owner_id()));

-- Ameaça: a pessoa, ou quem usa o papel dela, apagar a prova do que foi aceito. Ela lê e
-- insere, só o que escolhe: o instante é o do banco, e a linha não muda nem sai.
GRANT SELECT ON policy_acceptances TO app_person;
GRANT INSERT (owner_id, document, text_version) ON policy_acceptances TO app_person;

-- Acesso que não virou conta (cadastro que parou no meio) sai na limpeza diária, um dia depois.
-- Ameaça: apagar o acesso no instante em que a conta dele está nascendo. Quem cria a conta
-- segura a linha do acesso; a limpeza trava as que vai apagar, pula as seguradas e confere de
-- novo, em outro comando, que não há conta.
CREATE FUNCTION hold_current_access()
  RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT EXISTS (
      SELECT 1 FROM identity."user" u WHERE u.id = public.current_owner_id() FOR KEY SHARE
    )
  $$;
REVOKE EXECUTE ON FUNCTION hold_current_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hold_current_access() TO app_person;

ALTER TABLE identity."user" ENABLE ROW LEVEL SECURITY;
-- O login segue como antes: o papel do serviço vê e muda tudo.
CREATE POLICY servico ON identity."user" TO app_service USING (true) WITH CHECK (true);
CREATE POLICY limpeza_le ON identity."user" FOR SELECT TO app_worker USING (true);
-- Travar a linha pede política de mudança. O `false` impede que ele mude alguma coisa.
CREATE POLICY limpeza_trava ON identity."user" FOR UPDATE TO app_worker
  USING ("createdAt" < now() - interval '24 hours') WITH CHECK (false);
CREATE POLICY limpeza_apaga ON identity."user" FOR DELETE TO app_worker USING (
  "createdAt" < now() - interval '24 hours'
  AND NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.owner_id = "user".id)
);
-- Só número e data de criação: nome e e-mail ficam de fora. Senha, sessões e acessos saem
-- pela cascata.
GRANT SELECT (id, "createdAt"), UPDATE ("updatedAt"), DELETE ON identity."user" TO app_worker;

-- A conta é o pai dos aceites: apagá-la leva a prova junto, pela cascata. Ameaça: o papel da
-- pessoa apagar a conta e recriá-la, ficando sem o que aceitou. Ele perde o DELETE; o único
-- caminho é a função do fluxo de apagar a conta.
-- O que protege as outras contas é o filtro de titular dentro da função, e só ele: ela roda
-- como o papel que migra, que ignora a segurança por linha (BYPASSRLS, aqui e no Neon), e
-- nem FORCE RLS nem política o limitam. Sem titular na transação, o filtro não acha linha.
-- Limite conhecido: quem executa SQL com o papel da pessoa ainda pode chamar a função. O papel
-- próprio da exclusão, sem BYPASSRLS, vem com o LG-02.
REVOKE DELETE ON accounts FROM app_person;
CREATE FUNCTION delete_current_account()
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    DELETE FROM public.accounts WHERE owner_id = public.current_owner_id()
  $$;
REVOKE EXECUTE ON FUNCTION delete_current_account() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_current_account() TO app_person;
