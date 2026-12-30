"use client";

import { criarOperacao, type Operacao } from "@app/cliente/dados";
import {
  useCliente,
  useHistoricoDoDialogo,
  useJanelaAberta,
  useMemoriaDaConta,
} from "@app/cliente/interface";
import {
  avisoSemConcluir,
  avisoSemServico,
  Bloco,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  Selecao,
} from "@app/ui";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { respostaSugestoesDaReuniao, type SugestoesDaReuniao } from "../contrato.ts";
import "./sugestoes.css";

type Sugestao = SugestoesDaReuniao["items"][number];
type Comando = Parameters<typeof criarOperacao>[0];
interface Ajuste {
  titulo: string;
  prazo: string;
  hora: string;
}

const SITUACAO = {
  provisional: "identidade provisória",
  suggested: "identidade sugerida",
  confirmed: "identidade confirmada",
} as const;

const diaEMes = (dia: string, ano: number) => {
  const data = dia.slice(5).split("-").reverse().join("/");
  return Number(dia.slice(0, 4)) === ano ? data : `${data}/${dia.slice(0, 4)}`;
};
const quando = (prazo: string, hora: string, ano: number) =>
  prazo ? `Para ${diaEMes(prazo, ano)}${hora ? ` às ${hora}` : ""}` : "Sem prazo";
const ajusteDe = (item: Sugestao): Ajuste => ({
  titulo: item.titulo,
  prazo: item.prazo ?? "",
  hora: item.hora ?? "",
});

/** Cada pedido guarda a própria operação: repetir depois de uma resposta perdida não duplica. */
function useEnvio(guardados?: Map<string, Operacao>) {
  const cliente = useCliente();
  const locais = useRef(new Map<string, Operacao>());
  const pendentes = guardados ?? locais.current;
  return async (comando: Comando) => {
    const chave = `${comando.command}:${comando.entity_id}:${JSON.stringify(comando.changes)}`;
    const operacao = pendentes.get(chave) ?? criarOperacao(comando, cliente);
    pendentes.set(chave, operacao);
    const recibo = await cliente.dados.enviar(operacao);
    pendentes.delete(chave);
    return recibo;
  };
}

/** As janelas dos quadros 21-6893 e 21-6918: fechar passa pelo histórico. */
function JanelaDaReuniao({
  titulo,
  className = "",
  acionador,
  alternativo,
  segurar = () => false,
  aoFechar,
  rodape,
  children,
}: {
  titulo: string;
  className?: string;
  acionador: HTMLElement | null;
  /** Recebe o foco quando o botão que abriu a janela já saiu da tela. */
  alternativo: RefObject<HTMLElement | null>;
  segurar?: () => boolean;
  aoFechar: () => void;
  rodape: (fechar: () => void) => ReactNode;
  children: (fechar: () => void) => ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const { fechar, finalizar } = useHistoricoDoDialogo({ dialogoRef: ref, segurar, aoFechar });
  const pedirFechar = () => {
    if (!segurar()) fechar();
  };
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <Dialogo
      ref={ref}
      aria-labelledby={`${id}-titulo`}
      className={`reuniao-dialogo ${className}`}
      acionador={acionador}
      focoAlternativoRef={alternativo}
      onClose={finalizar}
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechar();
      }}
    >
      <DialogoCabecalho>
        <h2 id={`${id}-titulo`}>{titulo}</h2>
        <Botao
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          onClick={pedirFechar}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>{children(pedirFechar)}</DialogoCorpo>
      <DialogoRodape>{rodape(pedirFechar)}</DialogoRodape>
    </Dialogo>
  );
}

export function Sugestoes({
  id,
  reuniao,
  revisao,
  atualizarTranscricao,
  irParaFala,
  tempos,
  abrirRevisaoRef,
  aoContar,
}: {
  /** O botão do topo da reunião abre a mesma janela do bloco. */
  abrirRevisaoRef: { current: (acionador: HTMLElement) => void };
  /** Quantas sugestões há por revisar, para o topo saber se mostra o botão. */
  aoContar(total: number): void;
  id: string;
  /** O nome que a janela mostra acima das sugestões (21-6893). */
  reuniao: string;
  revisao: number;
  atualizarTranscricao(): void;
  irParaFala(id: string): void;
  tempos: ReadonlyMap<string, string>;
}) {
  const cliente = useCliente();
  const [rascunho, publicar] = useMemoriaDaConta(
    `reunioes:sugestoes:${id}`,
    () => ({
      escolhidas: new Set<string>(),
      ajustes: {} as Record<string, Ajuste>,
      pendentes: new Map<string, Operacao>(),
    }),
    (valor) =>
      valor.escolhidas.size > 0 ||
      Object.keys(valor.ajustes).length > 0 ||
      valor.pendentes.size > 0,
  );
  const enviar = useEnvio(rascunho.pendentes);
  const [dados, definir] = useState<SugestoesDaReuniao | null>(null);
  const [erro, avisar] = useState("");
  const [mensagem, informar] = useState("");
  const [ocupado, ocupar] = useState(false);
  const [tentativa, reler] = useState(0);
  const caixa = useJanelaAberta<"revisar" | "cadastradas">();
  const [recem, anotarRecem] = useState<readonly string[]>([]);
  const acionador = useRef<HTMLElement | null>(null);
  const resumo = useRef<HTMLDivElement>(null);
  const ocupadaAgora = useRef(ocupado);
  ocupadaAgora.current = ocupado;
  const aoSair = useRef<(() => void) | null>(null);
  const { escolhidas, ajustes } = rascunho;
  const escolher = (mudar: (antes: ReadonlySet<string>) => Set<string>) => {
    rascunho.escolhidas = mudar(rascunho.escolhidas);
    publicar();
  };
  const ajustar = (mudar: (antes: Readonly<Record<string, Ajuste>>) => Record<string, Ajuste>) => {
    rascunho.ajustes = mudar(rascunho.ajustes);
    publicar();
  };
  useEffect(() => {
    void tentativa;
    let cancelado = false;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    async function carregar() {
      try {
        let resposta = respostaSugestoesDaReuniao.parse(
          await cliente.dados.consultar("sugestoesDaReuniao", { id }),
        );
        // O custo exige ler a transcrição inteira: só se pede quando dá para procurar.
        if (!["gerando", "executando"].includes(resposta.status) && resposta.revision === revisao)
          resposta = respostaSugestoesDaReuniao.parse(
            await cliente.dados.consultar("sugestoesDaReuniao", { id, estimate: "1" }),
          );
        if (cancelado) return;
        definir(resposta);
        avisar("");
        if (["gerando", "executando"].includes(resposta.status))
          prazo = setTimeout(() => void carregar(), 2000);
      } catch (causa) {
        if (!cancelado)
          avisar(
            avisoSemServico("Não foi possível carregar as sugestões. Confira sua conexão.", causa),
          );
      }
    }
    void carregar();
    return () => {
      cancelado = true;
      if (prazo) clearTimeout(prazo);
    };
  }, [cliente.dados, id, revisao, tentativa]);

  /** Um comando por sugestão: cada tarefa nasce de uma escolha própria. */
  async function executar(comandos: readonly Comando[]) {
    if (ocupado || !comandos.length) return false;
    ocupar(true);
    informar("");
    const recusas: string[] = [];
    try {
      for (const comando of comandos) {
        const enviado = rascunho.ajustes[comando.entity_id];
        const recibo = await enviar(comando);
        if (recibo.result !== "applied")
          recusas.push(recibo.message ?? "A sugestão mudou. Confira novamente.");
        else {
          escolher((atual) => new Set([...atual].filter((tarefa) => tarefa !== comando.entity_id)));
          ajustar((atual) => {
            const restantes = { ...atual };
            if (restantes[comando.entity_id] === enviado) delete restantes[comando.entity_id];
            return restantes;
          });
        }
      }
      if (recusas.length) informar(recusas[0] as string);
      return !recusas.length;
    } catch (causa) {
      informar(avisoSemConcluir("Sem resposta. Confira a conexão e tente novamente.", causa));
      return false;
    } finally {
      ocupar(false);
      reler((n) => n + 1);
    }
  }

  async function cadastrar(marcadas: readonly Sugestao[]) {
    const titulos = marcadas.map((item) => (ajustes[item.tarefa] ?? ajusteDe(item)).titulo.trim());
    if (!(await executar(marcadas.map(aceite)))) return;
    anotarRecem(titulos);
    caixa.abrir("cadastradas");
  }
  /** Fecha a janela e só então segue, para o foco terminar no destino. */
  const sair = (fechar: () => void, depois: () => void) => {
    aoSair.current = depois;
    fechar();
  };
  const fecharJanela = () => {
    caixa.fechar();
    informar("");
    const depois = aoSair.current;
    aoSair.current = null;
    depois?.();
  };

  const aceite = (item: Sugestao): Comando => {
    const ajuste = ajustes[item.tarefa] ?? ajusteDe(item);
    return {
      command: "aceitarSugestao",
      entity_id: item.tarefa,
      observed_version: item.version,
      changes: {
        status: { seen: item.situacao, next: "aceita" },
        title: { seen: item.titulo, next: ajuste.titulo.trim() },
        due_on: { seen: item.prazo, next: ajuste.prazo || null },
        due_time: { seen: item.hora, next: (ajuste.prazo && ajuste.hora) || null },
      },
    };
  };
  const recusa = (item: Sugestao): Comando => ({
    command: "recusarSugestao",
    entity_id: item.tarefa,
    observed_version: item.version,
    changes: { status: { seen: item.situacao, next: "recusada" } },
  });

  const revisar = (botao: HTMLElement) => {
    acionador.current = botao;
    informar("");
    caixa.abrir("revisar");
  };
  const porRevisar = dados?.revision === revisao ? dados.items.length : 0;
  useEffect(() => aoContar(porRevisar), [aoContar, porRevisar]);
  useLayoutEffect(() => {
    abrirRevisaoRef.current = revisar;
  });

  const gerando = dados && ["gerando", "executando"].includes(dados.status);
  const permitido = dados?.availability === "disponivel";
  const marcadas = dados?.items.filter((item) => escolhidas.has(item.tarefa)) ?? [];
  const custo =
    dados?.estimated_cents === null || dados?.estimated_cents === undefined
      ? null
      : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
          dados.estimated_cents / 100,
        );
  const verFala = (fala: string, fechar?: () => void) => (
    <Botao
      variante="texto"
      onClick={() => (fechar ? sair(fechar, () => irParaFala(fala)) : irParaFala(fala))}
    >
      Ver fala {tempos.get(fala) ?? "na transcrição"}
    </Botao>
  );

  if (dados && dados.revision !== revisao)
    return (
      <Bloco titulo="Tarefas sugeridas">
        <p role="status">
          A transcrição mudou. Atualize a leitura para ver as sugestões desta revisão.
        </p>
        <Botao variante="contorno" onClick={atualizarTranscricao}>
          Atualizar transcrição
        </Botao>
      </Bloco>
    );

  return (
    <Bloco titulo="Tarefas sugeridas">
      <div ref={resumo} className="sugestoes-resumo" tabIndex={-1}>
        {!dados && !erro && <p role="status">Carregando sugestões…</p>}
        {erro && <p role="alert">{erro}</p>}
        {mensagem && !caixa.aberta && <p role="alert">{mensagem}</p>}
        {erro && (
          <Botao variante="contorno" onClick={() => reler((n) => n + 1)}>
            Tentar novamente
          </Botao>
        )}
        {dados && (
          <>
            {gerando && <p role="status">Procurando tarefas…</p>}
            {dados.status === "vazio" && <p>Nada vira tarefa sem você escolher.</p>}
            {dados.status === "falhou" && (
              <p role="status">Não foi possível procurar tarefas. Tente de novo.</p>
            )}
            {dados.status === "desatualizado" && (
              <p role="status">A transcrição mudou. Procure de novo para ver as sugestões.</p>
            )}
            {dados.status === "pronto" && !dados.items.length && (
              <p>
                {dados.sent_all
                  ? "Nenhuma tarefa nova encontrada nesta reunião."
                  : "Só as suas falas foram lidas, e não há tarefa nova nelas."}
              </p>
            )}
            {dados.items.length > 0 && (
              <>
                <p>Você escolhe quais tarefas entram na sua lista.</p>
                <p className="sugestoes-linha">
                  <Icone nome="circulo-tracejado" />
                  {dados.items.length === 1
                    ? "1 tarefa sugerida."
                    : `${dados.items.length} tarefas sugeridas.`}
                </p>
                <Botao variante="contorno" onClick={(evento) => revisar(evento.currentTarget)}>
                  Revisar e cadastrar
                </Botao>
              </>
            )}
            {dados.cadastradas.length > 0 && (
              <>
                <h3 id={`${id}-cadastradas`}>Cadastradas desta reunião</h3>
                <ul className="sugestoes" aria-labelledby={`${id}-cadastradas`}>
                  {dados.cadastradas.map((item) => (
                    <li key={item.tarefa} className="sugestao sugestao--cadastrada">
                      <Icone nome="concluido" />
                      <div>
                        <p>{item.titulo ?? "Tarefa excluída"}</p>
                        {item.mudou && <p role="status">A fala mudou desde o cadastro.</p>}
                        {item.fala && verFala(item.fala)}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!permitido && !gerando && (
              <p>
                {dados.availability === "teto_atingido"
                  ? "O limite mensal da inteligência artificial foi atingido. Você ainda pode criar a tarefa pela própria fala, na transcrição."
                  : "Sem autorização da inteligência artificial, crie a tarefa pela própria fala, na transcrição."}
              </p>
            )}
            {permitido && !gerando && custo && <p>Custo previsto: até {custo}.</p>}
            {permitido && !gerando && (
              <Botao
                variante="contorno"
                disabled={ocupado || dados.estimated_cents === null}
                onClick={() =>
                  void executar([
                    {
                      command: "procurarTarefasNaReuniao",
                      entity_id: id,
                      observed_version: null,
                      changes: {
                        revision: { next: dados.revision },
                        search_version: { next: dados.version },
                        estimated_cents: { next: dados.estimated_cents },
                      },
                    },
                  ])
                }
              >
                {dados.status === "vazio" ? "Procurar tarefas" : "Procurar de novo"}
              </Botao>
            )}
          </>
        )}
      </div>
      {dados &&
        caixa.montar((aberta) =>
          aberta === "revisar" ? (
            <JanelaDaReuniao
              titulo="Tarefas da reunião"
              className="reuniao-dialogo--revisao"
              acionador={acionador.current}
              alternativo={resumo}
              segurar={() => ocupadaAgora.current}
              aoFechar={fecharJanela}
              rodape={(fechar) => (
                <>
                  <Botao variante="texto" className="dialogo-cancelar" onClick={fechar}>
                    Cancelar
                  </Botao>
                  <Botao
                    className="dialogo-salvar"
                    disabled={ocupado || !marcadas.length}
                    onClick={() => void cadastrar(marcadas)}
                  >
                    Cadastrar tarefas
                  </Botao>
                </>
              )}
            >
              {(fechar) => (
                <>
                  <p>Sugestões da transcrição autorizada do Timbro.</p>
                  <h3>{reuniao}</h3>
                  {mensagem && <p role="alert">{mensagem}</p>}
                  {!dados.items.length && <p role="status">Nenhuma sugestão por revisar.</p>}
                  <ul className="sugestoes">
                    {dados.items.map((item) => {
                      const ajuste = ajustes[item.tarefa];
                      const lido = ajuste ?? ajusteDe(item);
                      const mudar = (parte: Partial<Ajuste>) =>
                        ajustar((atual) => ({ ...atual, [item.tarefa]: { ...lido, ...parte } }));
                      return (
                        <li key={item.tarefa} className="sugestao">
                          <Selecao
                            rotulo={lido.titulo || "Sem título"}
                            checked={escolhidas.has(item.tarefa)}
                            disabled={ocupado || !lido.titulo.trim()}
                            onChange={(evento) => {
                              const marcada = evento.currentTarget.checked;
                              escolher((atual) => {
                                const novas = new Set(atual);
                                if (marcada) novas.add(item.tarefa);
                                else novas.delete(item.tarefa);
                                return novas;
                              });
                            }}
                          />
                          <p>
                            {quando(
                              lido.prazo,
                              lido.hora,
                              new Date(cliente.relogio.agora()).getUTCFullYear(),
                            )}
                          </p>
                          <p>
                            Quem disse: {item.falante.rotulo} ({SITUACAO[item.falante.situacao]})
                          </p>
                          <blockquote>{item.trecho}</blockquote>
                          {item.situacao === "desfeita" && <p>Este cadastro foi desfeito.</p>}
                          {ajuste && (
                            <div className="sugestao-campos">
                              <Campo
                                id={`titulo-${item.tarefa}`}
                                rotulo="Título"
                                maxLength={200}
                                value={ajuste.titulo}
                                onChange={(evento) => mudar({ titulo: evento.currentTarget.value })}
                              />
                              <Campo
                                id={`prazo-${item.tarefa}`}
                                rotulo="Prazo"
                                type="date"
                                value={ajuste.prazo}
                                onChange={(evento) => mudar({ prazo: evento.currentTarget.value })}
                              />
                              <Campo
                                id={`hora-${item.tarefa}`}
                                rotulo="Hora"
                                type="time"
                                disabled={!ajuste.prazo}
                                value={ajuste.hora}
                                onChange={(evento) => mudar({ hora: evento.currentTarget.value })}
                              />
                            </div>
                          )}
                          <div className="sugestao-acoes">
                            {verFala(item.fala, fechar)}
                            {!ajuste && (
                              <Botao variante="texto" disabled={ocupado} onClick={() => mudar({})}>
                                Editar
                              </Botao>
                            )}
                            {item.situacao === "aberta" && (
                              <Botao
                                variante="texto"
                                disabled={ocupado}
                                onClick={() => void executar([recusa(item)])}
                              >
                                Recusar
                              </Botao>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </JanelaDaReuniao>
          ) : (
            <JanelaDaReuniao
              titulo="Tarefas cadastradas"
              acionador={acionador.current}
              alternativo={resumo}
              aoFechar={fecharJanela}
              rodape={(fechar) => (
                <>
                  <Botao variante="texto" className="dialogo-cancelar" onClick={fechar}>
                    Voltar à reunião
                  </Botao>
                  <a
                    className="botao botao--principal dialogo-salvar"
                    href="/tarefas"
                    onClick={(evento) => {
                      if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey)
                        return;
                      evento.preventDefault();
                      sair(fechar, () => cliente.navegacao.irPara("/tarefas"));
                    }}
                  >
                    Consultar tarefas
                  </a>
                </>
              )}
            >
              {() => (
                <>
                  <ul className="sugestoes">
                    {recem.map((titulo, indice) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: a lista não muda de ordem.
                      <li key={indice} className="sugestao">
                        {titulo}
                      </li>
                    ))}
                  </ul>
                  <p>A origem da reunião fica salva em cada tarefa.</p>
                </>
              )}
            </JanelaDaReuniao>
          ),
        )}
    </Bloco>
  );
}

/** Sem IA: a pessoa parte de uma fala, escreve a tarefa e ela fica ligada à reunião. */
export function TarefaDaFala({
  transcricao,
  revisao,
  fala,
  texto,
}: {
  transcricao: string;
  revisao: number;
  fala: string;
  texto: string;
}) {
  const cliente = useCliente();
  const [rascunho, publicar] = useMemoriaDaConta(
    `reunioes:fala:${transcricao}:${fala}`,
    () => ({
      ajuste: null as Ajuste | null,
      identificador: null as string | null,
      pendentes: new Map<string, Operacao>(),
    }),
    (valor) =>
      valor.ajuste !== null &&
      (valor.ajuste.titulo !== texto.slice(0, 200).toWellFormed() ||
        valor.ajuste.prazo !== "" ||
        valor.ajuste.hora !== "" ||
        valor.pendentes.size > 0),
  );
  const enviar = useEnvio(rascunho.pendentes);
  const ajuste = rascunho.ajuste;
  const ajustar = (valor: Ajuste | null) => {
    rascunho.ajuste = valor;
    publicar();
  };
  const [mensagem, informar] = useState("");
  const [ocupado, ocupar] = useState(false);
  const formulario = useRef<HTMLFormElement>(null);
  const aberto = ajuste !== null;
  useEffect(() => {
    if (aberto) formulario.current?.querySelector("input")?.focus();
  }, [aberto]);

  async function criar() {
    if (!ajuste || ocupado || !ajuste.titulo.trim()) return;
    rascunho.identificador ??= cliente.ids.novo();
    ocupar(true);
    informar("");
    try {
      const recibo = await enviar({
        command: "criarTarefaDaFala",
        entity_id: rascunho.identificador,
        observed_version: null,
        changes: {
          transcript: { next: transcricao },
          revision: { next: revisao },
          utterance: { next: fala },
          title: { next: ajuste.titulo.trim() },
          due_on: { next: ajuste.prazo || null },
          due_time: { next: (ajuste.prazo && ajuste.hora) || null },
        },
      });
      if (recibo.result !== "applied") {
        informar(recibo.message ?? "Não foi possível criar a tarefa.");
        return;
      }
      if (rascunho.ajuste === ajuste) {
        rascunho.identificador = null;
        rascunho.pendentes.clear();
        ajustar(null);
      }
      informar("Tarefa criada.");
    } catch (causa) {
      informar(avisoSemConcluir("Sem resposta. Confira a conexão e tente novamente.", causa));
    } finally {
      ocupar(false);
    }
  }

  return (
    <div className="tarefa-da-fala">
      {mensagem && <p role="status">{mensagem}</p>}
      {!ajuste ? (
        <Botao
          variante="texto"
          onClick={() => {
            informar("");
            ajustar({ titulo: texto.slice(0, 200).toWellFormed(), prazo: "", hora: "" });
          }}
        >
          Criar tarefa desta fala
        </Botao>
      ) : (
        <form
          ref={formulario}
          className="sugestao-campos"
          onSubmit={(evento) => {
            evento.preventDefault();
            void criar();
          }}
        >
          <Campo
            id={`titulo-da-fala-${fala}`}
            rotulo="Título da tarefa"
            maxLength={200}
            value={ajuste.titulo}
            onChange={(evento) => {
              rascunho.identificador = null;
              ajustar({ ...ajuste, titulo: evento.currentTarget.value });
            }}
          />
          <Campo
            id={`prazo-da-fala-${fala}`}
            rotulo="Prazo"
            type="date"
            value={ajuste.prazo}
            onChange={(evento) => {
              rascunho.identificador = null;
              ajustar({ ...ajuste, prazo: evento.currentTarget.value });
            }}
          />
          <Campo
            id={`hora-da-fala-${fala}`}
            rotulo="Hora"
            type="time"
            disabled={!ajuste.prazo}
            value={ajuste.hora}
            onChange={(evento) => {
              rascunho.identificador = null;
              ajustar({ ...ajuste, hora: evento.currentTarget.value });
            }}
          />
          <div className="sugestao-acoes">
            <Botao
              type="submit"
              variante="suave"
              carregando={ocupado}
              disabled={!ajuste.titulo.trim()}
            >
              Criar tarefa
            </Botao>
            <Botao
              variante="texto"
              onClick={() => {
                rascunho.identificador = null;
                rascunho.pendentes.clear();
                ajustar(null);
              }}
            >
              Cancelar
            </Botao>
          </div>
        </form>
      )}
    </div>
  );
}
