import type { AcaoRegistradaDoEvento, EventoParaAcao } from "@app/agenda/interface";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { escreverDocumento } from "@app/notas/dominio";
import { respostaDeTranscricaoDaOcorrencia } from "@app/reunioes/contrato";
import { Botao } from "@app/ui";
import { useEffect, useRef, useState } from "react";

// Só enquanto a conta está montada: a operação sem recibo pode ser reenviada sem duplicar.
const pedidos = new Map<string, { operacao: Operacao | null; nota: string; concluida: boolean }>();

function AcaoDaOcorrencia({ evento }: { evento: EventoParaAcao }) {
  const { dados, ids, relogio, navegacao } = useCliente();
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
            documento: respostas.find((item) => item.document_id)?.document_id ?? null,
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
  function abrir(tela: string, parametro: string, id: string) {
    evento.aoFechar();
    setTimeout(() => {
      navegacao.irPara(tela);
      const url = new URL(location.href);
      url.searchParams.set(parametro, id);
      history.replaceState(history.state, "", url);
      dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
    });
  }
  if (documento)
    return <Botao onClick={() => abrir("/drive", "transcricao", documento)}>Ver transcrição</Botao>;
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
              title: { next: evento.titulo },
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
      abrir("/notas", "nota", pedido.nota);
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
