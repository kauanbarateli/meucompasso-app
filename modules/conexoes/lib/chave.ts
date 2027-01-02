/**
 * Conectar colando a própria chave do serviço.
 *
 * - **Ameaça:** a chave aparecer fora do cofre de segredos, ou ser adivinhada por tentativas.
 * - **Limite:** ela vive na memória deste pedido e cifrada no cofre; não vai para recibo, fila,
 *   registro, resposta nem erro, e nada dela é resumido. As tentativas contam por conta.
 */
import { createHash } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { contaComAceite } from "@app/servidor/api";
import type { Canal, Contexto } from "@app/servidor/modulo";
import { LIMITES, type RecusaDaChave } from "../contrato.ts";
import { passar } from "../dominio.ts";
import { limparPedidos } from "./autorizacao.ts";
import { travarDiario } from "./diario-google.ts";
import { em, travarTrabalhos } from "./fila.ts";
import type { Fontes } from "./fontes.ts";
import { gravarConexao, lerConexao, listarConexoes, permissoesDe, travarContas } from "./linhas.ts";
import { chamar, respostaDaChave } from "./provedor.ts";
import { destinarCredencial, exclusaoDesde } from "./revogacoes.ts";

export interface PedidoPorChave {
  titular: Id;
  sessao: string;
  servico: string;
  chave: string;
  permissoes: readonly string[];
  /** A conexão que tem de continuar com a mesma identidade. */
  reconectar?: Id | undefined;
  /** Vai para o provedor, que busca o conteúdo sem pedir outra escolha. */
  trazer?: boolean | undefined;
  /** Por onde o pedido entrou; sai da sessão. Sem ele, a web. */
  canal?: Canal | undefined;
  /** Uma nova leitura da sessão, depois da chamada externa. */
  sessaoAindaVale(): Promise<boolean>;
}

export type FimPorChave =
  | { situacao: "conectada"; conexao: Id; rotulo: string }
  | { situacao: RecusaDaChave | "nao_encontrado" | "invalido" | "sem_sessao" };

const resumoDaSessao = (sessao: string) => createHash("sha256").update(sessao).digest();

export async function conectarPorChave(
  fontes: Fontes,
  pedido: PedidoPorChave,
): Promise<FimPorChave> {
  const { titular, sessao, servico, chave, permissoes, reconectar, sessaoAindaVale } = pedido;
  const canal = pedido.canal ?? "web";
  const provedor = fontes.provedores.get(servico);
  if (!provedor?.porChave) return { situacao: "nao_encontrado" };
  const escolhidas = [...new Set(permissoes)];
  if (
    !escolhidas.length ||
    escolhidas.some((id) => !provedor.permissoes.some((permissao) => permissao.id === id))
  )
    return { situacao: "invalido" };
  const limpa = chave.trim();
  if (!provedor.porChave.formato.test(limpa)) return { situacao: "chave_invalida" };

  async function na<T>(trabalho: (contexto: Contexto) => Promise<T>): Promise<T | null> {
    return fontes.banco.comoPessoa(titular, async (banco) => {
      const conta = await fontes.conta.ler(banco, titular);
      return conta
        ? trabalho({ banco, titular, fuso: conta.fuso, agora: fontes.relogio.agora() })
        : null;
    });
  }

  // A tentativa é contada antes da chamada: a que não volta também conta.
  const liberada = await na(async (contexto) => {
    await travarContas(contexto);
    if (await exclusaoDesde(contexto)) return "nao_encontrado" as const;
    await limparPedidos(fontes, contexto);
    const { total } = await contexto.banco
      .selectFrom("connection_request_starts")
      .select((e) => e.fn.countAll<string>().as("total"))
      .where("owner_id", "=", titular)
      .where("created_at", ">", em(contexto.agora, -LIMITES.iniciosJanelaMinutos * 60_000))
      .executeTakeFirstOrThrow();
    if (Number(total) >= LIMITES.chavesPorConta) return "muitas_tentativas" as const;
    await contexto.banco
      .insertInto("connection_request_starts")
      .values({
        owner_id: titular,
        id: fontes.ids.novo(),
        // Só a sessão, nunca a chave.
        session_hash: resumoDaSessao(sessao),
        created_at: contexto.agora,
      })
      .execute();
    if (reconectar) {
      const conexao = await lerConexao(contexto, reconectar);
      if (conexao?.servico !== servico || conexao.situacao === "desconectada")
        return "nao_encontrado" as const;
    }
    return "seguir" as const;
  });
  if (liberada !== "seguir") return { situacao: liberada ?? "nao_encontrado" };

  const conferida = await chamar(
    provedor,
    "conferir_chave",
    fontes,
    (sinal) => (provedor.porChave as NonNullable<typeof provedor.porChave>).conferir(limpa, sinal),
    respostaDaChave,
  );
  if (!conferida) return { situacao: "servico_indisponivel" };
  if (conferida.situacao === "recusada") return { situacao: "chave_recusada" };
  if (conferida.situacao === "proibida") return { situacao: "chave_sem_acesso" };
  if (conferida.situacao === "limite") return { situacao: "muitas_tentativas" };
  if (!(await sessaoAindaVale())) return { situacao: "sem_sessao" };
  const { identidade } = conferida;

  const gravada = await na(async (contexto): Promise<FimPorChave> => {
    const { banco, agora } = contexto;
    await travarDiario(contexto);
    await travarContas(contexto);
    await contaComAceite(fontes, banco, titular);
    if (await exclusaoDesde(contexto)) return { situacao: "nao_encontrado" };

    let id: Id | undefined;
    if (reconectar) {
      const alvo = await lerConexao(contexto, reconectar);
      if (alvo?.servico !== servico || alvo.situacao === "desconectada")
        return { situacao: "nao_encontrado" };
      if (alvo.identidade !== identidade.id) return { situacao: "outra_conta" };
      id = alvo.id;
    } else {
      // Uma identidade, uma conexão: trocar a chave da mesma conta mantém o que foi escolhido.
      const existentes = (await listarConexoes(contexto)).filter(
        (conexao) => conexao.servico === servico,
      );
      id = existentes.find((conexao) => conexao.identidade === identidade.id)?.id;
      if (!id && existentes.length >= LIMITES.contasPorChave)
        return { situacao: "limite_de_contas" };
    }

    let antes: string[] = [];
    if (id) {
      await travarTrabalhos(contexto, id);
      const conexao = await lerConexao(contexto, id, "escrita");
      if (!conexao || conexao.situacao === "desconectada") return { situacao: "nao_encontrado" };
      antes = await permissoesDe(contexto, id);
      const autorizada = passar(conexao, { tipo: "autorizada" }, agora) as typeof conexao;
      await gravarConexao(contexto, id, autorizada, canal, {
        label: identidade.rotulo,
        disconnected_at: null,
        retry_count: 0,
      });
    } else {
      id = fontes.ids.novo();
      await banco
        .insertInto("connections")
        .values({
          owner_id: titular,
          id,
          service: servico,
          external_id: identidade.id,
          label: identidade.rotulo,
          connected_at: agora,
          changed_at: agora,
          changed_channel: canal,
        })
        .execute();
    }

    await banco
      .deleteFrom("connection_permissions")
      .where("owner_id", "=", titular)
      .where("connection_id", "=", id)
      .execute();
    await banco
      .insertInto("connection_permissions")
      .values(
        escolhidas.map((permission) => ({
          owner_id: titular,
          connection_id: id,
          permission,
          granted: true,
          disabled_at: null,
        })),
      )
      .execute();
    const perdidas = antes.filter((permissao) => !escolhidas.includes(permissao));
    if (perdidas.length)
      await provedor.apagarConteudo?.(contexto, { conexao: id, permissoes: perdidas });
    // Sem a anterior: chave não se revoga, e pô-la na fila só a faria durar mais.
    await destinarCredencial(
      fontes,
      contexto,
      { servico, identidade: identidade.id },
      // `daPessoa` diz à desconexão que não há o que revogar do lado de lá.
      { acesso: limpa, renovacao: null, venceEm: null, daPessoa: true },
      { tipo: "usar", conexao: id },
    );
    if (provedor.aoAutorizar) {
      const autorizada = await lerConexao(contexto, id);
      if (autorizada)
        await provedor.aoAutorizar(contexto, {
          conexao: id,
          geracao: autorizada.geracao,
          ...(pedido.trazer && { trazer: true }),
        });
    }
    return { situacao: "conectada", conexao: id, rotulo: identidade.rotulo };
  });
  const fim = gravada ?? { situacao: "nao_encontrado" as const };
  fontes.registrar({
    evento: "conexao",
    nome: provedor.servico,
    codigo: fim.situacao,
    duracao_ms: 0,
    contagem: 1,
  });
  return fim;
}
