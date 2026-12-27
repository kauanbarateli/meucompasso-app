/** Histórico mínimo: só mostra pessoas e link depois de confirmar o acesso ao item. */
import { identificador } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import { lerTarefaClickUp, type TransporteClickUp } from "@app/conectores/clickup/tarefas";
import { delegacoesDoProjeto } from "@app/projetos/servidor";
import { consultaDeFora } from "@app/servidor/modulo";
import { z } from "zod";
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
              .select(["id", "external_id"])
              .where("owner_id", "=", contexto.titular)
              .where("id", "in", tarefas)
              .execute()
          : [];
        return { registros, links, continuar, fuso: contexto.fuso };
      });
      if (!dados) return null;
      const { registros, links, fuso, continuar } = dados;
      let chamadas = 0;
      async function conferir(registro: (typeof registros)[number]) {
        const base = {
          id: registro.id,
          dia: diaCivilDe(
            instante(new Date(registro.confirmed_at as Date | string).toISOString()),
            fuso,
          ),
          pessoas: null as string[] | null,
          url: null as string | null,
        };
        const link = links.find((item) => item.id === registro.task_id);
        if (fontes && link) {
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
                if (lida.situacao === "ok" && lida.dados) {
                  base.url = endereco(lida.dados.url);
                  base.pessoas = z.array(z.string()).parse(registro.recipients);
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
      // Limitar a concorrência também impede uma página cheia de acordar o provedor de uma vez.
      for (let inicio = 0; inicio < registros.length; inicio += 5) {
        itens.push(...(await Promise.all(registros.slice(inicio, inicio + 5).map(conferir))));
      }
      contar(chamadas);
      return { itens, continuar };
    },
  });
}
