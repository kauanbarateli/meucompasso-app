import { timingSafeEqual } from "node:crypto";
import { setTimeout as pausa } from "node:timers/promises";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { identificador } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import {
  criarRecebedorDeAvisos,
  faltaParaOAviso,
  registrarAvisoClickUp,
} from "@app/clickup/servidor";
import type { Conexoes } from "@app/conexoes/servidor";
import type { Banco } from "@app/servidor/banco";
import { type LeitorDeConta, travarContadorDeMudancas } from "@app/servidor/modulo";
import type { Segredos } from "@app/servidor/segredos";

/** A rota do aviso fica viva por isto, no máximo, além de rodar a fila: ver `maxDuration` dela. */
const ESPERA_TOTAL_MS = 100_000;
/** Canais que já têm quem espere, nesta instância. Quem acorda roda a fila e pergunta de novo. */
const dormindo = new Set<string>();

export interface AvisoAdiado {
  canal: string;
  falta: () => Promise<number | null>;
}

/**
 * Roda a fila e, se o intervalo entre cargas deixou a conferência do aviso para daqui a pouco,
 * espera e roda de novo. Sem outro uso, só o agendador a atenderia.
 */
export async function rodarAteOAviso(
  aviso: AvisoAdiado,
  executar: () => Promise<unknown>,
  esperar: (ms: number) => Promise<unknown> = (ms) => pausa(ms),
) {
  await executar();
  let esperado = 0;
  for (;;) {
    const falta = await aviso.falta();
    if (falta === null || dormindo.has(aviso.canal)) return;
    const espera = Math.max(falta, 1_000);
    esperado += espera;
    if (esperado > ESPERA_TOTAL_MS) return;
    dormindo.add(aviso.canal);
    try {
      await esperar(espera);
    } finally {
      dormindo.delete(aviso.canal);
    }
    await executar();
  }
}

/** Entrada anônima apenas do simulador; a função do banco só devolve o titular do canal opaco. */
export function criarRotaDeAvisosClickUp(fontes: {
  banco: Banco;
  conta: LeitorDeConta;
  relogio: Relogio;
  ids: GeradorDeIds;
  conexoes: Conexoes & {
    servicoValido: (
      contexto: Parameters<Conexoes["geracaoDoConteudo"]>[0],
      id: ReturnType<typeof identificador>,
    ) => Promise<boolean>;
  };
  segredos: Segredos;
  habilitada: boolean;
  disparar: (aviso: AvisoAdiado) => void;
  registrar?: (registro: {
    evento: string;
    nome: string;
    codigo: string;
    duracao_ms: number;
    contagem: number;
  }) => void;
}) {
  const receber = criarRecebedorDeAvisos({
    async localizar(texto) {
      let canal: ReturnType<typeof identificador>;
      try {
        canal = identificador(texto);
      } catch {
        return null;
      }
      const { rows } = await fontes.banco.conexoes.query<{ titular: string | null }>(
        "SELECT channel_entry.clickup_notice_owner($1::uuid) AS titular",
        [canal],
      );
      if (!rows[0]?.titular) return null;
      const titular = identificador(rows[0].titular);
      const segredo = await fontes.banco.lerComoPessoa(titular, (banco) =>
        fontes.segredos.ler(banco, titular, canal),
      );
      if (
        !segredo ||
        typeof segredo !== "object" ||
        !("tipo" in segredo) ||
        segredo.tipo !== "aviso_clickup" ||
        !("chave" in segredo) ||
        typeof segredo.chave !== "string" ||
        !/^[A-Za-z0-9+/]{43}=$/.test(segredo.chave)
      )
        return null;
      return { id: canal, titular, segredo: new Uint8Array(Buffer.from(segredo.chave, "base64")) };
    },
    async registrar(canal, aviso) {
      const titular = identificador(canal.titular);
      return fontes.banco.comoPessoa(titular, async (banco) => {
        const conta = await fontes.conta.ler(banco, titular);
        if (!conta) return "ignorado";
        const contexto = { banco, titular, fuso: conta.fuso, agora: fontes.relogio.agora() };
        await travarContadorDeMudancas(contexto);
        const bloqueado = await banco
          .selectFrom("clickup_notice_channels")
          .select("id")
          .where("owner_id", "=", titular)
          .where("id", "=", canal.id)
          .forUpdate()
          .executeTakeFirst();
        if (!bloqueado) return "ignorado";
        const atual = await fontes.segredos.ler(banco, titular, identificador(canal.id));
        if (
          !atual ||
          typeof atual !== "object" ||
          !("tipo" in atual) ||
          atual.tipo !== "aviso_clickup" ||
          !("chave" in atual) ||
          typeof atual.chave !== "string" ||
          !/^[A-Za-z0-9+/]{43}=$/.test(atual.chave)
        )
          return "ignorado";
        const chave = Buffer.from(atual.chave, "base64");
        if (chave.length !== canal.segredo.length || !timingSafeEqual(chave, canal.segredo))
          return "ignorado";
        return registrarAvisoClickUp(
          contexto,
          fontes.ids,
          fontes.conexoes,
          identificador(canal.id),
          aviso,
        );
      });
    },
    disparar(canal) {
      const titular = identificador(canal.titular);
      fontes.disparar({
        canal: canal.id,
        falta: () =>
          fontes.banco.lerComoPessoa(titular, (banco) =>
            faltaParaOAviso(
              { banco, titular, agora: fontes.relogio.agora() },
              identificador(canal.id),
            ),
          ),
      });
    },
  });
  return async (pedido: Request, canal: string) => {
    const inicio = performance.now();
    const resposta = fontes.habilitada
      ? await receber(pedido, canal)
      : new Response(null, { status: 404 });
    const codigo =
      (
        {
          204: "aceito",
          401: "recusado",
          404: "indisponivel",
          405: "metodo",
          413: "limite",
          503: "erro",
        } as Record<number, string>
      )[resposta.status] ?? "erro";
    try {
      fontes.registrar?.({
        evento: "conexao",
        nome: "clickup",
        codigo,
        duracao_ms: Math.round(performance.now() - inicio),
        contagem: 1,
      });
    } catch {
      // A telemetria não altera a confirmação do aviso persistido.
    }
    return resposta;
  };
}
