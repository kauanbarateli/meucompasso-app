import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo } from "@app/ui";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { respostaDaCapa } from "../contrato.ts";
import { type FocoDaCapa, RecorteDaCapa } from "./recorte-da-capa.tsx";
import "./capa.css";

export interface PortaDaCapa {
  enviar?(arquivo: File): Promise<string>;
  ler(id: string, sinal: AbortSignal): Promise<string>;
}
const ContextoDaCapa = createContext<PortaDaCapa | null>(null);
export function ProvedorDeCapaDoPainel({
  porta,
  children,
}: {
  porta: PortaDaCapa;
  children: ReactNode;
}) {
  return <ContextoDaCapa.Provider value={porta}>{children}</ContextoDaCapa.Provider>;
}
function useCapa() {
  return useConsulta("capaDoPainel", {
    validade: 60_000,
    mudaComDia: false,
    validar(valor: unknown) {
      const resultado = respostaDaCapa.safeParse(valor);
      if (!resultado.success)
        throw new FalhaDeDados("formato_invalido", "Não foi possível ler a imagem do Painel.");
      return resultado.data;
    },
  });
}
/** A imagem conferida é mantida só enquanto esta conta estiver montada. */
export function useImagemDaCapa() {
  const porta = useContext(ContextoDaCapa);
  const consulta = useCapa();
  const imagemId = consulta.dados?.cover.image_id;
  const [imagem, definirImagem] = useState<{ id: string; dados: string } | null>(null);
  useEffect(() => {
    if (!porta || !imagemId) return;
    const controle = new AbortController();
    void porta
      .ler(imagemId, controle.signal)
      .then((dados) => {
        if (!controle.signal.aborted) definirImagem({ id: imagemId, dados });
      })
      .catch(() => {
        if (!controle.signal.aborted) definirImagem(null);
      });
    return () => controle.abort();
  }, [porta, imagemId]);
  return {
    imagem: imagem && imagem.id === imagemId ? imagem.dados : null,
    foco: consulta.dados?.cover ?? { image_id: null, focus_x: 5000, focus_y: 5000 },
  };
}

export function AjusteDaCapa() {
  const porta = useContext(ContextoDaCapa);
  const cliente = useCliente();
  const consulta = useCapa();
  const [aberto, definirAberto] = useState(false);
  const [ocupado, definirOcupado] = useState(false);
  const [enviando, definirEnviando] = useState(false);
  const [erro, definirErro] = useState("");
  const dialogo = useRef<HTMLDialogElement>(null);
  const acionador = useRef<HTMLButtonElement>(null);
  const pendentes = useRef(new Map<string, Operacao>());
  useEffect(() => {
    if (aberto) dialogo.current?.showModal();
  }, [aberto]);
  async function guardar(proxima: { image_id: string | null; focus_x: number; focus_y: number }) {
    const atual = consulta.ler() ?? consulta.dados;
    if (!atual) throw new Error("Não foi possível carregar a imagem do Painel.");
    const changes = { cover: { seen: atual.cover, next: proxima } };
    const chave = JSON.stringify([atual.id, atual.version, changes]);
    let operacao = pendentes.current.get(chave);
    if (!operacao) {
      operacao = criarOperacao(
        {
          command: "alterarCapaDoPainel",
          entity_id: atual.id,
          observed_version: atual.version,
          changes,
        },
        cliente,
      );
      pendentes.current.set(chave, operacao);
    }
    const recibo = await cliente.dados.enviar(operacao);
    pendentes.current.delete(chave);
    if (recibo.result !== "applied") {
      void consulta.revalidar();
      throw new Error(recibo.message ?? "A imagem mudou em outro lugar. Confira e tente de novo.");
    }
    await consulta.revalidar();
  }
  async function aplicar(arquivo: File, foco: FocoDaCapa) {
    if (!porta?.enviar) throw new Error("A escolha da imagem não está disponível neste aparelho.");
    const id = await porta.enviar(arquivo);
    await guardar({ image_id: id, focus_x: foco.x, focus_y: foco.y });
    dialogo.current?.close();
  }
  async function restaurar() {
    definirOcupado(true);
    definirErro("");
    try {
      await guardar({ image_id: null, focus_x: 5000, focus_y: 5000 });
    } catch (falha) {
      definirErro(
        falha instanceof Error ? falha.message : "Não foi possível restaurar a paisagem.",
      );
    } finally {
      definirOcupado(false);
    }
  }
  return (
    <div className="conta-capa-ajuste">
      <h3>Imagem do Painel</h3>
      <p>Padrão da conta</p>
      {!porta?.enviar && <p>Para trocar a imagem, use a versão web por enquanto.</p>}
      {consulta.erro && <p role="alert">Não foi possível carregar a imagem do Painel.</p>}
      {erro && <p role="alert">{erro}</p>}
      <div className="conta-recorte-acoes">
        <Botao
          ref={acionador}
          type="button"
          variante="contorno"
          disabled={!porta?.enviar || !consulta.dados || ocupado}
          onClick={() => definirAberto(true)}
        >
          Escolher imagem do Painel
        </Botao>
        {consulta.dados?.cover.image_id && (
          <Botao type="button" variante="texto" disabled={ocupado} onClick={() => void restaurar()}>
            Restaurar paisagem original
          </Botao>
        )}
      </div>
      {aberto && acionador.current && (
        <Dialogo
          ref={dialogo}
          aria-label="Imagem do Painel"
          acionador={acionador.current}
          onClose={() => definirAberto(false)}
          onCancel={(evento) => {
            if (enviando) evento.preventDefault();
          }}
        >
          <DialogoCabecalho>
            <h2>Imagem do Painel</h2>
          </DialogoCabecalho>
          <DialogoCorpo>
            <RecorteDaCapa
              aplicar={aplicar}
              cancelar={() => dialogo.current?.close()}
              aoOcupar={definirEnviando}
            />
          </DialogoCorpo>
        </Dialogo>
      )}
    </div>
  );
}
