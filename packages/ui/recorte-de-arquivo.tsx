import {
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { Botao } from "./interface.tsx";
import { calcularRecorte } from "./recorte-geometria.ts";

export interface FocoDaCapa {
  x: number;
  y: number;
}
type Apresentacao = {
  className: string;
  classeAcoes: string;
  idArquivo: string;
};
export type RecorteDeArquivo = Apresentacao &
  (
    | {
        modo: "foto";
        aplicar(arquivo: File): Promise<void>;
        cancelar(): void;
        aoOcupar(ocupado: boolean): void;
      }
    | {
        modo: "capa";
        aplicar(arquivo: File, foco: FocoDaCapa): Promise<void>;
        cancelar(): void;
        aoOcupar(ocupado: boolean): void;
        larguraMinima: number;
        mensagemMinimo: string;
        larguraPrevia: number;
        alturaPrevia: number;
        larguraPreviaEstreita: number;
      }
  );
const limitar = (valor: number, minimo: number, maximo: number) =>
  Math.max(minimo, Math.min(maximo, valor));

/** A seleção web e seus controles usam a mesma geometria que o recorte nativo. */
export function RecorteDeArquivoWeb(props: RecorteDeArquivo) {
  const foto = props.modo === "foto";
  const [arquivo, definirArquivo] = useState<File | null>(null);
  const [imagem, definirImagem] = useState<ImageBitmap | null>(null);
  const [zoom, definirZoom] = useState(1);
  const [posicao, definirPosicao] = useState({ x: 0, y: 0 });
  const [foco, definirFoco] = useState<FocoDaCapa>({ x: 5000, y: 5000 });
  const [erro, definirErro] = useState("");
  const [ocupado, definirOcupado] = useState(false);
  const quadro = useRef<HTMLCanvasElement>(null);
  const estreita = useRef<HTMLCanvasElement>(null);
  const arrasto = useRef<{ x: number; y: number; posicao: { x: number; y: number } } | null>(null);
  const selecao = useRef(0);

  useEffect(
    () => () => {
      selecao.current++;
    },
    [],
  );
  useEffect(() => () => imagem?.close(), [imagem]);
  useEffect(() => {
    if (!imagem) return;
    for (const canvas of [quadro.current, ...(foto ? [] : [estreita.current])]) {
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) continue;
      const proporcao = canvas.width / canvas.height;
      let horizontal = (posicao.x + 1) / 2;
      let vertical = (posicao.y + 1) / 2;
      if (!foto) {
        const base = calcularRecorte(imagem.width, imagem.height, proporcao, 1, 0, 0);
        horizontal =
          base.width === 1
            ? 0.5
            : limitar((foco.x / 10000 - base.width / 2) / (1 - base.width), 0, 1);
        vertical =
          base.height === 1
            ? 0.5
            : limitar((foco.y / 10000 - base.height / 2) / (1 - base.height), 0, 1);
      }
      const area = calcularRecorte(
        imagem.width,
        imagem.height,
        proporcao,
        foto ? zoom : 1,
        horizontal,
        vertical,
      );
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(
        imagem,
        area.x * imagem.width,
        area.y * imagem.height,
        area.width * imagem.width,
        area.height * imagem.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    }
  }, [imagem, foto, foco, posicao, zoom]);

  async function escolher(evento: ChangeEvent<HTMLInputElement>) {
    const escolhido = evento.currentTarget.files?.[0];
    evento.currentTarget.value = "";
    if (!escolhido) return;
    const atual = ++selecao.current;
    definirErro("");
    if (!foto) {
      definirArquivo(null);
      definirImagem(null);
    }
    if (
      !["image/jpeg", "image/png"].includes(escolhido.type) ||
      escolhido.size < 1 ||
      escolhido.size > 10_000_000
    ) {
      definirErro("Escolha uma imagem JPEG ou PNG de até 10 MB.");
      return;
    }
    try {
      const aberto = await createImageBitmap(escolhido);
      if (atual !== selecao.current) {
        aberto.close();
        return;
      }
      if (props.modo === "capa" && aberto.width < props.larguraMinima) {
        aberto.close();
        definirErro(props.mensagemMinimo);
        return;
      }
      if (
        aberto.width > 16_384 ||
        aberto.height > 16_384 ||
        aberto.width * aberto.height > 50_000_000
      ) {
        aberto.close();
        throw new Error("Esta imagem é grande demais. Escolha outra imagem.");
      }
      definirImagem(aberto);
      definirArquivo(escolhido);
      definirFoco({ x: 5000, y: 5000 });
      definirPosicao({ x: 0, y: 0 });
      definirZoom(1);
    } catch (falha) {
      if (atual === selecao.current)
        definirErro(falha instanceof Error ? falha.message : "Não foi possível abrir a imagem.");
    }
  }
  function tecla(evento: KeyboardEvent<HTMLCanvasElement>) {
    const direcoes: Record<string, { x: number; y: number }> = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
    };
    const direcao = direcoes[evento.key];
    if (!direcao) return;
    evento.preventDefault();
    if (foto)
      definirPosicao((atual) => ({
        x: limitar(atual.x + direcao.x * 0.1, -1, 1),
        y: limitar(atual.y + direcao.y * 0.1, -1, 1),
      }));
    else
      definirFoco((atual) => ({
        x: limitar(atual.x + direcao.x * 100, 0, 10000),
        y: limitar(atual.y + direcao.y * 100, 0, 10000),
      }));
  }
  function apontar(evento: PointerEvent<HTMLCanvasElement>) {
    const canvas = evento.currentTarget;
    const caixa = canvas.getBoundingClientRect();
    if (!imagem || !caixa.width || !caixa.height) return;
    if (foto) {
      const inicio = arrasto.current;
      if (!inicio) return;
      definirPosicao({
        x: limitar(inicio.posicao.x - (2 * (evento.clientX - inicio.x)) / caixa.width, -1, 1),
        y: limitar(inicio.posicao.y - (2 * (evento.clientY - inicio.y)) / caixa.width, -1, 1),
      });
      return;
    }
    const proporcao = canvas.width / canvas.height;
    const base = calcularRecorte(imagem.width, imagem.height, proporcao, 1, 0, 0);
    const x = limitar(foco.x / 10000 - base.width / 2, 0, 1 - base.width);
    const y = limitar(foco.y / 10000 - base.height / 2, 0, 1 - base.height);
    definirFoco({
      x: Math.round(
        limitar((x + ((evento.clientX - caixa.left) * base.width) / caixa.width) * 10000, 0, 10000),
      ),
      y: Math.round(
        limitar(
          (y + ((evento.clientY - caixa.top) * base.height) / caixa.height) * 10000,
          0,
          10000,
        ),
      ),
    });
  }
  async function confirmar() {
    const canvas = quadro.current;
    if (!arquivo || !imagem || !canvas || ocupado) return;
    definirOcupado(true);
    props.aoOcupar(true);
    definirErro("");
    try {
      if (props.modo === "foto") {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.9),
        );
        if (!blob) throw new Error("Não foi possível preparar o recorte.");
        await props.aplicar(new File([blob], "foto.jpg", { type: "image/jpeg" }));
      } else await props.aplicar(arquivo, foco);
    } catch (falha) {
      definirErro(
        falha instanceof Error
          ? falha.message
          : foto
            ? "Não foi possível enviar a foto."
            : "Não foi possível aplicar a imagem.",
      );
    } finally {
      definirOcupado(false);
      props.aoOcupar(false);
    }
  }
  return (
    <div className={props.className}>
      <label htmlFor={props.idArquivo}>
        {foto ? "Escolher uma imagem JPEG ou PNG" : "Escolher imagem JPEG ou PNG"}
      </label>
      <input
        id={props.idArquivo}
        type="file"
        accept="image/jpeg,image/png"
        onChange={(evento) => void escolher(evento)}
        disabled={ocupado}
      />
      {imagem && (
        <>
          <p>
            {foto
              ? "Arraste a imagem ou use as setas para posicioná-la."
              : "Toque, arraste ou use as setas para escolher o foco."}
          </p>
          <canvas
            ref={quadro}
            width={props.modo === "foto" ? 512 : props.larguraPrevia}
            height={props.modo === "foto" ? 512 : props.alturaPrevia}
            tabIndex={0}
            role={foto ? "img" : "slider"}
            aria-label={
              foto ? "Prévia circular do recorte. Use as setas para posicionar." : "Foco da imagem"
            }
            {...(!foto && {
              "aria-valuemin": 0,
              "aria-valuemax": 100,
              "aria-valuenow": foco.x / 100,
              "aria-valuetext": `${foco.x / 100}% horizontal, ${foco.y / 100}% vertical`,
            })}
            onKeyDown={tecla}
            onPointerDown={(evento) => {
              evento.currentTarget.setPointerCapture(evento.pointerId);
              if (foto) arrasto.current = { x: evento.clientX, y: evento.clientY, posicao };
              else apontar(evento);
            }}
            onPointerMove={(evento) => {
              if (
                foto
                  ? arrasto.current !== null
                  : evento.currentTarget.hasPointerCapture(evento.pointerId)
              )
                apontar(evento);
            }}
            onPointerUp={() => {
              arrasto.current = null;
            }}
            onPointerCancel={() => {
              arrasto.current = null;
            }}
          />
          {foto ? (
            <div className={props.classeAcoes}>
              <Botao
                type="button"
                variante="contorno"
                onClick={() => definirZoom((atual) => Math.max(1, atual - 0.25))}
                disabled={zoom <= 1 || ocupado}
              >
                Afastar
              </Botao>
              <span aria-live="polite">{Math.round(zoom * 100)}%</span>
              <Botao
                type="button"
                variante="contorno"
                onClick={() => definirZoom((atual) => Math.min(3, atual + 0.25))}
                disabled={zoom >= 3 || ocupado}
              >
                Aproximar
              </Botao>
            </div>
          ) : (
            <>
              <p>Prévia estreita</p>
              <canvas
                ref={estreita}
                width={props.modo === "capa" ? props.larguraPreviaEstreita : 0}
                height={props.modo === "capa" ? props.alturaPrevia : 0}
                aria-label="Prévia estreita"
                role="img"
              />
            </>
          )}
        </>
      )}
      {erro && <p role="alert">{erro}</p>}
      <div className={props.classeAcoes}>
        <Botao type="button" variante="texto" onClick={props.cancelar} disabled={ocupado}>
          Cancelar
        </Botao>
        <Botao
          type="button"
          onClick={() => void confirmar()}
          disabled={!imagem}
          carregando={ocupado}
        >
          {foto ? "Usar esta foto" : "Aplicar imagem"}
        </Botao>
      </div>
    </div>
  );
}
