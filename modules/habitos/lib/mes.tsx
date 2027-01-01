/** O mês em tabela: cada dia diz a data e quantos registros, e se percorre pelas setas. */
import type { DiaCivil } from "@app/base/tempo";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { diaDaSemana, type Rotina } from "../dominio.ts";
import { DIAS, diaEMes, numeroDoDia, registros } from "./textos.ts";

/** Quanto do anil entra sobre o fundo suave em cada passo. O último é "4 ou mais". */
const MISTURA = [0, 0.15, 0.3, 0.9, 1] as const;
const passoDe = (quantos: number) => Math.min(quantos, MISTURA.length - 1);

function Fundo({ passo, raio }: { passo: number; raio: 4 | 9 }) {
  return (
    <svg className="habito-fundo" aria-hidden="true" preserveAspectRatio="none">
      <rect width="100%" height="100%" rx={raio} fill="var(--mc-acao-suave)" />
      <rect
        width="100%"
        height="100%"
        rx={raio}
        fill="var(--mc-acao-horizonte)"
        fillOpacity={MISTURA[passo]}
      />
    </svg>
  );
}

const SALTOS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

export function Mes({
  mes,
  hoje,
  titulo,
  verDia,
}: {
  verDia: (dia: DiaCivil, alvo: HTMLElement) => void;
  mes: Rotina["mes"];
  hoje: DiaCivil;
  titulo: string;
}) {
  const doHoje = mes.dias.findIndex(({ dia }) => dia === hoje);
  // A posição escolhida vale dentro do mês dela: quando o mês vira com a tela aberta, volta a hoje.
  const doMes = mes.dias[0]?.dia ?? hoje;
  const [escolhida, setEscolhida] = useState<{ mes: DiaCivil; indice: number } | null>(null);
  const atual = escolhida?.mes === doMes ? escolhida.indice : Math.max(doHoje, 0);
  const escolher = (indice: number) => setEscolhida({ mes: doMes, indice });
  const celulas = useRef(new Map<number, HTMLTableCellElement>());
  const pedido = useRef(false);
  // Só o dia atual tem parada de Tab: o foco vai até ele depois que a ganha.
  useEffect(() => {
    if (!pedido.current) return;
    pedido.current = false;
    celulas.current.get(atual)?.focus();
  }, [atual]);

  const vazias = mes.dias[0] ? diaDaSemana(mes.dias[0].dia) : 0;
  const quadros = [...Array.from({ length: vazias }, () => null), ...mes.dias.keys()];
  while (quadros.length % 7) quadros.push(null);
  const semanas = Array.from({ length: quadros.length / 7 }, (_, linha) =>
    quadros.slice(linha * 7, linha * 7 + 7),
  );

  function andar(evento: KeyboardEvent) {
    const salto = SALTOS[evento.key];
    const destino =
      salto !== undefined
        ? atual + salto
        : evento.key === "Home"
          ? 0
          : evento.key === "End"
            ? mes.dias.length - 1
            : null;
    if (destino === null) return;
    evento.preventDefault();
    if (destino < 0 || destino >= mes.dias.length) return;
    pedido.current = true;
    escolher(destino);
  }

  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: o dia se percorre pelas setas, que é o papel de grade. */}
      <table role="grid" className="habito-mes" aria-label={`Registros por dia em ${titulo}`}>
        <thead>
          <tr>
            {DIAS.map((dia) => (
              <th key={dia} scope="col" className="habito-mes-dia">
                {dia}
              </th>
            ))}
          </tr>
        </thead>
        <tbody onKeyDown={andar}>
          {semanas.map((semana, linha) => (
            <tr key={mes.dias[semana.find((quadro) => quadro !== null) ?? 0]?.dia ?? linha}>
              {semana.map((indice, coluna) => {
                const quadro = indice === null ? undefined : mes.dias[indice];
                if (!quadro || indice === null) return <td key={DIAS[coluna]} />;
                const { dia, registros: quantos, futuro } = quadro;
                const passo = passoDe(quantos);
                return (
                  <td
                    key={dia}
                    ref={(celula) => {
                      if (celula) celulas.current.set(indice, celula);
                      else celulas.current.delete(indice);
                    }}
                    tabIndex={indice === atual ? 0 : undefined}
                    aria-haspopup={futuro ? undefined : "dialog"}
                    onClick={
                      futuro
                        ? undefined
                        : (e) => {
                            escolher(indice);
                            verDia(dia, e.currentTarget);
                          }
                    }
                    onKeyDown={(evento) => {
                      if (evento.key === "Enter" || evento.key === " ") {
                        evento.preventDefault();
                        if (!futuro) verDia(dia, evento.currentTarget);
                      }
                    }}
                    onFocus={() => escolher(indice)}
                    className={`habito-dia-do-mes habito-passo--${futuro ? "futuro" : passo}`}
                    aria-label={`${diaEMes(dia)}: ${futuro ? "ainda não chegou" : registros(quantos)}${dia === hoje ? ", hoje" : ""}`}
                    aria-current={dia === hoje ? "date" : undefined}
                  >
                    {!futuro && <Fundo passo={passo} raio={9} />}
                    <span aria-hidden="true" className="habito-numero">
                      {numeroDoDia(dia)}
                    </span>
                    {quantos > 0 && (
                      <span aria-hidden="true" className="habito-quantos">
                        {quantos}
                      </span>
                    )}
                    <span className="leitor">
                      {diaEMes(dia)}: {futuro ? "ainda não chegou" : registros(quantos)}
                      {dia === hoje ? ", hoje" : ""}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function LegendaDoMes() {
  return (
    <div className="habito-legenda">
      <span className="leitor">Registros por dia</span>
      {MISTURA.map((mistura, passo) =>
        passo === 0 ? null : (
          <span key={mistura} className={`habito-amostra habito-passo--${passo}`}>
            <Fundo passo={passo} raio={4} />
            <span className="habito-numero">{passo === 4 ? "4+" : passo}</span>
          </span>
        ),
      )}
    </div>
  );
}
