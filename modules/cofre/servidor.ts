import { instante } from "@app/base/tempo";
import {
  type ComandoComImpedimento,
  type Contexto,
  definirServidor,
  type Entidade,
} from "@app/servidor/modulo";
import { z } from "zod";
import { pedidoDeConfiguracao, pedidoDeConfirmacao } from "./contrato.ts";
import { inventarioDoCofre } from "./lib/inventario.ts";

const SIGILOSOS = [
  "format",
  "kdf",
  "password_salt",
  "password_envelope",
  "password_verifier_hash",
  "recovery_envelope",
  "recovery_verifier_hash",
  "key_proof_hash",
  "pass_proof_hash",
] as const;

const doTitular = ({ banco, titular }: Contexto) =>
  banco.selectFrom("vaults").where("owner_id", "=", titular);

const entidade: Entidade = {
  tipo: "cofre",
  async ler(contexto, id) {
    const linha = await doTitular(contexto)
      .select(["vault_id", "state", "version", "changed_at", "changed_channel"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: { state: linha.state, revision: linha.version, vault_id: linha.vault_id },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir(contexto, id, alteracao) {
    const { banco, titular } = contexto;
    const nova = pedidoDeConfiguracao.parse(alteracao.campos);
    const anterior = await doTitular(contexto).select("vault_id").executeTakeFirst();
    // O caminho comum ordena gravações por titular. A aposentadoria e a nova via entram juntas.
    if (anterior) {
      await banco
        .insertInto("vault_retired_ids")
        .values({ owner_id: titular, vault_id: anterior.vault_id })
        .execute();
    }
    const valores = {
      owner_id: titular,
      id,
      vault_id: nova.vault_id,
      version: alteracao.versao,
      generation: 1,
      state: "unconfirmed",
      format: nova.format,
      kdf: JSON.stringify(nova.kdf),
      password_salt: Buffer.from(nova.password_salt, "base64url"),
      password_envelope: Buffer.from(nova.password_envelope, "base64url"),
      password_verifier_hash: Buffer.from(nova.password_verifier_hash, "base64url"),
      recovery_envelope: Buffer.from(nova.recovery_envelope, "base64url"),
      recovery_verifier_hash: Buffer.from(nova.recovery_verifier_hash, "base64url"),
      key_proof_hash: Buffer.from(nova.key_proof_hash, "base64url"),
      pass_proof_hash: Buffer.from(nova.pass_proof_hash, "base64url"),
      changed_at: alteracao.agora,
      changed_channel: alteracao.canal,
    };
    await banco
      .insertInto("vaults")
      .values(valores)
      .onConflict((conflito) => conflito.column("owner_id").doUpdateSet(valores))
      .execute();
  },
  async atualizar({ banco, titular }, id, alteracao) {
    const confirmacao = pedidoDeConfirmacao.parse(alteracao.campos);
    await banco
      .updateTable("vaults")
      .set({
        state: confirmacao.state,
        version: alteracao.versao,
        changed_at: alteracao.agora,
        changed_channel: alteracao.canal,
      })
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .where("vault_id", "=", confirmacao.vault_id)
      .where("state", "=", "unconfirmed")
      .where("version", "=", confirmacao.revision)
      .returning("id")
      .executeTakeFirstOrThrow();
  },
  async remover() {
    throw new Error("Exclusão de Cofre exige a exclusão da conta.");
  },
};

const configurarCofre: ComandoComImpedimento = {
  soNoAplicativo: true,
  operacao: "criar",
  entidade,
  campos: pedidoDeConfiguracao,
  sigilosos: SIGILOSOS,
  async impedimento(contexto, _id, campos) {
    const atual = await doTitular(contexto).select(["vault_id", "state"]).executeTakeFirst();
    if (atual?.state === "confirmed") {
      return { code: "cofre_ja_existe", message: "O Cofre já foi configurado." };
    }
    const aposentado = await contexto.banco
      .selectFrom("vault_retired_ids")
      .select("vault_id")
      .where("owner_id", "=", contexto.titular)
      .where("vault_id", "=", campos.vault_id)
      .executeTakeFirst();
    if (atual?.vault_id === campos.vault_id || aposentado) {
      return {
        code: "cofre_repetido",
        message: "Abra a configuração novamente para gerar outra chave.",
      };
    }
    return null;
  },
};

const confirmarCofre: ComandoComImpedimento = {
  soNoAplicativo: true,
  operacao: "editar",
  entidade,
  campos: pedidoDeConfirmacao,
  sigilosos: SIGILOSOS,
  async impedimento(contexto, id, campos) {
    const atual = await entidade.ler(contexto, id);
    return atual &&
      atual.versao === campos.revision &&
      atual.campos.vault_id === campos.vault_id &&
      atual.campos.state === "unconfirmed"
      ? null
      : { code: "cofre_desatualizado", message: "A configuração mudou. Abra o Cofre novamente." };
  },
};

export function criarCofreNoServidor(liberado: (titular: string) => boolean = () => false) {
  return definirServidor({
    id: "cofre",
    liberado,
    comandos: { configurarCofre, confirmarCofre },
    consultas: {
      situacaoDoCofre: {
        soNoAplicativo: true,
        entrada: z.strictObject({}),
        carregar: (contexto: Contexto) =>
          doTitular(contexto)
            .select([
              "format",
              "vault_id",
              "state",
              "kdf",
              "password_salt",
              "version as revision",
              "generation",
            ])
            .executeTakeFirst(),
        montar: (linha) =>
          linha
            ? { ...linha, password_salt: (linha.password_salt as Buffer).toString("base64url") }
            : { state: "empty" },
      },
    },
    inventario: inventarioDoCofre,
    dadosDaConta: {
      async exportar(contexto) {
        const linha = await doTitular(contexto).select("state").executeTakeFirst();
        return {
          state: linha?.state ?? "empty",
          reason:
            "A exportação contém a situação do Cofre. A exportação dos envelopes cifrados aguarda uma forma de abri-los.",
        };
      },
      async excluir({ banco, titular }) {
        await banco.deleteFrom("vaults").where("owner_id", "=", titular).execute();
        await banco.deleteFrom("vault_retired_ids").where("owner_id", "=", titular).execute();
      },
    },
  });
}
