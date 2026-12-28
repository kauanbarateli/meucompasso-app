/** O que a janela da conta mostra da repetição: criar, o alcance da mudança, pausar e encerrar. */
import { Botao, Campo, CampoEscolha } from "@app/ui";
import type { RepeticaoLida } from "../contrato.ts";
import { FREQUENCIAS, type Frequencia, ROTULOS_DAS_FREQUENCIAS } from "./repeticao.ts";
import { diaCurto } from "./textos.ts";

/** A fila cria as ocorrências logo depois do comando: a tela relê de novo passada esta folga. */
export const FOLGA_DA_FILA_MS = 1_500;

export type Alcance = "" | "uma" | "proximas";

export function CamposDeRepetir({
  base,
  frequencia,
  ate,
  erro,
  mudarFrequencia,
  mudarAte,
}: {
  base: string;
  frequencia: Frequencia | "";
  ate: string;
  erro: string | undefined;
  mudarFrequencia: (valor: Frequencia | "") => void;
  mudarAte: (valor: string) => void;
}) {
  return (
    <>
      <CampoEscolha
        id={`${base}-repete`}
        rotulo="Repetição"
        value={frequencia}
        onChange={(evento) =>
          mudarFrequencia(FREQUENCIAS.find((opcao) => opcao === evento.currentTarget.value) ?? "")
        }
      >
        <option value="">Não se repete</option>
        {FREQUENCIAS.map((opcao) => (
          <option key={opcao} value={opcao}>
            {ROTULOS_DAS_FREQUENCIAS[opcao]}
          </option>
        ))}
      </CampoEscolha>
      {frequencia && (
        <Campo
          id={`${base}-ate`}
          rotulo="Repetir até (opcional)"
          type="date"
          value={ate}
          erro={erro}
          onChange={(evento) => mudarAte(evento.currentTarget.value)}
        />
      )}
    </>
  );
}

/** Numa ocorrência, a tela sempre pergunta o alcance. */
export function CampoDeAlcance({
  base,
  alcance,
  erro,
  semProximas,
  mudar,
}: {
  base: string;
  alcance: Alcance;
  erro: string | undefined;
  /** Com os valores ocultos não se abre regra nova: falta o valor. */
  semProximas: boolean;
  mudar: (valor: Alcance) => void;
}) {
  return (
    <CampoEscolha
      id={`${base}-alcance`}
      rotulo="Aplicar a mudança a"
      value={alcance}
      erro={erro}
      onChange={(evento) => {
        const escolhido = evento.currentTarget.value;
        mudar(escolhido === "uma" || escolhido === "proximas" ? escolhido : "");
      }}
    >
      <option value="">Escolha</option>
      <option value="uma">Só esta</option>
      <option value="proximas" disabled={semProximas}>
        Esta e as próximas
      </option>
    </CampoEscolha>
  );
}

export function ResumoDaRepeticao({
  repeticao,
  hoje,
  enviando,
  pausar,
  encerrar,
}: {
  repeticao: RepeticaoLida;
  hoje: string;
  enviando: boolean;
  pausar: (pausada: boolean) => void;
  encerrar: () => void;
}) {
  const { ate, pausada, frequencia, sucessora } = repeticao;
  const encerrada = ate !== null && ate <= hoje;
  if (sucessora) {
    return (
      <p>A repetição mudou depois desta. Para pausar ou encerrar, abra uma ocorrência mais nova.</p>
    );
  }
  return (
    <div className="financas-repeticao">
      <p>
        {pausada
          ? "Repetição pausada."
          : encerrada
            ? "Repetição encerrada."
            : `Repete ${ROTULOS_DAS_FREQUENCIAS[frequencia].toLowerCase()}${
                ate ? `, até ${diaCurto(ate, hoje).toLowerCase()}` : ""
              }.`}
      </p>
      {!encerrada && (
        <div className="financas-acoes">
          <Botao variante="texto" disabled={enviando} onClick={() => pausar(!pausada)}>
            {pausada ? "Retomar repetição" : "Pausar repetição"}
          </Botao>
          <Botao variante="texto" disabled={enviando} onClick={encerrar}>
            Encerrar repetição
          </Botao>
        </div>
      )}
    </div>
  );
}
