/** A lista de tabelas de dados independe da vista que descobre a captura. */
export const TABELAS_DO_CATALOGO = `
  SELECT n.nspname AS schema_name, c.relname AS table_name
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p') AND n.nspname NOT LIKE 'pg\\_%'
     AND n.nspname NOT IN ('information_schema', 'recovery')
     AND NOT (n.nspname = 'identity' AND c.relname IN ('daily_network_key', 'password_attempt', 'password_denial', 'registration_daily_slot'))`;

/** A estrutura volta, mas estas linhas nunca entram no dump nem nos trechos. */
export const DADOS_FORA_DA_COPIA = [
  "identity.daily_network_key",
  "identity.password_attempt",
  "identity.password_denial",
  "identity.registration_daily_slot",
] as const;

export const identificador = (nome: string) => `"${nome.replaceAll('"', '""')}"`;

/** Sessões, tokens e códigos que a restauração esvazia antes de liberar o serviço. */
export const ACESSOS_DESCARTADOS_NA_RESTAURACAO: readonly string[] = [
  "public.private_access_passes",
  "identity.oauthAccessToken",
  "identity.oauthRefreshToken",
  "identity.authorization_code_grant",
  "identity.session",
  "identity.verification",
  "identity.password_recovery",
  ...DADOS_FORA_DA_COPIA,
  "identity.email_confirmation",
  "identity.unconfirmed_recovery",
  // Leva links de acesso ainda por enviar.
  "identity.email_outbox",
];

/** A restauração muda de propósito: com a época nova, o aplicativo refaz a cópia local. */
export const MUDADAS_NA_RESTAURACAO: readonly string[] = ["sync_meta.journal_epoch"];
