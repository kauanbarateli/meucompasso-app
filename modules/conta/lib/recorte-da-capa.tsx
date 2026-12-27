import { Botao } from "@app/ui";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";

export interface FocoDaCapa {
  x: number;
  y: number;
}
const limitar = (valor: number) => Math.max(0, Math.min(10000, Math.round(valor)));

/** Mostra o recorte nas duas proporções sem alterar o arquivo que será conferido pelo serviço. */
export function RecorteDaCapa({
  aplicar,
  cancelar,
  aoOcupar,
}: {
  aoOcupar(ocupado: boolean): void;
  aplicar(arquivo: File, foco: FocoDaCapa): Promise<void>;
  cancelar(): void;
}) {
  const [arquivo, definirArquivo] = useState<File | null>(null);
  const [imagem, definirImagem] = useState<ImageBitmap | null>(null);
  const [foco, definirFoco] = useState<FocoDaCapa>({ x: 5000, y: 5000 });
  const [erro, definirErro] = useState("");
  const [ocupado, definirOcupado] = useState(false);
  const larga = useRef<HTMLCanvasElement>(null);
  const estreita = useRef<HTMLCanvasElement>(null);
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
    for (const quadro of [larga.current, estreita.current]) {
      const ctx = quadro?.getContext("2d");
      if (!quadro || !ctx) continue;
      const escala = Math.max(quadro.width / imagem.width, quadro.height / imagem.height);
      const largura = quadro.width / escala;
      const altura = quadro.height / escala;
      const x = Math.max(
        0,
        Math.min(imagem.width - largura, (imagem.width * foco.x) / 10000 - largura / 2),
      );
      const y = Math.max(
        0,
        Math.min(imagem.height - altura, (imagem.height * foco.y) / 10000 - altura / 2),
      );
      ctx.clearRect(0, 0, quadro.width, quadro.height);
      ctx.drawImage(imagem, x, y, largura, altura, 0, 0, quadro.width, quadro.height);
    }
  }, [imagem, foco]);

  async function escolher(evento: ChangeEvent<HTMLInputElement>) {
    const escolhido = evento.currentTarget.files?.[0];
    evento.currentTarget.value = "";
    if (!escolhido) return;
    const atual = ++selecao.current;
    definirErro("");
    definirArquivo(null);
    definirImagem(null);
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
      if (aberto.width < 1224) {
        aberto.close();
        definirErro(
          "Esta imagem é pequena para o Painel. Use uma com pelo menos 1.224 px de largura.",
        );
        return;
      }
      if (
        aberto.width > 16384 ||
        aberto.height > 16384 ||
        aberto.width * aberto.height > 50_000_000
      ) {
        aberto.close();
        definirErro("Esta imagem é grande demais. Escolha outra imagem.");
        return;
      }
      definirImagem(aberto);
      definirArquivo(escolhido);
      definirFoco({ x: 5000, y: 5000 });
    } catch {
      if (atual === selecao.current) definirErro("Não foi possível abrir a imagem.");
    }
  }
  function tecla(evento: KeyboardEvent<HTMLCanvasElement>) {
    const direcoes: Record<string, FocoDaCapa> = {
      ArrowLeft: { x: -100, y: 0 },
      ArrowRight: { x: 100, y: 0 },
      ArrowUp: { x: 0, y: -100 },
      ArrowDown: { x: 0, y: 100 },
    };
    const direcao = direcoes[evento.key];
    if (!direcao) return;
    evento.preventDefault();
    definirFoco((atual) => ({ x: limitar(atual.x + direcao.x), y: limitar(atual.y + direcao.y) }));
  }
  function apontar(evento: PointerEvent<HTMLCanvasElement>) {
    const elemento = evento.currentTarget;
    const quadro = elemento.getBoundingClientRect();
    if (!imagem || !quadro.width || !quadro.height) return;
    const escala = Math.max(elemento.width / imagem.width, elemento.height / imagem.height);
    const largura = elemento.width / escala;
    const altura = elemento.height / escala;
    const x = Math.max(
      0,
      Math.min(imagem.width - largura, (imagem.width * foco.x) / 10000 - largura / 2),
    );
    const y = Math.max(
      0,
      Math.min(imagem.height - altura, (imagem.height * foco.y) / 10000 - altura / 2),
    );
    definirFoco({
      x: limitar(
        ((x + ((evento.clientX - quadro.left) * largura) / quadro.width) * 10000) / imagem.width,
      ),
      y: limitar(
        ((y + ((evento.clientY - quadro.top) * altura) / quadro.height) * 10000) / imagem.height,
      ),
    });
  }
  async function confirmar() {
    if (!arquivo || ocupado) return;
    definirOcupado(true);
    aoOcupar(true);
    definirErro("");
    try {
      await aplicar(arquivo, foco);
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível aplicar a imagem.");
    } finally {
      definirOcupado(false);
      aoOcupar(false);
    }
  }
  return (
    <div className="conta-capa-recorte">
      <label htmlFor="conta-capa-arquivo">Escolher imagem JPEG ou PNG</label>
      <input
        id="conta-capa-arquivo"
        type="file"
        accept="image/jpeg,image/png"
        onChange={(evento) => void escolher(evento)}
        disabled={ocupado}
      />
      {imagem && (
        <>
          <p>Toque, arraste ou use as setas para escolher o foco.</p>
          <canvas
            ref={larga}
            width={1224}
            height={198}
            tabIndex={0}
            role="slider"
            aria-label="Foco da imagem"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={foco.x / 100}
            aria-valuetext={`${foco.x / 100}% horizontal, ${foco.y / 100}% vertical`}
            onKeyDown={tecla}
            onPointerDown={(evento) => {
              evento.currentTarget.setPointerCapture(evento.pointerId);
              apontar(evento);
            }}
            onPointerMove={(evento) => {
              if (evento.currentTarget.hasPointerCapture(evento.pointerId)) apontar(evento);
            }}
          />
          <p>Prévia estreita</p>
          <canvas ref={estreita} width={320} height={198} aria-label="Prévia estreita" role="img" />
        </>
      )}
      {erro && <p role="alert">{erro}</p>}
      <div className="conta-recorte-acoes">
        <Botao type="button" variante="texto" onClick={cancelar} disabled={ocupado}>
          Cancelar
        </Botao>
        <Botao
          type="button"
          onClick={() => void confirmar()}
          disabled={!arquivo}
          carregando={ocupado}
        >
          Aplicar imagem
        </Botao>
      </div>
    </div>
  );
}
