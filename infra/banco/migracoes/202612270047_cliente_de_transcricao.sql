-- Cliente nativo com retorno no próprio computador; as capacidades são decididas no serviço.
INSERT INTO identity."oauthClient" (
  "clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes",
  "requirePKCE", "applicationType", "createdAt", "updatedAt"
) VALUES (
  'timbro', 'Timbro', '["http://127.0.0.1/retorno"]', 'none',
  '["authorization_code","refresh_token"]', '["code"]', true, 'native', now(), now()
);
