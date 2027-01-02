/** Leitura pontual: o texto anterior do Google só vive na resposta desta consulta. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { identificador } from "@app/base/identificadores";
import { type Conexoes, eventoGoogleParaAlteracao } from "@app/conexoes/servidor";
import type { Ler } from "@app/servidor/modulo";

export function resumoDaDescricaoDaAgenda(
  chave: string,
  titular: string,
  conexao: string,
  alvo: string,
  texto: string,
) {
  const destino = JSON.parse(alvo) as { calendario: string; evento: string };
  return `hmac:${createHmac("sha256", chave)
    .update(JSON.stringify([titular, conexao, destino.calendario, destino.evento, texto]))
    .digest("base64url")}`;
}

export interface LeituraAssinadaDaAgenda {
  titular: string;
  conexao: string;
  idLocal: string;
  calendario: string;
  evento: string;
  etag: string;
  alcance: "este" | "todos";
  original: string | null;
  expira: number;
}

function assinarLeitura(chave: string, leitura: LeituraAssinadaDaAgenda) {
  const dados = Buffer.from(JSON.stringify(leitura)).toString("base64url");
  const assinatura = createHmac("sha256", chave).update(dados).digest("base64url");
  return `${dados}.${assinatura}`;
}

export function verificarLeituraDaAgenda(
  chave: string,
  token: string,
  esperado: {
    titular: string;
    conexao: string;
    idLocal: string;
    calendario: string;
    alcance: "este" | "todos";
    original: string | null;
    etag: string;
    agora: string;
  },
): LeituraAssinadaDaAgenda | null {
  try {
    const [dados, assinatura, extra] = token.split(".");
    if (
      !dados ||
      !assinatura ||
      extra ||
      !/^[A-Za-z0-9_-]+$/.test(dados) ||
      !/^[A-Za-z0-9_-]{43}$/.test(assinatura)
    )
      return null;
    const correta = createHmac("sha256", chave).update(dados).digest();
    const recebida = Buffer.from(assinatura, "base64url");
    if (recebida.length !== correta.length || !timingSafeEqual(recebida, correta)) return null;
    const lida: unknown = JSON.parse(Buffer.from(dados, "base64url").toString("utf8"));
    if (!lida || typeof lida !== "object" || Array.isArray(lida)) return null;
    const r = lida as Partial<LeituraAssinadaDaAgenda>;
    if (
      r.titular !== esperado.titular ||
      r.conexao !== esperado.conexao ||
      r.idLocal !== esperado.idLocal ||
      r.calendario !== esperado.calendario ||
      r.alcance !== esperado.alcance ||
      r.original !== esperado.original ||
      r.etag !== esperado.etag ||
      typeof r.evento !== "string" ||
      !r.evento ||
      typeof r.expira !== "number" ||
      r.expira <= Date.parse(esperado.agora)
    )
      return null;
    return r as LeituraAssinadaDaAgenda;
  } catch {
    return null;
  }
}

export function leituraDaAgendaGoogle(fontes: {
  conexoes: Pick<Conexoes, "comAcessoDoConector" | "geracaoDoConteudo" | "acessoGoogleEmDia">;
  transportar: (pedido: Request) => Promise<Response>;
  chave: string;
  operacoes: Pick<import("@app/servidor/operacoes").Operacoes, "emAberto">;
}) {
  return async (
    ler: Ler,
    eventoId: string,
    alcance: "este" | "todos",
    original?: string,
    gravar?: Ler,
  ) => {
    const encontrado = await ler(async (contexto) => ({
      titular: contexto.titular,
      agora: contexto.agora,
      local: await eventoGoogleParaAlteracao(contexto, identificador(eventoId)),
    }));
    const { local, titular, agora } = encontrado;
    if (!local?.agendaPropria || (!local.organiza && !local.convidadosPodemMudar)) return null;
    await fontes.conexoes.acessoGoogleEmDia(ler, gravar ?? ler, local.conexao);
    const respostaDaOrigem: {
      dados: {
        etag: string;
        descricao: string;
        titulo: string;
        inicio: string;
        fim: string;
        local: string | null;
        convidados: { name: string | null; email: string | null; response: string | null }[];
        convidadosIncompletos: boolean;
      } | null;
      geracao: number | null;
      evento: string | null;
    } = { dados: null, geracao: null, evento: null };
    const usou = await fontes.conexoes.comAcessoDoConector(
      ler,
      { conexao: local.conexao, permissao: "alterar_eventos" },
      async (acesso, atual) => {
        const colecao = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(local.calendarioExterno)}/events`;
        let externo = alcance === "todos" && local.serie ? local.serie : local.externo;
        if (alcance === "este" && local.recorrencia.length) {
          if (!original || !/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(original))
            throw new Error("Ocorrência inválida.");
          const momento = Date.parse(original);
          if (!Number.isFinite(momento)) throw new Error("Ocorrência inválida.");
          const url = new URL(`${colecao}/${encodeURIComponent(local.externo)}/instances`);
          url.searchParams.set("timeMin", new Date(momento - 86_400_000).toISOString());
          url.searchParams.set("timeMax", new Date(momento + 2 * 86_400_000).toISOString());
          url.searchParams.set("maxResults", "250");
          let pagina: string | null = null;
          let achada: string | null = null;
          for (let i = 0; i < 10 && !achada; i++) {
            if (pagina) url.searchParams.set("pageToken", pagina);
            const lista = await fontes.transportar(
              new Request(url, {
                headers: { authorization: `Bearer ${acesso}` },
                redirect: "error",
                signal: AbortSignal.timeout(10_000),
              }),
            );
            if (!lista.ok) throw new Error("Não foi possível conferir a ocorrência.");
            const dados: unknown = await lista.json();
            if (
              !dados ||
              typeof dados !== "object" ||
              !("items" in dados) ||
              !Array.isArray(dados.items)
            )
              throw new Error("Lista de ocorrências inválida.");
            for (const item of dados.items) {
              if (
                !item ||
                typeof item !== "object" ||
                typeof item.id !== "string" ||
                item.recurringEventId !== local.externo
              )
                continue;
              const ponto = item.originalStartTime;
              const valor =
                ponto && typeof ponto === "object" ? (ponto.date ?? ponto.dateTime) : null;
              if (
                typeof valor === "string" &&
                (valor === original || Date.parse(valor) === momento)
              ) {
                achada = item.id;
                break;
              }
            }
            pagina =
              "nextPageToken" in dados && typeof dados.nextPageToken === "string"
                ? dados.nextPageToken
                : null;
            if (!pagina) break;
          }
          if (!achada) throw new Error("Não foi possível conferir a ocorrência.");
          externo = achada;
        }
        const url = `${colecao}/${encodeURIComponent(externo)}`;
        const resposta = await fontes.transportar(
          new Request(url, {
            headers: { authorization: `Bearer ${acesso}` },
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
          }),
        );
        if (!resposta.ok) throw new Error("Não foi possível conferir o evento.");
        const valor: unknown = await resposta.json();
        if (!valor || typeof valor !== "object" || Array.isArray(valor))
          throw new Error("Evento inválido.");
        const r = valor as Record<string, unknown>;
        if (r.status === "cancelled") throw new Error("Evento indisponível.");
        const inicio =
          r.start && typeof r.start === "object" ? (r.start as Record<string, unknown>) : {};
        const fim = r.end && typeof r.end === "object" ? (r.end as Record<string, unknown>) : {};
        const organizador =
          r.organizer && typeof r.organizer === "object"
            ? (r.organizer as Record<string, unknown>)
            : {};
        const comeco = inicio.date ?? inicio.dateTime;
        const termino = fim.date ?? fim.dateTime;
        if (
          typeof r.etag !== "string" ||
          typeof comeco !== "string" ||
          typeof termino !== "string" ||
          (organizador.self !== true && r.guestsCanModify !== true)
        )
          throw new Error("Evento indisponível.");
        respostaDaOrigem.dados = {
          etag: r.etag,
          descricao: typeof r.description === "string" ? r.description : "",
          titulo: typeof r.summary === "string" ? r.summary : "Sem título",
          inicio: comeco,
          fim: termino,
          local: typeof r.location === "string" ? r.location : null,
          convidados: Array.isArray(r.attendees)
            ? r.attendees.flatMap((pessoa: unknown) => {
                if (!pessoa || typeof pessoa !== "object" || Array.isArray(pessoa)) return [];
                const p = pessoa as Record<string, unknown>;
                return [
                  {
                    name: typeof p.displayName === "string" ? p.displayName : null,
                    email: typeof p.email === "string" ? p.email : null,
                    response: typeof p.responseStatus === "string" ? p.responseStatus : null,
                  },
                ];
              })
            : [],
          convidadosIncompletos:
            r.attendeesOmitted === true ||
            (r.attendees !== undefined && !Array.isArray(r.attendees)),
        };
        respostaDaOrigem.geracao = atual;
        respostaDaOrigem.evento = externo;
      },
    );
    if (
      !usou ||
      !respostaDaOrigem.dados ||
      respostaDaOrigem.geracao === null ||
      !respostaDaOrigem.evento
    )
      return null;
    const revisao = await ler(async (contexto) => {
      const atual = await eventoGoogleParaAlteracao(contexto, identificador(eventoId));
      const aindaVale =
        !!atual &&
        atual.conexao === local.conexao &&
        atual.agendaPropria &&
        atual.podeEscrever &&
        (await fontes.conexoes.geracaoDoConteudo(contexto, {
          conexao: local.conexao,
          permissao: "alterar_eventos",
        })) === respostaDaOrigem.geracao;
      if (!aindaVale) return null;
      const abertas = [
        ...(await fontes.operacoes.emAberto(contexto, "agenda.editar")),
        ...(await fontes.operacoes.emAberto(contexto, "agenda.excluir")),
      ];
      const operacao = abertas.find((item) => {
        try {
          const alvo = JSON.parse(item.alvo) as {
            conexao?: unknown;
            calendario?: unknown;
            evento?: unknown;
          };
          return (
            alvo.conexao === local.conexao &&
            alvo.calendario === local.calendarioExterno &&
            alvo.evento === respostaDaOrigem.evento
          );
        } catch {
          return false;
        }
      });
      return { operacao: operacao ? { id: operacao.id, situacao: operacao.situacao } : null };
    });
    if (!revisao) return null;
    const lido = respostaDaOrigem.dados;
    const alvo = JSON.stringify({
      calendario: local.calendarioExterno,
      evento: respostaDaOrigem.evento,
      avisar: false,
    });
    return {
      ...lido,
      selo: assinarLeitura(fontes.chave, {
        titular,
        conexao: local.conexao,
        idLocal: eventoId,
        calendario: local.calendarioExterno,
        evento: respostaDaOrigem.evento,
        etag: lido.etag,
        alcance,
        original: original ?? null,
        expira: Date.parse(agora) + 10 * 60_000,
      }),
      resumo: resumoDaDescricaoDaAgenda(fontes.chave, titular, local.conexao, alvo, lido.descricao),
      conta: local.conta,
      calendario: local.nomeDoCalendario,
      operacao: revisao.operacao,
    };
  };
}
