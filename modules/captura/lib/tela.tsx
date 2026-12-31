/** A página das capturas: pendentes, arquivadas e o que cada convertida virou. */
import { diaCivilDe, type Fuso, type Instante, paredeDe, somarDias } from "@app/base/tempo";
import { type Comando, FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta, useRevalidar } from "@app/cliente/interface";
import { avisoSemServico, Botao, Esqueleto, Icone, TelaEstado, tituloSemServico } from "@app/ui";
import { useRef, useState } from "react";
import { type CapturaLida, respostaCapturas } from "../contrato.ts";
import { BotaoCapturar } from "./botoes.tsx";
import { CONSULTAS, desfazerConversao, editar, excluir, restaurar } from "./comandos.ts";
import type { DestinoNaTela } from "./destinos.ts";
import { useEnvio } from "./envio.ts";
import { type Aviso, useCaptura } from "./provedor.tsx";

function quando(instante: string, fuso: string | undefined, agora: Instante) {
  if (fuso) {
    const hoje = diaCivilDe(agora, fuso as Fuso);
    const [dia, hora] = paredeDe(instante as Instante, fuso as Fuso).split("T");
    if (dia === hoje) return `Hoje · ${hora}`;
    if (dia === somarDias(hoje, -1)) return `Ontem · ${hora}`;
  }
  return new Intl.DateTimeFormat("pt-BR", {
    ...(fuso && { timeZone: fuso }),
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(instante));
}

function Data({ instante, fuso }: { instante: string; fuso: string | undefined }) {
  const { relogio } = useCliente();
  return (
    <time dateTime={instante} className="captura-quando">
      {quando(instante, fuso, relogio.agora())}
    </time>
  );
}

export function TelaCapturas({ fuso }: { fuso?: string | undefined }) {
  const captura = useCaptura();
  const { navegacao, dados: porta } = useCliente();
  const revalidar = useRevalidar();
  const { emOrdem, enviando } = useEnvio();
  const titulo = useRef<HTMLHeadingElement>(null);
  const {
    dados: leitura,
    erro,
    tentarDeNovo,
  } = useConsulta("capturas", {
    mudaComDia: false,
    validar: (valor) => respostaCapturas.parse(valor),
  });
  const semPermissao = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  const dados = semPermissao ? undefined : leitura;
  /** As páginas seguintes valem para a leitura de que partiram: relida a lista, começam de novo. */
  const [antigas, setAntigas] = useState<{
    base: unknown;
    itens: CapturaLida[];
    mais: boolean;
  } | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [semPagina, setSemPagina] = useState(false);
  const seguintes = antigas && antigas.base === dados ? antigas : null;
  const pendentes = [...(dados?.pendentes ?? []), ...(seguintes?.itens ?? [])];
  const haMais = seguintes ? seguintes.mais : (dados?.mais ?? false);

  async function mostrarMais() {
    const ultima = pendentes.at(-1);
    if (!ultima || carregando) return;
    setCarregando(true);
    setSemPagina(false);
    try {
      const lida = respostaCapturas.parse(await porta.consultar("capturas", { antes: ultima.id }));
      setAntigas({
        base: dados,
        itens: [...(seguintes?.itens ?? []), ...lida.pendentes],
        mais: lida.mais,
      });
    } catch {
      setSemPagina(true);
    } finally {
      setCarregando(false);
    }
  }

  /** Grava e diz como voltar. O item sai da lista: o foco vai para o título. */
  async function agir(comando: Comando, aviso: Aviso, consultas: readonly string[] = []) {
    const resultado = await emOrdem([comando]);
    if (!resultado || !captura) return;
    revalidar([...CONSULTAS, ...consultas]);
    titulo.current?.focus();
    captura.avisar(
      resultado.tipo === "nao_entrou" ? { texto: resultado.mensagem, erro: true } : aviso,
    );
  }

  const arquivar = (item: CapturaLida, arquivada: boolean) =>
    agir(editar(item, { archived: { seen: !arquivada, next: arquivada } }), {
      texto: arquivada ? "Captura arquivada." : "Captura de volta às pendentes.",
      desfazer: {
        comando: editar(
          { id: item.id, version: item.version + 1 },
          { archived: { seen: arquivada, next: !arquivada } },
        ),
        feito: "Desfeito.",
        consultas: CONSULTAS,
      },
    });

  const apagar = (item: CapturaLida) =>
    agir(excluir(item), {
      texto: "Captura excluída.",
      desfazer: {
        comando: restaurar({ id: item.id, version: item.version + 1 }),
        feito: "Captura restaurada.",
        consultas: CONSULTAS,
      },
    });

  const semInternet =
    erro instanceof FalhaDeDados &&
    (erro.codigo === "sem_internet" || erro.codigo === "sem_resposta");
  const vazia =
    dados && !dados.pendentes.length && !dados.arquivadas.length && !dados.convertidas.length;

  const destinoDe = (tipo: string): DestinoNaTela | undefined =>
    captura?.destinos.find((destino) => destino.tipo === tipo);

  return (
    <div className="capturas">
      <header className="capturas-cabecalho">
        <div>
          <h1 tabIndex={-1} ref={titulo}>
            Capturas
          </h1>
          {/* A linha já ocupa o lugar durante a leitura: sem isso, o botão ao lado desce ao chegar. */}
          <p>
            {dados
              ? `${haMais ? "Mais de " : ""}${pendentes.length} ${pendentes.length === 1 ? "pendente" : "pendentes"}`
              : "\u00a0"}
          </p>
        </div>
        {!semPermissao && <BotaoCapturar />}
      </header>

      <div className="capturas-colunas">
        <div className="capturas-listas">
          {dados && erro && (
            <div role="alert">
              <p>
                {semInternet
                  ? avisoSemServico("Sem internet. Mostrando as últimas capturas lidas.")
                  : "Não foi possível atualizar as capturas."}
              </p>
              <Botao variante="contorno" onClick={tentarDeNovo}>
                Tentar novamente
              </Botao>
            </div>
          )}
          {dados?.so_deste_aparelho && (
            <p role="status">
              {avisoSemServico(
                "Sem internet: aqui aparece só o que foi capturado neste Mac.",
                undefined,
                "Aqui aparece só o que foi capturado neste Mac.",
              )}
            </p>
          )}
          {!dados && !erro && <Esqueleto rotulo="Carregando capturas" />}
          {!dados && erro && (
            <TelaEstado
              titulo={
                semPermissao
                  ? "Sem permissão"
                  : semInternet
                    ? tituloSemServico("Sem internet")
                    : "Não foi possível abrir"
              }
              descricao={
                semPermissao
                  ? "Este acesso não pode ver as capturas."
                  : semInternet
                    ? avisoSemServico(
                        "As capturas guardadas no serviço aparecem quando a conexão voltar.",
                      )
                    : "As capturas continuam guardadas."
              }
              icone={semPermissao ? "permissao" : semInternet ? "offline" : "erro"}
            >
              {!semPermissao && (
                <Botao variante="contorno" onClick={tentarDeNovo}>
                  Tentar novamente
                </Botao>
              )}
            </TelaEstado>
          )}
          {vazia && (
            <TelaEstado
              titulo="Nada pendente"
              descricao="O que você capturar aparece aqui até você decidir o destino."
              icone="concluido"
            />
          )}

          {dados && dados.pendentes.length > 0 && (
            <section aria-label="Pendentes">
              <h2>Para organizar</h2>
              <ul>
                {pendentes.map((item) => (
                  <li key={item.id} className="captura-pendente">
                    <button
                      type="button"
                      className="captura-converter"
                      aria-label="Converter"
                      title="Converter"
                      aria-describedby={`captura-${item.id}`}
                      onClick={(evento) =>
                        captura?.abrir({ tipo: "converter", captura: item }, evento.currentTarget)
                      }
                    >
                      <Icone nome="arquivo" tamanho={19} />
                      <span id={`captura-${item.id}`}>
                        <span className="captura-texto">{item.text}</span>
                        <Data instante={item.created_at} fuso={fuso} />
                      </span>
                      <Icone nome="avancar" tamanho={16} />
                    </button>
                    <div className="captura-acoes">
                      <Botao
                        variante="texto"
                        className="botao-icone"
                        aria-label="Editar"
                        title="Editar"
                        aria-describedby={`captura-${item.id}`}
                        onClick={(evento) =>
                          captura?.abrir({ tipo: "editar", captura: item }, evento.currentTarget)
                        }
                      >
                        <Icone nome="editar" tamanho={16} />
                      </Botao>
                      <Botao
                        variante="texto"
                        className="botao-icone"
                        aria-label="Arquivar"
                        title="Arquivar"
                        aria-describedby={`captura-${item.id}`}
                        disabled={enviando}
                        onClick={() => arquivar(item, true)}
                      >
                        <Icone nome="pasta" tamanho={16} />
                      </Botao>
                      <Botao
                        variante="texto"
                        aria-describedby={`captura-${item.id}`}
                        disabled={enviando}
                        onClick={() => apagar(item)}
                      >
                        Excluir
                      </Botao>
                    </div>
                  </li>
                ))}
              </ul>
              {haMais && (
                <Botao
                  variante="contorno"
                  carregando={carregando}
                  onClick={() => void mostrarMais()}
                >
                  Mostrar mais
                </Botao>
              )}
              {semPagina && <p role="alert">Não foi possível carregar as mais antigas.</p>}
            </section>
          )}

          {dados && dados.arquivadas.length > 0 && (
            <section aria-labelledby="capturas-arquivadas">
              <h2 id="capturas-arquivadas">Arquivadas</h2>
              <ul>
                {dados.arquivadas.map((item) => (
                  <li key={item.id}>
                    <p className="captura-texto">{item.text}</p>
                    <Data instante={item.created_at} fuso={fuso} />
                    <div className="captura-acoes">
                      <Botao
                        variante="texto"
                        disabled={enviando}
                        onClick={() => arquivar(item, false)}
                      >
                        Desarquivar
                      </Botao>
                      <Botao variante="texto" disabled={enviando} onClick={() => apagar(item)}>
                        Excluir
                      </Botao>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {dados && dados.convertidas.length > 0 && (
            <section aria-labelledby="capturas-convertidas">
              <h2 id="capturas-convertidas">Convertidas</h2>
              <ul>
                {dados.convertidas.map((item) => {
                  const destino = destinoDe(item.destination.type);
                  const { title } = item.destination;
                  return (
                    <li key={item.id}>
                      <p className="captura-texto">{item.text}</p>
                      <Data instante={item.created_at} fuso={fuso} />
                      <p>
                        {title === null ? (
                          (destino?.excluido ?? "O que ela virou foi excluído.")
                        ) : (
                          <>
                            Virou {destino?.rotulo.toLowerCase() ?? "outro registro"}:{" "}
                            <a
                              href={destino?.endereco}
                              onClick={(evento) => {
                                if (!destino || evento.button !== 0 || evento.metaKey) return;
                                evento.preventDefault();
                                navegacao.irPara(destino.endereco);
                              }}
                            >
                              {/* Sem permissão de ler o destino, o título não vem. */}
                              {title || (destino?.rotulo ?? "Abrir")}
                            </a>
                          </>
                        )}
                      </p>
                      {title !== null && !destino?.semDesfazer && (
                        <div className="captura-acoes">
                          <Botao
                            variante="texto"
                            disabled={enviando}
                            onClick={() =>
                              agir(
                                desfazerConversao(item, item.destination),
                                {
                                  texto: "Conversão desfeita. A captura voltou para as pendentes.",
                                },
                                destino?.consultas,
                              )
                            }
                          >
                            Desfazer conversão
                          </Botao>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
        {dados && captura && captura.destinos.length > 0 && (
          <section className="capturas-destinos" aria-labelledby="capturas-destinos">
            <h2 id="capturas-destinos">Destinos</h2>
            <ul>
              {captura.destinos.map((destino) => (
                <li key={destino.tipo}>
                  <a
                    href={destino.endereco}
                    onClick={(evento) => {
                      if (
                        evento.button !== 0 ||
                        evento.metaKey ||
                        evento.ctrlKey ||
                        evento.altKey ||
                        evento.shiftKey
                      )
                        return;
                      evento.preventDefault();
                      navegacao.irPara(destino.endereco);
                    }}
                  >
                    <Icone nome={destino.icone} tamanho={19} />
                    <span>
                      {destino.rotulo}
                      <span className="captura-quando">
                        {destino.campos.length
                          ? destino.campos
                              .slice(0, 2)
                              .map((campo) => campo.rotulo)
                              .join(" · ")
                          : "Usa o texto da captura"}
                      </span>
                    </span>
                    <Icone nome="avancar" tamanho={16} />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
