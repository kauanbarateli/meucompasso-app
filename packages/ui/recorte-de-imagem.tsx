import { useId, useState } from "react";
import { Botao } from "./interface.tsx";
import { type RecorteDeArquivo, RecorteDeArquivoWeb } from "./recorte-de-arquivo.tsx";
import { type CoordenadasDoRecorte, calcularRecorte } from "./recorte-geometria.ts";

export type { FocoDaCapa } from "./recorte-de-arquivo.tsx";
export type { CoordenadasDoRecorte } from "./recorte-geometria.ts";
export { calcularRecorte } from "./recorte-geometria.ts";

/** Recebe somente a miniatura nativa; não abre arquivo nem entrega pixels à aplicação. */
type RecorteDeMiniatura = {
  miniatura: string;
  largura: number;
  altura: number;
  proporcao: number;
  aplicar(recorte: CoordenadasDoRecorte): void;
  cancelar(): void;
};

export function RecorteDeImagem(props: RecorteDeMiniatura | RecorteDeArquivo) {
  return "modo" in props ? <RecorteDeArquivoWeb {...props} /> : <RecorteDaMiniatura {...props} />;
}

export function RecorteDaFoto(props: Omit<Extract<RecorteDeArquivo, { modo: "foto" }>, "modo">) {
  return <RecorteDeImagem modo="foto" {...props} />;
}

export function RecorteDaCapa(props: Omit<Extract<RecorteDeArquivo, { modo: "capa" }>, "modo">) {
  return <RecorteDeImagem modo="capa" {...props} />;
}

function RecorteDaMiniatura({
  miniatura,
  largura,
  altura,
  proporcao,
  aplicar,
  cancelar,
}: RecorteDeMiniatura) {
  const id = useId();
  const [zoom, definirZoom] = useState(1);
  const [horizontal, definirHorizontal] = useState(0.5);
  const [vertical, definirVertical] = useState(0.5);
  const recorte = calcularRecorte(largura, altura, proporcao, zoom, horizontal, vertical);
  return (
    <div>
      <div
        className="recorte-previa"
        aria-label="Prévia do recorte"
        role="img"
        style={{ "--recorte-proporcao": proporcao }}
      >
        <img
          src={miniatura}
          alt=""
          draggable={false}
          // As quatro medidas são porcentagens da prévia; a folha comum as aplica.
          style={{
            "--recorte-largura": 100 / recorte.width,
            "--recorte-altura": 100 / recorte.height,
            "--recorte-esquerda": (100 * recorte.x) / recorte.width,
            "--recorte-topo": (100 * recorte.y) / recorte.height,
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
