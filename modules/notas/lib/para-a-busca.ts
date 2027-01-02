/**
 * As notas na busca do app local. O título e o caderno vêm do índice, no banco; o texto, dos
 * arquivos, e fica só na memória enquanto o app está aberto.
 */
import type { AcessoDaArea, AreaDeFora, LeituraDaArea, Momento } from "@app/sync/area";
import { textoDoDocumento } from "../dominio.ts";
import { documentoDoMarkdown, lerArquivo } from "./markdown.ts";
import { LIMITE_DO_ARQUIVO, lugarDe, type PortaDeNotas } from "./pasta.ts";
import { tituloNaLista } from "./textos.ts";

/** Os tipos do índice das notas, como `arquivos.ts` os grava. */
const NOTA = "nota_em_arquivo";
const CADERNO = "caderno_em_pasta";
/** Quantos arquivos se pedem de uma vez. */
const LOTE = 20;
/** Quanto uma pergunta gasta lendo antes de responder com o que já tem. */
const ORCAMENTO = 100;

interface NotaDoIndice {
  caminho: string;
  soma: string;
  bytes: number;
  titulo: string;
  primeira_linha: string;
  arquivada: boolean;
  alterada: string;
  excluida_em: string | null;
}

/** As notas não excluídas. O texto vem vazio: quem o lê é o `leitorDasNotasParaBusca`. */
function noIndice(leitura: LeituraDaArea) {
  const cadernos = new Map(
    leitura.registros(CADERNO).map(({ fields }) => [String(fields.pasta), String(fields.nome)]),
  );
  return leitura.registros(NOTA).flatMap((registro) => {
    const nota = registro.fields as unknown as NotaDoIndice;
    if (nota.excluida_em !== null) return [];
    const caderno = cadernos.get(lugarDe(nota.caminho).pasta) ?? "Notas rápidas";
    return [
      {
        caminho: nota.caminho,
        soma: nota.soma,
        bytes: nota.bytes,
        item: {
          id: registro.entity_id,
          titulo: tituloNaLista(nota.titulo, nota.primeira_linha),
          texto: "",
          origem: nota.arquivada ? `${caderno} · Arquivada` : caderno,
          mudadoEm: nota.alterada,
        },
      },
    ];
  });
}

/** Título e caderno de cada nota, sem abrir a pasta. */
export const notasParaBusca = (leitura: LeituraDaArea) => noIndice(leitura).map(({ item }) => item);

/** O texto sem as marcas do Markdown; o que o app não lê como documento entra como está. */
function textoDoArquivo(conteudo: string) {
  const { corpo } = lerArquivo(conteudo);
  const documento = documentoDoMarkdown(corpo);
  return documento ? textoDoDocumento(documento) : corpo;
}

/**
 * Lê o texto das notas para procurar nele, só o que mudou desde a última vez. `area` é a mesma que o
 * app usa nas telas: é ela que põe o índice em dia com a pasta.
 */
export function leitorDasNotasParaBusca(
  pasta: PortaDeNotas,
  area: AreaDeFora,
  orcamento = ORCAMENTO,
) {
  const lidos = new Map<string, { soma: string; texto: string; ilegivel: boolean }>();

  return async (acesso: AcessoDaArea, momento: Momento) => {
    const { estado } = await pasta.situacao();
    if (estado !== "disponivel") {
      return { itens: [], preparando: false, incompleta: estado === "ausente" };
    }
    let incompleta = false;
    await area.consultas.cadernos?.responder(acesso, {}, momento).catch(() => {
      incompleta = true;
    });
    const notas = await acesso.transacao(noIndice);
    const faltam = notas.filter(
      ({ item, soma, bytes }) => bytes <= LIMITE_DO_ARQUIVO && lidos.get(item.id)?.soma !== soma,
    );
    const inicio = performance.now();
    let de = 0;
    // Um lote sempre sai: sem avançar, a tela perguntaria para sempre.
    while (de < faltam.length && (de === 0 || performance.now() - inicio < orcamento)) {
      await Promise.all(
        faltam.slice(de, de + LOTE).map(async ({ item, caminho, soma }) => {
          try {
            const { texto } = await pasta.ler(caminho);
            lidos.set(item.id, { soma, texto: textoDoArquivo(texto), ilegivel: false });
          } catch {
            lidos.set(item.id, { soma, texto: "", ilegivel: true });
          }
        }),
      );
      de += LOTE;
    }
    const vivas = new Set(notas.map(({ item }) => item.id));
    for (const id of lidos.keys()) if (!vivas.has(id)) lidos.delete(id);
    return {
      itens: notas.map(({ item }) => ({ ...item, texto: lidos.get(item.id)?.texto ?? "" })),
      preparando: de < faltam.length,
      incompleta: incompleta || notas.some(({ item }) => lidos.get(item.id)?.ilegivel),
    };
  };
}
