import { instante } from "@app/base/tempo";
import type {
  AreaLocal,
  CamposDaArea,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  LeituraDaArea,
  Validador,
} from "@app/sync/area";
import type { RegistroLocal, Visao } from "@app/sync/motor";
import type { Campos, Catalogo } from "@app/sync/protocolo";
import { z } from "zod";
import {
  alteracaoDaEscolhaDaCapa,
  alteracaoDoPerfil,
  aparenciaDoServico,
  preferenciaDoMenuDoServico,
  semEntrada,
} from "./contrato.ts";
import {
  APARENCIA_INICIAL,
  capaEscolhida,
  type EscolhaDoTopo,
  nomesDasCenas,
  PREFERENCIA_INICIAL_DO_MENU,
  type TopoGuardado,
  tiposDeAtalho,
} from "./dominio.ts";

export const catalogoLocalDaConta: Catalogo = {
  // O primeiro acesso, o menu e a imagem do topo esperam na fila; o perfil vai direto ao serviço.
  salvarOnboarding: { type: "onboarding_conta", acao: "editar" },
  // Formato, atalhos do menu, grupos e resumos não dependem um do outro (ADR 0142).
  mudarPreferenciaDoMenu: { type: "preferencia_do_menu", acao: "editar", porCampo: true },
  // Escolher e apagar mexem em campos diferentes: um não encadeia no outro (ADR 0143).
  escolherCapaDoPainel: { type: "capaDoPainel", acao: "editar", porCampo: true },
  apagarFotoDaCapa: { type: "capaDoPainel", acao: "editar", porCampo: true },
};

/** A conta que nunca escolheu não tem linha na cópia: vale o padrão, na versão 1 (ADR 0142). */
export function preferenciaInicialDoMenu(titular: string): RegistroLocal {
  const { menu_shortcuts, collapsed_groups, ...resto } = PREFERENCIA_INICIAL_DO_MENU;
  return {
    type: "preferencia_do_menu",
    entity_id: titular,
    version: 1,
    fields: {
      ...resto,
      menu_shortcuts: [...menu_shortcuts],
      collapsed_groups: [...collapsed_groups],
    },
  };
}

export function contaNaCopia(
  visao: Visao,
  tipo: "onboarding_conta" | "perfilDaConta" | "preferencia_do_menu",
  titular: string,
) {
  const linha = visao.registros.find(
    (registro) => registro.type === tipo && registro.entity_id === titular,
  );
  return linha ? { id: linha.entity_id, version: linha.version, ...linha.fields } : null;
}

/**
 * A imagem do topo do Painel como está neste Mac, pela mesma regra do serviço (ADR 0143). Sem a
 * conta por perto, a foto própria só vale para quem já tem foto.
 */
export function capaDoPainel(visao: Visao, titular: string) {
  const linha = visao.registros.find(
    (registro) => registro.type === "capaDoPainel" && registro.entity_id === titular,
  );
  if (!linha) return null;
  const capa = capaEscolhida(linha.fields as unknown as TopoGuardado);
  return {
    id: linha.entity_id,
    version: linha.version,
    ...capa,
    photo_available: capa.photo !== null,
  };
}

const APARENCIA = "aparencia";
const MENU = "preferencia_do_menu";
const PERFIL = "perfilDaConta";
const CAPA = "capaDoPainel";

const iniciais: Record<string, () => CamposDaArea> = {
  [APARENCIA]: () => ({
    theme: APARENCIA_INICIAL.tema,
    transparency: APARENCIA_INICIAL.transparencia,
    reduce_motion: APARENCIA_INICIAL.reduzirMovimento,
  }),
  [MENU]: () => preferenciaInicialDoMenu("").fields,
  // Não há cadastro: o nome fica vazio até a pessoa escrever.
  [PERFIL]: () => ({ name: "", preferred_name: null }),
  [CAPA]: () => ({ choice: "gravura_1" }),
};

/** O que está gravado ou, para quem nunca mudou, o padrão na versão 1. */
function ajuste(leitura: LeituraDaArea, tipo: string, id: string) {
  const registro = leitura.registro(tipo, id);
  if (!registro) return { version: 1, campos: iniciais[tipo]?.() ?? {}, alteradoEm: null };
  const { changed_at, ...campos } = registro.fields;
  return { version: registro.version, campos, alteradoEm: instante(String(changed_at)) };
}

/** Cada Ajuste é um registro só, o deste aparelho: não se cria nem se exclui. */
function entidadeDoAjuste(tipo: string, aparelho: string): EntidadeLocal {
  const semCiclo = () => {
    throw new Error("O ajuste não se cria nem se exclui.");
  };
  return {
    tipo,
    ler(leitura, id, { agora }) {
      if (id !== aparelho) return null;
      const { version, campos, alteradoEm } = ajuste(leitura, tipo, id);
      return { versao: version, campos, alteradoEm: alteradoEm ?? agora, canal: "mac" };
    },
    inserir: semCiclo,
    atualizar(escrita, id, { versao, campos, agora }) {
      escrita.gravar({
        type: tipo,
        entity_id: id,
        version: versao,
        fields: {
          ...(ajuste(escrita, tipo, id).campos as Campos),
          ...(campos as Campos),
          changed_at: agora,
        },
      });
    },
    remover: semCiclo,
  };
}

function consultaDoAjuste(
  tipos: readonly string[],
  aparelho: string,
  montar: (lidos: ReturnType<typeof ajuste>[], fuso: string) => unknown,
): ConsultaLocal<object, ReturnType<typeof ajuste>[]> {
  return {
    entrada: semEntrada,
    carregar: (leitura) => tipos.map((tipo) => ajuste(leitura, tipo, aparelho)),
    montar: (lidos, _entrada, { fuso }) => montar(lidos, fuso),
  };
}

// Foto e atalhos ficam de fora: o comando que os pede é recusado.
const nomes = z.strictObject({
  name: alteracaoDoPerfil.shape.name,
  preferred_name: alteracaoDoPerfil.shape.preferred_name,
});

/**
 * Os Ajustes sem conta: nome, tema, formato do menu e a capa pronta do Painel. As consultas e os
 * comandos têm o nome e o formato dos do serviço. `aparelho` é o identificador que a porta de
 * dados anuncia como conta.
 */
export function areaDeAjustes(aparelho: string): AreaLocal {
  const editar = (
    tipo: string,
    campos: Validador<CamposDaArea>,
    mais: Partial<ComandoLocal> = {},
  ): ComandoLocal => ({
    operacao: "editar",
    entidade: entidadeDoAjuste(tipo, aparelho),
    campos,
    ...mais,
  });
  return {
    consultas: {
      minhaConta: consultaDoAjuste([PERFIL, APARENCIA], aparelho, ([perfil, aparencia], fuso) => ({
        nome: perfil?.campos.name,
        email: null,
        emailConfirmado: false,
        trocaEmailPendente: false,
        fuso,
        aparencia: { ...aparencia?.campos, version: aparencia?.version },
      })),
      perfilDaConta: consultaDoAjuste([PERFIL], aparelho, ([perfil], fuso) => ({
        id: aparelho,
        version: perfil?.version,
        ...perfil?.campos,
        email: null,
        fuso,
        photo_id: null,
        links: tiposDeAtalho.map((type) => ({ type, url: null })),
      })),
      preferenciaDoMenu: consultaDoAjuste([MENU], aparelho, ([menu]) => ({
        id: aparelho,
        version: menu?.version,
        ...menu?.campos,
      })),
      capaDoPainel: consultaDoAjuste([CAPA], aparelho, ([capa]) => {
        const escolha = capa?.campos.choice as EscolhaDoTopo;
        const cena = Object.hasOwn(nomesDasCenas, escolha);
        const { choice, cover, photo } = capaEscolhida({
          choice: cena ? "gravura_1" : escolha,
          photo_id: null,
          focus_x: 5000,
          focus_y: 5000,
        });
        return {
          id: aparelho,
          version: capa?.version,
          choice,
          cover,
          photo,
          ...(cena && { scene: escolha }),
          photo_available: false,
        };
      }),
    },
    comandos: {
      editarPerfil: editar(PERFIL, nomes),
      mudarAparencia: editar(APARENCIA, aparenciaDoServico.partial()),
      mudarPreferenciaDoMenu: editar(MENU, preferenciaDoMenuDoServico.partial()),
      escolherCapaDoPainel: editar(CAPA, alteracaoDaEscolhaDaCapa, {
        impedimento: (_leitura, _id, { choice }) =>
          choice === "foto_propria"
            ? { code: "capa_indisponivel", message: "Esta imagem ainda não está pronta." }
            : null,
      }),
    },
  };
}
