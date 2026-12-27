import { useId, useState } from "react";
import { Botao } from "./interface.tsx";

export type CoordenadasDoRecorte = { x: number; y: number; width: number; height: number };

/** Frações da imagem orientada, com origem no canto superior esquerdo. */
export function calcularRecorte(
  largura: number,
  altura: number,
  proporcao: number,
  zoom: number,
  horizontal: number,
  vertical: number,
): CoordenadasDoRecorte {
  const larguraDoRecorte = Math.min(largura, altura * proporcao) / zoom;
  const alturaDoRecorte = larguraDoRecorte / proporcao;
  const width = larguraDoRecorte / largura;
  const height = alturaDoRecorte / altura;
  return { x: (1 - width) * horizontal, y: (1 - height) * vertical, width, height };
}

/** Recebe somente a miniatura nativa; não abre arquivo nem entrega pixels à aplicação. */
export function RecorteDeImagem({
  miniatura,
  largura,
  altura,
  proporcao,
  aplicar,
  cancelar,
}: {
  miniatura: string;
  largura: number;
  altura: number;
  proporcao: number;
  aplicar(recorte: CoordenadasDoRecorte): void;
  cancelar(): void;
}) {
  const id = useId();
  const [zoom, definirZoom] = useState(1);
  const [horizontal, definirHorizontal] = useState(0.5);
  const [vertical, definirVertical] = useState(0.5);
  const recorte = calcularRecorte(largura, altura, proporcao, zoom, horizontal, vertical);
  return (
    <div>
      <div
        aria-label="Prévia do recorte"
        role="img"
        style={{
          position: "relative",
          overflow: "hidden",
          aspectRatio: String(proporcao),
          maxWidth: 512,
        }}
      >
        <img
          src={miniatura}
          alt=""
          draggable={false}
          style={{
            position: "absolute",
            maxWidth: "none",
            width: `${100 / recorte.width}%`,
            height: `${100 / recorte.height}%`,
            left: `${(-100 * recorte.x) / recorte.width}%`,
            top: `${(-100 * recorte.y) / recorte.height}%`,
          }}
        />
      </div>
      <label htmlFor={`${id}-zoom`}>Ampliação</label>
      <input
        id={`${id}-zoom`}
        type="range"
        min="1"
        max="3"
        step="0.01"
        value={zoom}
        onChange={(e) => definirZoom(Number(e.currentTarget.value))}
      />
      <label htmlFor={`${id}-horizontal`}>Posição horizontal</label>
      <input
        id={`${id}-horizontal`}
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={horizontal}
        onChange={(e) => definirHorizontal(Number(e.currentTarget.value))}
      />
      <label htmlFor={`${id}-vertical`}>Posição vertical</label>
      <input
        id={`${id}-vertical`}
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={vertical}
        onChange={(e) => definirVertical(Number(e.currentTarget.value))}
      />
      <Botao type="button" onClick={() => aplicar(recorte)}>
        Aplicar recorte
      </Botao>
      <Botao type="button" onClick={cancelar}>
        Cancelar
      </Botao>
    </div>
  );
}
