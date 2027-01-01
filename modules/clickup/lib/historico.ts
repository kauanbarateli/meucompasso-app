/** Histórico mínimo: só mostra pessoas e link depois de confirmar o acesso ao item. */
import { identificador } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import {
  lerTarefaClickUp as lerAlteracao,
  lerPessoasClickUp,
} from "@app/conectores/clickup/escrita";
import { lerTarefaClickUp, type TransporteClickUp } from "@app/conectores/clickup/tarefas";
import { delegacoesDoProjeto } from "@app/projetos/servidor";
import { consultaDeFora } from "@app/servidor/modulo";
import { z } from "zod";
import { ALTERAR_TAREFAS } from "./alteracao.ts";
import { CONSULTAR_TAREFAS } from "./persistencia.ts";
import type { PortasDaCarga } from "./trabalho.ts";

function endereco(valor: string | null) {
  if (!valor || !URL.canParse(valor)) return null;
  const url = new URL(valor);
  return url.protocol === "https:" &&
    (url.hostname === "clickup.com" || url.hostname.endsWith(".clickup.com")) &&
    !url.username &&
    !url.password
    ? url.href
    : null;
}

export function consultaDoHistorico(fontes?: {
  portas: PortasDaCarga;
  transportar: TransporteClickUp;
}) {
  return consultaDeFora({
    soNoAplicativo: true,
    entrada: z.object({ id: z.uuid(), antes: z.uuid().optional() }),
    async deFora(ler, { id, antes }, contar) {
      const dados = await ler(async (contexto) => {
        const pagina = await delegacoesDoProjeto(
          contexto,
          identificador(id),
          antes ? identificador(antes) : undefined,
        );
        if (!pagina) return null;
        const { registros, continuar } = pagina;
        const tarefas = registros.map(({ task_id }) => task_id);
        const links = tarefas.length
          ? await contexto.banco
              .selectFrom("clickup_task_links")
              .select(["id", "external_id", "workspace_id"])
              .where("owner_id", "=", contexto.titular)
              .where("id", "in", tarefas)
              .execute()
          : [];
        return { registros, links, continuar, fuso: contexto.fuso };
      });
      if (!dados) return null;
      const { registros, links, fuso, continuar } = dados;
      let chamadas = 0;
      let limitado = false;
      async function conferir(registro: (typeof registros)[number]) {
        const base = {
          id: registro.id,
          dia: diaCivilDe(
            instante(new Date(registro.confirmed_at as Date | string).toISOString()),
            fuso,
          ),
          pessoas: null as string[] | null,
          url: null as string | null,
          naoConferido: limitado,
          retorno: null as null | {
            tarefa: string;
            delegacao: string;
            identidade: string;
            anteriores: string[];
            titulo: string;
            atualizadaEm: string | null;
            pessoas: { id: string; nome: string }[];
            fuso: string;
          },
        };
        const link = links.find((item) => item.id === registro.task_id);
        if (fontes && link && !limitado) {
          try {
            await fontes.portas.comAcessoDoConector(
              ler,
              { conexao: identificador(registro.connection_id), permissao: CONSULTAR_TAREFAS },
              async (acesso) => {
                chamadas += 1;
                const lida = await lerTarefaClickUp({
                  acesso,
                  transportar: fontes.transportar,
                  sinal: AbortSignal.timeout(2000),
                  tarefa: link.external_id,
                });
                if (lida.situacao === "limite") {
                  limitado = true;
                  base.naoConferido = true;
                }
                if (lida.situacao === "ok" && lida.dados) {
                  base.url = endereco(lida.dados.url);
                  base.pessoas = z.array(z.string()).parse(registro.recipients);
                  const permite = await ler((contexto) =>
                    fontes.portas.geracaoDoConteudo(contexto, {
                      conexao: identificador(registro.connection_id),
                      permissao: ALTERAR_TAREFAS,
                    }),
                  );
                  if (permite !== null) {
                    chamadas += 1;
                    const tarefa = await lerAlteracao({
                      acesso,
                      transportar: fontes.transportar,
                      sinal: AbortSignal.timeout(2000),
                      tarefa: link.external_id,
                    });
                    if (tarefa.situacao === "limite") {
                      limitado = true;
                      base.naoConferido = true;
                      return;
                    }
                    if (tarefa.situacao !== "ok") return;
                    const participantes = await lerPessoasClickUp({
                      acesso,
                      transportar: async (pedido) => {
                        chamadas += 1;
                        return fontes.transportar(pedido);
                      },
                      sinal: AbortSignal.timeout(2000),
                      workspace: link.workspace_id,
                    });
                    if (participantes.situacao === "limite") {
                      limitado = true;
                      base.naoConferido = true;
                      return;
                    }
                    if (
                      participantes.situacao !== "ok" ||
                      tarefa.dados.responsaveis.includes(participantes.dados.identidade)
                    )
                      return;
                    const ids = [
                      ...new Set([...tarefa.dados.responsaveis, participantes.dados.identidade]),
                    ];
                    base.retorno = {
                      tarefa: registro.task_id,
                      delegacao: registro.id,
                      identidade: participantes.dados.identidade,
                      anteriores: [...tarefa.dados.responsaveis],
                      titulo: tarefa.dados.titulo,
                      atualizadaEm: tarefa.dados.atualizadaEm,
                      pessoas: ids.map((id) => ({
                        id,
                        nome:
                          participantes.dados.pessoas.find((pessoa) => pessoa.id === id)?.nome ??
                          `Pessoa ${id}`,
                      })),
                      fuso,
                    };
                  }
                }
              },
            );
          } catch {
            // A resposta de erro da origem pode conter dados particulares.
          }
        }
        return base;
      }
      const itens = [];
      // Uma resposta 429 interrompe as consultas restantes desta página.
      for (const registro of registros) itens.push(await conferir(registro));
      contar(chamadas);
      return { itens, continuar };
    },
  });
}
