import type { DiaCivil } from "@app/base/tempo";
import { Icone } from "@app/ui";
import { memo, useEffect, useId, useState } from "react";
import type { HabitoNaRotina, IconeDoHabito } from "../dominio.ts";
import { estagio, type Gesto, paisagem } from "./cenas.ts";
import type { Marcar } from "./pecas.tsx";
import { comecaEm, nomeDoDia } from "./textos.ts";

const Cena = memo(function Cena({
  icone,
  nivel,
  gesto,
}: {
  icone: IconeDoHabito;
  nivel: Gesto["de"];
  gesto: Gesto | undefined;
}) {
  return (
    <span className="habito-paisagem" aria-hidden="true">
      <img alt="" src={paisagem(icone, false, nivel, gesto)} />
      <img alt="" src={paisagem(icone, true, nivel, gesto)} />
    </span>
  );
});

function Semana({ feitas, meta }: HabitoNaRotina) {
  return (
    <span className="habito-placar">
      <span className="habito-tracos" aria-hidden="true">
        {Array.from({ length: meta }, (_, i) => i + 1).map((n) => (
          <span key={n} className="habito-traco" data-cheio={n <= feitas} />
        ))}
      </span>
      <span>
        {feitas} de {meta}
      </span>
    </span>
  );
}

/** O CSS compilado pode devolver segundos em vez de milissegundos. Os
 * próprios tokens valem zero com movimento reduzido no sistema ou na conta. */
function tempoDoGesto(botao: HTMLButtonElement, desfazendo: boolean) {
  const token = desfazendo ? "--mc-duracao-retorno" : "--mc-duracao-dialogo";
  const valor = getComputedStyle(botao).getPropertyValue(token).trim();
  return Math.round(Number.parseFloat(valor) * (valor.endsWith("ms") ? 1 : 1000));
}

/** A mesma ação nos cartões com cena e nos compactos. Só o gesto local anima a cena. */
export function CartaoDoHabito({
  habito,
  hoje,
  ilustrado,
  marcar,
}: {
  habito: HabitoNaRotina;
  hoje: DiaCivil;
  ilustrado: boolean;
  marcar: Marcar;
}) {
  const descricao = useId();
  const [gesto, animar] = useState<Gesto>();
  const [aviso, avisar] = useState(false);
  const dia = habito.dias.find((d) => d.dia === hoje);
  const feito = dia?.situacao === "marcado";
  const estudo = dia?.origem === "estudo";
  const ambos = dia?.origem === "ambos";
  const nivel = estagio(habito.feitas, habito.meta);
  const motivo = habito.pausado ? "Pausado" : habito.comecaEm ? comecaEm(habito.comecaEm) : null;
  const pode = !motivo && (feito || dia?.situacao === "livre");
  const situacao = motivo ?? (dia?.fora ? (feito ? "Extra hoje" : "Folga hoje") : null);
  const nome = [
    habito.nome,
    nomeDoDia(hoje),
    ...(dia?.fora ? ["fora dos dias escolhidos"] : []),
    "hoje",
  ].join(", ");
  const origem = ambos ? ", marcado à mão e pelo estudo" : estudo ? ", marcado pelo estudo" : "";
  const acao = !pode
    ? motivo
    : estudo
      ? "Ver origem da marca"
      : ambos
        ? "Desfazer só a marca manual"
        : feito
          ? "Desfazer marca de hoje"
          : "Marcar hoje";

  useEffect(() => {
    if (!gesto) return;
    const fim = setTimeout(() => animar(undefined), gesto.duracao);
    return () => clearTimeout(fim);
  }, [gesto]);

  // No WebKit, o toque pode não dar foco ao botão e, portanto, não há blur.
  useEffect(() => {
    if (!aviso) return;
    const fim = setTimeout(() => avisar(false), 2400);
    return () => clearTimeout(fim);
  }, [aviso]);

  return (
    <li data-feito={feito} data-ilustrado={ilustrado}>
      <button
        type="button"
        disabled={!pode}
        className="habito-no-painel"
        data-folga={dia?.fora && !motivo}
        aria-label={nome + origem}
        aria-pressed={feito}
        aria-describedby={descricao}
        onBlur={() => avisar(false)}
        onClick={(evento) => {
          if (estudo) {
            avisar(true);
            return;
          }
          const duracao =
            ilustrado && evento.detail ? tempoDoGesto(evento.currentTarget, feito) : 0;
          animar(duracao > 0 ? { de: nivel, duracao, instante: evento.timeStamp } : undefined);
          marcar(habito.id, hoje, !feito);
        }}
      >
        {ilustrado && <Cena icone={habito.icone} nivel={nivel} gesto={gesto} />}
        <span className="habito-no-painel-texto">
          <strong className="habito-nome-painel">{habito.nome}</strong>
          <Semana {...habito} />
          {situacao && <span>{situacao}</span>}
        </span>
        {pode && (
          <span className="habito-sinal" aria-hidden="true">
            <Icone nome={estudo ? "capelo" : feito ? "marcado" : "mais"} tamanho={18} />
            {ambos && (
              <span className="habito-selo">
                <Icone nome="capelo" tamanho={14} />
              </span>
            )}
          </span>
        )}
        <span className="leitor" id={descricao}>
          {habito.feitas} de {habito.meta} na semana. {dia?.fora && !motivo ? situacao : null}{" "}
          {acao}
        </span>
      </button>
      {estudo && (
        <span className="habito-fonte" role="status">
          {aviso ? "Contado pelos Estudos" : ""}
        </span>
      )}
    </li>
  );
}
