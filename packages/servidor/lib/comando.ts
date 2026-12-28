/**
 * O caminho de toda escrita, dentro de uma transação no papel da pessoa: trava o contador do
 * titular, procura o recibo, compara com o estado atual e grava registro, número de mudança,
 * recibo e trabalhos juntos.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import { sql } from "kysely";
import { instanteDaAcao } from "../atividade.ts";
import { exigirModuloLigado, type Interruptores } from "../interruptores.ts";
import type {
  Campos,
  Canal,
  Comando,
  ComandoComImpedimento,
  ComandoJunto,
  Contexto,
  EfeitoDaGravacao,
  ModuloNoServidor,
  Registro,
  RegistroMudado,
} from "../modulo.ts";
import { travarContadorDeMudancas } from "../modulo.ts";
import { canonico, iguais } from "./canonico.ts";
import {
  concluirTentativaNaTransacao,
  conferirPasse,
  escopoDeModulo,
  geracaoDeclarada,
  invalidarPasses,
  type LimiteDeTentativas,
  recursoDeclarado,
} from "./controle-de-acesso.ts";
import { type CotasDeContaNova, exigirCotaDeGravacao } from "./cotas-conta-nova.ts";
import type { Envelope } from "./envelope.ts";
import { recusarPorImpedimento } from "./impedimento.ts";
import { LIMITES } from "./limites.ts";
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
  /** O que `conferirAntes` respondeu, fora da transação. */
  conferido?: unknown;
  aoGravar?: () => void;
  tentativa?: { limite: LimiteDeTentativas; epoca: string };
  provaDaConta?: {
    derivado: string;
    sessaoWeb: string | null;
    tokenHash: string | null;
    cliente: string | null;
    aparelho: string | null;
  };
}

export interface Fontes {
  chave: string;
  ids: GeradorDeIds;
  modulos: readonly ModuloNoServidor[];
  serieDaAtividade?: string | null;
  /** Vale também para o módulo que só entra pela junta (ADR 0076). */
  interruptores?: Pick<Interruptores, "exigirModulo">;
  cotasDeContaNova?: () => CotasDeContaNova | null;
}

type Decisao = Pick<Recibo, "result" | "code" | "message" | "version"> &
  Partial<Pick<Recibo, "conflicts" | "last_change">> & {
    /** Presente só quando há o que gravar. */
    gravar?: () => Promise<void>;
    /** O outro registro que muda junto, pedido antes de gravar. */
    junto?: () => Promise<ComandoJunto | null>;
    /** Os outros registros que o comando muda, lidos antes de gravar. */
    tambemMudam?: () => Promise<readonly RegistroMudado[]>;
    /** O que só se sabe depois de gravar (ADR 0138). */
    efeitos?: () => Promise<readonly EfeitoDaGravacao[]>;
    /** A mudança partiu do que a pessoa via: não juntou nada que ela não tivesse visto. */
    partiuDoVisto?: boolean;
    /** O registro nasce aqui: o identificador dele passa a usado. */
    criou?: true;
  };

const MENSAGENS = {
  invalido: "Confira os campos e tente de novo.",
  nao_encontrado: "Registro não encontrado.",
  operacao_anterior_sem_efeito: "A alteração anterior não foi aplicada. Escolha o que manter.",
  versao_antiga: "Este registro mudou em outro lugar. Nada foi gravado por cima.",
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
  { envelope, comando, contexto, canal, conferido }: Pedido,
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
  const { efeitosDepoisDeGravar } = comando as ComandoComImpedimento;
  const aplicado = (version: number, campos: Campos, gravar: () => Promise<void>): Decisao => ({
    result: "applied",
    code: null,
    message: null,
    version,
    gravar,
    partiuDoVisto,
    ...(efeitosDepoisDeGravar && { efeitos: () => efeitosDepoisDeGravar(contexto, id, campos) }),
  });

  if (comando.operacao === "criar") {
    // Quem é de fora só cria: regravar o que espera escolha é do aplicativo.
    const regravavel =
      contexto.doAplicativo === true && (comando as ComandoComImpedimento).regravavel === true;
    if (versaoObservada !== null || (atual && !regravavel)) return recusado("invalido");
    if (!atual && (await jaUsado(contexto, entidade.tipo, id))) {
      if (!regravavel) return recusado("invalido");
      const code = "versao_antiga";
      return { result: "conflict", code, message: MENSAGENS[code], version: null };
    }
    const lido = conferir(comando, valores);
    if (!("campos" in lido)) return recusado("invalido", lido.motivo);
    const impedido = await recusarPorImpedimento(
      comando,
      contexto,
      id,
      lido.campos,
      undefined,
      conferido,
    );
    if (impedido) return impedido;
    if (atual) {
      const versao = atual.versao + 1;
      return aplicado(versao, lido.campos, () =>
        entidade.atualizar(contexto, id, alteracao(versao, lido.campos)),
      );
    }
    const { juntoNaCriacao, tambemMudamNaCriacao } = comando as ComandoComImpedimento;
    return {
      ...aplicado(1, lido.campos, () => entidade.inserir(contexto, id, alteracao(1, lido.campos))),
      criou: true,
      ...(juntoNaCriacao && { junto: () => juntoNaCriacao(contexto, id, lido.campos) }),
      ...(tambemMudamNaCriacao && {
        tambemMudam: () => tambemMudamNaCriacao(contexto, id, lido.campos),
      }),
    };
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
    const { tambemMudam } = comando as ComandoComImpedimento;
    return {
      ...aplicado(versao, {}, () => entidade.remover(contexto, id)),
      ...(tambemMudam && { tambemMudam: () => tambemMudam(contexto, id, {}) }),
    };
  }

  if (comando.versaoExata && !partiuDoVisto) return emConflito(atual, []);

  if (!nomes.length || nomes.some((nome) => !Object.hasOwn(changes[nome] ?? {}, "seen"))) {
    return recusado("invalido");
  }
  const lido = conferir(comando, valores);
  if (!("campos" in lido)) return recusado("invalido", lido.motivo);
  const { jaCumprido, exigeVersaoVista, junto, semJuncao, tambemMudam } =
    comando as ComandoComImpedimento;
  if (jaCumprido?.(atual, lido.campos)) {
    return { result: "applied", code: null, message: null, version: atual.versao };
  }
  if (semJuncao && !partiuDoVisto) {
    return {
      ...emConflito(atual, []),
      code: "versao_antiga",
      message: MENSAGENS.versao_antiga,
    };
  }
  const conflitos: Recibo["conflicts"] = (semJuncao ? [] : nomes)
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
  conflitos.push(
    ...((comando as ComandoComImpedimento).conflitosAdicionais?.(atual, lido.campos) ?? []),
  );
  if (conflitos.length) return emConflito(atual, conflitos);
  if (!partiuDoVisto && exigeVersaoVista?.(lido.campos)) return emConflito(atual, []);

  const impedido = await recusarPorImpedimento(comando, contexto, id, lido.campos, atual);
  if (impedido) return impedido;

  return {
    ...aplicado(versao, lido.campos, () =>
      entidade.atualizar(contexto, id, alteracao(versao, lido.campos)),
    ),
    ...(junto && { junto: () => junto(contexto, id, lido.campos, atual) }),
    ...(tambemMudam && { tambemMudam: () => tambemMudam(contexto, id, lido.campos) }),
  };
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

/** Recusar aqui desfaz a transação inteira: o que já se gravou não fica e não há recibo. */
function conferirEfeitos(efeitos: readonly EfeitoDaGravacao[], titular: Id) {
  if (efeitos.length > LIMITES.efeitosPorComando) {
    throw new Recusa(
      "invalido",
      `Esta ação mudaria mais de ${LIMITES.efeitosPorComando.toLocaleString("pt-BR")} registros de uma vez. Nada foi gravado. Divida em partes menores.`,
    );
  }
  // O banco já impede a escrita na linha alheia; isto barra o módulo que a declare mesmo assim.
  if (efeitos.some((efeito) => efeito.titular !== titular)) throw new Recusa("sem_permissao");
  return efeitos;
}

/** Determinístico: quem repete a operação recebe o recibo dela e não chega a repetir a junta. */
function operacaoJunta(operacao: string): Id {
  const bytes = createHash("sha256").update(`junto:${operacao}`).digest();
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex").slice(0, 32);
  return identificador(hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-"));
}

/**
 * O outro comando, com a mesma pessoa, canal e transação. A capacidade dele também vale, e o
 * módulo dele precisa estar liberado para o titular e ligado, como num pedido direto.
 */
async function executarJunto(outro: ComandoJunto, pedido: Pedido, fontes: Fontes) {
  const { envelope, contexto, canal, cliente } = pedido;
  const modulo = fontes.modulos.find(({ comandos }) => Object.hasOwn(comandos, outro.comando));
  const comando = modulo?.comandos[outro.comando];
  // Só quem é do aplicativo decide a operação reservada: a junta chega apenas à que se declara.
  if (!modulo || !comando || (comando.soNoAplicativo && !comando.podeSerJunto)) {
    throw new Error("Junta sem comando.");
  }
  // A junta não carrega passe: nunca pode ser outro caminho para comando protegido.
  if (comando.passe || comando.tentativas) throw new Recusa("sem_permissao");
  if (modulo.liberado?.(contexto.titular) === false) throw new Recusa("sem_permissao");
  const alcanca = comando.soNoAplicativo
    ? contexto.alcanca?.(comando)
    : contexto.temCapacidade?.(comando.capacidade);
  if (!alcanca) throw new Recusa("sem_permissao");
  // Desligado, lança: a transação inteira se desfaz, sem recibo, e o aparelho tenta depois.
  await exigirModuloLigado(fontes.interruptores, modulo, contexto);
  return executarComando(
    {
      envelope: {
        contract: "sync/v1",
        command: outro.comando,
        operation_id: operacaoJunta(envelope.operation_id),
        entity_id: outro.entityId,
        observed_version: outro.observedVersion ?? null,
        after: null,
        changes: outro.changes ?? {},
        created_at: envelope.created_at,
      },
      comando,
      contexto,
      canal,
      cliente,
    },
    fontes,
  );
}

/** Confere o passe no mesmo bloqueio que precede a validação completa e a gravação. */
export async function conferirPasseDoComando(
  entrada: unknown,
  comando: Comando,
  contexto: Contexto,
  modulo: ModuloNoServidor,
): Promise<boolean> {
  const regra = comando.passe;
  if (!regra) return true;
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada) || !contexto.sessao)
    return false;
  const pedido = entrada as Record<string, unknown>;
  const mudancas = pedido.changes;
  if (!mudancas || typeof mudancas !== "object" || Array.isArray(mudancas)) return false;
  const campos = Object.fromEntries(
    Object.entries(mudancas).map(([nome, mudanca]) => [
      nome,
      mudanca && typeof mudanca === "object" && !Array.isArray(mudanca)
        ? (mudanca as Record<string, unknown>).next
        : undefined,
    ]),
  );
  const recurso = recursoDeclarado(campos, regra.campoRecurso);
  const geracao = geracaoDeclarada(campos, regra.campoGeracao);
  if (!recurso || !geracao) return false;
  return conferirPasse(
    contexto.banco,
    contexto.titular,
    typeof pedido.authorization === "string" ? pedido.authorization : undefined,
    {
      grupo: escopoDeModulo(modulo.id, regra.grupo),
      recurso,
      geracao,
      sessao: contexto.sessao,
      validadeSegundos: regra.validadeSegundos,
    },
  );
}

/** A senha da conta autoriza a escrita, mas nunca participa do resumo repetível do recibo. */
function resumoDoComando(envelope: Envelope, comando: Comando, chave: string) {
  const { authorization: _autorizacao, ...conteudo } = envelope;
  const campo = comando.confirmarSenhaDaConta?.campo;
  const changes = { ...conteudo.changes };
  if (campo) delete changes[campo];
  return createHmac("sha256", chave)
    .update(canonico({ ...conteudo, changes }))
    .digest();
}

/** Recibo existente só é devolvido se o conteúdo for o mesmo; não verifica credencial de novo. */
export async function reciboExistente(
  envelope: Envelope,
  contexto: Contexto,
  chave: string,
  comando: Comando,
): Promise<Recibo | null> {
  const resumo = resumoDoComando(envelope, comando, chave);
  const guardado = await contexto.banco
    .selectFrom("operation_receipts")
    .select(["digest", "receipt"])
    .where("owner_id", "=", contexto.titular)
    .where("operation_id", "=", envelope.operation_id)
    .executeTakeFirst();
  if (!guardado) return null;
  if (!timingSafeEqual(guardado.digest as Buffer, resumo)) throw new Recusa("conflito_de_recibo");
  return guardado.receipt as Recibo;
}

export async function executarComando(pedido: Pedido, fontes: Fontes): Promise<Recibo> {
  const { envelope, comando, contexto, canal, cliente } = pedido;
  const { banco, titular, agora } = contexto;
  if (comando.tentativas && !pedido.tentativa) throw new Recusa("sem_permissao");
  const resumo = resumoDoComando(envelope, comando, fontes.chave);

  // Trava a linha até o fim: é o que ordena as gravações do titular.
  await travarContadorDeMudancas(contexto);
  const camposEnviados = Object.fromEntries(
    Object.entries(envelope.changes).map(([campo, mudanca]) => [campo, mudanca.next]),
  );
  const modulo = fontes.modulos.find((candidato) =>
    Object.hasOwn(candidato.comandos, envelope.command),
  );
  if (
    comando.passe &&
    (!modulo || !(await conferirPasseDoComando(envelope, comando, contexto, modulo)))
  )
    throw new Recusa("sem_permissao");

  const guardado = await reciboExistente(envelope, contexto, fontes.chave, comando);
  if (guardado) return guardado;

  const cotas = canal === "trabalho" ? null : (fontes.cotasDeContaNova?.() ?? null);
  await exigirCotaDeGravacao(contexto, cotas);
  const {
    junto,
    tambemMudam,
    efeitos: lerEfeitos,
    criou,
    partiuDoVisto = false,
    ...decidido
  } = await seguinte(pedido);
  let { gravar, ...decisao } = decidido;
  const { entidade } = comando;
  let numero: number | null = null;

  const outro = gravar && (await junto?.());
  if (outro) {
    const feito = await executarJunto(outro, pedido, fontes);
    if (feito.result !== "applied") {
      gravar = undefined;
      decisao = {
        result: "rejected",
        code: outro.recusa?.code ?? feito.code,
        message: outro.recusa?.message ?? feito.message,
        version: null,
      };
    }
  }

  if (gravar) {
    // Um comando associado pode ter ocupado a última vaga nesta mesma transação.
    await exigirCotaDeGravacao(contexto, cotas);
    if (
      pedido.tentativa &&
      !(await concluirTentativaNaTransacao(
        banco,
        titular,
        pedido.tentativa.limite,
        pedido.tentativa.epoca,
      ))
    )
      throw new Recusa("sem_permissao");
    if (comando.confirmarSenhaDaConta) {
      const prova = pedido.provaDaConta;
      if (!pedido.tentativa || !prova) throw new Recusa("sem_permissao");
      const { rows } = await sql<{ correta: boolean }>`
        SELECT public.confirmar_credencial_da_escrita(
          ${prova.derivado}, ${prova.sessaoWeb}::uuid, ${prova.tokenHash},
          ${prova.cliente}, ${prova.aparelho}
        ) AS correta
      `.execute(banco);
      if (!rows[0]?.correta) throw new Recusa("sem_permissao");
    }
    const lidosAntes = (await tambemMudam?.()) ?? [];
    await gravar();
    const efeitos = conferirEfeitos((await lerEfeitos?.()) ?? [], titular);
    const tambem: readonly RegistroMudado[] = [...lidosAntes, ...efeitos];
    pedido.aoGravar?.();
    // Só agora: o registro que vai junto e o que o módulo anota ao gravar já levaram números.
    numero = (await travarContadorDeMudancas(contexto)) + 1;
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
    if (criou) {
      await banco
        .insertInto("used_identifiers")
        .values({ owner_id: titular, entity_type: entidade.tipo, entity_id: envelope.entity_id })
        .execute();
    }
    const criados = efeitos.filter(({ mudanca }) => mudanca === "criacao");
    for (let inicio = 0; inicio < criados.length; inicio += 500) {
      await banco
        .insertInto("used_identifiers")
        .values(
          criados
            .slice(inicio, inicio + 500)
            .map(({ tipo, id }) => ({ owner_id: titular, entity_type: tipo, entity_id: id })),
        )
        .execute();
    }
    await banco
      .updateTable("change_counters")
      .set({ last_change: numero + tambem.length })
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
    // Numeração seguida: um buraco no diário faz a cópia recomeçar do zero.
    const principal = numero;
    for (let inicio = 0; inicio < tambem.length; inicio += 500) {
      await banco
        .insertInto("change_log")
        .values(
          tambem.slice(inicio, inicio + 500).map((outro, posicao) => ({
            owner_id: titular,
            change_number: principal + inicio + posicao + 1,
            entity_type: outro.tipo,
            entity_id: outro.id,
            entity_version: outro.versao,
            operation_id: envelope.operation_id,
            changed_at: agora,
          })),
        )
        .execute();
    }
    // O que muda junto sem comando próprio, como as notas de um caderno excluído, também avisa
    // quem acompanha: sem isso, o índice da busca guardaria o texto do que já saiu.
    const mudados = [{ tipo: entidade.tipo, id: envelope.entity_id }, ...tambem];
    const trabalhos = fontes.modulos.flatMap((modulo) =>
      mudados
        .filter(({ tipo }) => modulo.acompanha?.includes(tipo))
        .map(({ tipo, id }) => ({
          owner_id: titular,
          id: fontes.ids.novo(),
          kind: modulo.id,
          entity_type: tipo,
          entity_id: id,
          created_at: agora,
        })),
    );
    for (let inicio = 0; inicio < trabalhos.length; inicio += 500) {
      await banco
        .insertInto("jobs")
        .values(trabalhos.slice(inicio, inicio + 500))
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
  const atividade =
    gravar && fontes.serieDaAtividade && comando.acaoUtil && canal !== "trabalho"
      ? instanteDaAcao(envelope.created_at, agora, contexto.cadastro)
      : null;
  const diaDaAcao = atividade ? diaCivilDe(atividade, contexto.fuso) : null;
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
      activity_day: diaDaAcao,
      activity_series: diaDaAcao ? fontes.serieDaAtividade : null,
    })
    .returning("receipt")
    .executeTakeFirstOrThrow();
  // Lido de volta, para a primeira resposta ser igual byte a byte às repetições.
  return gravado.receipt as Recibo;
}
