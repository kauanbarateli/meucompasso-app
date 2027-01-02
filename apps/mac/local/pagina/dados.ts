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
import { criarOperacao, FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { type CanalDaPonte, capasDoMac, fotosDosLivros, notasDoMac } from "@app/cliente/mac";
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
import { firstRun } from "./modelos.ts";

export const relogio = { agora: () => instante(new Date().toISOString()) };
export const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes),
});

/** Não há conta: este identificador fixo prende os Ajustes e o personagem ao banco deste Mac. */
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";

/** A pasta é externa ao banco. Confira o acesso, grave o curso e só então crie o caderno. */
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
      const receipt = await porta.enviar(operacao);
      if (receipt.result !== "applied" || items.some(({ id }) => id === notebook_id))
        return receipt;
      // Um reenvio tardio não recria a pasta se o curso já saiu de Estudos.
      try {
        await porta.consultar("curso", { id: operacao.entity_id });
      } catch (error) {
        if (error instanceof FalhaDeDados && error.codigo === "nao_encontrado") return receipt;
        throw error;
      }
      try {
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
        if (caderno.result === "applied") return receipt;
      } catch {
        // O pedido conserva os dois identificadores para completar a pasta ao repetir.
      }
      throw new FalhaDeDados(
        "caderno_pendente",
        "O curso foi salvo. Confira a pasta de Notas e tente de novo para criar o caderno.",
      );
    },
  };
}

// A foto não entra no registro da obra. A consulta traz todas as referências de uma vez.
function withBookPhotos(port: PortaDeDados, channel?: CanalDaPonte): PortaDeDados {
  return {
    ...port,
    async consultar(name, params, options) {
      const answer = await port.consultar(name, params, options);
      if (!["resumoDaBiblioteca", "leituraAtual", "sessaoDeLeitura"].includes(name)) return answer;
      type Book = { id: string; work_id?: string };
      const data = answer as { livros?: Book[]; livro?: Book; sessao?: Book };
      if (!data.livros?.length && !data.livro && !data.sessao) return answer;
      const photos = await fotosDosLivros(channel);
      function withPhoto(book: Book) {
        const photo = photos[book.work_id ?? book.id];
        return photo ? { ...book, photo_id: photo } : book;
      }
      if (data.livros) return { ...data, livros: data.livros.map(withPhoto) };
      if (data.livro) return { ...data, livro: withPhoto(data.livro) };
      if (data.sessao) return { ...data, sessao: withPhoto(data.sessao) };
      return answer;
    },
  };
}

/** `avisar` recebe o motivo de o banco não abrir, antes de o executor o trocar por uma falha geral. */
export function abrirDadosDoMac(
  avisar?: (motivo: LocalIssue) => void,
  canal?: CanalDaPonte,
): PortaDeDados {
  const native = (globalThis as { __capaRealNoMac?: boolean }).__capaRealNoMac === true;
  const catalog: CatalogoDeCapas | undefined = native ? capasDoMac(canal) : undefined;
  const pasta = notasDoMac(canal);
  const notas = montarAreaDeNotas(pasta);
  const fusoDoMac = () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const setup = firstRun(localStore(canal, avisar), ESTE_MAC, ids);
  const porta = abrirDadosLocais({
    conta: ESTE_MAC,
    armazem: setup.store,
    areas: [
      setup.area,
      montarAreaDeTarefas({ excluidasVencem: false, origens: [origemDeEstudosNoApp] }),
      montarAreaDeAgenda(),
      areaDeAjustes(ESTE_MAC),
      areaDeHabitos(ESTE_MAC),
      montarAreaDeEstudos({ habitos: contribuicoesNoAparelho }),
      montarAreaDeBiblioteca({ notas: notaVinculavelNoApp, capas: catalog }),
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
    deFora: [notas, montarAreaDeBusca(fontesDaBusca(pasta, notas)), capasDaBiblioteca(catalog)],
    relogio,
    fuso: fusoDoMac,
  });
  const comDinheiro = comFinancas(porta, { ids, relogio, fuso: fusoDoMac, titular: ESTE_MAC });
  const local = comCapturaEmNota(comCadernoDoCurso(comDinheiro), { ids, relogio });
  const withPhotos = native ? withBookPhotos(local, canal) : local;
  return comAvisos(withPhotos, { ids, relogio, titular: ESTE_MAC });
}
