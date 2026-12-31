import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useJanelaAberta } from "@app/cliente/interface";
import {
  avisoSemServico,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  semResposta,
} from "@app/ui";
import { type FocoDaCapa, RecorteDaCapa } from "@app/ui/recorte-de-imagem";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { respostaDaCapa } from "../contrato.ts";
import { gravuraDaConta } from "./capa-gravuras.ts";
import { type PortaDeRecorteNativo, RecorteNativo } from "./recorte-nativo.tsx";
import "./capa.css";

export interface PortaDaCapa {
  enviar?(arquivo: File): Promise<string>;
  recorteNativo?: PortaDeRecorteNativo;
  guardarMiniatura?(
    imagem: string,
    transferencia: string,
    versao: number,
    foco: FocoDaCapa,
  ): Promise<void>;
  ler(id: string, sinal: AbortSignal): Promise<string>;
}
const ContextoDaCapa = createContext<PortaDaCapa | null>(null);

/** Abre a janela quando ela nasce: cada pedido monta uma, e a que fechou não volta a abrir. */
function AbrirAoNascer({ dialogo }: { dialogo: RefObject<HTMLDialogElement | null> }) {
  useEffect(() => {
    dialogo.current?.showModal();
  }, [dialogo]);
  return null;
}

export function ProvedorDeCapaDoPainel({
  porta,
  children,
}: {
  porta: PortaDaCapa;
  children: ReactNode;
}) {
  return <ContextoDaCapa.Provider value={porta}>{children}</ContextoDaCapa.Provider>;
}
function useCapa(somenteServico = false) {
  return useConsulta("capaDoPainel", {
    somenteServico,
    validade: 60_000,
    mudaComDia: false,
    validar(valor: unknown) {
      const resultado = respostaDaCapa.safeParse(valor);
      if (!resultado.success)
        throw new FalhaDeDados("formato_invalido", "Não foi possível ler a imagem do Painel.");
      // A resposta antiga deduz a disponibilidade pela foto guardada. Isso não autoriza o envio.
      if (somenteServico && (!valor || typeof valor !== "object" || !("photo_available" in valor)))
        return { ...resultado.data, photo_available: false };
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
    // O bloco do topo recebe a mesma leitura e a mesma porta de arquivos nas duas cascas.
    porta,
    gravura: gravuraDaConta,
    consulta,
    imagem: imagem && imagem.id === imagemId ? imagem.dados : null,
    foco: consulta.dados?.cover ?? { image_id: null, focus_x: 5000, focus_y: 5000 },
  };
}

export function AjusteDaCapa() {
  const porta = useContext(ContextoDaCapa);
  const cliente = useCliente();
  const consulta = useCapa(true);
  const podeTrocar = !consulta.erro && consulta.dados?.photo_available === true;
  const janela = useJanelaAberta<true>();
  const [ocupado, definirOcupado] = useState(false);
  const [enviando, definirEnviando] = useState(false);
  const [erro, definirErro] = useState("");
  const dialogo = useRef<HTMLDialogElement>(null);
  const acionador = useRef<HTMLButtonElement>(null);
  const pendentes = useRef(new Map<string, Operacao>());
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
    return consulta.ler();
  }
  async function aplicar(arquivo: File, foco: FocoDaCapa) {
    if (!porta?.enviar) throw new Error("A escolha da imagem não está disponível neste aparelho.");
    const id = await porta.enviar(arquivo);
    await guardar({ image_id: id, focus_x: foco.x, focus_y: foco.y });
    dialogo.current?.close();
  }
  async function aplicarNativa(resultado: { id: string; transferencia: string }) {
    const foco = { x: 5000, y: 5000 };
    const atualizada = await guardar({ image_id: resultado.id, focus_x: foco.x, focus_y: foco.y });
    if (!atualizada || atualizada.cover.image_id !== resultado.id)
      throw new Error("A imagem foi enviada, mas não foi possível confirmar a capa atual.");
    try {
      await porta?.guardarMiniatura?.(
        resultado.id,
        resultado.transferencia,
        atualizada.version,
        foco,
      );
    } catch (causa) {
      const semMiniatura = "A capa foi aplicada, mas a miniatura ainda não chegou.";
      definirErro(
        semResposta(causa)
          ? avisoSemServico(
              "A capa foi aplicada, mas a miniatura não ficou disponível sem internet.",
              causa,
              semMiniatura,
            )
          : semMiniatura,
      );
    }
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
  if (!podeTrocar && !consulta.dados?.cover.image_id && !consulta.erro) return null;
  return (
    <div className="conta-capa-ajuste">
      <h3>Imagem do Painel</h3>
      <p>Padrão da conta</p>
      {podeTrocar && !porta?.enviar && !porta?.recorteNativo && (
        <p>Para trocar a imagem, use a versão web por enquanto.</p>
      )}
      {consulta.erro && <p role="alert">Não foi possível carregar a imagem do Painel.</p>}
      {erro && <p role="alert">{erro}</p>}
      <div className="conta-recorte-acoes">
        {podeTrocar && (
          <Botao
            ref={acionador}
            type="button"
            variante="contorno"
            disabled={(!porta?.enviar && !porta?.recorteNativo) || !consulta.dados || ocupado}
            onClick={() => janela.abrir(true)}
          >
            Escolher imagem do Painel
          </Botao>
        )}
        {consulta.dados?.cover.image_id && (
          <Botao type="button" variante="texto" disabled={ocupado} onClick={() => void restaurar()}>
            Restaurar paisagem original
          </Botao>
        )}
      </div>
      {janela.montar((_, fechar) => (
        <>
          <Dialogo
            ref={dialogo}
            aria-label="Imagem do Painel"
            className="conta-capa-janela"
            acionador={acionador.current}
            onClose={fechar}
            onCancel={(evento) => {
              if (enviando) evento.preventDefault();
            }}
          >
            <DialogoCabecalho>
              <h2>Imagem do Painel</h2>
            </DialogoCabecalho>
            <DialogoCorpo>
              {porta?.recorteNativo ? (
                <RecorteNativo
                  porta={porta.recorteNativo}
                  proporcao={1224 / 198}
                  aplicar={aplicarNativa}
                  cancelar={() => dialogo.current?.close()}
                  aoOcupar={definirEnviando}
                />
              ) : (
                <RecorteDaCapa
                  className="conta-capa-recorte"
                  classeAcoes="conta-recorte-acoes"
                  idArquivo="conta-capa-arquivo"
                  larguraMinima={1224}
                  mensagemMinimo="Esta imagem é pequena para o Painel. Use uma com pelo menos 1.224 px de largura."
                  larguraPrevia={1224}
                  alturaPrevia={198}
                  larguraPreviaEstreita={320}
                  aplicar={aplicar}
                  cancelar={() => dialogo.current?.close()}
                  aoOcupar={definirEnviando}
                />
              )}
            </DialogoCorpo>
          </Dialogo>
          <AbrirAoNascer dialogo={dialogo} />
        </>
      ))}
    </div>
  );
}
