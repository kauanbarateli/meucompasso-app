/**
 * O caminho de toda escrita, dentro de uma transação no papel da pessoa: trava o contador do
 * titular, procura o recibo, compara com o estado atual e grava registro, número de mudança,
 * recibo e trabalhos juntos.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Campos, Canal, Comando, Contexto, ModuloNoServidor, Registro } from "../modulo.ts";
import { travarContadorDeMudancas } from "../modulo.ts";
import { canonico, iguais } from "./canonico.ts";
import {
  conferirPasse,
  escopoDeModulo,
  geracaoDeclarada,
  invalidarPasses,
  recursoDeclarado,
} from "./controle-de-acesso.ts";
import type { Envelope } from "./envelope.ts";
import { recusarPorImpedimento } from "./impedimento.ts";
import { Recusa } from "./recusa.ts";

export interface Recibo {
  contract: "sync/v1";
  operation_id: string;
  entity_id: string;
  result: "applied" | "conflict" | "rejected";
  code: string | null;
  message: string | null;
  version: number | null;
  change_number: number | null;
  recorded_at: string;
  conflicts: { field: string; current?: unknown }[];
  last_change: { channel: Canal; at: string } | null;
}

export interface Pedido {
  envelope: Envelope;
  comando: Comando;
  contexto: Contexto;
  canal: Canal;
  cliente: string;
}

export interface Fontes {
  chave: string;
  ids: GeradorDeIds;
  modulos: readonly ModuloNoServidor[];
}

type Decisao = Pick<Recibo, "result" | "code" | "message" | "version"> &
  Partial<Pick<Recibo, "conflicts" | "last_change">> & {
    /** Presente só quando há o que gravar. */
    gravar?: () => Promise<void>;
    /** A mudança partiu do que a pessoa via: não juntou nada que ela não tivesse visto. */
    partiuDoVisto?: boolean;
  };

const MENSAGENS = {
  invalido: "Confira os campos e tente de novo.",
  nao_encontrado: "Registro não encontrado.",
  operacao_anterior_sem_efeito: "A alteração anterior não foi aplicada. Escolha o que manter.",
} as const;

const recusado = (code: "invalido" | "nao_encontrado", message?: string): Decisao => ({
  result: "rejected",
  code,
  message: message ?? MENSAGENS[code],
  version: null,
});

const ultimaMudanca = ({ canal, alteradoEm }: Registro) => ({ channel: canal, at: alteradoEm });

function emConflito(atual: Registro, conflicts: Recibo["conflicts"]): Decisao {
  return {
    result: "conflict",
    code: null,
    message: null,
    version: atual.versao,
    conflicts,
    last_change: ultimaMudanca(atual),
  };
}

/**
 * O identificador já teve uma mudança aplicada, mesmo que o registro tenha sido excluído.
 * Recriá-lo faria a versão voltar a 1, e um pedido atrasado acertaria o registro novo.
 */
async function jaUsado({ banco, titular }: Contexto, tipo: string, id: Id) {
  // O diário é limpo por prazo; esta tabela, nunca.
  const linha = await banco
    .selectFrom("used_identifiers")
    .select("entity_id")
    .where("owner_id", "=", titular)
    .where("entity_type", "=", tipo)
    .where("entity_id", "=", id)
    .limit(1)
    .executeTakeFirst();
  return linha !== undefined;
}

/** Valida os valores novos e aplica a regra do módulo. */
function conferir(comando: Comando, valores: Campos): { campos: Campos } | { motivo?: string } {
  const lido = comando.campos?.safeParse(valores);
  // Campo que o módulo não conhece some na validação: recusar, para não perder em silêncio.
  if (!lido?.success || Object.keys(valores).some((nome) => !Object.hasOwn(lido.data, nome))) {
    return {};
  }
  const motivo = comando.regra?.(lido.data);
  return motivo ? { motivo } : { campos: lido.data };
}

/**
 * `versaoObservada` é a que a pessoa via, ou a que a operação citada produziu. Nesse segundo
 * caso, `anteriorLimpa` diz se aquela versão só tinha o que a pessoa via.
 */
async function decidir(
  { envelope, comando, contexto, canal }: Pedido,
  versaoObservada: number | null,
  anteriorLimpa = true,
): Promise<Decisao> {
  const { entidade } = comando;
  const { entity_id: id, changes } = envelope;
  const nomes = Object.keys(changes);
  const valores = Object.fromEntries(nomes.map((nome) => [nome, changes[nome]?.next]));
  const atual = await entidade.ler(contexto, id);
  const alteracao = (versao: number, campos: Campos) => ({
    versao,
    campos,
    agora: contexto.agora,
    canal,
  });
  // Na criação não há o que ver antes.
  const partiuDoVisto =
    comando.operacao === "criar" || (anteriorLimpa && atual?.versao === versaoObservada);
  const aplicado = (version: number, gravar: () => Promise<void>): Decisao => ({
    result: "applied",
    code: null,
    message: null,
    version,
    gravar,
    partiuDoVisto,
  });

  if (comando.operacao === "criar") {
    if (versaoObservada !== null || atual || (await jaUsado(contexto, entidade.tipo, id))) {
      return recusado("invalido");
    }
    const lido = conferir(comando, valores);
    if (!("campos" in lido)) return recusado("invalido", lido.motivo);
    const impedido = await recusarPorImpedimento(comando, contexto, id, lido.campos);
    if (impedido) return impedido;
    return aplicado(1, () => entidade.inserir(contexto, id, alteracao(1, lido.campos)));
  }

  // Antes de validar qualquer coisa: inexistente e de outra conta respondem igual.
  if (!atual) return recusado("nao_encontrado");
  if (versaoObservada === null) return recusado("invalido");
  const versao = atual.versao + 1;

  if (comando.operacao === "excluir") {
    if (nomes.length) return recusado("invalido");
    // A versão pode ser a da operação citada e mesmo assim conter o que a pessoa não viu.
    if (!partiuDoVisto) return emConflito(atual, []);
    const impedido = await recusarPorImpedimento(comando, contexto, id, {});
    if (impedido) return impedido;
    return aplicado(versao, () => entidade.remover(contexto, id));
  }

  if (comando.versaoExata && !partiuDoVisto) return emConflito(atual, []);

  if (!nomes.length || nomes.some((nome) => !Object.hasOwn(changes[nome] ?? {}, "seen"))) {
    return recusado("invalido");
  }
  const lido = conferir(comando, valores);
  if (!("campos" in lido)) return recusado("invalido", lido.motivo);
  const conflitos = nomes
    .filter(
      (nome) =>
        !iguais(atual.campos[nome], changes[nome]?.seen) &&
        !iguais(atual.campos[nome], lido.campos[nome]),
    )
    .map((nome) =>
      comando.sigilosos?.includes(nome)
        ? { field: nome }
        : { field: nome, current: atual.campos[nome] },
    );
  if (conflitos.length) return emConflito(atual, conflitos);

  const impedido = await recusarPorImpedimento(comando, contexto, id, lido.campos, atual);
  if (impedido) return impedido;

  return aplicado(versao, () => entidade.atualizar(contexto, id, alteracao(versao, lido.campos)));
}

/** A operação citada em `after`. Lança quando o titular não a conhece. */
async function anterior({ banco, titular }: Contexto, operacao: Id) {
  const linha = await banco
    .selectFrom("operation_receipts")
    .select(["entity_type", "entity_id", "result", "entity_version", "applied_on_seen"])
    .where("owner_id", "=", titular)
    .where("operation_id", "=", operacao)
    .executeTakeFirst();
  if (!linha) throw new Recusa("operacao_anterior_desconhecida");
  return linha as {
    entity_type: string;
    entity_id: string;
    result: Recibo["result"];
    entity_version: number | null;
    applied_on_seen: boolean;
  };
}

async function seguinte(pedido: Pedido): Promise<Decisao> {
  const { envelope, comando, contexto } = pedido;
  if (envelope.after === null) return decidir(pedido, envelope.observed_version);

  const previa = await anterior(contexto, envelope.after);
  // Tem de ser o mesmo registro: tipo e identificador. O cliente não se compara: quem entra de
  // novo no Mac recebe outro `client_id`, e as pendências anteriores ficariam presas para sempre.
  if (previa.entity_type !== comando.entidade.tipo || previa.entity_id !== envelope.entity_id) {
    return recusado("invalido");
  }
  if (previa.result !== "applied") {
    const atual = await comando.entidade.ler(contexto, envelope.entity_id);
    return {
      result: "conflict",
      code: "operacao_anterior_sem_efeito",
      message: MENSAGENS.operacao_anterior_sem_efeito,
      version: atual?.versao ?? null,
      last_change: atual ? ultimaMudanca(atual) : null,
    };
  }
  return decidir(pedido, previa.entity_version, previa.applied_on_seen);
}

export async function executarComando(pedido: Pedido, fontes: Fontes): Promise<Recibo> {
  const { envelope, comando, contexto, canal, cliente } = pedido;
  const { banco, titular, agora } = contexto;
  // Com chave, o resumo guardado não serve para adivinhar o que foi enviado.
  const { authorization: _autorizacao, ...conteudo } = envelope;
  const resumo = createHmac("sha256", fontes.chave).update(canonico(conteudo)).digest();

  // Trava a linha até o fim: é o que ordena as gravações do titular.
  const numeroAnterior = await travarContadorDeMudancas(contexto);
  const camposEnviados = Object.fromEntries(
    Object.entries(envelope.changes).map(([campo, mudanca]) => [campo, mudanca.next]),
  );
  const modulo = fontes.modulos.find((candidato) =>
    Object.hasOwn(candidato.comandos, envelope.command),
  );
  if (comando.passe) {
    const { campoRecurso, campoGeracao, validadeSegundos, grupo } = comando.passe;
    const recurso = recursoDeclarado(camposEnviados, campoRecurso);
    const geracao = geracaoDeclarada(camposEnviados, campoGeracao);
    if (
      !modulo ||
      !recurso ||
      !geracao ||
      !contexto.sessao ||
      !(await conferirPasse(banco, titular, envelope.authorization, {
        grupo: escopoDeModulo(modulo.id, grupo),
        recurso,
        geracao,
        sessao: contexto.sessao,
        validadeSegundos,
      }))
    )
      throw new Recusa("sem_permissao");
  }

  const guardado = await banco
    .selectFrom("operation_receipts")
    .select(["digest", "receipt"])
    .where("owner_id", "=", titular)
    .where("operation_id", "=", envelope.operation_id)
    .executeTakeFirst();
  if (guardado) {
    if (!timingSafeEqual(guardado.digest as Buffer, resumo)) {
      throw new Recusa("conflito_de_recibo");
    }
    return guardado.receipt as Recibo;
  }

  const { gravar, partiuDoVisto = false, ...decisao } = await seguinte(pedido);
  const { entidade } = comando;
  let numero: number | null = null;

  if (gravar) {
    numero = numeroAnterior + 1;
    await gravar();
    if (comando.invalidarPasses) {
      const recurso = recursoDeclarado(camposEnviados, comando.invalidarPasses.campoRecurso);
      if (!modulo || !recurso) throw new Recusa("invalido");
      await invalidarPasses(
        banco,
        titular,
        escopoDeModulo(modulo.id, comando.invalidarPasses.grupo),
        recurso,
      );
    }
    if (pedido.comando.operacao === "criar") {
      await banco
        .insertInto("used_identifiers")
        .values({ owner_id: titular, entity_type: entidade.tipo, entity_id: envelope.entity_id })
        .execute();
    }
    await banco
      .updateTable("change_counters")
      .set({ last_change: numero })
      .where("owner_id", "=", titular)
      .execute();
    await banco
      .insertInto("change_log")
      .values({
        owner_id: titular,
        change_number: numero,
        entity_type: entidade.tipo,
        entity_id: envelope.entity_id,
        entity_version: decisao.version,
        operation_id: envelope.operation_id,
        changed_at: agora,
      })
      .execute();
    const interessados = fontes.modulos.filter((modulo) =>
      modulo.acompanha?.includes(entidade.tipo),
    );
    if (interessados.length) {
      await banco
        .insertInto("jobs")
        .values(
          interessados.map((modulo) => ({
            owner_id: titular,
            id: fontes.ids.novo(),
            kind: modulo.id,
            entity_type: entidade.tipo,
            entity_id: envelope.entity_id,
            created_at: agora,
          })),
        )
        .execute();
    }
  }

  const recibo: Recibo = {
    contract: "sync/v1",
    operation_id: envelope.operation_id,
    entity_id: envelope.entity_id,
    result: decisao.result,
    code: decisao.code,
    message: decisao.message,
    version: decisao.version,
    change_number: numero,
    recorded_at: instante(agora),
    conflicts: decisao.conflicts ?? [],
    last_change: decisao.last_change ?? null,
  };
  const gravado = await banco
    .insertInto("operation_receipts")
    .values({
      owner_id: titular,
      operation_id: envelope.operation_id,
      digest: resumo,
      command: envelope.command,
      entity_type: entidade.tipo,
      entity_id: envelope.entity_id,
      result: recibo.result,
      entity_version: recibo.version,
      applied_on_seen: partiuDoVisto,
      change_number: recibo.change_number,
      channel: canal,
      client_id: cliente,
      receipt: JSON.stringify(recibo),
      recorded_at: agora,
    })
    .returning("receipt")
    .executeTakeFirstOrThrow();
  // Lido de volta, para a primeira resposta ser igual byte a byte às repetições.
  return gravado.receipt as Recibo;
}
