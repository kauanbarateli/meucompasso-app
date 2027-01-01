import {
  avisoSemServico,
  Botao,
  COMO_LIGAR,
  servicoDesteMac,
  TelaEstado,
  tituloSemServico,
} from "@app/ui";
import { recuperarCopia, type SituacaoDaCopia } from "./dados-do-painel.ts";

export const MOTIVO_EDICAO_SEM_INTERNET = "motivo-edicao-sem-internet";

function textoDasPendencias(pendencias: number | null): string {
  if (pendencias === null)
    return "Não foi possível verificar quantas alterações ficaram sem envio.";
  if (pendencias === 1) return "1 alteração ficou neste Mac e não foi enviada.";
  return `${pendencias} alterações ficaram neste Mac e não foram enviadas.`;
}

function textoDaFilaTrancada(pendencias: number | null): string {
  if (pendencias === 0) return "";
  if (pendencias === null)
    return " Pode haver alterações guardadas neste Mac que ainda não foram enviadas.";
  if (pendencias === 1)
    return " 1 alteração está guardada neste Mac e ainda não foi enviada. Ela sai depois que a chave abrir.";
  return ` ${pendencias} alterações estão guardadas neste Mac e ainda não foram enviadas. Elas saem depois que a chave abrir.`;
}

export function MotivoDaRestricao({ comFila = false }: { comFila?: boolean }) {
  return (
    <p id={MOTIVO_EDICAO_SEM_INTERNET}>
      {comFila
        ? avisoSemServico("Para criar pela Lista ou editar, conecte-se à internet.")
        : avisoSemServico("É preciso internet para salvar.")}
    </p>
  );
}

export function AvisoDaCopia({
  estado,
  comFila = false,
}: {
  estado: SituacaoDaCopia;
  comFila?: boolean;
}) {
  switch (estado.situacao) {
    case "dados_de": {
      const hora = new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: estado.fuso,
      }).format(new Date(estado.hora));
      return (
        <TelaEstado
          titulo={tituloSemServico("Sem internet")}
          descricao={`Dados de ${hora}. ${
            comFila
              ? "Você pode criar, concluir e reabrir tarefas no Painel."
              : servicoDesteMac()
                ? "Você pode consultar as tarefas. Para criar ou editar, ligue o serviço."
                : "Você pode consultar as tarefas. Para criar ou editar, conecte-se à internet."
          }${servicoDesteMac() ? ` ${COMO_LIGAR}` : ""}`}
          icone="offline"
        >
          <p>
            <strong>
              {servicoDesteMac() ? "Disponível com o serviço parado" : "Disponível sem internet"}
            </strong>
          </p>
        </TelaEstado>
      );
    }
    case "sem_espaco":
      return (
        <TelaEstado
          titulo="Sem espaço no Mac"
          descricao="Libere espaço neste Mac para preparar a cópia das tarefas."
          icone="aviso"
        />
      );
    case "chave_bloqueada":
      return (
        <TelaEstado
          titulo="O macOS bloqueou a chave da cópia"
          descricao={`${estado.recusada ? "O macOS não liberou a chave. " : ""}Autorize o acesso no Chaveiro para abrir a cópia deste Mac.${textoDaFilaTrancada(estado.pendencias)}`}
          icone="aviso"
        >
          <Botao onClick={() => void recuperarCopia().catch(() => {})}>Abrir a chave</Botao>
        </TelaEstado>
      );
    case "precisa_decisao":
      return (
        <TelaEstado
          titulo="A chave da cópia não está disponível"
          descricao={`${estado.recusada ? "O macOS não liberou a chave. " : ""}${textoDasPendencias(estado.pendencias)} Sem a chave, não é possível ler essas alterações. Preparar outra cópia não as envia.`}
          icone="aviso"
        >
          <Botao onClick={() => void recuperarCopia().catch(() => {})}>Preparar outra cópia</Botao>
        </TelaEstado>
      );
    case "carregando":
      if (estado.aviso === "nova_copia") {
        return (
          <TelaEstado
            titulo="Preparando outra cópia"
            descricao={avisoSemServico(
              "A nova cópia das tarefas será preparada quando a conexão voltar.",
              undefined,
              "A nova cópia das tarefas será preparada depois.",
            )}
            icone="offline"
          />
        );
      }
      return (
        <TelaEstado
          titulo={
            estado.aviso === "copia_perdida"
              ? "A cópia deste Mac foi perdida"
              : "Preparando a cópia deste Mac"
          }
          descricao={avisoSemServico(
            "As tarefas ficam disponíveis para leitura depois que a cópia carregar pela internet.",
            undefined,
            "As tarefas ficam disponíveis para leitura depois que a cópia carregar.",
          )}
          icone="offline"
        />
      );
    case "ao_vivo":
      return null;
  }
}
