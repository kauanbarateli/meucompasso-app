import type { Id } from "@app/base/identificadores";
import { fotoConferida } from "@app/conectores/google/fotos";
import type { Comando, Consulta, Contexto } from "@app/servidor/modulo";
import { z } from "zod";
import {
  desligarFotos,
  pedidoDeFotoDoParticipante,
  type respostaFotoDoParticipante,
} from "../contrato.ts";
import { geracaoDoConteudo } from "./conteudo.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_EVENTOS, CONSULTAR_FOTOS, GOOGLE } from "./google-constantes.ts";
import { gravarConexao, lerConexao, travarContas } from "./linhas.ts";
import { lerCredencial } from "./provedor.ts";

/** Desligar só afeta fotos e invalida respostas ainda em curso. */
export const comandoDesligarFotos: Comando = {
  operacao: "editar",
  soNoAplicativo: true,
  campos: desligarFotos,
  entidade: {
    tipo: "conexao",
    async ler(contexto, id) {
      await travarContas(contexto);
      const conexao = await lerConexao(contexto, id, "escrita");
      if (!conexao || conexao.servico !== GOOGLE || conexao.situacao === "desconectada")
        return null;
      const permissao = await contexto.banco
        .selectFrom("connection_permissions")
        .select(["granted", "disabled_at"])
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("permission", "=", CONSULTAR_FOTOS)
        .executeTakeFirst();
      return {
        versao: conexao.versao,
        campos: { photos_enabled: permissao?.granted === true && permissao.disabled_at === null },
        alteradoEm: conexao.alteradaEm,
        canal: conexao.canal,
      };
    },
    async atualizar(contexto, id, { canal }) {
      const conexao = await lerConexao(contexto, id, "escrita");
      if (!conexao) throw new Error("Conexão indisponível.");
      await contexto.banco
        .updateTable("connection_permissions")
        .set((e) => ({ disabled_at: contexto.agora, version: e("version", "+", 1) }))
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("permission", "=", CONSULTAR_FOTOS)
        .execute();
      await contexto.banco
        .updateTable("connection_requests")
        .set((e) => ({ finalidade: null, version: e("version", "+", 1) }))
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .where("finalidade", "=", "fotos")
        .execute();
      await gravarConexao(contexto, id, conexao, canal);
    },
    async inserir() {
      throw new Error("Use a autorização de fotos.");
    },
    async remover() {
      throw new Error("Use a desconexão.");
    },
  },
};

const participante = z.object({ name: z.string().nullable(), email: z.string().nullable() });
const semFoto = { foto: null };
const leiturasPorTitular = new Map<Id, number>();

export const consultaDeFotoDoParticipante = (
  fontes: FontesDoModulo,
): Consulta<
  z.infer<typeof pedidoDeFotoDoParticipante>,
  z.infer<typeof respostaFotoDoParticipante>
> => ({
  soNoAplicativo: true,
  capacidadeDoAplicativo: "agenda.detalhes",
  entrada: pedidoDeFotoDoParticipante,
  async carregar(contexto: Contexto, pedido) {
    const conexao = pedido.conexao as Id;
    const permitido = async () =>
      fontes.podeMostrarFoto ? fontes.podeMostrarFoto(contexto, conexao) : false;
    if (!(await permitido())) return semFoto;
    const geracao = await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_FOTOS });
    if (
      geracao === null ||
      (await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_EVENTOS })) !== geracao
    )
      return semFoto;
    const origem = await lerConexao(contexto, conexao);
    const provedor = origem && fontes.provedores.get(origem.servico);
    if (!origem || origem.servico !== GOOGLE || !provedor?.buscarFoto) return semFoto;
    const lerEvento = () =>
      contexto.banco
        .selectFrom("google_events as e")
        .innerJoin("google_calendars as g", (j) =>
          j.onRef("g.owner_id", "=", "e.owner_id").onRef("g.id", "=", "e.calendar_id"),
        )
        .select("e.attendees")
        .where("e.owner_id", "=", contexto.titular)
        .where("e.id", "=", pedido.evento)
        .where("g.connection_id", "=", conexao)
        .where("g.visible", "=", true)
        .where("e.cancelled", "=", false)
        .where("e.attendees_verified", "=", true)
        .executeTakeFirst();
    const linha = await lerEvento();
    const lista = z.array(participante).safeParse(linha?.attendees);
    const pessoa = lista.success ? lista.data[pedido.indice] : null;
    if (!pessoa?.name || !pessoa.email) return semFoto;
    const credencial = await lerCredencial(fontes.segredos, contexto, conexao);
    if (!credencial) return semFoto;
    const emAndamento = leiturasPorTitular.get(contexto.titular) ?? 0;
    if (emAndamento >= 4) return semFoto;
    leiturasPorTitular.set(contexto.titular, emAndamento + 1);
    const sinal = AbortSignal.timeout(2_000);
    try {
      await fontes.exigirConector?.(origem.servico);
      const foto = await Promise.race([
        provedor.buscarFoto(credencial.acesso, pessoa.name, pessoa.email, sinal),
        new Promise<null>((resolve) =>
          sinal.addEventListener("abort", () => resolve(null), { once: true }),
        ),
      ]);
      if (
        !foto ||
        sinal.aborted ||
        !(await permitido()) ||
        (await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_FOTOS })) !== geracao ||
        (await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_EVENTOS })) !== geracao
      )
        return semFoto;
      const atual = z.array(participante).safeParse((await lerEvento())?.attendees);
      const mesmaPessoa = atual.success ? atual.data[pedido.indice] : null;
      if (mesmaPessoa?.name !== pessoa.name || mesmaPessoa?.email !== pessoa.email) return semFoto;
      const bytes = fotoConferida(foto.tipo, foto.imagem);
      return bytes
        ? { foto: { tipo: foto.tipo, dados: Buffer.from(bytes).toString("base64") } }
        : semFoto;
    } catch {
      return semFoto;
    } finally {
      const restantes = (leiturasPorTitular.get(contexto.titular) ?? 1) - 1;
      if (restantes > 0) leiturasPorTitular.set(contexto.titular, restantes);
      else leiturasPorTitular.delete(contexto.titular);
    }
  },
  montar: (resultado) => resultado,
});
