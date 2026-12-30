import { defineConfig } from "@neon/config/v1";

// O Neon é só o banco (ADR 0023). O login roda dentro do serviço (ADR 0024), então o login
// administrado fica desligado.
export default defineConfig({
  auth: false,
});
