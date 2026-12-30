import { createHash, timingSafeEqual } from "node:crypto";
import { instante } from "@app/base/tempo";
import { Recusa } from "@app/servidor/api";
import {
  type ComandoComImpedimento,
  type Contexto,
  type ContextoPrivado,
  definirServidor,
  type Entidade,
  SO_COMANDOS_E_BLOCOS,
} from "@app/servidor/modulo";
import { z } from "zod";
import {
  pedidoDeAbertura,
  pedidoDeBloqueio,
  pedidoDeConfiguracao,
  pedidoDeConfirmacao,
  pedidoDeItem,
  pedidoDeLista,
  pedidoDePasse,
  pedidoDeReinicio,
  pedidoDeTroca,
} from "./contrato.ts";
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

const acesso = {
  grupo: "conteudo",
  campoRecurso: "vault_id",
  campoGeracao: "generation",
  validadeSegundos: 300,
} as const;

const tentativas = (via: "senha" | "recuperacao" | "senhaDaConta") => ({
  grupo: acesso.grupo,
  via,
  campoRecurso: acesso.campoRecurso,
  limite: 5,
  esperaInicialSegundos: 60,
  esperaMaximaSegundos: 3600,
});

/** Compara sempre 32 bytes, mesmo quando não há Cofre correspondente. */
function provaConfere(prova: string, esperado: Buffer | undefined) {
  const resumo = createHash("sha256").update(Buffer.from(prova, "base64url")).digest();
  const valido = timingSafeEqual(resumo, esperado ?? Buffer.alloc(32));
  return valido && esperado !== undefined;
}

/** Usa o identificador público do Cofre sem expor o identificador interno da configuração. */
const entidadeDeTroca: Entidade = {
  ...entidade,
  async ler(contexto, id) {
    const linha = await doTitular(contexto)
      .select(["vault_id", "state", "version", "generation", "changed_at", "changed_channel"])
      .where("vault_id", "=", id)
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: {
        vault_id: linha.vault_id,
        state: linha.state,
        revision: linha.version,
        generation: linha.generation,
      },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async atualizar({ banco, titular }, id, alteracao) {
    const troca = pedidoDeTroca.parse(alteracao.campos);
    await banco
      .updateTable("vaults")
      .set({
        version: alteracao.versao,
        generation: troca.generation + 1,
        password_salt: Buffer.from(troca.password_salt, "base64url"),
        password_envelope: Buffer.from(troca.password_envelope, "base64url"),
        password_verifier_hash: Buffer.from(troca.password_verifier_hash, "base64url"),
        recovery_envelope: Buffer.from(troca.recovery_envelope, "base64url"),
        recovery_verifier_hash: Buffer.from(troca.recovery_verifier_hash, "base64url"),
        changed_at: alteracao.agora,
        changed_channel: alteracao.canal,
      })
      .where("owner_id", "=", titular)
      .where("vault_id", "=", id)
      .where("vault_id", "=", troca.vault_id)
      .where("state", "=", "confirmed")
      .where("version", "=", troca.revision)
      .where("generation", "=", troca.generation)
      .returning("id")
      .executeTakeFirstOrThrow();
  },
};

function trocaPor(via: "senha" | "recuperacao"): ComandoComImpedimento {
  return {
    soNoAplicativo: true,
    operacao: "editar",
    entidade: entidadeDeTroca,
    campos: pedidoDeTroca,
    sigilosos: [...SIGILOSOS, "verifier", "proof"],
    versaoExata: true,
    semJuncao: true,
    tentativas: tentativas(via),
    invalidarPasses: { grupo: acesso.grupo, campoRecurso: acesso.campoRecurso },
    async impedimento(contexto, id, campos) {
      const pedido = pedidoDeTroca.parse(campos);
      const atual = await doTitular(contexto)
        .select(["password_verifier_hash", "recovery_verifier_hash", "key_proof_hash"])
        .where("vault_id", "=", id)
        .where("vault_id", "=", pedido.vault_id)
        .where("state", "=", "confirmed")
        .where("version", "=", pedido.revision)
        .where("generation", "=", pedido.generation)
        .executeTakeFirst();
      const verificador =
        via === "senha" ? atual?.password_verifier_hash : atual?.recovery_verifier_hash;
      // Conferir ambos sempre, inclusive quando o Cofre ou uma das provas não existe.
      const viaCorreta = provaConfere(pedido.verifier, verificador);
      const chaveCorreta = provaConfere(pedido.proof, atual?.key_proof_hash);
      if (!viaCorreta || !chaveCorreta) throw new Recusa("sem_permissao");
      return null;
    },
  };
}

/** Recomeçar elimina apenas os envelopes deste Cofre, e aposenta o identificador na mesma transação. */
const entidadeDeReinicio: Entidade = {
  ...entidadeDeTroca,
  async atualizar({ banco, titular }, id, alteracao) {
    const pedido = pedidoDeReinicio.parse(alteracao.campos);
    const linha = await banco
      .selectFrom("vaults")
      .select("vault_id")
      .where("owner_id", "=", titular)
      .where("vault_id", "=", id)
      .where("vault_id", "=", pedido.vault_id)
      .where("state", "=", "confirmed")
      .where("version", "=", pedido.revision)
      .where("generation", "=", pedido.generation)
      .executeTakeFirstOrThrow();
    await banco
      .insertInto("vault_retired_ids")
      .values({ owner_id: titular, vault_id: linha.vault_id })
      .execute();
    await banco.deleteFrom("vault_items").where("owner_id", "=", titular).execute();
    await banco
      .deleteFrom("vaults")
      .where("owner_id", "=", titular)
      .where("vault_id", "=", linha.vault_id)
      .execute();
  },
};

const recomecarCofre: ComandoComImpedimento = {
  soNoAplicativo: true,
  operacao: "editar",
  entidade: entidadeDeReinicio,
  campos: pedidoDeReinicio,
  sigilosos: ["account_password"],
  versaoExata: true,
  semJuncao: true,
  confirmarSenhaDaConta: { campo: "account_password" },
  alertaDeSeguranca: true,
  tentativas: { ...tentativas("senhaDaConta"), grupo: "recomeco" },
  invalidarPasses: { grupo: acesso.grupo, campoRecurso: acesso.campoRecurso },
  async impedimento(contexto, id, campos) {
    const pedido = pedidoDeReinicio.parse(campos);
    const atual = await entidadeDeReinicio.ler(contexto, id);
    if (
      atual?.campos.state !== "confirmed" ||
      atual.campos.vault_id !== pedido.vault_id ||
      atual.versao !== pedido.revision ||
      atual.campos.generation !== pedido.generation
    )
      throw new Recusa("sem_permissao");
    return null;
  },
};

async function abrirVia(
  contexto: ContextoPrivado,
  entrada: z.infer<typeof pedidoDeAbertura>,
  via: "senha" | "recuperacao",
) {
  const linha = await contexto.banco
    .selectFrom("vaults")
    .select([
      "password_envelope",
      "recovery_envelope",
      "password_verifier_hash",
      "recovery_verifier_hash",
    ])
    .where("owner_id", "=", contexto.titular)
    .where("vault_id", "=", entrada.vault_id)
    .where("state", "=", "confirmed")
    .executeTakeFirst();
  const esperado = via === "senha" ? linha?.password_verifier_hash : linha?.recovery_verifier_hash;
  if (!provaConfere(entrada.verifier, esperado)) throw new Recusa("sem_permissao");
  const envelope = via === "senha" ? linha?.password_envelope : linha?.recovery_envelope;
  if (!envelope) throw new Recusa("sem_permissao");
  return { comprovada: true, dados: { envelope: envelope.toString("base64url") } };
}

const item: Entidade = {
  tipo: "itemDoCofre",
  async ler(contexto, id) {
    const linha = await contexto.banco
      .selectFrom("vault_items")
      .innerJoin("vaults", "vaults.owner_id", "vault_items.owner_id")
      .select([
        "vault_items.version",
        "vault_items.envelope",
        "vault_items.deleted_at",
        "vault_items.changed_at",
        "vault_items.changed_channel",
        "vaults.vault_id",
        "vaults.generation",
      ])
      .where("vault_items.owner_id", "=", contexto.titular)
      .where("vault_items.item_id", "=", id)
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: Number(linha.version),
      campos: {
        vault_id: linha.vault_id,
        generation: linha.generation,
        envelope: (linha.envelope as Buffer).toString("base64url"),
        deleted: linha.deleted_at !== null,
      },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir(contexto, id, alteracao) {
    const campos = pedidoDeItem.parse(alteracao.campos);
    await contexto.banco
      .insertInto("vault_items")
      .values({
        owner_id: contexto.titular,
        item_id: id,
        version: alteracao.versao,
        envelope: Buffer.from(campos.envelope, "base64url"),
        deleted_at: null,
        changed_at: alteracao.agora,
        changed_channel: alteracao.canal,
      })
      .execute();
  },
  async atualizar(contexto, id, alteracao) {
    const campos = pedidoDeItem.parse(alteracao.campos);
    await contexto.banco
      .updateTable("vault_items")
      .set({
        version: alteracao.versao,
        envelope: Buffer.from(campos.envelope, "base64url"),
        deleted_at: campos.deleted ? alteracao.agora : null,
        changed_at: alteracao.agora,
        changed_channel: alteracao.canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("item_id", "=", id)
      .execute();
  },
  async remover() {
    throw new Error("A exclusão de item usa a versão cifrada seguinte.");
  },
};

async function cofreAtual(contexto: Contexto, campos: Record<string, unknown>) {
  const atual = await doTitular(contexto)
    .select(["vault_id", "generation", "state"])
    .executeTakeFirst();
  return (
    atual?.state === "confirmed" &&
    atual.vault_id === campos.vault_id &&
    atual.generation === campos.generation
  );
}

const criarItemDoCofre: ComandoComImpedimento = {
  soNoAplicativo: true,
  operacao: "criar",
  entidade: item,
  campos: pedidoDeItem,
  sigilosos: ["envelope"],
  passe: acesso,
  async impedimento(contexto, _id, campos) {
    if (campos.deleted !== false || !(await cofreAtual(contexto, campos)))
      return { code: "cofre_desatualizado", message: "Abra o Cofre novamente." };
    return null;
  },
};
const editarItemDoCofre: ComandoComImpedimento = {
  soNoAplicativo: true,
  operacao: "editar",
  entidade: item,
  campos: pedidoDeItem,
  sigilosos: ["envelope"],
  passe: acesso,
  versaoExata: true,
  async impedimento(contexto, id, campos) {
    const atual = await item.ler(contexto, id);
    if (atual?.campos.deleted || !(await cofreAtual(contexto, campos)))
      return { code: "cofre_desatualizado", message: "Abra o Cofre novamente." };
    return null;
  },
};

export function criarCofreNoServidor(liberado: (titular: string) => boolean = () => false) {
  return definirServidor({
    id: "cofre",
    // O que é do Cofre só sai sozinho (ADR 0134).
    foraDoLote: true,
    desativacao: {
      ...SO_COMANDOS_E_BLOCOS,
      antes: "O Cofre fecha antes: a chave não fica guardada em nenhum lugar.",
    },
    liberado,
    comandos: {
      configurarCofre,
      confirmarCofre,
      criarItemDoCofre,
      editarItemDoCofre,
      recomecarCofre,
      trocarCofrePorSenha: trocaPor("senha"),
      trocarCofrePorRecuperacao: trocaPor("recuperacao"),
    },
    privadas: {
      abrirCofrePorSenha: {
        soNoAplicativo: true,
        entrada: pedidoDeAbertura,
        tentativas: tentativas("senha"),
        executar: (contexto: ContextoPrivado, entrada: z.infer<typeof pedidoDeAbertura>) =>
          abrirVia(contexto, entrada, "senha"),
      },
      abrirCofrePorRecuperacao: {
        soNoAplicativo: true,
        entrada: pedidoDeAbertura,
        tentativas: tentativas("recuperacao"),
        executar: (contexto: ContextoPrivado, entrada: z.infer<typeof pedidoDeAbertura>) =>
          abrirVia(contexto, entrada, "recuperacao"),
      },
      pedirPasseDoCofre: {
        soNoAplicativo: true,
        entrada: pedidoDePasse,
        passe: acesso,
        async executar(contexto: ContextoPrivado, entrada: z.infer<typeof pedidoDePasse>) {
          const linha = await contexto.banco
            .selectFrom("vaults")
            .select("pass_proof_hash")
            .where("owner_id", "=", contexto.titular)
            .where("vault_id", "=", entrada.vault_id)
            .where("generation", "=", entrada.generation)
            .where("state", "=", "confirmed")
            .executeTakeFirst();
          if (!provaConfere(entrada.proof, linha?.pass_proof_hash))
            throw new Recusa("sem_permissao");
          return { comprovada: true, dados: { aberto: true } };
        },
      },
      listarItensDoCofre: {
        soNoAplicativo: true,
        entrada: pedidoDeLista,
        exigirPasse: { ...acesso, campoAutorizacao: "authorization" },
        async executar(contexto: ContextoPrivado, entrada: z.infer<typeof pedidoDeLista>) {
          const atual = await contexto.banco
            .selectFrom("vaults")
            .select(["vault_id", "generation", "state"])
            .where("owner_id", "=", contexto.titular)
            .executeTakeFirst();
          if (
            atual?.state !== "confirmed" ||
            atual.vault_id !== entrada.vault_id ||
            atual.generation !== entrada.generation
          )
            throw new Recusa("sem_permissao");
          let consulta = contexto.banco
            .selectFrom("vault_items")
            .select(["item_id", "version", "envelope"])
            .where("owner_id", "=", contexto.titular)
            .where("deleted_at", "is", null)
            .orderBy("item_id")
            .limit(17);
          if (entrada.after) consulta = consulta.where("item_id", ">", entrada.after);
          const linhas = await consulta.execute();
          const pagina = linhas.slice(0, 16);
          return {
            items: pagina.map((linha) => ({
              item_id: linha.item_id,
              version: Number(linha.version),
              envelope: (linha.envelope as Buffer).toString("base64url"),
            })),
            after: linhas.length > 16 ? pagina.at(-1)?.item_id : null,
          };
        },
      },
      bloquearCofre: {
        soNoAplicativo: true,
        entrada: pedidoDeBloqueio,
        bloquear: { ...acesso, campoAutorizacao: "authorization" },
        async executar() {
          return { bloqueado: true };
        },
      },
    },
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
    excluidos: {
      prazoEmDias: 30,
      async apagarAnteriores(contexto, limite) {
        await contexto.banco
          .deleteFrom("vault_items")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "is not", null)
          .where("deleted_at", "<", limite)
          .execute();
      },
    },
    inventario: inventarioDoCofre,
    dadosDaConta: {
      soNoAplicativo: true,
      motivoDaExclusao:
        "Os dados protegidos por desbloqueio próprio ficam disponíveis apenas no aplicativo.",
      async excluirDoTitular({ banco, titular }) {
        await banco.deleteFrom("vault_items").where("owner_id", "=", titular).execute();
        await banco.deleteFrom("vaults").where("owner_id", "=", titular).execute();
        await banco.deleteFrom("vault_retired_ids").where("owner_id", "=", titular).execute();
      },
    },
  });
}
