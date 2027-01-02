/** A tela Projetos: os cartões em andamento, as próximas entregas e a página de cada um. */
import { FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import {
  acrescentarEndereco,
  useCliente,
  useJanelaAberta,
  useProtegerRascunho,
  useRevalidar,
} from "@app/cliente/interface";
import { enviarLote, podeDesfazer, prepararLote } from "@app/cliente/lote";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  Bloco,
  Botao,
  Esqueleto,
  Icone,
  type NomeIcone,
  Selecao,
  TelaEstado,
} from "@app/ui";
import { ConfirmarExclusao } from "@app/ui/confirmar-exclusao";
import { MenuDeContexto } from "@app/ui/menu-de-contexto";
import { BarraDeLote, contagemDoLote, useSelecaoMultipla } from "@app/ui/selecao-multipla";
import { type ComponentType, useEffect, useRef, useState } from "react";
import { fraseDoProgresso } from "../dominio.ts";
import { useAbrirDestino } from "./abrir.ts";
import {
  type JanelaDeRetorno,
  type ProjetoNaLista,
  type ProjetosLidos,
  useMateriaisRecentes,
  useProjetos,
} from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { ProjetosExcluidos } from "./excluidas.tsx";
import { useArmazenamentoDaCapa, usePortaDaCapa } from "./imagem.tsx";
import { JanelaDaCapa } from "./janela-da-capa.tsx";
import { JanelaDoNome } from "./janelas.tsx";
import { LinhaDeTarefa } from "./linhas.tsx";
import { useProjetosNoMac } from "./no-mac.tsx";
import { PaginaDoProjeto } from "./pagina.tsx";
import { AvisoDeFalha, Cartao } from "./pecas.tsx";
import { contagemDeProjetos } from "./textos.ts";
import { useAcoesDaTarefa } from "./usar-tarefas.ts";

export const ENDERECO = "/projetos";

const noEndereco = () =>
  typeof location === "undefined" ? null : new URLSearchParams(location.search).get("projeto");

/** O endereço guarda só o identificador do projeto aberto. */
function useProjetoAberto() {
  const { navegacao } = useCliente();
  const local = useProjetosNoMac();
  const noMac = !!local;
  const [aberto, setAberto] = useState<string | null>(null);
  useEffect(() => {
    if (noMac) return;
    const ler = () => setAberto(noEndereco());
    ler();
    window.addEventListener("popstate", ler);
    return () => window.removeEventListener("popstate", ler);
  }, [noMac]);
  function abrir(id: string | null) {
    acrescentarEndereco(navegacao, id ? `${ENDERECO}?projeto=${id}` : ENDERECO);
    setAberto(id);
  }
  return local ? { aberto: local.projeto, abrir: local.abrir } : { aberto, abrir };
}

interface Excluido {
  id: string;
  nome: string;
  version: number;
}

export type PropostaDeEstudos = ComponentType<{
  projeto: string | null;
  nomeInicial: string;
  aoFechar: () => void;
  aoCriar: (id: string | null) => void;
}>;

export function TelaProjetos({
  Proposta,
  Retorno,
}: {
  Proposta?: PropostaDeEstudos;
  Retorno?: JanelaDeRetorno;
}) {
  const { aberto, abrir } = useProjetoAberto();
  const [excluidas, mostrarExcluidas] = useState(false);
  const local = useProjetosNoMac();
  const [excluido, setExcluido] = useState<Excluido | null>(null);
  const [proposta, setProposta] = useState<{ projeto: string; nome: string } | null>(null);
  const [revisao, setRevisao] = useState(0);
  const { enviar, enviando, falha } = useEnvio();
  async function desfazer() {
    if (!excluido) return;
    const recibo = await enviar({
      command: "restaurarProjeto",
      entity_id: excluido.id,
      observed_version: excluido.version,
      changes: { deleted: { seen: true, next: false } },
    });
    if (recibo) setExcluido(null);
  }
  return (
    <div className="projetos">
      {local && excluidas ? (
        <ProjetosExcluidos
          voltar={() => {
            mostrarExcluidas(false);
            requestAnimationFrame(() =>
              document.querySelector<HTMLElement>("#projetos [data-excluidas]")?.focus(),
            );
          }}
        />
      ) : aberto ? (
        <PaginaDoProjeto
          key={`${aberto}-${revisao}`}
          id={aberto}
          Retorno={Retorno}
          proporCurso={Proposta ? (id, nome) => setProposta({ projeto: id, nome }) : undefined}
          voltar={() => abrir(null)}
          aoExcluir={(projeto) => {
            setExcluido(projeto);
            abrir(null);
          }}
        />
      ) : (
        <Todos
          verExcluidas={() => {
            setExcluido(null);
            mostrarExcluidas(true);
          }}
          abrir={abrir}
          permiteEstudos={!!Proposta}
          aoCriar={(id, nome, estudos) => {
            abrir(id);
            if (estudos && Proposta) setProposta({ projeto: id, nome });
          }}
        />
      )}
      {proposta && Proposta && (
        <Proposta
          projeto={proposta.projeto}
          nomeInicial={proposta.nome}
          aoFechar={() => setProposta(null)}
          aoCriar={() => {
            setProposta(null);
            setRevisao((atual) => atual + 1);
          }}
        />
      )}
      <div className="projetos-desfazer">
        {excluido && (
          <>
            <span role="status">Projeto “{excluido.nome}” excluído.</span>
            <Botao variante="suave" disabled={enviando} onClick={() => void desfazer()}>
              Desfazer
            </Botao>
            <Botao
              variante="texto"
              className="botao-icone"
              aria-label="Dispensar"
              onClick={() => setExcluido(null)}
            >
              <Icone nome="fechar" />
            </Botao>
            {falha && (
              <span role="alert" className="erro">
                {falha}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Todos({
  verExcluidas,
  abrir,
  permiteEstudos,
  aoCriar,
}: {
  verExcluidas: () => void;
  abrir: (id: string) => void;
  permiteEstudos: boolean;
  aoCriar: (id: string, nome: string, estudos: boolean) => void;
}) {
  const { dados: consultados, erro, tentarDeNovo } = useProjetos();
  const local = useProjetosNoMac();
  const foco = local?.foco;
  const carregado = Boolean(consultados);
  useEffect(() => {
    if (!foco || !carregado) return;
    const alvo = document.querySelector<HTMLElement>(
      `#projetos [data-projeto="${CSS.escape(foco)}"]`,
    );
    (alvo ?? document.querySelector<HTMLElement>("#projetos h1"))?.focus();
  }, [foco, carregado]);
  const janelaDoNovo = useJanelaAberta<HTMLElement>();
  const ultimo = useRef<ProjetosLidos | undefined>(undefined);
  if (consultados) ultimo.current = consultados;
  const dados = consultados ?? (janelaDoNovo.aberta ? ultimo.current : undefined);
  const semPermissao = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  // Uma recusa explícita também invalida o que a tela ainda guardava da última leitura.
  if (semPermissao)
    return (
      <TelaEstado
        titulo="Sem permissão"
        descricao={
          local
            ? "Não foi possível acessar os projetos."
            : "Esta conta não pode ver os projetos aqui."
        }
        icone="permissao"
      />
    );
  if (!dados) {
    return erro ? (
      <AvisoDeFalha
        texto={local ? "Não foi possível ler os projetos." : erro.message}
        tentar={() => void tentarDeNovo()}
      />
    ) : (
      <>
        <header className="projetos-cabecalho">
          <div>
            <h1 tabIndex={-1}>Projetos</h1>
          </div>
          <AcaoDoCabecalho />
          <Botao key="new" data-comando="projetos.novo" disabled>
            <Icone nome="mais" tamanho={16} />
            Novo projeto
          </Botao>
        </header>
        <Esqueleto rotulo="Carregando projetos…" />
      </>
    );
  }
  return (
    <>
      <header className="projetos-cabecalho">
        <div>
          <h1 tabIndex={-1}>Projetos</h1>
        </div>
        <AcaoDoCabecalho />
        {local && (
          <Botao key="trash" data-excluidas="" variante="texto" onClick={verExcluidas}>
            Excluídas
          </Botao>
        )}
        <Botao
          key="new"
          data-comando="projetos.novo"
          onClick={(evento) => janelaDoNovo.abrir(evento.currentTarget)}
        >
          <Icone nome="mais" tamanho={16} />
          Novo projeto
        </Botao>
      </header>
      {erro && (
        <AvisoDeFalha texto="Não foi possível atualizar." tentar={() => void tentarDeNovo()} />
      )}
      {!local && dados.indisponiveis?.includes("clickup") && (
        <p role="status">ClickUp indisponível</p>
      )}
      <Lidos dados={dados} abrir={abrir} reler={() => void tentarDeNovo()} />
      {janelaDoNovo.montar((novo, fechar) => (
        <JanelaDoNome
          projeto={null}
          acionador={novo}
          aoFechar={fechar}
          aoSalvar={aoCriar}
          permiteEstudos={permiteEstudos}
        />
      ))}
    </>
  );
}

function Lidos({
  dados,
  abrir,
  reler,
}: {
  dados: ProjetosLidos;
  abrir: (id: string) => void;
  reler: () => void;
}) {
  const { navegacao, dados: porta, ids, relogio, semInternet } = useCliente();
  const local = useProjetosNoMac();
  const revalidar = useRevalidar();
  const [loteEmCurso, setLoteEmCurso] = useState(false);
  const haArmazenamento = useArmazenamentoDaCapa();
  const portaDaCapa = usePortaDaCapa();
  const capa = useJanelaAberta<{ projeto: ProjetoNaLista; acionador: HTMLElement }>();
  const exclusaoEmLote = useJanelaAberta<HTMLElement>();
  const [resultadoDoLote, setResultadoDoLote] = useState<{
    texto: string;
    falhas: Array<{ id: string; texto: string }>;
    inversos: Array<{ id: string; titulo: string; versao: number }>;
  } | null>(null);
  useProtegerRascunho(loteEmCurso);
  const selecao = useSelecaoMultipla(
    dados.projetos.filter((projeto) => !projeto.arquivado).map((projeto) => projeto.id),
  );
  const [pastaAberta, definirPastaAberta] = useState<string | null>(null);

  const { concluir, enviando, falha } = useAcoesDaTarefa(() => {});
  const arquivo = useEnvio();
  async function restaurar(id: string, version: number) {
    const recibo = await arquivo.enviar({
      command: "desarquivarProjeto",
      entity_id: id,
      observed_version: version,
      changes: { archived: { seen: true, next: false } },
    });
    if (recibo) reler();
  }
  const ativos = dados.projetos.filter((projeto) => !projeto.arquivado);
  const arquivados = dados.projetos.filter((projeto) => projeto.arquivado);
  function devolverFocoDoLote(id?: string) {
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      (id ? selecao.elementos.current.get(id) : null)?.focus();
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>(".projetos-cabecalho h1")?.focus();
    });
  }
  async function arquivarSelecionados() {
    if (loteEmCurso) return;
    const trabalhos = prepararLote(
      ativos
        .filter((projeto) => selecao.escolhidos.has(projeto.id))
        .map((projeto) => ({
          titulo: projeto.nome,
          comando: {
            command: "arquivarProjeto",
            entity_id: projeto.id,
            observed_version: projeto.version,
            changes: { archived: { seen: false, next: true } },
          },
        })),
      { ids, relogio },
    );
    setLoteEmCurso(true);
    try {
      const resultado = await enviarLote(trabalhos, porta, {
        simultaneos: local || semInternet ? 1 : 4,
        ...(local ? {} : { acompanhamento: { conta: porta.conta, acao: "Lote de projetos" } }),
      });
      const naFila = resultado.falhas.filter(({ erro }) => erro instanceof FalhaGuardadaNaFila);
      setResultadoDoLote({
        texto: `${contagemDoLote(resultado.enviados.length, "projeto arquivado", "projetos arquivados")}.${naFila.length ? ` ${naFila.length} na fila deste Mac.` : ""}`,
        falhas: resultado.falhas
          .filter(({ erro }) => !(erro instanceof FalhaGuardadaNaFila))
          .map(({ trabalho }) => ({ id: trabalho.id, texto: trabalho.titulo })),
        inversos: [
          ...resultado.enviados
            .filter(({ resposta }) => podeDesfazer(resposta))
            .map(({ trabalho, resposta }) => ({
              id: trabalho.id,
              titulo: trabalho.titulo,
              versao: resposta.version ?? 0,
            })),
          ...naFila.map(({ trabalho }) => ({
            id: trabalho.id,
            titulo: trabalho.titulo,
            versao: trabalho.pedido.observed_version ?? 1,
          })),
        ],
      });
      selecao.limpar();
      devolverFocoDoLote(trabalhos[0]?.id);
      revalidar(["projetos", "projetosDasTarefas"]);
    } finally {
      setLoteEmCurso(false);
    }
  }
  async function excluirSelecionados() {
    if (loteEmCurso) return;
    const trabalhos = prepararLote(
      ativos
        .filter((projeto) => selecao.escolhidos.has(projeto.id))
        .map((projeto) => ({
          titulo: projeto.nome,
          comando: {
            command: "excluirProjeto",
            entity_id: projeto.id,
            observed_version: projeto.version,
            changes: {},
          },
        })),
      { ids, relogio },
    );
    setLoteEmCurso(true);
    try {
      const resultado = await enviarLote(trabalhos, porta, {
        simultaneos: local || semInternet ? 1 : 4,
        ...(local ? {} : { acompanhamento: { conta: porta.conta, acao: "Lote de projetos" } }),
      });
      setResultadoDoLote({
        texto: `${contagemDoLote(resultado.enviados.length, "projeto excluído", "projetos excluídos")}. As tarefas continuam onde estão.`,
        inversos: [],
        falhas: resultado.falhas.map(({ trabalho, erro }) => ({
          id: trabalho.id,
          texto:
            erro instanceof FalhaGuardadaNaFila
              ? `${trabalho.titulo}: guardado na fila deste Mac.`
              : trabalho.titulo,
        })),
      });
      selecao.limpar();
      devolverFocoDoLote(trabalhos[0]?.id);
      revalidar(["projetos", "projetosDasTarefas"]);
    } finally {
      setLoteEmCurso(false);
    }
  }
  async function desfazerProjetos() {
    if (!resultadoDoLote || loteEmCurso) return;
    const trabalhos = prepararLote(
      resultadoDoLote.inversos.map((projeto) => ({
        titulo: projeto.titulo,
        comando: {
          command: "desarquivarProjeto",
          entity_id: projeto.id,
          observed_version: projeto.versao,
          changes: { archived: { seen: true, next: false } },
        },
      })),
      { ids, relogio },
    );
    setLoteEmCurso(true);
    try {
      const resultado = await enviarLote(trabalhos, porta, {
        simultaneos: local || semInternet ? 1 : 4,
        ...(local ? {} : { acompanhamento: { conta: porta.conta, acao: "Lote de projetos" } }),
      });
      setResultadoDoLote({
        texto: `${contagemDoLote(resultado.enviados.length, "projeto desfeito", "projetos desfeitos")}.`,
        inversos: [],
        falhas: resultado.falhas.map(({ trabalho, erro }) => ({
          id: trabalho.id,
          texto:
            erro instanceof FalhaGuardadaNaFila
              ? `${trabalho.titulo}: guardado na fila deste Mac.`
              : trabalho.titulo,
        })),
      });
      devolverFocoDoLote(trabalhos[0]?.id);
      revalidar(["projetos", "projetosDasTarefas"]);
    } finally {
      setLoteEmCurso(false);
    }
  }
  return (
    <div className="projetos-blocos">
      <BarraDeLote
        texto={
          selecao.escolhidos.size
            ? contagemDoLote(
                selecao.escolhidos.size,
                "projeto selecionado",
                "projetos selecionados",
              )
            : undefined
        }
        aviso={
          !local && semInternet
            ? avisoSemServico(
                "Sem internet, as alterações entram na fila deste Mac.",
                undefined,
                "As alterações entram na fila deste Mac.",
              )
            : undefined
        }
      >
        <Botao
          variante="contorno"
          aria-label="Arquivar selecionados"
          disabled={loteEmCurso}
          onClick={() => void arquivarSelecionados()}
        >
          Arquivar
        </Botao>
        <Botao
          variante="contorno"
          aria-label="Excluir selecionados"
          disabled={loteEmCurso}
          onClick={(evento) => exclusaoEmLote.abrir(evento.currentTarget)}
        >
          Excluir
        </Botao>
        <Botao
          variante="contorno"
          onClick={() => {
            const foco = [...selecao.escolhidos][0];
            selecao.limpar();
            devolverFocoDoLote(foco);
          }}
        >
          Limpar seleção
        </Botao>
      </BarraDeLote>
      {capa.montar(({ projeto, acionador }, fechar) => (
        <JanelaDaCapa projeto={projeto} acionador={acionador} fechar={fechar} reler={reler} />
      ))}
      {exclusaoEmLote.montar((acionador, fechar) => (
        <ConfirmarExclusao
          quantidade={selecao.escolhidos.size}
          nome={selecao.escolhidos.size === 1 ? "projeto" : "projetos"}
          acionador={acionador}
          aoFechar={fechar}
          aoConfirmar={() => void excluirSelecionados()}
        />
      ))}
      <BarraDeLote texto={resultadoDoLote?.texto} falhas={resultadoDoLote?.falhas}>
        {resultadoDoLote && resultadoDoLote.inversos.length > 0 && (
          <Botao variante="contorno" disabled={loteEmCurso} onClick={() => void desfazerProjetos()}>
            Desfazer
          </Botao>
        )}
      </BarraDeLote>
      <Bloco
        titulo="Em andamento"
        icone="pastas"
        acao={<span className="projetos-contagem">{contagemDeProjetos(ativos.length)}</span>}
      >
        {ativos.length === 0 ? (
          <p className="projetos-vazio">Nenhum projeto em andamento.</p>
        ) : (
          <ul className="projetos-cartoes">
            {ativos.map((projeto) => (
              <li key={projeto.id}>
                <MenuDeContexto
                  rotulo={`Menu do projeto ${projeto.nome}`}
                  acoes={[
                    { id: "abrir", texto: "Abrir", executar: () => abrir(projeto.id) },
                    ...(local || haArmazenamento
                      ? [
                          {
                            id: "capa",
                            texto: "Escolher capa",
                            desabilitada: (!local && !portaDaCapa) || arquivo.enviando,
                            executar: (acionador: HTMLElement) =>
                              capa.abrir({ projeto, acionador }),
                          },
                        ]
                      : []),
                  ]}
                >
                  <Selecao
                    somenteCaixa
                    data-selecao-lote=""
                    rotulo={`Selecionar ${projeto.nome}`}
                    checked={selecao.escolhidos.has(projeto.id)}
                    onChange={() => {}}
                    onKeyDown={(evento) => selecao.teclado(evento, projeto.id)}
                    onClick={(evento) =>
                      selecao.escolher(projeto.id, { intervalo: evento.shiftKey, adicionar: true })
                    }
                  />
                  <Cartao
                    projeto={projeto}
                    aoAbrir={abrir}
                    selecao={selecao}
                    aberto={pastaAberta === projeto.id}
                    definirPastaAberta={definirPastaAberta}
                  />
                </MenuDeContexto>
                {projeto.descricao && (
                  <p className="projetos-cartao-descricao">{projeto.descricao}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Bloco>
      <div className="projetos-entregas-materiais">
        <Bloco
          titulo="Próximas entregas"
          icone="lista-simples"
          acao={
            <Botao
              variante="suave"
              className="botao-icone"
              aria-label="Ver todas as tarefas"
              onClick={() => navegacao.irPara("/tarefas")}
            >
              <Icone nome="seta-diagonal" tamanho={17} />
            </Botao>
          }
        >
          {dados.entregas.length === 0 ? (
            <p className="projetos-vazio">Nenhuma entrega prevista.</p>
          ) : (
            <ul className="projetos-linhas">
              {dados.entregas.map((entrega) => (
                <LinhaDeTarefa
                  key={entrega.id}
                  tarefa={entrega}
                  hoje={dados.hoje}
                  legenda={entrega.nomeDoProjeto}
                  ocupada={enviando}
                  concluir={(alvo) => void concluir(alvo)}
                />
              ))}
            </ul>
          )}
          {falha && (
            <p role="alert" className="erro">
              {falha}
            </p>
          )}
        </Bloco>
        {!local && <MateriaisRecentes />}
      </div>
      {arquivados.length > 0 && (
        <Bloco titulo="Arquivados" icone="pasta">
          <ul className="projetos-arquivados projetos-restauraveis">
            {arquivados.map((projeto) => (
              <li key={projeto.id}>
                <Botao
                  data-projeto={local ? projeto.id : undefined}
                  variante="texto"
                  onClick={() => abrir(projeto.id)}
                >
                  {projeto.nome}
                </Botao>
                <span>{fraseDoProgresso(projeto.progresso)}</span>
                <Botao
                  variante="suave"
                  disabled={arquivo.enviando}
                  onClick={() => void restaurar(projeto.id, projeto.version)}
                >
                  Restaurar
                </Botao>
              </li>
            ))}
          </ul>
          {arquivo.falha && (
            <p role="alert" className="erro">
              {arquivo.falha}
            </p>
          )}
        </Bloco>
      )}
    </div>
  );
}

function MateriaisRecentes() {
  const leitura = useMateriaisRecentes();
  const abrir = useAbrirDestino();
  return (
    <Bloco titulo="Materiais recentes" icone="arquivos">
      {leitura.erro && (
        <AvisoDeFalha
          texto="Não foi possível ler os materiais recentes."
          tentar={leitura.tentarDeNovo}
        />
      )}
      {!leitura.dados && !leitura.erro && <Esqueleto rotulo="Carregando materiais…" />}
      {leitura.dados?.materiais.length === 0 && (
        <p className="projetos-vazio">Nenhum material ligado a projetos.</p>
      )}
      <ul className="projetos-arquivados">
        {leitura.dados?.materiais.map((item) => (
          <li key={item.id} className="projetos-item">
            <a className="projetos-material" href={item.destino} onClick={abrir(item.destino)}>
              <span className="projetos-placa" aria-hidden="true">
                <Icone nome={item.icone as NomeIcone} />
              </span>
              <span className="projetos-linha-texto">
                <span className="projetos-linha-titulo">{item.titulo}</span>
                <span className="projetos-linha-legenda">
                  {item.origem} · {item.projeto}
                </span>
              </span>
              <Icone nome="avancar" tamanho={18} />
            </a>
          </li>
        ))}
      </ul>
    </Bloco>
  );
}
