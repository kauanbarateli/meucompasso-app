import { avisoSemServico, Botao } from "@app/ui";
import { type CoordenadasDoRecorte, RecorteDeImagem } from "@app/ui/recorte-de-imagem";
import { useEffect, useRef, useState } from "react";

export interface PortaDeRecorteNativo {
  semInternet: boolean;
  escolher(): Promise<{ id: string; width: number; height: number; thumbnail: string } | null>;
  descartar(id: string): Promise<void>;
  enviar(
    id: string,
    recorte: CoordenadasDoRecorte,
    sinal: AbortSignal,
    avisar: (texto: string) => void,
  ): Promise<{ id: string; transferencia: string }>;
}

/** O seletor só abre por um gesto; a página conserva apenas a miniatura e coordenadas. */
export function RecorteNativo({
  porta,
  proporcao,
  aplicar,
  cancelar,
  aoOcupar,
}: {
  porta: PortaDeRecorteNativo;
  proporcao: number;
  aplicar(resultado: { id: string; transferencia: string }): Promise<void>;
  cancelar(): void;
  aoOcupar(ocupado: boolean): void;
}) {
  const [imagem, definirImagem] =
    useState<Awaited<ReturnType<PortaDeRecorteNativo["escolher"]>>>(null);
  const [pendente, definirPendente] = useState<CoordenadasDoRecorte | null>(null);
  const [ocupado, definirOcupado] = useState(false);
  const [associando, definirAssociando] = useState(false);
  const [aviso, definirAviso] = useState("");
  const selecao = useRef<string | null>(null);
  const resultadoPronto = useRef<{ id: string; transferencia: string } | null>(null);
  const ultimoRecorte = useRef<CoordenadasDoRecorte | null>(null);
  const portaAtual = useRef(porta);
  portaAtual.current = porta;
  const controlador = useRef<AbortController | null>(null);
  const ativo = useRef(false);
  const processando = useRef(false);
  useEffect(() => {
    ativo.current = true;
    return () => {
      ativo.current = false;
      controlador.current?.abort();
      if (selecao.current) void portaAtual.current.descartar(selecao.current).catch(() => {});
      selecao.current = null;
    };
  }, []);
  useEffect(() => {
    if (!imagem) return;
    const prazo = setTimeout(() => {
      if (processando.current) return;
      if (selecao.current) void portaAtual.current.descartar(selecao.current).catch(() => {});
      selecao.current = null;
      definirImagem(null);
      definirPendente(null);
      definirAviso("A escolha venceu. Escolha a imagem novamente.");
    }, 600_000);
    return () => clearTimeout(prazo);
  }, [imagem]);

  async function escolher() {
    definirAviso("");
    resultadoPronto.current = null;
    ultimoRecorte.current = null;
    if (selecao.current) {
      void portaAtual.current.descartar(selecao.current).catch(() => {});
      selecao.current = null;
      definirImagem(null);
    }
    try {
      const lida = await portaAtual.current.escolher();
      if (!ativo.current) {
        if (lida) void portaAtual.current.descartar(lida.id).catch(() => {});
        return;
      }
      selecao.current = lida?.id ?? null;
      definirImagem(lida);
      definirPendente(null);
    } catch (falha) {
      if (ativo.current)
        definirAviso(
          falha instanceof Error ? falha.message : "Não foi possível escolher a imagem.",
        );
    }
  }
  async function enviar(recorte: CoordenadasDoRecorte) {
    if (!selecao.current || processando.current) return;
    if (portaAtual.current.semInternet) {
      definirPendente(recorte);
      definirAviso(
        avisoSemServico(
          "Sem internet. A imagem escolhida espera a conexão voltar.",
          undefined,
          "A imagem escolhida espera o serviço voltar.",
        ),
      );
      return;
    }
    processando.current = true;
    ultimoRecorte.current = recorte;
    definirImagem(null);
    definirPendente(null);
    definirOcupado(true);
    aoOcupar(true);
    definirAviso("Enviando imagem…");
    const controle = new AbortController();
    controlador.current = controle;
    try {
      const resultado =
        resultadoPronto.current ??
        (await portaAtual.current.enviar(selecao.current, recorte, controle.signal, (texto) => {
          if (ativo.current) definirAviso(texto);
        }));
      resultadoPronto.current = resultado;
      if (!ativo.current || controle.signal.aborted) return;
      definirAssociando(true);
      await aplicar(resultado);
      selecao.current = null;
      resultadoPronto.current = null;
      ultimoRecorte.current = null;
      if (ativo.current) definirImagem(null);
    } catch (falha) {
      if (ativo.current && !controle.signal.aborted)
        definirAviso(falha instanceof Error ? falha.message : "Não foi possível enviar a imagem.");
    } finally {
      processando.current = false;
      if (ativo.current) {
        definirOcupado(false);
        definirAssociando(false);
      }
      aoOcupar(false);
    }
  }
  const enviarAtual = useRef(enviar);
  enviarAtual.current = enviar;
  useEffect(() => {
    if (pendente && !porta.semInternet) void enviarAtual.current(pendente);
  }, [pendente, porta.semInternet]);
  return (
    <div className="conta-recorte">
      <Botao type="button" disabled={ocupado} onClick={() => void escolher()}>
        Escolher imagem JPEG ou PNG
      </Botao>
      {aviso && <p role="status">{aviso}</p>}
      {ocupado && !associando && (
        <Botao
          type="button"
          onClick={() => {
            controlador.current?.abort();
            cancelar();
          }}
        >
          Cancelar envio
        </Botao>
      )}
      {imagem && !ocupado && (
        <RecorteDeImagem
          miniatura={imagem.thumbnail}
          largura={imagem.width}
          altura={imagem.height}
          proporcao={proporcao}
          aplicar={(recorte: CoordenadasDoRecorte) => void enviar(recorte)}
          cancelar={cancelar}
        />
      )}
      {!imagem && !ocupado && ultimoRecorte.current && (
        <Botao
          type="button"
          onClick={() => {
            if (ultimoRecorte.current) void enviar(ultimoRecorte.current);
          }}
        >
          Tentar novamente
        </Botao>
      )}
      {!imagem && !ocupado && (
        <Botao type="button" onClick={cancelar}>
          Cancelar
        </Botao>
      )}
    </div>
  );
}
