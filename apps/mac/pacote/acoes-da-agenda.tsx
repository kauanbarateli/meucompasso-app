import type { AcaoRegistradaDoEvento, EventoParaAcao } from "@app/agenda/interface";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { escreverDocumento } from "@app/notas/dominio";
import { respostaDeTranscricaoDaOcorrencia } from "@app/reunioes/contrato";
import { transcricaoMaisRecente } from "@app/reunioes/dominio";
import { Botao } from "@app/ui";
import { useEffect, useRef, useState } from "react";

// Em memória: a operação sem recibo pode ser reenviada sem duplicar.
const pedidos = new Map<string, { operacao: Operacao | null; nota: string; concluida: boolean }>();

/** Notas aceita até 200 caracteres e nenhum caractere de controle ou substituto isolado. */
export function tituloDaNota(titulo: string): string {
  const limpo = [...titulo.replace(/[\p{Cc}\p{Cs}]/gu, " ")].slice(0, 200).join("").trim();
  return limpo || "Sem título";
}

function AcaoDaOcorrencia({ evento }: { evento: EventoParaAcao }) {
  const { dados, ids, relogio } = useCliente();
  const { dados: areas } = useConsulta<{ modulos: { modulo: string; desativado: boolean }[] }>(
    "escolhasDeModulos",
    { mudaComDia: false },
  );
  const areasProntas = Boolean(areas);
  const reunioesDesligadas =
    areas?.modulos.some((area) => area.modulo === "reunioes" && area.desativado) ?? false;
  const notasDesligadas =
    areas?.modulos.some((area) => area.modulo === "notas" && area.desativado) ?? false;
  const chave = JSON.stringify(evento.fontes);
  const [lida, setLida] = useState<{ chave: string; documento: string | null } | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const emCurso = useRef(false);
  useEffect(() => {
    let vigente = true;
    setLida(null);
    if (
      !areasProntas ||
      evento.semInternet ||
      reunioesDesligadas ||
      !evento.fontes.length ||
      !evento.fontesCompletas
    )
      return;
    const fontes = JSON.parse(chave) as { calendario: string; ocorrencia: string }[];
    Promise.all(
      fontes.map(async ({ calendario, ocorrencia }) =>
        respostaDeTranscricaoDaOcorrencia.parse(
          await dados.consultar(
            "transcricaoDaOcorrencia",
            {
              calendario,
              ocorrencia,
            },
            { somenteServico: true },
          ),
        ),
      ),
    )
      .then((respostas) => {
        if (vigente)
          setLida({
            chave,
            documento: transcricaoMaisRecente(respostas),
          });
      })
      .catch(() => {
        if (vigente) setLida(null);
      });
    return () => {
      vigente = false;
    };
  }, [
    dados,
    chave,
    evento.semInternet,
    reunioesDesligadas,
    evento.fontes.length,
    evento.fontesCompletas,
    areasProntas,
  ]);

  if (!areasProntas || evento.semInternet || (!reunioesDesligadas && !evento.fontesCompletas))
    return null;
  const documento = reunioesDesligadas ? null : lida?.chave === chave ? lida.documento : undefined;
  if (documento === undefined) return null;
  if (documento)
    return (
      <Botao
        onClick={() =>
          evento.abrirDestino({ tela: "/drive", parametro: "transcricao", id: documento })
        }
      >
        Ver transcrição
      </Botao>
    );
  if (notasDesligadas) return null;
  async function criarNota() {
    if (emCurso.current) return;
    emCurso.current = true;
    setEnviando(true);
    setFalha(null);
    const indice = JSON.stringify([dados.conta, evento.id, evento.inicio, chave]);
    let pedido = pedidos.get(indice);
    if (!pedido) {
      const nota = ids.novo();
      pedido = {
        nota,
        concluida: false,
        operacao: criarOperacao(
          {
            command: "criarNota",
            entity_id: nota,
            observed_version: null,
            changes: {
              title: { next: tituloDaNota(evento.titulo) },
              content: { next: escreverDocumento([]) },
              notebook_id: { next: null },
            },
          },
          { ids, relogio },
        ),
      };
      pedidos.set(indice, pedido);
    }
    try {
      if (!pedido.concluida) {
        if (!pedido.operacao) throw new Error("Operação ausente.");
        const recibo = await dados.enviar(pedido.operacao);
        if (recibo.result !== "applied") {
          pedidos.delete(indice);
          setFalha(
            recibo.code === "sem_permissao"
              ? "Este acesso não permite criar notas."
              : "Não foi possível confirmar a nota. Tente novamente.",
          );
          return;
        }
        pedido.concluida = true;
        pedido.operacao = null;
      }
      evento.abrirDestino({ tela: "/notas", parametro: "nota", id: pedido.nota });
    } catch (erro) {
      setFalha(
        erro instanceof FalhaDeDados && erro.codigo === "sem_permissao"
          ? "Este acesso não permite criar notas."
          : "Não foi possível confirmar a nota. Tente novamente.",
      );
    } finally {
      emCurso.current = false;
      setEnviando(false);
    }
  }
  return (
    <>
      {falha && <span role="alert">{falha}</span>}
      <Botao carregando={enviando} onClick={() => void criarNota()}>
        Criar nota
      </Botao>
    </>
  );
}

export const ACOES_DA_AGENDA: readonly AcaoRegistradaDoEvento[] = [
  { id: "reuniao-ou-nota", Acao: AcaoDaOcorrencia },
];
