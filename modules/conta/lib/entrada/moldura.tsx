/**
 * A moldura das telas sem sessão e do primeiro acesso (quadros 102-26811 e família): o painel da
 * foto à esquerda e a coluna à direita. Na janela estreita fica só a coluna, com a marca no alto.
 */
import { focarTitulo, Icone } from "@app/ui";
import { type ReactNode, useEffect, useRef } from "react";
import horizonte from "./horizonte.webp";
import "./moldura.css";
import atento from "./personagem/atento.svg";
import curioso from "./personagem/curioso.svg";
import piscando from "./personagem/piscando.svg";
import radiante from "./personagem/radiante.svg";
import sorrindo from "./personagem/sorrindo.svg";
import tranquilo from "./personagem/tranquilo.svg";

const PERSONAGEM = { sorrindo, atento, tranquilo, piscando, curioso, radiante };
/** O site devolve um objeto na importação de um arquivo; o pacote do Mac, o endereço. */
const endereco = (arquivo: string | { src: string }) =>
  typeof arquivo === "string" ? arquivo : arquivo.src;

export type ExpressaoDoPersonagem = keyof typeof PERSONAGEM;

export interface PassoDaEntrada {
  id: string;
  nome: string;
  situacao: "feito" | "atual" | "falta";
}

export interface PainelDaEntrada {
  personagem: ExpressaoDoPersonagem;
  /** Toma o lugar do personagem no painel, como o cadeado das etapas do Cofre. */
  simbolo?: ReactNode;
  /** Uma linha por item. Com `passos`, a lista toma o lugar dela. */
  frase?: string[];
  passos?: PassoDaEntrada[];
  titulo?: string;
  texto?: string;
  /** Nas boas-vindas: só o personagem, grande, e a marca passa para a coluna. */
  destaque?: boolean;
}

export interface TopoDaEntrada {
  /** Um endereço vira link; uma função, botão. */
  voltar?: string | (() => void) | undefined;
  rotulo?: string | undefined;
  acao?: ReactNode;
}

export function MolduraDaEntrada({
  marca,
  painel,
  topo,
  progresso,
  titulo,
  explicacao,
  chave,
  rodape,
  children,
}: {
  /** A assinatura do produto. Sobre a foto, a moldura a pinta de claro. */
  marca: ReactNode;
  painel: PainelDaEntrada;
  topo?: TopoDaEntrada;
  progresso?: { atual: number; total: number };
  titulo: string;
  explicacao?: ReactNode;
  /** Mude a cada etapa dentro da mesma instância: o foco volta ao título, com o movimento dele. */
  chave?: string | undefined;
  /** O pé da coluna, como os links legais. Fica fora do conteúdo principal. */
  rodape?: ReactNode;
  children?: ReactNode;
}) {
  const cabecalho = useRef<HTMLHeadingElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a etapa nova é o que chama o foco.
  useEffect(() => {
    // Quem já está escrevendo não é interrompido.
    if (document.activeElement?.matches("input, select, textarea")) return;
    if (cabecalho.current) focarTitulo(cabecalho.current);
  }, [chave]);
  const { personagem, frase, passos, destaque, simbolo } = painel;
  const figura = endereco(PERSONAGEM[personagem]);
  const voltar = topo?.voltar;
  const seta = <Icone nome="voltar" tamanho={18} />;

  return (
    <div className={destaque ? "moldura moldura--destaque" : "moldura"}>
      <main className="moldura-principal">
        <div className="moldura-painel">
          <img className="moldura-foto" src={endereco(horizonte)} alt="" />
          {!destaque && <div className="moldura-marca">{marca}</div>}
          {passos ? (
            <ol className="moldura-passos" aria-label="Etapas">
              {passos.map((passo) => (
                <li key={passo.id} aria-current={passo.situacao === "atual" ? "step" : undefined}>
                  {passo.situacao === "feito" ? (
                    <Icone nome="concluido" tamanho={16} />
                  ) : (
                    <span className={`moldura-ponto moldura-ponto--${passo.situacao}`} />
                  )}
                  {passo.nome}
                  {passo.situacao === "feito" && <span className="leitor">, concluída</span>}
                </li>
              ))}
            </ol>
          ) : (
            frase && (
              <p className="moldura-frase">
                {frase.map((linha) => (
                  <span key={linha}>{linha} </span>
                ))}
              </p>
            )
          )}
          <div className="moldura-personagem">
            {simbolo ? (
              <span className="moldura-simbolo" aria-hidden="true">
                {simbolo}
              </span>
            ) : (
              <img src={figura} alt="" />
            )}
          </div>
          {painel.titulo && <p className="moldura-chamada">{painel.titulo}</p>}
          {painel.texto && <p className="moldura-texto">{painel.texto}</p>}
        </div>
        <div className="moldura-coluna">
          <div className="moldura-conteudo">
            <div className="moldura-alto">
              <div className="moldura-marca">{marca}</div>
              {passos &&
                (simbolo ? (
                  <span className="moldura-mini moldura-simbolo" aria-hidden="true">
                    {simbolo}
                  </span>
                ) : (
                  <img className="moldura-mini" src={figura} alt="" />
                ))}
            </div>
            {topo && (
              <div className="moldura-topo">
                {typeof voltar === "string" && (
                  <a className="moldura-voltar" href={voltar} aria-label="Voltar">
                    {seta}
                  </a>
                )}
                {typeof voltar === "function" && (
                  <button
                    type="button"
                    className="moldura-voltar"
                    onClick={voltar}
                    aria-label="Voltar"
                  >
                    {seta}
                  </button>
                )}
                {topo.rotulo && <p className="moldura-rotulo">{topo.rotulo}</p>}
                {topo.acao && <div className="moldura-acao">{topo.acao}</div>}
              </div>
            )}
            {progresso && (
              // O rótulo do topo já diz a etapa; as barras são só o desenho.
              <div className="moldura-progresso" aria-hidden="true">
                {Array.from({ length: progresso.total }, (_, i) => i + 1).map((etapa) => (
                  <span key={etapa} data-feito={etapa <= progresso.atual || undefined} />
                ))}
              </div>
            )}
            {/* A etapa nova troca só o título: os campos do formulário continuam os mesmos. */}
            <h1 key={chave} ref={cabecalho} className="moldura-titulo">
              {titulo}
            </h1>
            {explicacao && <p className="moldura-explicacao">{explicacao}</p>}
            {children}
          </div>
        </div>
      </main>
      {rodape && <div className="moldura-pe">{rodape}</div>}
    </div>
  );
}
