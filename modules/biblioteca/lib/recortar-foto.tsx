import { Dialogo, DialogoCabecalho, DialogoCorpo } from "@app/ui";
import { type CoordenadasDoRecorte, RecorteDeImagem } from "@app/ui/recorte-de-imagem";
import { useEffect, useRef, useState } from "react";
import type { Escolha, PortaNativaDeCapaDeLivro } from "./foto-livro.tsx";

export type Fonte = { miniatura: string; largura: number; altura: number } & (
  | { imagem: ImageBitmap; nativa?: never }
  | { nativa: { id: string; porta: PortaNativaDeCapaDeLivro }; imagem?: never }
);

function tela(largura: number, altura: number) {
  const canvas = document.createElement("canvas");
  canvas.width = largura;
  canvas.height = altura;
  const contexto = canvas.getContext("2d");
  if (!contexto) throw new Error("Não foi possível preparar a imagem.");
  return contexto;
}

export async function abrirArquivo(arquivo: File): Promise<Fonte> {
  if (
    !["image/jpeg", "image/png"].includes(arquivo.type) ||
    arquivo.size < 1 ||
    arquivo.size > 10_000_000
  )
    throw new Error("Escolha uma imagem JPEG ou PNG de até 10 MB.");
  const imagem = await createImageBitmap(arquivo);
  try {
    const { width: largura, height: altura } = imagem;
    if (largura > 16384 || altura > 16384 || largura * altura > 50_000_000)
      throw new Error("Esta imagem é grande demais. Escolha outra.");
    const escala = Math.min(1, 1024 / Math.max(largura, altura));
    const ctx = tela(
      Math.max(1, Math.round(largura * escala)),
      Math.max(1, Math.round(altura * escala)),
    );
    ctx.drawImage(imagem, 0, 0, ctx.canvas.width, ctx.canvas.height);
    return { imagem, largura, altura, miniatura: ctx.canvas.toDataURL("image/jpeg", 0.9) };
  } catch (erro) {
    imagem.close();
    throw erro;
  }
}

export function liberar(fonte: Fonte) {
  if (fonte.nativa) void fonte.nativa.porta.descartar(fonte.nativa.id).catch(() => {});
  else fonte.imagem.close();
}

export function RecortarFoto({
  fonte,
  acionador,
  fechar,
  escolher,
}: {
  fonte: Fonte;
  acionador: HTMLElement;
  fechar(aplicado: boolean): void;
  escolher(valor: Escolha): void;
}) {
  const janela = useRef<HTMLDialogElement>(null);
  const [erro, avisar] = useState("");
  const [ocupado, preparar] = useState(false);
  const aplicado = useRef(false);
  useEffect(() => {
    janela.current?.showModal();
  }, []);
  async function aplicar(recorte: CoordenadasDoRecorte) {
    if (ocupado) return;
    preparar(true);
    try {
      // No Mac só a miniatura é recortada aqui. O original fica com o app.
      const imagem = fonte.imagem ?? new Image();
      if (imagem instanceof HTMLImageElement) {
        imagem.src = fonte.miniatura;
        await imagem.decode();
      }
      const ctx = fonte.nativa ? tela(160, 240) : tela(800, 1200);
      ctx.drawImage(
        imagem,
        recorte.x * imagem.width,
        recorte.y * imagem.height,
        recorte.width * imagem.width,
        recorte.height * imagem.height,
        0,
        0,
        ctx.canvas.width,
        ctx.canvas.height,
      );
      const previa = ctx.canvas.toDataURL("image/jpeg", 0.9);
      const blob = fonte.nativa
        ? null
        : await new Promise<Blob | null>((resolver) => ctx.canvas.toBlob(resolver, "image/png"));
      if (!janela.current?.open) return;
      if (fonte.nativa) {
        escolher({ tipo: "foto", foto: { previa, nativa: { ...fonte.nativa, recorte } } });
      } else {
        if (!blob) throw new Error("Recorte indisponível.");
        escolher({
          tipo: "foto",
          foto: { previa, arquivo: new File([blob], "capa.png", { type: "image/png" }) },
        });
      }
      aplicado.current = true;
      janela.current.close();
    } catch {
      avisar("Não foi possível preparar a foto. Escolha outra imagem.");
      preparar(false);
    }
  }
  return (
    <Dialogo
      ref={janela}
      className="biblioteca-recorte"
      aria-label="Recortar foto da capa"
      acionador={acionador}
      onCancel={(e) => e.stopPropagation()}
      onClose={(e) => {
        e.stopPropagation();
        fechar(aplicado.current);
      }}
    >
      <DialogoCabecalho>
        <h2>Recortar foto da capa</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        <RecorteDeImagem
          miniatura={fonte.miniatura}
          largura={fonte.largura}
          altura={fonte.altura}
          proporcao={2 / 3}
          aplicar={(area: CoordenadasDoRecorte) => void aplicar(area)}
          cancelar={() => janela.current?.close()}
        />
        {erro && <p role="alert">{erro}</p>}
      </DialogoCorpo>
    </Dialogo>
  );
}
