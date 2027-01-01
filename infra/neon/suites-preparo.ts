/**
 * Preparo de cada processo das suítes, no comando de `infra/neon`. As suítes de montagem e de
 * rotas escrevem o endereço sem senha, e o `pg` a lê do ambiente do próprio processo.
 */
import { inject } from "vitest";

const { senha, hostDoServico } = inject("banco");
process.env.PGPASSWORD = senha;
if (hostDoServico) process.env.PGSSLMODE = "verify-full";
