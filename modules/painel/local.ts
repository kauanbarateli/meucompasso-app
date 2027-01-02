import { instante } from "@app/base/tempo";
import type { AreaLocal, ConsultaLocal, EntidadeLocal, LeituraDaArea } from "@app/sync/area";
import type { Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import { consultaDoPainel, mudancaDoPainel } from "./contrato.ts";
import { ID_DO_ESTADO_DO_PAINEL } from "./dominio.ts";

export const catalogoLocalDoPainel: Catalogo = {
  mudarPainel: { type: "perfis_painel", acao: "editar" },
};

/** A ausência da linha é a versão inicial, ainda sem escolhas gravadas. */
export function perfisNaCopia(visao: Visao): {
  version: number;
  state: string | null;
  conflito?: { outro: string | null };
} {
  const linha = visao.registros.find(
    (registro) =>
      registro.type === "perfis_painel" && registro.entity_id === ID_DO_ESTADO_DO_PAINEL,
  );
  const presa = visao.pendencias.find(
    (pendencia) => pendencia.command === "mudarPainel" && pendencia.estado === "conflito",
  );
  return {
    ...(presa && {
      conflito: {
        outro: typeof presa.atual?.fields.state === "string" ? presa.atual.fields.state : null,
      },
    }),
    version: linha?.version || 1,
    state: typeof linha?.fields.state === "string" ? linha.fields.state : null,
  };
}

const PERFIS = "perfis_painel";

/** O que está gravado ou, para quem nunca mudou, sem escolhas na versão 1, como no serviço. */
function perfisGravados(leitura: LeituraDaArea) {
  const registro = leitura.registro(PERFIS, ID_DO_ESTADO_DO_PAINEL);
  if (!registro) return { version: 1, state: null, alteradoEm: null };
  return {
    version: registro.version,
    state: String(registro.fields.state),
    alteradoEm: instante(String(registro.fields.changed_at)),
  };
}

function semCiclo(): never {
  throw new Error("O Painel não se cria nem se exclui.");
}

/** As escolhas do Painel são um registro só. */
const escolhas: EntidadeLocal = {
  tipo: PERFIS,
  ler(leitura, id, { agora }) {
    if (id !== ID_DO_ESTADO_DO_PAINEL) return null;
    const { version, state, alteradoEm } = perfisGravados(leitura);
    return { versao: version, campos: { state }, alteradoEm: alteradoEm ?? agora, canal: "mac" };
  },
  inserir: semCiclo,
  atualizar(escrita, id, { versao, campos, agora }) {
    escrita.gravar({
      type: PERFIS,
      entity_id: id,
      version: versao,
      fields: { state: String(campos.state), changed_at: agora },
    });
  },
  remover: semCiclo,
};

const perfisDoPainel: ConsultaLocal<object, ReturnType<typeof perfisGravados>> = {
  entrada: consultaDoPainel,
  carregar: perfisGravados,
  montar: ({ version, state }) => ({ version, state }),
};

/**
 * A ordem e os blocos escondidos do Painel neste Mac, com os nomes e os formatos do serviço. O que
 * cada bloco mostra vem da consulta da área dele.
 */
export function montarAreaDoPainel(): AreaLocal {
  return {
    consultas: { perfisDoPainel },
    comandos: {
      mudarPainel: { operacao: "editar", entidade: escolhas, campos: mudancaDoPainel },
    },
  };
}
