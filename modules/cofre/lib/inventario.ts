import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventarioDoCofre = [
  {
    tabela: "public.vaults",
    guarda: "Situação do Cofre, chaves cifradas e resumos de conferência.",
    para: "Configurar o Cofre e separar o acesso dele da entrada na conta.",
    prazo: "Até a substituição da configuração interrompida ou a exclusão da conta.",
    recebe: ["hospedagem", "banco"],
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      vault_id: "tecnico",
      state: "tecnico",
      version: "tecnico",
      generation: "tecnico",
      format: "tecnico",
      kdf: "tecnico",
      password_salt: "tecnico",
      password_envelope: "tecnico",
      password_verifier_hash: "identificacao",
      recovery_envelope: "tecnico",
      recovery_verifier_hash: "identificacao",
      key_proof_hash: "tecnico",
      pass_proof_hash: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
  },
  {
    tabela: "public.vault_retired_ids",
    guarda: "Identificadores de configurações antigas do Cofre.",
    para: "Impedir que uma configuração antiga volte a aceitar pedidos.",
    prazo: "Até a exclusão da conta.",
    recebe: ["hospedagem", "banco"],
    colunas: {
      owner_id: "identificacao",
      vault_id: "tecnico",
      version: "tecnico",
    },
  },
] as const satisfies readonly DeclaracaoDeTabela[];
