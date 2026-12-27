/** "Aviso" na folha da tarefa: quanto antes avisar e, sem hora no prazo, a que horas. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useHistoricoDoDialogo, useJanelaAberta } from "@app/cliente/interface";
import {
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
} from "@app/ui";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { type AvisoDoItem, respostaDoItem } from "../contrato.ts";
import { type Antecedencia, HORA_DE_PARTIDA } from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import { SEM_INTERNET, semInternet } from "./sem-internet.ts";
import { quando } from "./textos.ts";

const COM_HORA: readonly { valor: Antecedencia; rotulo: string }[] = [
  { valor: "na_hora", rotulo: "Na hora" },
  { valor: "10_minutos", rotulo: "10 minutos antes" },
  { valor: "1_hora", rotulo: "1 hora antes" },
  { valor: "1_dia", rotulo: "1 dia antes" },
];
/** Sem hora no prazo, a pessoa escolhe a hora, e só o dia anda. */
const SEM_HORA: typeof COM_HORA = [
  { valor: "na_hora", rotulo: "No dia" },
  { valor: "1_dia", rotulo: "1 dia antes" },
];

function JanelaDoAviso({
  tarefa,
  acionador,
  aoFechar,
}: {
  tarefa: { id: string; title: string };
  acionador: HTMLElement;
  aoFechar: () => void;
}) {
  const base = useId();
  const { dados: porta, relogio } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  const [lido, setLido] = useState<AvisoDoItem | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [antecedencia, setAntecedencia] = useState<Antecedencia | "">("");
  const [hora, setHora] = useState(HORA_DE_PARTIDA);
  const dialogoRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    segurar: () => noAr.current,
    aoFechar,
  });

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const resposta = respostaDoItem.parse(
        await porta.consultar("avisoDoItem", { tipo: "tarefa", id: tarefa.id }),
      );
      setLido(resposta);
      // A tarefa só recebe as antecedências dela: o servidor recusa as de compromisso.
      setAntecedencia((resposta.escolha?.antecedencia ?? "") as Antecedencia | "");
      setHora(resposta.escolha?.hora ?? HORA_DE_PARTIDA);
    } catch (causa) {
      setErro(
        causa instanceof FalhaDeDados && causa.codigo === "sem_permissao"
          ? "Você não tem permissão para ver os avisos."
          : semInternet(causa)
            ? SEM_INTERNET
            : "Não foi possível carregar o aviso.",
      );
    }
  }, [porta, tarefa.id]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const semHora = lido?.item?.temHora === false;
  const opcoes = semHora ? SEM_HORA : COM_HORA;
  const impedido = !lido?.item
    ? "Esta tarefa não está mais disponível."
    : !lido.item.temPrazo
      ? "Defina um prazo para marcar o aviso."
      : !lido.item.ativo
        ? "Tarefa concluída, pausada ou cancelada não avisa."
        : null;

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (!lido) return;
    const lead = antecedencia || null;
    const hour = semHora ? hora : null;
    const antes = lido.escolha;
    if (!antes && !lead) return fechar();
    const feito = await enviar(
      antes
        ? {
            command: "mudarAviso",
            entity_id: tarefa.id,
            observed_version: antes.version,
            changes: {
              lead: { seen: antes.antecedencia, next: lead },
              hour: { seen: antes.hora, next: hour },
            },
          }
        : {
            command: "marcarAviso",
            entity_id: tarefa.id,
            observed_version: null,
            changes: { item_type: { next: "tarefa" }, lead: { next: lead }, hour: { next: hour } },
          },
    );
    if (feito) fechar();
  }

  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={`${base}-titulo`}
      className="avisos-janela"
      acionador={acionador}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <form noValidate onSubmit={(evento) => void salvar(evento)}>
        <DialogoCabecalho>
          <h2 id={`${base}-titulo`}>Aviso</h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={fechar}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        <DialogoCorpo>
          <p>{tarefa.title}</p>
          {erro ? (
            <>
              <p role="alert" className="erro">
                {erro}
              </p>
              <Botao variante="contorno" onClick={() => void carregar()}>
                Tentar de novo
              </Botao>
            </>
          ) : !lido ? (
            <Esqueleto rotulo="Carregando o aviso…" />
          ) : impedido ? (
            <p role="status">{impedido}</p>
          ) : (
            <>
              <CampoEscolha
                id={`${base}-antes`}
                rotulo="Avisar"
                value={antecedencia}
                onChange={(evento) =>
                  setAntecedencia(evento.currentTarget.value as Antecedencia | "")
                }
              >
                <option value="">Sem aviso</option>
                {opcoes.map(({ valor, rotulo }) => (
                  <option key={valor} value={valor}>
                    {rotulo}
                  </option>
                ))}
              </CampoEscolha>
              {semHora && antecedencia && (
                <Campo
                  id={`${base}-hora`}
                  rotulo="Hora do aviso"
                  type="time"
                  value={hora}
                  onChange={(evento) => setHora(evento.currentTarget.value)}
                />
              )}
              {!lido.ligado && <p>Avisos de tarefas desligados. Ligue em Ajustes.</p>}
              {lido.proximo && (
                <p>Próximo aviso: {quando(lido.proximo, lido.fuso, relogio.agora())}</p>
              )}
            </>
          )}
          {falha && (
            <p role="alert" className="erro">
              {falha}
            </p>
          )}
        </DialogoCorpo>
        <DialogoRodape>
          <Botao variante="texto" onClick={fechar}>
            Cancelar
          </Botao>
          {lido && !impedido && (
            <Botao type="submit" variante="principal" carregando={enviando}>
              Salvar
            </Botao>
          )}
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}

export function AvisoNaTarefa({ tarefa }: { tarefa: { id: string; title: string } }) {
  const janela = useJanelaAberta<HTMLElement>();
  return (
    <>
      <Botao variante="texto" onClick={(evento) => janela.abrir(evento.currentTarget)}>
        <Icone nome="sino" />
        Aviso
      </Botao>
      {janela.montar((acionador, fechar) => (
        <JanelaDoAviso tarefa={tarefa} acionador={acionador} aoFechar={fechar} />
      ))}
    </>
  );
}
