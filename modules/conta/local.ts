import type { Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";

export const catalogoLocalDaConta: Catalogo = {
  // Só o primeiro acesso espera na fila; o perfil é gravado direto no serviço.
  salvarOnboarding: { type: "onboarding_conta", acao: "editar" },
};

export function contaNaCopia(
  visao: Visao,
  tipo: "onboarding_conta" | "perfilDaConta",
  titular: string,
) {
  const linha = visao.registros.find(
    (registro) => registro.type === tipo && registro.entity_id === titular,
  );
  return linha ? { id: linha.entity_id, version: linha.version, ...linha.fields } : null;
}
