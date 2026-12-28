import type { Id } from "@app/base/identificadores";
import { fotoConferida } from "@app/conectores/google/fotos";
import {
  type Comando,
  type Consulta,
  type Contexto,
  consultaDeForaPeloEndereco,
} from "@app/servidor/modulo";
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
export const comandoDesligarFotos = (fontes: Pick<FontesDoModulo, "provedores">): Comando => ({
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
      fontes.provedores.get(GOOGLE)?.esquecerFotos?.();
    },
    async inserir() {
      throw new Error("Use a autorização de fotos.");
    },
    async remover() {
      throw new Error("Use a desconexão.");
    },
  },
});

const participante = z.object({ name: z.string().nullable(), email: z.string().nullable() });
const semFoto = { foto: null };
const leiturasPorTitular = new Map<Id, number>();

type Pedido = z.infer<typeof pedidoDeFotoDoParticipante>;

const podeMostrar = async (fontes: FontesDoModulo, contexto: Contexto, conexao: Id) =>
  fontes.podeMostrarFoto ? fontes.podeMostrarFoto(contexto, conexao) : false;

/** A geração em que fotos e eventos valem juntos, ou nula. */
async function geracaoDasFotos(contexto: Contexto, conexao: Id) {
  const geracao = await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_FOTOS });
  if (geracao === null) return null;
  const eventos = await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_EVENTOS });
  return eventos === geracao ? geracao : null;
}

async function participanteDoEvento(contexto: Contexto, pedido: Pedido) {
  const linha = await contexto.banco
    .selectFrom("google_events as e")
    .innerJoin("google_calendars as g", (j) =>
      j.onRef("g.owner_id", "=", "e.owner_id").onRef("g.id", "=", "e.calendar_id"),
    )
    .select("e.attendees")
    .where("e.owner_id", "=", contexto.titular)
    .where("e.id", "=", pedido.evento)
    .where("g.connection_id", "=", pedido.conexao)
    .where("g.visible", "=", true)
    .where("e.cancelled", "=", false)
    .where("e.attendees_verified", "=", true)
    .executeTakeFirst();
  const lista = z.array(participante).safeParse(linha?.attendees);
  return lista.success ? lista.data[pedido.indice] : null;
}

/** O que a busca precisa, lido de uma vez. Nulo: não há foto a pedir. */
async function reservar(fontes: FontesDoModulo, contexto: Contexto, pedido: Pedido) {
  const conexao = pedido.conexao as Id;
  if (!(await podeMostrar(fontes, contexto, conexao))) return null;
  const geracao = await geracaoDasFotos(contexto, conexao);
  if (geracao === null) return null;
  const origem = await lerConexao(contexto, conexao);
  const registrado = origem && fontes.provedores.get(origem.servico);
  const buscar = registrado?.buscarFoto?.bind(registrado);
  if (!origem || origem.servico !== GOOGLE || !buscar) return null;
  const pessoa = await participanteDoEvento(contexto, pedido);
  if (!pessoa?.name || !pessoa.email) return null;
  const credencial = await lerCredencial(fontes.segredos, contexto, conexao);
  if (!credencial) return null;
  return {
    titular: contexto.titular,
    provedor: origem.servico,
    buscar,
    acesso: credencial.acesso,
    geracao,
    pessoa: { name: pessoa.name, email: pessoa.email },
  };
}

export const consultaDeFotoDoParticipante = (
  fontes: FontesDoModulo,
): Consulta<z.infer<typeof pedidoDeFotoDoParticipante>, never> =>
  consultaDeForaPeloEndereco<z.infer<typeof pedidoDeFotoDoParticipante>>({
    soNoAplicativo: true,
    capacidadeDoAplicativo: "agenda.detalhes",
    entrada: pedidoDeFotoDoParticipante,
    async deFora(ler, pedido): Promise<z.infer<typeof respostaFotoDoParticipante>> {
      const conexao = pedido.conexao as Id;
      const antes = await ler((contexto) => reservar(fontes, contexto, pedido));
      if (!antes) return semFoto;
      const { titular, provedor, buscar, acesso, geracao, pessoa } = antes;
      const emAndamento = leiturasPorTitular.get(titular) ?? 0;
      if (emAndamento >= 4) return semFoto;
      leiturasPorTitular.set(titular, emAndamento + 1);
      const sinal = AbortSignal.timeout(2_000);
      try {
        await fontes.exigirConector?.(provedor);
        const foto = await Promise.race([
          buscar(acesso, pessoa.name, pessoa.email, sinal),
          new Promise<null>((resolve) =>
            sinal.addEventListener("abort", () => resolve(null), { once: true }),
          ),
        ]);
        if (!foto || sinal.aborted) return semFoto;
        // A chamada demorou: vale o que está gravado agora.
        const vale = await ler(async (contexto) => {
          if (!(await podeMostrar(fontes, contexto, conexao))) return false;
          if ((await geracaoDasFotos(contexto, conexao)) !== geracao) return false;
          const atual = await participanteDoEvento(contexto, pedido);
          return atual?.name === pessoa.name && atual?.email === pessoa.email;
        });
        if (!vale) return semFoto;
        const bytes = fotoConferida(foto.tipo, foto.imagem);
        return bytes
          ? { foto: { tipo: foto.tipo, dados: Buffer.from(bytes).toString("base64") } }
          : semFoto;
      } catch {
        return semFoto;
      } finally {
        const restantes = (leiturasPorTitular.get(titular) ?? 1) - 1;
        if (restantes > 0) leiturasPorTitular.set(titular, restantes);
        else leiturasPorTitular.delete(titular);
      }
    },
  });
