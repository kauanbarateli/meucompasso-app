/** Do pedido ao retorno do provedor. */
import { createHash, randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import { contaComAceite, Recusa } from "@app/servidor/api";
import type { Contexto, Transacao } from "@app/servidor/modulo";
import type { Segredos } from "@app/servidor/segredos";
import { sql } from "kysely";
import { LIMITES, type Resultado } from "../contrato.ts";
import { passar, permissoesConcedidas } from "../dominio.ts";
import {
  apagarNomesDeCalendariosDoGoogle,
  substituirListaDoGoogle,
  vagasGoogle,
} from "./calendarios-google.ts";
import { comValidade, garantirRevogacao, planejarRenovacao } from "./ciclo.ts";
import {
  apagarEventos,
  eventosDosCalendarios,
  religarArquivosDoGoogle,
  travarDiario,
} from "./diario-google.ts";
import { recomecarEventos } from "./eventos-google.ts";
import { em, travarTrabalhos } from "./fila.ts";
import type { Fontes, FontesDoModulo } from "./fontes.ts";
import {
  ALTERAR_EVENTOS,
  CONSULTAR_CALENDARIOS,
  CONSULTAR_DRIVE,
  CONSULTAR_DRIVE_AMPLO,
  CONSULTAR_EVENTOS,
  CONSULTAR_FOTOS,
  GOOGLE,
} from "./google-constantes.ts";
import { gravarConexao, lerConexao, type NaConta, permissoesDe, travarContas } from "./linhas.ts";
import { type Credencial, chamar, credencialGuardada, respostaDaTroca } from "./provedor.ts";
import {
  anotarRevogacaoIncerta,
  anotarRevogacaoSemIdentidade,
  compensarCredencial,
  confirmarRevogacao,
  destinarCredencial,
  exclusaoDesde,
  temRevogacaoEmCurso,
  temRevogacaoGoogleNoAr,
  travarConcessoesGoogle,
} from "./revogacoes.ts";

export interface Pedido {
  titular: Id;
  /** A marca da sessão de quem pede, de `marcaDaSessao`. */
  sessao: string;
  servico: string;
  /** A conexão que tem de voltar com a mesma identidade. */
  reconectar?: Id | undefined;
  finalidade?:
    | "drive"
    | "drive_amplo"
    | "fotos"
    | "gmail"
    | "agenda_editar"
    | "gmail_envio"
    | undefined;
}

export interface Retorno {
  titular: Id;
  sessao: string;
  servico: string;
  estado: string | null;
  codigo: string | null;
  /** O `error` do endereço de retorno. Só interessa se é recusa da pessoa. */
  erro: string | null;
  /** Uma nova leitura da sessão, depois da chamada externa. */
  sessaoAindaVale(): Promise<boolean>;
}

export interface Fim {
  resultado: Resultado;
  conexao: Id | null;
}

const resumo = (texto: string) => createHash("sha256").update(texto).digest();
const sortear = () => randomBytes(32).toString("base64url");
const emMs = (momento: Instante, ms: number) =>
  instante(new Date(Date.parse(momento) + ms).toISOString());

export async function apagarPedido(
  segredos: Segredos,
  { banco, titular }: NaConta,
  id: Id,
): Promise<boolean> {
  const { numDeletedRows } = await banco
    .deleteFrom("connection_requests")
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .executeTakeFirst();
  await segredos.apagar(banco, titular, id);
  return numDeletedRows === 1n;
}

export async function limparPedidos(fontes: FontesDoModulo, contexto: NaConta) {
  const vencidos = await contexto.banco
    .selectFrom("connection_requests")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("expires_at", "<=", contexto.agora)
    .where((e) =>
      e.or([
        e("consumed_at", "is", null),
        e("consumed_at", "<=", em(contexto.agora, -2 * fontes.prazoMs)),
      ]),
    )
    .where((e) =>
      e.or([e("revoking_until", "is", null), e("revoking_until", "<=", contexto.agora)]),
    )
    .execute();
  for (const { id } of vencidos) await apagarPedido(fontes.segredos, contexto, id as Id);
  await contexto.banco
    .deleteFrom("connection_request_starts")
    .where("owner_id", "=", contexto.titular)
    .where("created_at", "<=", em(contexto.agora, -LIMITES.iniciosJanelaMinutos * 60_000))
    .execute();
}

export async function bloquearIdentidadeDosPedidos(
  { banco, titular }: NaConta,
  servico: string,
  identidade: string,
) {
  await banco
    .updateTable("connection_requests")
    .set((e) => ({
      blocked_identity_hashes: sql`array_append(blocked_identity_hashes, ${resumo(identidade)})`,
      version: e("version", "+", 1),
    }))
    .where("owner_id", "=", titular)
    .where("service", "=", servico)
    .where("connection_id", "is", null)
    .execute();
}

export async function iniciar(
  fontes: Fontes,
  { titular, sessao, servico, reconectar, finalidade }: Pedido,
): Promise<
  | { situacao: "abrir"; endereco: string }
  | { situacao: "nao_encontrado" | "limite_de_contas" | "muitas_tentativas" | "indisponivel" }
> {
  const provedor = fontes.provedores.get(servico);
  if (
    !provedor ||
    provedor.semAutorizacao ||
    (finalidade && (servico !== GOOGLE || !reconectar)) ||
    (finalidade === "fotos" && !provedor.buscarFoto) ||
    (finalidade === "gmail" &&
      !provedor.permissoes.some((item) => item.id === "consultar_gmail")) ||
    (finalidade === "agenda_editar" &&
      !provedor.permissoes.some((item) => item.id === ALTERAR_EVENTOS)) ||
    (finalidade === "gmail_envio" &&
      !provedor.permissoes.some((item) => item.id === "enviar_gmail")) ||
    (finalidade === "drive_amplo" &&
      !provedor.permissoes.some((item) => item.id === CONSULTAR_DRIVE_AMPLO))
  )
    return { situacao: "nao_encontrado" };
  const estado = sortear();
  const verificador = sortear();

  const aberto = await fontes.banco.comoPessoa(titular, async (banco: Transacao) => {
    const conta = await fontes.conta.ler(banco, titular);
    if (!conta) return "nao_encontrado" as const;
    const contexto = { banco, titular, fuso: conta.fuso, agora: fontes.relogio.agora() };
    await travarContas(contexto);
    if (servico === GOOGLE) await travarConcessoesGoogle(contexto);
    if (await exclusaoDesde(contexto)) return "nao_encontrado" as const;
    // Um acesso novo nasceria junto da revogação que ainda pode derrubá-lo.
    if (servico === GOOGLE && (await temRevogacaoGoogleNoAr(fontes, contexto)))
      return "indisponivel" as const;
    await limparPedidos(fontes, contexto);
    // Depois da limpeza, o que sobra está dentro da janela.
    const { total } = await banco
      .selectFrom("connection_request_starts")
      .select((e) => e.fn.countAll<string>().as("total"))
      .where("owner_id", "=", titular)
      .where("session_hash", "=", resumo(sessao))
      .executeTakeFirstOrThrow();
    if (Number(total) >= LIMITES.iniciosPorSessao) return "muitas_tentativas" as const;
    let dicaDeConta: string | undefined;
    let permissoesAnteriores: string[] = [];
    if (reconectar) {
      const conexao = await lerConexao(contexto, reconectar);
      if (conexao?.servico !== servico) return "nao_encontrado" as const;
      if (conexao.situacao === "desconectada") {
        await garantirRevogacao(fontes, contexto, reconectar);
        return "nao_encontrado" as const;
      }
      if (servico === GOOGLE) dicaDeConta = conexao.identidade;
      permissoesAnteriores = await permissoesDe(contexto, reconectar);
    } else if (servico === GOOGLE) {
      const { contas, pedidos } = await vagasGoogle(contexto);
      if (contas + pedidos >= LIMITES.contasGoogle) return "limite_de_contas" as const;
    }

    const id = fontes.ids.novo();
    await banco
      .insertInto("connection_requests")
      .values({
        owner_id: titular,
        id,
        service: servico,
        state_hash: resumo(estado),
        session_hash: resumo(sessao),
        connection_id: reconectar ?? null,
        finalidade: finalidade ?? null,
        created_at: contexto.agora,
        expires_at: emMs(contexto.agora, LIMITES.autorizacaoMinutos * 60_000),
      })
      .execute();
    await fontes.segredos.guardar(banco, titular, id, {
      verificador,
      finalidade: finalidade ?? null,
    });
    await banco
      .insertInto("connection_request_starts")
      .values({
        owner_id: titular,
        id: fontes.ids.novo(),
        session_hash: resumo(sessao),
        created_at: contexto.agora,
      })
      .execute();
    return { situacao: "abrir" as const, dicaDeConta, permissoesAnteriores };
  });
  if (typeof aberto === "string") return { situacao: aberto };

  const endereco = provedor.autorizador.enderecoDeAutorizacao({
    estado,
    desafio: resumo(verificador).toString("base64url"),
    retorno: fontes.retorno(servico),
    escopos: [
      ...new Set(
        provedor.permissoes
          .filter(
            (permissao) =>
              !permissao.opcional ||
              aberto.permissoesAnteriores.includes(permissao.id) ||
              (finalidade === "drive" && permissao.id === CONSULTAR_DRIVE) ||
              (finalidade === "drive_amplo" && permissao.id === CONSULTAR_DRIVE_AMPLO) ||
              (finalidade === "agenda_editar" && permissao.id === ALTERAR_EVENTOS) ||
              (finalidade === "fotos" && permissao.id === CONSULTAR_FOTOS) ||
              (finalidade === "gmail" && permissao.id === "consultar_gmail") ||
              (finalidade === "gmail_envio" && permissao.id === "enviar_gmail"),
          )
          .flatMap((permissao) => permissao.escopos),
      ),
    ],
    ...(aberto.dicaDeConta && { dicaDeConta: aberto.dicaDeConta }),
  });
  return { situacao: "abrir", endereco };
}

/** A permissão opcional que cada finalidade de pedido liga. */
const PERMISSAO_DA_FINALIDADE = {
  drive: CONSULTAR_DRIVE,
  drive_amplo: CONSULTAR_DRIVE_AMPLO,
  fotos: CONSULTAR_FOTOS,
  gmail: "consultar_gmail",
  agenda_editar: ALTERAR_EVENTOS,
  gmail_envio: "enviar_gmail",
} as const;

export async function concluir(fontes: Fontes, retorno: Retorno): Promise<Fim> {
  const inicio = performance.now();
  const { titular, sessao, servico, estado, codigo, erro } = retorno;
  const provedor = fontes.provedores.get(servico);
  const fim = (resultado: Resultado, conexao: Id | null = null): Fim => {
    fontes.registrar({
      evento: "conexao",
      nome: provedor?.servico ?? "desconhecido",
      codigo: resultado,
      duracao_ms: Math.round(performance.now() - inicio),
      contagem: 1,
    });
    return { resultado, conexao };
  };
  if (!provedor || !estado) return fim("pedido_invalido");
  async function na<T>(trabalho: (contexto: Contexto) => Promise<T>): Promise<T | null> {
    return fontes.banco.comoPessoa(titular, async (banco) => {
      const conta = await fontes.conta.ler(banco, titular);
      return conta
        ? trabalho({ banco, titular, fuso: conta.fuso, agora: fontes.relogio.agora() })
        : null;
    });
  }

  // Gasta o pedido antes de qualquer chamada: o mesmo retorno não vale duas vezes.
  const pedido = await na(async (contexto) => {
    await travarContas(contexto);
    if (await exclusaoDesde(contexto)) return null;
    await contaComAceite(fontes, contexto.banco, titular);
    const linha = await contexto.banco
      .updateTable("connection_requests")
      .set((e) => ({ consumed_at: contexto.agora, version: e("version", "+", 1) }))
      .where("owner_id", "=", titular)
      .where("state_hash", "=", resumo(estado))
      .where("session_hash", "=", resumo(sessao))
      .where("service", "=", servico)
      .where("consumed_at", "is", null)
      .where("expires_at", ">", contexto.agora)
      .returning(["id", "connection_id"])
      .executeTakeFirst();
    if (!linha) return null;
    const id = linha.id as Id;
    const alvo = linha.connection_id as Id | null;
    if (alvo) {
      const conexao = await lerConexao(contexto, alvo);
      if (!conexao || conexao.situacao === "desconectada") {
        await apagarPedido(fontes.segredos, contexto, id);
        return null;
      }
    }
    const guardado = (await fontes.segredos.ler(contexto.banco, titular, id)) as {
      verificador: string;
      finalidade?:
        | "drive"
        | "drive_amplo"
        | "fotos"
        | "gmail"
        | "agenda_editar"
        | "gmail_envio"
        | null;
    };
    await fontes.segredos.apagar(contexto.banco, titular, id);
    return { id, alvo, verificador: guardado.verificador, finalidade: guardado.finalidade ?? null };
  });
  if (!pedido) return fim("pedido_invalido");

  const desistir = async (resultado: Resultado) => {
    await na((contexto) => apagarPedido(fontes.segredos, contexto, pedido.id));
    return fim(resultado, pedido.alvo);
  };
  if (erro !== null || !codigo) {
    // O segundo é o do Google para conta de empresa ou escola cuja administração barra o acesso.
    if (erro === "admin_policy_enforced") return desistir("conta_barrada");
    return desistir(erro === "access_denied" ? "recusado" : "indisponivel");
  }

  const troca = await chamar(
    provedor,
    "troca",
    fontes,
    (sinal) =>
      provedor.autorizador.trocar(
        { codigo, verificador: pedido.verificador, retorno: fontes.retorno(servico) },
        sinal,
      ),
    respostaDaTroca,
  );
  if (!troca) return desistir("indisponivel");
  if (troca.situacao === "recusado") return desistir("recusado");

  const credencialDaTroca = comValidade(troca, fontes.relogio.agora(), troca.validadeSegundos);
  if (troca.situacao === "identidade_indisponivel") {
    try {
      // Anota, fecha, chama e grava o resultado noutra transação.
      const decisao = await na(async (contexto) => {
        const decidido = await anotarRevogacaoSemIdentidade(fontes, contexto, servico, pedido.id);
        if (decidido === "descartar") await apagarPedido(fontes.segredos, contexto, pedido.id);
        return decidido;
      });
      if (decisao === "revogar") {
        if (!(await confirmarRevogacao(fontes, provedor, credencialDaTroca)))
          anotarRevogacaoIncerta(fontes, servico);
        // Se esta gravação falhar, a marca vence sozinha e a limpeza leva o pedido.
        await na((contexto) => apagarPedido(fontes.segredos, contexto, pedido.id)).catch(() => {});
      } else if (!decisao) {
        anotarRevogacaoIncerta(fontes, servico);
      }
    } catch {
      anotarRevogacaoIncerta(fontes, servico);
    }
    return fim("indisponivel", pedido.alvo);
  }

  const identidade = { servico, identidade: troca.identidade.id };
  let decisao: Decisao;
  try {
    const sessaoVale = await retorno.sessaoAindaVale();
    const decidida = await na(async (contexto) => {
      const { banco, agora } = contexto;
      await travarDiario(contexto);
      await travarContas(contexto);
      if (servico === GOOGLE) await travarConcessoesGoogle(contexto);

      let impedimento: "sem_sessao" | "aceite_pendente" | null = sessaoVale ? null : "sem_sessao";
      if (!impedimento) {
        try {
          await contaComAceite(fontes, banco, titular);
        } catch (erro) {
          if (
            !(erro instanceof Recusa) ||
            (erro.codigo !== "aceite_pendente" && erro.codigo !== "sem_sessao")
          )
            throw erro;
          impedimento = erro.codigo;
        }
      }

      const revogar = async (
        resultado: Resultado,
        conexao: Id | null = pedido.alvo,
      ): Promise<Decisao> => {
        await destinarCredencial(fontes, contexto, identidade, credencialDaTroca, {
          tipo: "revogar",
          motivo: "troca_descartada",
        });
        return { resultado, conexao, impedimento };
      };
      // Um pedido sem alvo só revela a identidade depois da troca.
      const aindaAberto = await banco
        .selectFrom("connection_requests")
        .select(["blocked_identity_hashes", "finalidade"])
        .where("owner_id", "=", titular)
        .where("id", "=", pedido.id)
        .executeTakeFirst();
      await apagarPedido(fontes.segredos, contexto, pedido.id);
      if (impedimento || !aindaAberto || (await exclusaoDesde(contexto)))
        return revogar("descartado");
      const bloqueadas = aindaAberto.blocked_identity_hashes as Buffer[];
      if (bloqueadas.some((bloqueada) => bloqueada.equals(resumo(identidade.identidade))))
        return revogar("descartado", null);

      if (pedido.alvo) {
        const alvo = await lerConexao(contexto, pedido.alvo);
        if (!alvo || alvo.situacao === "desconectada") return revogar("descartado");
        if (alvo.identidade !== identidade.identidade) return revogar("outra_identidade");
      }
      // Desligar o serviço com o pedido aberto retira a finalidade dele.
      const emVigor =
        pedido.finalidade && pedido.finalidade === aindaAberto.finalidade
          ? pedido.finalidade
          : null;
      const devolvidas = permissoesConcedidas(provedor.permissoes, troca.escopos);
      const { faltando } = devolvidas;
      if (!devolvidas.concedidas.length && !provedor.aceitaSomenteIdentidade)
        return revogar("sem_permissoes");

      const existente = await banco
        .selectFrom("connections")
        .select("id")
        .where("owner_id", "=", titular)
        .where("service", "=", servico)
        .where("external_id", "=", identidade.identidade)
        .executeTakeFirst();
      let id = existente?.id as Id | undefined;
      let anterior: Credencial | null = null;
      let antes: string[] = [];
      if (id && servico === GOOGLE && !pedido.alvo) {
        const anterior = await lerConexao(contexto, id);
        if (anterior && anterior.situacao !== "desconectada") return revogar("ja_conectado", id);
      }
      if (id && (pedido.finalidade === "gmail" || pedido.finalidade === "gmail_envio")) {
        const atuais = await permissoesDe(contexto, id);
        if (atuais.some((permissao) => !devolvidas.concedidas.includes(permissao)))
          return revogar("recusado", id);
      }
      if (id) {
        await travarTrabalhos(contexto, id);
        const conexao = await lerConexao(contexto, id, "escrita");
        if (!conexao) return revogar("descartado", id);
        if (conexao.situacao === "desconectada") {
          await garantirRevogacao(fontes, contexto, id);
          return revogar("descartado", id);
        }
        antes = await permissoesDe(contexto, id);
        const guardado = await fontes.segredos.ler(banco, titular, id).catch(() => null);
        const credencial = credencialGuardada.safeParse(guardado);
        if (credencial.success) anterior = credencial.data;
        const autorizada = passar(conexao, { tipo: "autorizada" }, agora) as typeof conexao;
        await gravarConexao(contexto, id, autorizada, "web", {
          label: troca.identidade.rotulo,
          disconnected_at: null,
          retry_count: 0,
        });
      } else {
        if (servico === GOOGLE && (await vagasGoogle(contexto)).contas >= LIMITES.contasGoogle)
          return revogar("descartado");
        if (await temRevogacaoEmCurso(contexto, identidade)) return revogar("revogacao_em_curso");
        id = fontes.ids.novo();
        await banco
          .insertInto("connections")
          .values({
            owner_id: titular,
            id,
            service: servico,
            external_id: identidade.identidade,
            label: troca.identidade.rotulo,
            connected_at: agora,
            changed_at: agora,
            changed_channel: "web",
          })
          .execute();
      }

      // O Google soma o que já foi concedido antes (`include_granted_scopes`): a permissão
      // opcional só vale se já estava ativa ou se é a deste pedido.
      const concedidas = devolvidas.concedidas.filter(
        (permissao) =>
          !provedor.permissoes.some(
            ({ id: opcional, opcional: e }) => e && opcional === permissao,
          ) ||
          antes.includes(permissao) ||
          (emVigor !== null && permissao === PERMISSAO_DA_FINALIDADE[emVigor]),
      );
      const desligadas = await banco
        .selectFrom("connection_permissions")
        .select(["permission", "disabled_at"])
        .where("owner_id", "=", titular)
        .where("connection_id", "=", id)
        .where("disabled_at", "is not", null)
        .execute();
      await banco
        .deleteFrom("connection_permissions")
        .where("owner_id", "=", titular)
        .where("connection_id", "=", id)
        .execute();
      const permissoesAGravar = [
        ...new Set([...concedidas, ...desligadas.map((linha) => linha.permission as string)]),
      ];
      if (permissoesAGravar.length) {
        await banco
          .insertInto("connection_permissions")
          .values(
            permissoesAGravar.map((permission) => ({
              owner_id: titular,
              connection_id: id,
              permission,
              // A desligada que o Google ainda concede continua concedida, e desligada.
              granted: devolvidas.concedidas.includes(permission),
              disabled_at:
                emVigor !== null &&
                permission === PERMISSAO_DA_FINALIDADE[emVigor] &&
                concedidas.includes(permission)
                  ? null
                  : (desligadas.find((linha) => linha.permission === permission)?.disabled_at ??
                    (servico === GOOGLE &&
                    [CONSULTAR_CALENDARIOS, CONSULTAR_EVENTOS].includes(permission)
                      ? (desligadas.find((linha) =>
                          [CONSULTAR_CALENDARIOS, CONSULTAR_EVENTOS].includes(
                            linha.permission as string,
                          ),
                        )?.disabled_at ?? null)
                      : null)),
            })),
          )
          .execute();
      }
      const perdidas = antes.filter((permissao) => !concedidas.includes(permissao));
      if (servico === GOOGLE && perdidas.includes(CONSULTAR_CALENDARIOS))
        await apagarNomesDeCalendariosDoGoogle(fontes, contexto, id);
      if (servico === GOOGLE && perdidas.includes(CONSULTAR_EVENTOS)) {
        await sql`DELETE FROM google_event_loads WHERE owner_id=${titular}::uuid AND calendar_id IN
          (SELECT id FROM google_calendars WHERE owner_id=${titular}::uuid AND connection_id=${id}::uuid)`.execute(
          banco,
        );
        await apagarEventos(contexto, eventosDosCalendarios(contexto, id));
        await banco
          .updateTable("google_calendars")
          .set({ sync_cursor: null, synced_at: null, sync_failures: 0 })
          .where("owner_id", "=", titular)
          .where("connection_id", "=", id)
          .execute();
      }
      if (
        servico === GOOGLE &&
        antes.includes(CONSULTAR_CALENDARIOS) !== concedidas.includes(CONSULTAR_CALENDARIOS)
      ) {
        await banco
          .updateTable("connections")
          .set({ updated_at: null })
          .where("owner_id", "=", titular)
          .where("id", "=", id)
          .execute();
      }
      if (perdidas.length) {
        await provedor.apagarConteudo?.(contexto, { conexao: id, permissoes: perdidas });
      }

      const credencial = {
        ...credencialDaTroca,
        // Há provedor que só manda a de renovação na primeira vez.
        renovacao: troca.renovacao ?? anterior?.renovacao ?? null,
      };
      await destinarCredencial(fontes, contexto, identidade, credencial, {
        tipo: "usar",
        conexao: id,
        anterior,
      });
      await planejarRenovacao(fontes, contexto, id, credencial);
      if (servico === GOOGLE) {
        await religarArquivosDoGoogle(contexto, id, identidade.identidade, fontes.chaveDosResumos);
        await substituirListaDoGoogle(fontes, contexto, id);
        await recomecarEventos(fontes, contexto, id);
      }
      if (provedor.aoAutorizar) {
        const autorizada = await lerConexao(contexto, id);
        if (autorizada)
          await provedor.aoAutorizar(contexto, { conexao: id, geracao: autorizada.geracao });
      }

      return {
        resultado:
          faltando.length ||
          (emVigor !== null && !concedidas.includes(PERMISSAO_DA_FINALIDADE[emVigor]))
            ? "conectado_em_parte"
            : "conectado",
        conexao: id,
        impedimento: null,
      } satisfies Decisao;
    });
    if (!decidida) throw new Error("A conta sumiu durante a autorização.");
    decisao = decidida;
  } catch {
    await compensarCredencial(
      fontes,
      { ...fontes, titular, agora: fontes.relogio.agora() },
      identidade,
      credencialDaTroca,
    );
    return fim("indisponivel", pedido.alvo);
  }

  if (decisao.impedimento) throw new Recusa(decisao.impedimento);
  return fim(decisao.resultado, decisao.conexao);
}

type Decisao = Fim & { impedimento: "sem_sessao" | "aceite_pendente" | null };
