import { Botao } from "@app/ui";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

interface Posicao {
  x: number;
  y: number;
}
const limitar = (n: number) => Math.max(-1, Math.min(1, n));

/** O arquivo exportado é quadrado; a máscara circular é somente a prévia. */
export function RecorteDaFoto({
  aplicar,
  cancelar,
  aoOcupar,
}: {
  aplicar(arquivo: File): Promise<void>;
  cancelar(): void;
  aoOcupar(ocupado: boolean): void;
}) {
  const [imagem, definirImagem] = useState<ImageBitmap | null>(null);
  const [zoom, definirZoom] = useState(1);
  const [posicao, definirPosicao] = useState<Posicao>({ x: 0, y: 0 });
  const [erro, definirErro] = useState<string | null>(null);
  const [enviando, definirEnviando] = useState(false);
  const quadro = useRef<HTMLCanvasElement>(null);
  const arrasto = useRef<{ x: number; y: number; posicao: Posicao } | null>(null);
  const selecao = useRef(0);

  useEffect(
    () => () => {
      selecao.current++;
    },
    [],
  );
  useEffect(() => () => imagem?.close(), [imagem]);
  useEffect(() => {
    const canvas = quadro.current;
    const contexto = canvas?.getContext("2d");
    if (!canvas || !contexto || !imagem) return;
    const lado = Math.min(imagem.width, imagem.height) / zoom;
    const x = ((imagem.width - lado) * (posicao.x + 1)) / 2;
    const y = ((imagem.height - lado) * (posicao.y + 1)) / 2;
    contexto.clearRect(0, 0, canvas.width, canvas.height);
    contexto.drawImage(imagem, x, y, lado, lado, 0, 0, canvas.width, canvas.height);
  }, [imagem, posicao, zoom]);

  async function escolher(evento: ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.currentTarget.files?.[0];
    evento.currentTarget.value = "";
    if (!arquivo) return;
    const atual = ++selecao.current;
    definirErro(null);
    if (
      !["image/jpeg", "image/png"].includes(arquivo.type) ||
      arquivo.size < 1 ||
      arquivo.size > 10_000_000
    ) {
      definirErro("Escolha uma imagem JPEG ou PNG de até 10 MB.");
      return;
    }
    try {
      const aberto = await createImageBitmap(arquivo);
      if (atual !== selecao.current) {
        aberto.close();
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
      definirPosicao({ x: 0, y: 0 });
      definirZoom(1);
    } catch (falha) {
      if (atual === selecao.current)
        definirErro(falha instanceof Error ? falha.message : "Não foi possível abrir a imagem.");
    }
  }

  function mover(evento: PointerEvent<HTMLCanvasElement>) {
    const inicio = arrasto.current;
    if (!inicio) return;
    const largura = evento.currentTarget.getBoundingClientRect().width;
    if (!largura) return;
    definirPosicao({
      x: limitar(inicio.posicao.x - (2 * (evento.clientX - inicio.x)) / largura),
      y: limitar(inicio.posicao.y - (2 * (evento.clientY - inicio.y)) / largura),
    });
  }
  function tecla(evento: KeyboardEvent<HTMLCanvasElement>) {
    const direcoes: Record<string, Posicao> = {
      ArrowLeft: { x: -0.1, y: 0 },
      ArrowRight: { x: 0.1, y: 0 },
      ArrowUp: { x: 0, y: -0.1 },
      ArrowDown: { x: 0, y: 0.1 },
    };
    const direcao = direcoes[evento.key];
    if (!direcao) return;
    evento.preventDefault();
    definirPosicao((atual) => ({
      x: limitar(atual.x + direcao.x),
      y: limitar(atual.y + direcao.y),
    }));
  }
  async function confirmar() {
    const canvas = quadro.current;
    if (!canvas || !imagem || enviando) return;
    definirEnviando(true);
    aoOcupar(true);
    definirErro(null);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.9),
      );
      if (!blob) throw new Error("Não foi possível preparar o recorte.");
      await aplicar(new File([blob], "foto.jpg", { type: "image/jpeg" }));
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível enviar a foto.");
    } finally {
      definirEnviando(false);
      aoOcupar(false);
    }
  }

  return (
    <div className="conta-recorte">
      <label htmlFor="conta-foto-arquivo">Escolher uma imagem JPEG ou PNG</label>
      <input
        id="conta-foto-arquivo"
        type="file"
        accept="image/jpeg,image/png"
        onChange={escolher}
        disabled={enviando}
      />
      {imagem && (
        <>
          <p>Arraste a imagem ou use as setas para posicioná-la.</p>
          <canvas
            ref={quadro}
            width={512}
            height={512}
            tabIndex={0}
            aria-label="Prévia circular do recorte. Use as setas para posicionar."
            role="img"
            onKeyDown={tecla}
            onPointerDown={(evento) => {
              evento.currentTarget.setPointerCapture(evento.pointerId);
              arrasto.current = { x: evento.clientX, y: evento.clientY, posicao };
            }}
            onPointerMove={mover}
            onPointerUp={() => {
              arrasto.current = null;
            }}
            onPointerCancel={() => {
              arrasto.current = null;
            }}
          />
          <div className="conta-recorte-acoes">
            <Botao
              type="button"
              variante="contorno"
              onClick={() => definirZoom((atual) => Math.max(1, atual - 0.25))}
              disabled={zoom <= 1 || enviando}
            >
              Afastar
            </Botao>
            <span aria-live="polite">{Math.round(zoom * 100)}%</span>
            <Botao
              type="button"
              variante="contorno"
              onClick={() => definirZoom((atual) => Math.min(3, atual + 0.25))}
              disabled={zoom >= 3 || enviando}
            >
              Aproximar
            </Botao>
          </div>
        </>
      )}
      {erro && <p role="alert">{erro}</p>}
      <div className="conta-recorte-acoes">
        <Botao type="button" variante="texto" onClick={cancelar} disabled={enviando}>
          Cancelar
        </Botao>
        <Botao
          type="button"
          onClick={() => void confirmar()}
          disabled={!imagem}
          carregando={enviando}
        >
          Usar esta foto
        </Botao>
      </div>
    </div>
  );
}
