/**
 * Um módulo de mentira cujos registros se ligam a projetos: Projetos não conhece nenhum módulo, e
 * os testes dele também não. O tipo se chama "nota" para responder ao mesmo pedido do serviço.
 */
import type { AreaLocal, EntidadeLocal, LeituraDaArea } from "@app/sync/area";
import type { TipoNoApp } from "../local.ts";

const TIPO = "anotacao";

const gravadas = (leitura: LeituraDaArea) =>
  leitura.registros(TIPO).map(({ entity_id: id, fields }) => ({
    id,
    titulo: String(fields.titulo),
    excluida: fields.excluida === true,
  }));

const anotacao: EntidadeLocal = {
  tipo: TIPO,
  ler(leitura, id) {
    const registro = leitura.registro(TIPO, id);
    if (!registro || registro.fields.excluida === true) return null;
    return {
      versao: registro.version,
      campos: {},
      alteradoEm: String(registro.fields.em) as never,
      canal: "mac",
    };
  },
  inserir(escrita, id, { versao, campos, agora }) {
    const fields = { titulo: String(campos.titulo), excluida: false, em: agora };
    escrita.gravar({ type: TIPO, entity_id: id, version: versao, fields });
  },
  atualizar() {},
  remover(escrita, id, { versao }) {
    const registro = escrita.registro(TIPO, id);
    if (!registro) return;
    escrita.gravar({
      ...registro,
      version: versao,
      fields: { ...registro.fields, excluida: true },
    });
  },
};

export const areaDeAnotacoes: AreaLocal = {
  consultas: {},
  comandos: {
    criarAnotacao: {
      operacao: "criar",
      entidade: anotacao,
      campos: { safeParse: (valor) => ({ success: true, data: valor as Record<string, unknown> }) },
    },
    excluirAnotacao: { operacao: "excluir", entidade: anotacao },
  },
};

const mostrada = ({ id, titulo }: { id: string; titulo: string }) => ({
  titulo,
  situacao: null,
  destino: `/notas?nota=${id}`,
});

export const anotacaoVinculavel: TipoNoApp = {
  modulo: "anotacoes",
  tipo: "nota",
  titulo: "Notas",
  icone: "nota",
  ler: (leitura, alvos) =>
    new Map(
      gravadas(leitura)
        .filter((um) => !um.excluida && alvos.includes(um.id))
        .map((um) => [um.id, mostrada(um)]),
    ),
  listar: (leitura, limite) =>
    gravadas(leitura)
      .filter((um) => !um.excluida)
      .slice(0, limite)
      .map(({ id, titulo }) => ({ id, titulo, situacao: null })),
};
