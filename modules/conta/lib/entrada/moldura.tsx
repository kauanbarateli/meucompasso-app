/** A entrada e o primeiro acesso compartilham a moldura e o foco de cada etapa. */
import { focarTitulo, Icone } from "@app/ui";
import { type ReactNode, useEffect, useRef } from "react";
import horizonte from "./horizonte.webp";
import dia from "./paisagem-claro.webp";
import noite from "./paisagem-escuro.webp";
import "./moldura.css";

/** O site devolve um objeto na importação de um arquivo; o pacote do Mac, o endereço. */
const endereco = (arquivo: string | { src: string }) =>
  typeof arquivo === "string" ? arquivo : arquivo.src;

export interface PassoDaEntrada {
  id: string;
  nome: string;
  situacao: "feito" | "atual" | "falta";
}

export interface PainelDaEntrada {
  /** O sinal da etapa, como o cadeado das etapas do Cofre. */
  simbolo?: ReactNode;
  /** Uma linha por item. Com `passos`, a lista toma o lugar dela. */
  frase?: string[];
  passos?: PassoDaEntrada[];
  titulo?: string;
  texto?: string;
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
  const { frase, passos, simbolo } = painel;
  const voltar = topo?.voltar;
  const seta = <Icone nome="voltar" tamanho={18} />;

  return (
    <div className="moldura">
      <main className="moldura-principal">
        <div className="moldura-painel">
          <img className="moldura-foto" loading="lazy" src={endereco(horizonte)} alt="" />
          <div className="moldura-marca">{marca}</div>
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
          {/* O espaço que sobra: o texto de baixo fica na base da foto. */}
          <div className="moldura-meio">
            {simbolo && (
              <span className="moldura-simbolo" aria-hidden="true">
                {simbolo}
              </span>
            )}
          </div>
          {painel.titulo && <p className="moldura-chamada">{painel.titulo}</p>}
          {painel.texto && <p className="moldura-texto">{painel.texto}</p>}
        </div>
        <div className="moldura-gravura" aria-hidden="true">
          <img
            className="moldura-dia"
            loading="lazy"
            src={endereco(dia)}
            width={860}
            height={264}
            alt=""
          />
          <img
            className="moldura-noite"
            loading="lazy"
            src={endereco(noite)}
            width={860}
            height={264}
            alt=""
          />
        </div>
        <div className="moldura-coluna">
          <div className="moldura-conteudo">
            <div className="moldura-alto">
              <div className="moldura-marca">{marca}</div>
              {passos && simbolo && (
                <span className="moldura-mini moldura-simbolo" aria-hidden="true">
                  {simbolo}
                </span>
              )}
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
