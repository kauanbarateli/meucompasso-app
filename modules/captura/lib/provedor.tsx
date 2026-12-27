/** Capturar de qualquer tela: a janela, o atalho e o aviso com Desfazer. */

import type { Comando } from "@app/cliente/dados";
import { useCliente, useRevalidar } from "@app/cliente/interface";
import { Botao, Icone } from "@app/ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { respostaCapturas } from "../contrato.ts";
import { CONSULTAS, desfazerConversao, editar, excluir } from "./comandos.ts";
import { avisoDeJaConvertida, type DestinoNaTela, destinoQueJaHavia } from "./destinos.ts";
import { useEnvio } from "./envio.ts";
import { type Feito, JanelaDeCaptura, type Modo } from "./janela.tsx";

export interface Aviso {
  texto: string;
  erro?: boolean;
  desfazer?: { comando: Comando; feito: string; consultas: readonly string[] };
  /** Onde conferir o que já estava gravado. */
  conferir?: string | undefined;
  /** Para onde o foco volta quando o aviso sai. */
  origem?: HTMLElement | null | undefined;
}

interface PortasDaCaptura {
  destinos: readonly DestinoNaTela[];
  abrir(modo?: Modo, acionador?: HTMLElement | null): void;
  avisar(aviso: Aviso): void;
}

const Contexto = createContext<PortasDaCaptura | null>(null);

/** Nulo onde a casca não liga a captura, como antes da entrada. */
export const useCaptura = () => useContext(Contexto);

function avisoDoFeito(feito: Feito, texto: string | null, origem: HTMLElement | null): Aviso {
  const { captura, destino, modo, nesteAparelho, recusa } = feito;
  const consultas = [...CONSULTAS, ...(destino?.tipo.consultas ?? [])];
  if (recusa) {
    return { texto: `Guardada nas pendentes. Não virou o destino: ${recusa}`, erro: true, origem };
  }
  if (destino) {
    const virou = `Virou ${destino.tipo.rotulo.toLowerCase()}.`;
    return {
      // Na fila, ainda não virou nada: o aviso não diz que virou antes do envio.
      texto: nesteAparelho
        ? `Salvo neste Mac. Vira ${destino.tipo.rotulo.toLowerCase()} quando for enviado.`
        : virou,
      origem,
      ...(!destino.tipo.semDesfazer && {
        desfazer: {
          comando: desfazerConversao(
            { id: captura.id, version: captura.version + 1 },
            { type: destino.tipo.tipo, id: destino.id },
          ),
          feito: "Conversão desfeita. A captura voltou para as pendentes.",
          consultas,
        },
      }),
    };
  }
  const salvo = nesteAparelho ? "Salvo neste Mac." : "Captura salva.";
  // Do que já existia, desfazer devolve o texto: excluir levaria o que não nasceu aqui.
  if (modo === "editar" || feito.jaHavia !== undefined) {
    const anterior = modo === "editar" ? texto : feito.jaHavia;
    // Na edição, a captura vem com a versão de antes; a que já havia, com a de depois.
    const version = captura.version + (modo === "editar" ? 1 : 0);
    return {
      texto: salvo,
      origem,
      ...(typeof anterior === "string" &&
        anterior !== captura.text && {
          desfazer: {
            comando: editar(
              { id: captura.id, version },
              { text: { seen: captura.text, next: anterior } },
            ),
            feito: "Edição desfeita.",
            consultas,
          },
        }),
    };
  }
  return {
    texto: salvo,
    origem,
    desfazer: { comando: excluir(captura), feito: "Captura excluída.", consultas },
  };
}

const escrevendo = (alvo: EventTarget | null) =>
  alvo instanceof HTMLElement &&
  (alvo.isContentEditable || alvo.matches("input, textarea, select"));

export function ProvedorDeCaptura({
  destinos,
  flutuante = false,
  children,
}: {
  destinos: readonly DestinoNaTela[];
  /** Nas telas sem o botão no cabeçalho, ele fica no canto. */
  flutuante?: boolean;
  children: ReactNode;
}) {
  const [aberta, setAberta] = useState<{
    modo: Modo;
    acionador: HTMLElement | null;
    numero: number;
  } | null>(null);
  const [aviso, setAviso] = useState<(Aviso & { numero: number }) | null>(null);
  const numeros = useRef(0);
  const revalidar = useRevalidar();
  const { dados: porta, navegacao } = useCliente();
  const { emOrdem, enviando } = useEnvio();

  const abrir = useCallback((modo: Modo = { tipo: "nova" }, acionador?: HTMLElement | null) => {
    const foco = document.activeElement;
    const origem = acionador ?? (foco instanceof HTMLElement ? foco : null);
    setAviso(null);
    setAberta((atual) => atual ?? { modo, acionador: origem, numero: ++numeros.current });
  }, []);
  const avisar = useCallback((novo: Aviso) => setAviso({ ...novo, numero: ++numeros.current }), []);

  // Só dentro do aplicativo e só fora de um campo; com uma janela aberta, ela é quem manda.
  useEffect(() => {
    const atalho = (evento: globalThis.KeyboardEvent) => {
      if (!evento.altKey || !evento.shiftKey || evento.ctrlKey || evento.metaKey) return;
      if (evento.code !== "KeyC" || evento.repeat || escrevendo(evento.target)) return;
      if (document.querySelector("dialog[open]")) return;
      evento.preventDefault();
      abrir();
    };
    document.addEventListener("keydown", atalho);
    return () => document.removeEventListener("keydown", atalho);
  }, [abrir]);

  /** O aviso diz o destino que a captura tem, e não o que acabou de ser escolhido. */
  async function avisarDoFeito(feito: Feito, antes: string | null, origem: HTMLElement | null) {
    const { captura, destino, nesteAparelho, recusa, naoGravado } = feito;
    if (destino && !nesteAparelho && !recusa) {
      const real = await porta
        .consultar("capturas", { id: captura.id })
        // Sem nada gravado agora, o que houver lá é de antes, mesmo com o identificador pedido.
        .then((lido) =>
          destinoQueJaHavia(respostaCapturas.parse(lido), captura.id, naoGravado ? "" : destino.id),
        )
        // Sem a leitura, vale o que o recibo confirmou.
        .catch(() => null);
      if (real || naoGravado) {
        avisar({
          ...avisoDeJaConvertida(destinos, destino.tipo, real?.type, naoGravado),
          origem,
        });
        return;
      }
    }
    avisar(avisoDoFeito(feito, antes, origem));
  }

  function fecharAviso(origem: HTMLElement | null | undefined) {
    setAviso(null);
    if (origem?.isConnected) origem.focus();
  }

  async function desfazer(atual: Aviso) {
    const { desfazer: volta, origem } = atual;
    if (!volta) return;
    const resultado = await emOrdem([volta.comando]);
    if (!resultado) return;
    revalidar(volta.consultas);
    if (origem?.isConnected) origem.focus();
    avisar(
      resultado.tipo === "nao_entrou"
        ? { texto: resultado.mensagem, erro: true, origem }
        : { texto: volta.feito, origem },
    );
  }

  return (
    <Contexto.Provider value={{ destinos, abrir, avisar }}>
      {children}
      {flutuante && (
        <Botao
          className="captura-flutuante"
          aria-keyshortcuts="Alt+Shift+C"
          onClick={(evento) => abrir({ tipo: "nova" }, evento.currentTarget)}
        >
          <Icone nome="mais" /> Capturar
        </Botao>
      )}
      {aberta && (
        <JanelaDeCaptura
          key={aberta.numero}
          modo={aberta.modo}
          destinos={destinos}
          acionador={aberta.acionador}
          aoFeito={(feito) => {
            const antes = aberta.modo.tipo === "editar" ? aberta.modo.captura.text : null;
            revalidar([...CONSULTAS, ...(feito.destino?.tipo.consultas ?? [])]);
            void avisarDoFeito(feito, antes, aberta.acionador);
          }}
          aoFechar={() => {
            // Sem recibo, a gravação pode ter acontecido: a tela confere ao fechar.
            revalidar(CONSULTAS);
            setAberta((atual) => (atual?.numero === aberta.numero ? null : atual));
          }}
        />
      )}
      {/* Sem papel: a região fica sempre na página, e um "alert" vazio se confundiria com os das telas. */}
      <p className="leitor" aria-live="polite" aria-atomic="true">
        {aviso?.texto}
      </p>
      {aviso && (
        <div className={`aviso captura-aviso aviso--${aviso.erro ? "erro" : "sucesso"}`}>
          <Icone nome={aviso.erro ? "erro" : "concluido"} className="aviso-icone" />
          <span aria-hidden="true">{aviso.texto}</span>
          {aviso.conferir && (
            <a
              className="botao botao--texto"
              href={aviso.conferir}
              onClick={(evento) => {
                if (evento.button !== 0 || evento.metaKey || !aviso.conferir) return;
                evento.preventDefault();
                setAviso(null);
                navegacao.irPara(aviso.conferir);
              }}
            >
              Conferir
            </a>
          )}
          {aviso.desfazer && (
            <Botao variante="texto" carregando={enviando} onClick={() => void desfazer(aviso)}>
              Desfazer
            </Botao>
          )}
          <Botao
            variante="texto"
            aria-label="Dispensar aviso"
            onClick={() => fecharAviso(aviso.origem)}
          >
            Dispensar
          </Botao>
        </div>
      )}
    </Contexto.Provider>
  );
}
