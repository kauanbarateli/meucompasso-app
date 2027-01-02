/** Os dados deste Mac: as áreas ligadas, o executor comum e o banco do app, sem conta nem rede. */
import { compromissoVinculavelNoApp, montarAreaDeAgenda } from "@app/agenda/local";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { fuso, instante } from "@app/base/tempo";
import {
  type CatalogoDeCapas,
  capasDaBiblioteca,
  filmeVinculavelNoApp,
  livroVinculavelNoApp,
  montarAreaDeBiblioteca,
  serieVinculavelNoApp,
} from "@app/biblioteca/local";
import { montarAreaDeBusca } from "@app/busca/local";
import { montarAreaDeCaptura } from "@app/captura/local";
import { criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { type CanalDaPonte, notasDoMac } from "@app/cliente/mac";
import { areaDeAjustes } from "@app/conta/local";
import { aceiteDoCurso, estadoDoCurso } from "@app/estudos/contrato";
import {
  aulasPorProjetoNoApp,
  cursoVinculavelNoApp,
  montarAreaDeEstudos,
  origemDeEstudosNoApp,
} from "@app/estudos/local";
import { montarAreaDeFinancas } from "@app/financas/local";
import { areaDeHabitos, contribuicoesNoAparelho } from "@app/habitos/local";
import { montarAreaDeNotas, notaVinculavelNoApp } from "@app/notas/local";
import { montarAreaDoPainel } from "@app/painel/local";
import { montarAreaDeProjetos } from "@app/projetos/local";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { type LocalIssue, localStore } from "./armazem.ts";
import { comAvisos, montarAreaDeAvisosNoApp } from "./avisos-no-app.ts";
import { comCapturaEmNota, DESTINOS_NO_APP } from "./destinos-da-captura.ts";
import { comFinancas } from "./financas-no-app.ts";
import { fontesDaBusca } from "./fontes-da-busca.ts";

export const relogio = { agora: () => instante(new Date().toISOString()) };
export const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes),
});

/** Não há conta: este identificador fixo prende os Ajustes e o personagem ao banco deste Mac. */
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";

/**
 * Um curso com caderno novo: no serviço os dois entram juntos. Aqui o caderno é uma pasta de Notas e
 * não participa da transação do banco, por isso vem antes: recusado o caderno, o curso não entra.
 */
function comCadernoDoCurso(porta: PortaDeDados): PortaDeDados {
  return {
    ...porta,
    async enviar(operacao) {
      const { state, notebook_name } = operacao.changes;
      const pedido = aceiteDoCurso.safeParse({
        state: state?.next,
        notebook_name: notebook_name?.next,
      });
      if (operacao.command !== "aceitarCurso" || !pedido.success) return porta.enviar(operacao);
      const { notebook_id } = estadoDoCurso.parse(JSON.parse(pedido.data.state));
      const nome = pedido.data.notebook_name;
      if (notebook_id === null || nome === null) return porta.enviar(operacao);
      const { items } = (await porta.consultar("cadernos")) as { items: { id: string }[] };
      // O mesmo pedido outra vez, ou o caderno que uma tentativa anterior já deixou.
      if (!items.some(({ id }) => id === notebook_id)) {
        const caderno = await porta.enviar(
          criarOperacao(
            {
              command: "criarCaderno",
              entity_id: notebook_id,
              observed_version: null,
              changes: { name: { next: nome } },
            },
            { ids, relogio },
          ),
        );
        if (caderno.result !== "applied") {
          const { operation_id, entity_id } = operacao;
          return { ...caderno, operation_id, entity_id };
        }
      }
      return porta.enviar(operacao);
    },
  };
}

/**
 * Quem procura capa de livro fora do Mac. Ainda não há quem procure: a busca responde indisponível, e
 * nada mais depende dela.
 */
const CAPAS: CatalogoDeCapas | undefined = undefined;

/** `avisar` recebe o motivo de o banco não abrir, antes de o executor o trocar por uma falha geral. */
export function abrirDadosDoMac(
  avisar?: (motivo: LocalIssue) => void,
  canal?: CanalDaPonte,
): PortaDeDados {
  const pasta = notasDoMac(canal);
  const notas = montarAreaDeNotas(pasta);
  const fusoDoMac = () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const porta = abrirDadosLocais({
    conta: ESTE_MAC,
    armazem: localStore(canal, avisar),
    areas: [
      montarAreaDeTarefas({ excluidasVencem: false, origens: [origemDeEstudosNoApp] }),
      montarAreaDeAgenda(),
      areaDeAjustes(ESTE_MAC),
      areaDeHabitos(ESTE_MAC),
      montarAreaDeEstudos({ habitos: contribuicoesNoAparelho }),
      montarAreaDeBiblioteca({ notas: notaVinculavelNoApp, capas: CAPAS }),
      // Na ordem em que os tipos aparecem na página do projeto. O Cofre fica fora.
      montarAreaDeProjetos(
        [
          cursoVinculavelNoApp,
          compromissoVinculavelNoApp,
          livroVinculavelNoApp,
          serieVinculavelNoApp,
          filmeVinculavelNoApp,
          notaVinculavelNoApp,
        ],
        aulasPorProjetoNoApp,
      ),
      montarAreaDeFinancas({ ids, titular: ESTE_MAC }),
      montarAreaDeAvisosNoApp(),
      montarAreaDeCaptura(DESTINOS_NO_APP),
      montarAreaDoPainel(),
    ],
    deFora: [notas, montarAreaDeBusca(fontesDaBusca(pasta, notas)), capasDaBiblioteca(CAPAS)],
    relogio,
    fuso: fusoDoMac,
  });
  const comDinheiro = comFinancas(porta, { ids, relogio, fuso: fusoDoMac, titular: ESTE_MAC });
  const comCaptura = comCapturaEmNota(comCadernoDoCurso(comDinheiro), { ids, relogio });
  // Por fora de todos: qualquer pedido, de qualquer área, pode mudar um aviso.
  return comAvisos(comCaptura, { ids, relogio, titular: ESTE_MAC });
}
