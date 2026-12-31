import { Botao, CampoEscolha, Icone, Selecao } from "@app/ui";
import { type PointerEvent, useState } from "react";
import {
  alterarBloco,
  moverBloco,
  opcoesDosBlocos,
  type PerfilDoPainel,
  type RegistroDeBloco,
} from "../dominio.ts";

import { useRowMotion } from "./movimento.ts";

type Props = {
  profile: PerfilDoPainel;
  records: readonly RegistroDeBloco[];
  panorama: boolean;
  update: (value: PerfilDoPainel) => void;
  announce: (message: string) => void;
};

export function ProfileBlocks({ profile, records, panorama, update, announce }: Props) {
  const options = opcoesDosBlocos(profile, records);
  const available = options.filter((item) => item.disponivel);
  const motion = useRowMotion();
  const { list } = motion;
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);

  function move(from: number, to: number) {
    const block = available[from];
    if (!block || from === to || !available[to]) return;
    const direction = from > to ? "subir" : "descer";
    let next = profile;
    // A mesma regra pula blocos indisponíveis em todos os modos de entrada.
    for (let i = 0; i < Math.abs(to - from); i++)
      next = moverBloco(next, records, block.id, direction);
    motion.remember();
    update(next);
    const title = records.find((entry) => entry.id === block.id)?.titulo ?? block.id;
    announce(`${title} na posição ${to + 1}.`);
  }

  function track(event: PointerEvent<HTMLElement>, from: number) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const area = list.current?.closest(".perfis-corpo");
    if (area) {
      const rect = area.getBoundingClientRect();
      if (event.clientY > rect.bottom - 20) area.scrollBy(0, 12);
      if (event.clientY < rect.top + 20) area.scrollBy(0, -12);
    }
    setDrag({ from, to: motion.track(from, event.clientY) });
  }

  return (
    <div className="perfis-grade" data-columns={!panorama}>
      <div className="perfis-colunas" aria-hidden="true">
        <span>Blocos</span>
        <span>Mostrar</span>
        {!panorama && <span>Tamanho</span>}
        <span>Mover</span>
      </div>
      <ol ref={list} className="perfis-blocos" aria-label="Blocos">
        {options.map((block) => {
          const title = records.find((entry) => entry.id === block.id)?.titulo ?? block.id;
          if (!block.disponivel)
            return (
              <li key={block.id}>
                <strong>{title}</strong>
                <span className="perfis-ausente">Indisponível</span>
              </li>
            );
          const index = available.indexOf(block);
          return (
            <li
              key={block.id}
              data-movable=""
              data-dragging={drag?.from === index}
              data-target={
                drag?.to === index && drag.from !== index
                  ? drag.from < index
                    ? "after"
                    : "before"
                  : undefined
              }
            >
              <span
                className="perfis-alca"
                title={`Arrastar ${title}`}
                onPointerDown={(event) => {
                  if (!event.isPrimary || event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  motion.begin(index, event.clientY);
                  setDrag({ from: index, to: index });
                }}
                onPointerMove={(event) => track(event, index)}
                onPointerUp={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    const to = motion.track(index, event.clientY, true);
                    if (to < 0 || to === index) motion.remember();
                    else move(index, to);
                  }
                  setDrag(null);
                }}
                onLostPointerCapture={() => {
                  if (drag) {
                    motion.remember();
                    setDrag(null);
                  }
                }}
              >
                <Icone nome="acoes" tamanho={16} />
                <strong>{title}</strong>
              </span>
              <Selecao
                rotulo={`Mostrar ${title}`}
                somenteCaixa
                superficie="janela"
                checked={block.visivel}
                onChange={(event) =>
                  update(
                    alterarBloco(profile, records, block.id, {
                      visivel: event.currentTarget.checked,
                    }),
                  )
                }
              />
              {!panorama && (
                <CampoEscolha
                  id={`perfis-tamanho-${block.id}`}
                  rotulo={`Tamanho de ${title}`}
                  variante="linha"
                  value={block.tamanho}
                  onChange={(event) =>
                    update(
                      alterarBloco(profile, records, block.id, {
                        tamanho: event.currentTarget.value as "larga" | "estreita",
                      }),
                    )
                  }
                >
                  <option value="larga">Largo</option>
                  <option value="estreita">Estreito</option>
                </CampoEscolha>
              )}
              <span className="perfis-mover">
                {([-1, 1] as const).map((step) => (
                  <Botao
                    key={step}
                    variante="texto"
                    className="botao-icone"
                    aria-label={`${step === -1 ? "Subir" : "Descer"} ${title}`}
                    aria-disabled={!available[index + step]}
                    onClick={(event) => {
                      const button = event.currentTarget;
                      move(index, index + step);
                      requestAnimationFrame(() => {
                        button.focus({ preventScroll: true });
                        button.scrollIntoView({ block: "nearest" });
                      });
                    }}
                  >
                    <Icone nome="detalhe" tamanho={18} />
                  </Botao>
                ))}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
