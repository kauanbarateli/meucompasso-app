import { avisoSemServico, Botao } from "@app/ui";
import { type CoordenadasDoRecorte, RecorteDeImagem } from "@app/ui/recorte-de-imagem";
import { useEffect, useRef, useState } from "react";
import type { ProjetoLido } from "./consultar.ts";
import type { PortaNativaDeCapaDeProjeto } from "./imagem.tsx";

/** No app a escolha e o recorte são nativos: a página só vê a miniatura e as coordenadas. */
export function CapaNoMac({
  projeto,
  porta,
  assumir,
  reler,
  concluir,
  cancelar,
}: {
  projeto: ProjetoLido["projeto"];
  porta: PortaNativaDeCapaDeProjeto;
  /** A partir do envio, quem cuida da pendência do projeto é o app. */
  assumir(): void;
  reler(): void;
  concluir(): void;
  cancelar(): void;
}) {
  const [imagem, definirImagem] =
    useState<Awaited<ReturnType<PortaNativaDeCapaDeProjeto["escolher"]>>>(null);
  const [aviso, definirAviso] = useState("");
  const [erro, definirErro] = useState("");
  const [enviando, definirEnviando] = useState(false);
  const selecao = useRef<string | null>(null);
  const controle = useRef<AbortController | null>(null);
  const viva = useRef(true);
  const portaAtual = useRef(porta);
  portaAtual.current = porta;
  useEffect(() => {
    viva.current = true;
    return () => {
      viva.current = false;
      controle.current?.abort();
      if (selecao.current) void portaAtual.current.descartar(selecao.current).catch(() => {});
      selecao.current = null;
    };
  }, []);

  async function largar() {
    const anterior = selecao.current;
    selecao.current = null;
    definirImagem(null);
    if (anterior) await portaAtual.current.descartar(anterior).catch(() => {});
  }
  async function escolher() {
    definirErro("");
    await largar();
    try {
      const lida = await porta.escolher();
      if (!viva.current) {
        if (lida) void porta.descartar(lida.id).catch(() => {});
        return;
      }
      selecao.current = lida?.id ?? null;
      definirImagem(lida);
    } catch (falha) {
      if (viva.current)
        definirErro(falha instanceof Error ? falha.message : "Não foi possível abrir a imagem.");
    }
  }
  async function enviar(recorte: CoordenadasDoRecorte) {
    const escolhida = selecao.current;
    if (!escolhida || enviando) return;
    if (porta.semInternet) {
      definirErro(avisoSemServico("Sem internet. Conecte-se para trocar a capa."));
      return;
    }
    const atual = new AbortController();
    controle.current = atual;
    definirErro("");
    definirAviso("Enviando capa…");
    definirEnviando(true);
    assumir();
    try {
      await porta.enviar(
        escolhida,
        recorte,
        {
          id: projeto.id,
          version: projeto.version,
          cover_id: projeto.capa_id,
          pending_cover_id: projeto.capa_pendente_id,
        },
        atual.signal,
        definirAviso,
      );
      selecao.current = null;
      if (viva.current) concluir();
    } catch (falha) {
      // Cancelado: o app soltou o arquivo e tentou retirar a reserva. Sem internet ela fica no
      // projeto até a próxima troca; a página relê o que está lá.
      if (atual.signal.aborted) return reler();
      if (!viva.current) return;
      // Falha definitiva: o app desfaz o que reservou, e a próxima escolha parte do que está lá.
      await largar();
      reler();
      definirErro(falha instanceof Error ? falha.message : "Não foi possível enviar a capa.");
    } finally {
      if (viva.current) {
        definirEnviando(false);
        definirAviso("");
      }
    }
  }

  return (
    <>
      {!enviando && (
        <Botao variante="contorno" onClick={() => void escolher()}>
          Escolher imagem JPEG ou PNG
        </Botao>
      )}
      {imagem && !enviando ? (
        <RecorteDeImagem
          miniatura={imagem.thumbnail}
          largura={imagem.width}
          altura={imagem.height}
          proporcao={5 / 4}
          aplicar={(recorte: CoordenadasDoRecorte) => void enviar(recorte)}
          cancelar={cancelar}
        />
      ) : (
        <Botao
          variante="texto"
          onClick={() => {
            controle.current?.abort();
            cancelar();
          }}
        >
          {enviando ? "Cancelar envio" : "Cancelar"}
        </Botao>
      )}
      {aviso && <p role="status">{aviso}</p>}
      {erro && <p role="alert">{erro}</p>}
    </>
  );
}
