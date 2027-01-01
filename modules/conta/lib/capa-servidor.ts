import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { ComandoComImpedimento, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  alteracaoDaCapa,
  alteracaoDaEscolhaDaCapa,
  apagamentoDaFotoDaCapa,
  capaDoPainel,
} from "../contrato.ts";
import { type CenaDoTopo, capaEscolhida, type EscolhaDoTopo, nomesDasCenas } from "../dominio.ts";
import { apagarImagens } from "./imagens.ts";

const FINALIDADE_DA_CAPA = "capa_painel";
const INDISPONIVEL = { code: "capa_indisponivel", message: "Esta imagem ainda não está pronta." };

interface LinhaDaCapa {
  owner_id: Id;
  version: number;
  panel_cover_choice: EscolhaDoTopo | null;
  panel_cover_scene: CenaDoTopo | null;
  panel_cover_id: string | null;
  panel_focus_x: number;
  panel_focus_y: number;
  changed_at: Date;
  changed_channel: "web" | "mac" | "timbro" | "assistente" | "agente" | "trabalho";
}
export async function lerCapa({ banco, titular }: Pick<Contexto, "banco" | "titular">) {
  const { rows } =
    await sql<LinhaDaCapa>`SELECT owner_id, version, panel_cover_choice, panel_cover_scene, panel_cover_id, panel_focus_x, panel_focus_y, changed_at, changed_channel FROM account_profiles WHERE owner_id = ${titular}`.execute(
      banco,
    );
  return rows[0];
}
const capaDaLinha = (linha: LinhaDaCapa) =>
  capaEscolhida({
    choice: linha.panel_cover_choice,
    photo_id: linha.panel_cover_id,
    focus_x: linha.panel_focus_x,
    focus_y: linha.panel_focus_y,
  });

/** A leitura diz se há onde guardar foto: sem os arquivos, a tela não oferece a foto própria. */
export const montadorDaCapa = (arquivos: boolean) => (linha: LinhaDaCapa | undefined) =>
  linha
    ? {
        id: linha.owner_id,
        version: linha.version,
        ...capaDaLinha(linha),
        // A ponte anterior lê só a escolha de reserva. A nova reconhece também a cena.
        ...(linha.panel_cover_choice === "gravura_1" && linha.panel_cover_scene
          ? { scene: linha.panel_cover_scene }
          : {}),
        photo_available: arquivos,
      }
    : null;

/** Tira a referência, o enquadramento e os arquivos de todas as fotos do topo desta conta. */
async function apagarFoto({ banco, titular }: Pick<Contexto, "banco" | "titular">) {
  await sql`UPDATE account_profiles SET panel_cover_id = NULL, panel_focus_x = 5000, panel_focus_y = 5000, panel_cover_choice = NULLIF(panel_cover_choice, 'foto_propria') WHERE owner_id = ${titular}`.execute(
    banco,
  );
  await apagarImagens({ banco, titular }, FINALIDADE_DA_CAPA);
}

const entidade: Entidade = {
  tipo: "capaDoPainel",
  async ler(contexto, id) {
    if (id !== contexto.titular) return null;
    const linha = await lerCapa(contexto);
    if (!linha) return null;
    const { cover, choice } = capaDaLinha(linha);
    return {
      versao: linha.version,
      // `cover` é o que aparece; `photo_id`, a foto guardada, em uso ou não.
      campos: {
        cover,
        choice: choice === "gravura_1" ? (linha.panel_cover_scene ?? choice) : choice,
        photo_id: linha.panel_cover_id,
      },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir() {
    throw new Error("A capa pertence à conta existente.");
  },
  async atualizar({ banco, titular }, id, { versao, campos, agora, canal }) {
    if (id !== titular) throw new Error("Conta diferente.");
    if (Object.hasOwn(campos, "cover")) {
      // O comando das telas de antes: a imagem que aparece, por inteiro. Voltar à paisagem passa
      // a ser a gravura 1, e a foto continua guardada.
      const capa = capaDoPainel.parse(campos.cover);
      if (capa.image_id) {
        const anterior = (await lerCapa({ banco, titular }))?.panel_cover_id;
        await sql`UPDATE account_profiles SET panel_cover_id = ${capa.image_id}, panel_focus_x = ${capa.focus_x}, panel_focus_y = ${capa.focus_y}, panel_cover_choice = 'foto_propria', panel_cover_scene = NULL WHERE owner_id = ${titular}`.execute(
          banco,
        );
        // Só foto nova apaga: reenquadrar, gravura e sem imagem guardam a que está lá.
        if (capa.image_id !== anterior)
          await apagarImagens({ banco, titular }, FINALIDADE_DA_CAPA, capa.image_id);
      } else {
        await sql`UPDATE account_profiles SET panel_cover_choice = 'gravura_1', panel_cover_scene = NULL WHERE owner_id = ${titular} AND (panel_cover_choice = 'foto_propria' OR (panel_cover_choice IS NULL AND panel_cover_id IS NOT NULL))`.execute(
          banco,
        );
      }
    }
    if (Object.hasOwn(campos, "choice")) {
      const { choice } = alteracaoDaEscolhaDaCapa.parse({ choice: campos.choice });
      const cena = Object.hasOwn(nomesDasCenas, choice) ? choice : null;
      await sql`UPDATE account_profiles SET panel_cover_choice = ${cena ? "gravura_1" : choice}, panel_cover_scene = ${cena} WHERE owner_id = ${titular}`.execute(
        banco,
      );
    }
    if (Object.hasOwn(campos, "photo_id")) await apagarFoto({ banco, titular });
    await sql`UPDATE account_profiles SET version = ${versao}, changed_at = ${agora}, changed_channel = ${canal} WHERE owner_id = ${titular}`.execute(
      banco,
    );
  },
  async remover() {
    throw new Error("A capa sai com a conta.");
  },
};

const comandoDaCapa = (campos: ComandoComImpedimento["campos"]): ComandoComImpedimento => ({
  operacao: "editar",
  entidade,
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  ...(campos && { campos }),
});

export const alterarCapaDoPainel: ComandoComImpedimento = {
  ...comandoDaCapa(alteracaoDaCapa),
  sigilosos: ["cover"],
  async impedimento({ banco, titular }, _id, campos) {
    const capa = capaDoPainel.parse(campos.cover);
    if (!capa.image_id) return null;
    const resultado =
      await sql`SELECT id FROM stored_objects WHERE owner_id = ${titular} AND id = ${capa.image_id} AND purpose = ${FINALIDADE_DA_CAPA} AND current_version_id IS NOT NULL`.execute(
        banco,
      );
    return resultado.rows.length ? null : INDISPONIVEL;
  },
};

/** Trocar a imagem do topo. A foto própria pede os arquivos ligados e uma foto pronta. */
export const escolherCapaDoPainel = (arquivos: boolean): ComandoComImpedimento => ({
  ...comandoDaCapa(alteracaoDaEscolhaDaCapa),
  async impedimento({ banco, titular }, _id, campos) {
    if (campos.choice !== "foto_propria") return null;
    if (!arquivos) return INDISPONIVEL;
    const resultado =
      await sql`SELECT o.id FROM account_profiles p JOIN stored_objects o ON o.owner_id = p.owner_id AND o.id = p.panel_cover_id WHERE p.owner_id = ${titular} AND o.purpose = ${FINALIDADE_DA_CAPA} AND o.current_version_id IS NOT NULL`.execute(
        banco,
      );
    return resultado.rows.length ? null : INDISPONIVEL;
  },
});

export const apagarFotoDaCapa: ComandoComImpedimento = {
  ...comandoDaCapa(apagamentoDaFotoDaCapa),
  sigilosos: ["photo_id"],
  jaCumprido: (atual) => atual.campos.photo_id === null,
};
