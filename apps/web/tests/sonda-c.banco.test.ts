/**
 * REV-TB02-03 · sonda C. Copiar para apps/web/tests/.
 * Junção com MC03-03: lá, `current_owner_profile()` devolve e-mail nulo para a conta separada por
 * disputa (migração 202612261344). Aqui a função é trocada só na base deste teste. Em 12c1a15d a
 * consulta curta deve responder 503, porque servidor.ts:246 usa `conta.email.split`.
 */
import { createHash } from "node:crypto";
import { criarApiDoTimbro } from "@app/reunioes/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

it("a conta separada, sem endereço, recebe a consulta curta em vez de serviço fora", async () => {
  const pessoa = await ambiente.pessoa();
  const cliente = "transcricao-sintetica";
  const token = "token_sintetico_separada";
  const r = (texto: string, valores: unknown[]) => ambiente.comoAdmin(texto, valores);
  await r(
    `INSERT INTO identity."oauthClient" ("clientId", "redirectUris") VALUES ($1, '["https://cliente.exemplo.invalid/retorno"]')`,
    [cliente],
  );
  await r(
    "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'timbro')",
    [pessoa.titular, cliente],
  );
  for (const tabela of ["client_capability", "approved_client_capability"])
    await r(
      `INSERT INTO identity.${tabela} (owner_id, client_id, capability) VALUES ($1, $2, 'transcricoes.publicar')`,
      [pessoa.titular, cliente],
    );
  await r(
    "INSERT INTO identity.authorization_code_grant (code_hash, owner_id, client_id, generation, version) SELECT 'codigo-separada', owner_id, client_id, generation, version FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
    [pessoa.titular, cliente],
  );
  await r(
    `INSERT INTO identity."oauthAccessToken" (token, "clientId", "sessionId", "userId", "expiresAt", "createdAt", scopes, "authorizationCodeId")
     SELECT $3, $2, id, $1, '2030-01-01', $4, '[]', 'codigo-separada' FROM identity."session" WHERE "userId" = $1 LIMIT 1`,
    [
      pessoa.titular,
      cliente,
      createHash("sha256").update(token).digest("base64url"),
      ambiente.relogio.agora(),
    ],
  );
  await ambiente.comoAdmin(`CREATE OR REPLACE FUNCTION current_owner_profile()
    RETURNS TABLE (name text, email text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
    AS $$ SELECT u.name, NULL::text FROM identity."user" u WHERE u.id = public.current_owner_id() $$`);

  const resposta = await criarApiDoTimbro(ambiente.fontes).tratar(
    new Request(`${ORIGEM}/api/v1/timbro/account`, {
      headers: { authorization: `Bearer ${token}` },
    }),
  );
  expect(resposta.status).toBe(200);
  expect(await resposta.json()).toMatchObject({ name: "Pessoa Sintética" });
});
