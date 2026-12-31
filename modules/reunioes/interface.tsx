"use client";

import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { avisoSemConcluir, Bloco, Botao, Campo, Grupo, Icone, Radio, TelaEstado } from "@app/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  type BlocoDaLeitura,
  type CabecalhoDaLeitura,
  cabecalhoDaLeitura,
  paginaDaLeitura,
  respostaConexoesDeTranscricao,
  respostaDeCandidatosDeTranscricao,
  respostaRegrasDeTranscricao,
} from "./contrato.ts";
import { OrigemDaReuniao } from "./lib/origem-da-tarefa.tsx";
import { Resumo } from "./lib/resumo-interface.tsx";
import { Sugestoes, TarefaDaFala } from "./lib/sugestoes-interface.tsx";
import "./lib/leitura.css";

type Fala = Extract<BlocoDaLeitura, { kind: "fala" }>;
type Linha = Fala | Extract<BlocoDaLeitura, { kind: "lacuna" }>;

function reunir(blocos: readonly BlocoDaLeitura[]): Linha[] {
  const linhas: Linha[] = [];
  for (const bloco of blocos) {
    if (bloco.kind === "fala" && bloco.part > 0) {
      const anterior = linhas.at(-1);
      if (anterior?.kind !== "fala" || anterior.id !== bloco.id || anterior.part + 1 !== bloco.part)
        throw new Error("Trechos da fala fora de ordem.");
      anterior.text += bloco.text;
      anterior.part = bloco.part;
    } else linhas.push({ ...bloco });
  }
  for (const linha of linhas) {
    if (linha.kind === "fala" && linha.part + 1 !== linha.parts)
      throw new Error("Fala incompleta.");
  }
  return linhas;
}

function tempo(ms: number) {
  const segundos = Math.floor(ms / 1000);
  const hora = Math.floor(segundos / 3600);
  const minuto = Math.floor((segundos % 3600) / 60);
  const segundo = String(segundos % 60).padStart(2, "0");
  return hora ? `${hora}:${String(minuto).padStart(2, "0")}:${segundo}` : `${minuto}:${segundo}`;
}

const SITUACAO = {
  provisional: "Falante provisório",
  suggested: "Nome sugerido por voz",
  confirmed: "Nome confirmado",
} as const;
const MARCAS = {
  inaudible: "Trecho inaudível",
  overlap: "Falas sobrepostas",
  uncertainVoice: "Voz incerta: a identificação pode estar incorreta.",
} as const;

/** No detalhe de uma tarefa nascida de uma reunião, a fala de onde ela veio. */
export const reuniaoDaTarefa = { id: "origem-da-reuniao", Acao: OrigemDaReuniao };

type AcaoDaFala = (fala: Fala) => ReactNode;

function Item({
  linha,
  pessoas,
  acao,
}: {
  linha: Linha;
  pessoas: CabecalhoDaLeitura["speakers"];
  acao: AcaoDaFala;
}) {
  if (linha.kind === "lacuna")
    return (
      <li className="transcricao-lacuna">
        {linha.gapKind === "missing" ? "Trecho ausente" : "Gravação interrompida"} ·{" "}
        {tempo(linha.startMs)}–{tempo(linha.endMs)}
      </li>
    );
  const pessoa = pessoas.find(({ id }) => id === linha.speakerId);
  const nome = pessoa?.label ?? "Falante não identificado";
  return (
    <li className="transcricao-fala" id={`fala-${linha.id}`} tabIndex={-1}>
      <Icone nome="perfil" className="transcricao-icone" />
      <div className="transcricao-texto">
        <div className="transcricao-pessoa">
          <strong>{nome}</strong>
          <span aria-hidden="true">·</span>
          <time>{tempo(linha.startMs)}</time>
          <small
            className="transcricao-situacao"
            data-situacao={pessoa?.labelStatus ?? "provisional"}
          >
            {pessoa ? SITUACAO[pessoa.labelStatus] : "Identidade indisponível"}
          </small>
        </div>
        {linha.flags.length > 0 && (
          <p className="transcricao-marcas">
            {linha.flags.map((marca) => MARCAS[marca]).join(" · ")}
          </p>
        )}
        <p className="transcricao-conteudo">{linha.text}</p>
        {acao(linha)}
      </div>
    </li>
  );
}

function Janela({
  linhas,
  pessoas,
  integral,
  acao,
}: {
  linhas: Linha[];
  pessoas: CabecalhoDaLeitura["speakers"];
  integral: boolean;
  acao: AcaoDaFala;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visivel, definirVisivel] = useState(false);
  const [altura, definirAltura] = useState(linhas.length * 90);
  useEffect(() => {
    const alvo = ref.current;
    if (!alvo || integral) return;
    if (typeof IntersectionObserver === "undefined") {
      definirVisivel(true);
      return;
    }
    const observador = new IntersectionObserver(
      ([entrada]) => {
        if (!entrada) return;
        if (!entrada.isIntersecting && alvo.firstElementChild)
          definirAltura(alvo.getBoundingClientRect().height);
        definirVisivel(entrada.isIntersecting);
      },
      { rootMargin: "500px" },
    );
    observador.observe(alvo);
    return () => observador.disconnect();
  }, [integral]);
  return (
    <div
      ref={ref}
      className="transcricao-janela"
      style={{ "--altura-janela-transcricao": integral || visivel ? undefined : `${altura}px` }}
    >
      {(integral || visivel) && (
        <ol className="transcricao-falas">
          {linhas.map((linha, indice) => (
            <Item
              key={linha.kind === "fala" ? linha.id : `lacuna-${linha.startMs}-${indice}`}
              linha={linha}
              pessoas={pessoas}
              acao={acao}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

export function TelaDeTranscricao({
  id,
  fuso,
  voltar,
  noTopo,
  falaInicial,
}: {
  id: string;
  fuso: string;
  voltar(): void;
  /** O que quem monta acrescenta sob o título. */
  noTopo?: ReactNode;
  /** A fala de quem chega pela origem de uma tarefa. */
  falaInicial?: string | null;
}) {
  const { dados: porta } = useCliente();
  const [carregada, definir] = useState<{ cabecalho: CabecalhoDaLeitura; linhas: Linha[] } | null>(
    null,
  );
  const [erro, definirErro] = useState<string | null>(null);
  const [tentativa, tentar] = useState(0);
  const [busca, buscar] = useState("");
  const [integral, mostrarIntegral] = useState(false);
  const [falaAlvo, selecionarFala] = useState<string | null>(null);
  const [porRevisar, contarPorRevisar] = useState(0);
  const abrirRevisao = useRef<(acionador: HTMLElement) => void>(() => {});
  useEffect(() => {
    if (!carregada || !falaInicial) return;
    mostrarIntegral(true);
    selecionarFala(falaInicial);
  }, [carregada, falaInicial]);
  useEffect(() => {
    if (!falaAlvo || !integral || busca) return;
    const quadro = requestAnimationFrame(() => {
      const alvo = document.getElementById(`fala-${falaAlvo}`);
      alvo?.scrollIntoView({ block: "center" });
      alvo?.focus({ preventScroll: true });
      selecionarFala(null);
    });
    return () => cancelAnimationFrame(quadro);
  }, [falaAlvo, integral, busca]);
  const lida = carregada !== null;
  useEffect(() => {
    if (!falaInicial || !lida) return;
    mostrarIntegral(true);
    selecionarFala(falaInicial);
  }, [falaInicial, lida]);
  useEffect(() => {
    let cancelada = false;
    definir(null);
    definirErro(null);
    if (tentativa > 0) buscar("");
    async function carregar() {
      try {
        // Uma revisão que chega no meio da leitura traria falas com o nome de outra pessoa:
        // cabeçalho e blocos precisam ser da mesma, senão tudo recomeça.
        for (let volta = 0; volta < 3 && !cancelada; volta++) {
          const cabecalho = cabecalhoDaLeitura.parse(
            await porta.consultar("detalheDaTranscricao", { id }),
          );
          const blocos: BlocoDaLeitura[] = [];
          let offset = 0;
          let mudou = false;
          do {
            const pagina = paginaDaLeitura.parse(
              await porta.consultar("trechosDaTranscricao", { id, offset: String(offset) }),
            );
            mudou = pagina.revision !== cabecalho.revision;
            if (mudou) break;
            blocos.push(...pagina.items);
            if (pagina.nextOffset === null) break;
            if (pagina.nextOffset <= offset) throw new Error("A leitura não avançou.");
            offset = pagina.nextOffset;
          } while (!cancelada);
          if (mudou) continue;
          if (!cancelada) definir({ cabecalho, linhas: reunir(blocos) });
          return;
        }
        if (!cancelada) definirErro("indisponivel");
      } catch (falha) {
        if (!cancelada) definirErro(falha instanceof FalhaDeDados ? falha.codigo : "indisponivel");
      }
    }
    void carregar();
    return () => {
      cancelada = true;
    };
  }, [id, porta, tentativa]);
  const filtradas = useMemo(() => {
    if (!carregada) return [];
    const termo = busca.trim().toLowerCase();
    return termo
      ? carregada.linhas.filter(
          (linha) => linha.kind === "fala" && linha.text.toLowerCase().includes(termo),
        )
      : carregada.linhas;
  }, [busca, carregada]);
  if (erro)
    return (
      <div className="transcricao">
        <TelaEstado
          titulo="Transcrição"
          icone={erro === "sem_permissao" ? "permissao" : "erro"}
          descricao={
            erro === "nao_encontrado"
              ? "Transcrição não encontrada."
              : erro === "sem_permissao" || erro === "sem_sessao"
                ? "Este acesso não permite ler a transcrição."
                : "Não foi possível carregar a transcrição."
          }
        >
          <Botao onClick={voltar} variante="contorno">
            Voltar ao Drive
          </Botao>
          {!["nao_encontrado", "sem_permissao", "sem_sessao"].includes(erro) && (
            <Botao onClick={() => tentar(tentativa + 1)}>Tentar de novo</Botao>
          )}
        </TelaEstado>
      </div>
    );
  if (!carregada)
    return (
      <div className="transcricao">
        <header className="transcricao-topo">
          <h1>Reunião</h1>
        </header>
        <p role="status">Carregando transcrição…</p>
      </div>
    );
  const { cabecalho, linhas } = carregada;
  const inicio = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: fuso,
  }).format(new Date(cabecalho.startedAt));
  const grupos: { inicio: number; linhas: Linha[] }[] = [];
  for (let i = 0; i < filtradas.length; i += 40)
    grupos.push({ inicio: i, linhas: filtradas.slice(i, i + 40) });
  const tempos = new Map(
    linhas.flatMap((linha) =>
      linha.kind === "fala" ? [[linha.id, tempo(linha.startMs)] as const] : [],
    ),
  );
  const irParaFala = (fala: string) => {
    buscar("");
    mostrarIntegral(true);
    selecionarFala(fala);
  };
  return (
    <div className="transcricao">
      <p className="transcricao-voltar">
        <Botao variante="texto" onClick={voltar}>
          <Icone nome="voltar" />
          Drive / Reuniões
        </Botao>
      </p>
      <header className="transcricao-topo">
        <div>
          <h1>Reunião</h1>
          <p>
            {cabecalho.title} · Início: <time dateTime={cabecalho.startedAt}>{inicio}</time>
          </p>
        </div>
        {porRevisar > 0 && (
          <Botao onClick={(evento) => abrirRevisao.current(evento.currentTarget)}>
            Revisar tarefas
          </Botao>
        )}
      </header>
      <div className="transcricao-grade">
        <section className="transcricao-cartao">
          <p className="transcricao-origem">
            Timbro · Duração: {tempo(cabecalho.durationMs)} · Revisão {cabecalho.revision}
          </p>
          <h2>{cabecalho.title}</h2>
          <Resumo
            id={id}
            revisao={cabecalho.revision}
            atualizarTranscricao={() => tentar((valor) => valor + 1)}
            tempos={tempos}
            irParaFala={irParaFala}
          />
          {noTopo && <div className="transcricao-projeto">{noTopo}</div>}
        </section>
        {/* Na tela estreita vem antes da transcrição, que pode ter horas de falas. */}
        <div className="transcricao-lado">
          <Sugestoes
            id={id}
            reuniao={cabecalho.title}
            revisao={cabecalho.revision}
            atualizarTranscricao={() => tentar((valor) => valor + 1)}
            tempos={tempos}
            irParaFala={irParaFala}
            abrirRevisaoRef={abrirRevisao}
            aoContar={contarPorRevisar}
          />
          <VinculoDeTranscricao id={id} />
          <Bloco titulo="Participantes">
            {cabecalho.speakers.length === 0 ? (
              <p>Nenhum falante identificado.</p>
            ) : (
              <ul className="transcricao-participantes">
                {cabecalho.speakers.map((pessoa) => (
                  <li key={pessoa.id}>
                    <Icone nome="perfil" className="transcricao-icone" />
                    <strong>{pessoa.label}</strong>
                    <span className="transcricao-situacao" data-situacao={pessoa.labelStatus}>
                      {SITUACAO[pessoa.labelStatus]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        </div>
        <Bloco titulo="Transcrição" className="transcricao-principal">
          <p className="transcricao-aviso">Só texto, sem áudio.</p>
          <Campo
            id="busca-transcricao"
            rotulo="Buscar na transcrição"
            value={busca}
            onChange={(evento) => buscar(evento.currentTarget.value)}
          />
          <div className="transcricao-ferramentas">
            <p className="transcricao-contagem">
              {filtradas.length} de {linhas.length} trechos
            </p>
            <Botao variante="texto" onClick={() => mostrarIntegral(!integral)}>
              {integral
                ? "Usar leitura por partes"
                : "Mostrar tudo para busca do navegador e leitor de tela"}
            </Botao>
          </div>
          {filtradas.length === 0 ? (
            <p>Nenhum trecho encontrado.</p>
          ) : (
            grupos.map((grupo) => (
              <Janela
                key={`${busca}-${grupo.inicio}`}
                linhas={grupo.linhas}
                pessoas={cabecalho.speakers}
                integral={integral}
                acao={(fala) => (
                  <TarefaDaFala
                    transcricao={id}
                    revisao={cabecalho.revision}
                    fala={fala.id}
                    texto={fala.text}
                  />
                )}
              />
            ))
          )}
        </Bloco>
      </div>
    </div>
  );
}

function data(valor: string | null) {
  return valor
    ? `${new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(new Date(valor))} UTC`
    : "Ainda não houve recebimento";
}

export function DispositivosDeTranscricao() {
  const cliente = useCliente();
  const consulta = useConsulta("conexoesDeTranscricao", {
    mudaComDia: false,
    validar: respostaConexoesDeTranscricao.parse,
  });
  const [escolhido, escolher] = useState<string | null>(null);
  const [ocupado, ocupar] = useState(false);
  const [mensagem, informar] = useState("");
  const pendente = useRef<{ aparelho: string; operacao: Operacao } | null>(null);

  async function encerrar(id: string) {
    if (ocupado) return;
    if (pendente.current?.aparelho !== id) {
      pendente.current = {
        aparelho: id,
        operacao: criarOperacao(
          {
            command: "encerrarConexaoDeTranscricao",
            entity_id: cliente.ids.novo(),
            observed_version: null,
            changes: { device_id: { next: id } },
          },
          cliente,
        ),
      };
    }
    ocupar(true);
    informar("");
    try {
      const recibo = await cliente.dados.enviar(pendente.current.operacao);
      pendente.current = null;
      if (recibo.result !== "applied") {
        informar(recibo.message ?? "Não foi possível encerrar a conexão.");
      } else {
        escolher(null);
        informar("Conexão encerrada. As transcrições continuam no Drive.");
      }
      await consulta.revalidar();
    } catch (causa) {
      informar(avisoSemConcluir("Sem resposta. Confira a conexão e tente novamente.", causa));
    } finally {
      ocupar(false);
    }
  }

  const proibida =
    consulta.erro instanceof FalhaDeDados &&
    ["sem_sessao", "sem_permissao"].includes(consulta.erro.codigo);
  return (
    <Bloco titulo="Dispositivos" icone="permissao">
      {consulta.erro ? (
        <p role="alert">
          {proibida
            ? "Esta sessão não pode ver os dispositivos."
            : "Não foi possível carregar os dispositivos."}
        </p>
      ) : !consulta.dados ? (
        <p role="status">Carregando dispositivos…</p>
      ) : consulta.dados.devices.length === 0 ? (
        <p>Nenhum dispositivo de transcrição conectado.</p>
      ) : (
        <ul className="lista timbro-linhas">
          {consulta.dados.devices.map((item) => (
            <li key={item.id}>
              <Icone nome="plug" />
              <div>
                <strong>{item.name}</strong>
                <p>
                  Timbro · versão {item.app_version} ·{" "}
                  {item.access_expired ? "Acesso vencido" : "Conectado"}
                </p>
                <p>Último contato: {data(item.last_contact_at)}</p>
                <p>Último recebimento nesta conta: {data(item.last_received_at)}</p>
              </div>
              {escolhido === item.id ? (
                <div className="timbro-confirmacao">
                  <p>Encerrar impede novos envios. As transcrições recebidas continuam no Drive.</p>
                  <Botao disabled={ocupado} onClick={() => void encerrar(item.id)}>
                    Confirmar encerramento
                  </Botao>
                  <Botao variante="texto" disabled={ocupado} onClick={() => escolher(null)}>
                    Cancelar
                  </Botao>
                </div>
              ) : (
                <Botao variante="contorno" onClick={() => escolher(item.id)}>
                  Encerrar conexão
                </Botao>
              )}
            </li>
          ))}
        </ul>
      )}
      {mensagem && <p role="status">{mensagem}</p>}
    </Bloco>
  );
}

/** A escolha de envio é separada da escolha de exibir o calendário na Agenda. */
export function AjustesDeTranscricao() {
  const cliente = useCliente();
  const conta = useConsulta<{ nome: string; email: string | null } | null>("minhaConta", {
    mudaComDia: false,
  });
  const dispositivos = useConsulta("conexoesDeTranscricao", {
    mudaComDia: false,
    validar: respostaConexoesDeTranscricao.parse,
  });
  const consulta = useConsulta("regrasDeTranscricao", {
    mudaComDia: false,
    validar: respostaRegrasDeTranscricao.parse,
  });
  const [ocupado, ocupar] = useState(false);
  const [mensagem, informar] = useState("");
  const pendente = useRef<{ calendario: string; operacao: Operacao } | null>(null);
  type Calendario = NonNullable<typeof consulta.dados>["calendars"][number];
  async function escolher(calendario: Calendario) {
    if (ocupado) return;
    if (pendente.current?.calendario !== calendario.calendar_id) {
      const regra = calendario.rule;
      pendente.current = {
        calendario: calendario.calendar_id,
        operacao: criarOperacao(
          regra
            ? {
                command: "alterarRegraDeTranscricao",
                entity_id: regra.id,
                observed_version: regra.version,
                changes: { enabled: { seen: regra.enabled, next: !regra.enabled } },
              }
            : {
                command: "criarRegraDeTranscricao",
                entity_id: cliente.ids.novo(),
                observed_version: null,
                changes: { calendar_id: { next: calendario.calendar_id }, enabled: { next: true } },
              },
          cliente,
        ),
      };
    }
    ocupar(true);
    informar("");
    try {
      const recibo = await cliente.dados.enviar(pendente.current.operacao);
      pendente.current = null;
      informar(
        recibo.result === "applied"
          ? "Escolha atualizada."
          : (recibo.message ?? "Não foi possível atualizar a escolha."),
      );
      await consulta.revalidar();
    } catch (causa) {
      informar(avisoSemConcluir("Sem resposta. Confira a conexão e tente novamente.", causa));
    } finally {
      ocupar(false);
    }
  }
  return (
    <div>
      <Bloco titulo="Timbro" icone="permissao">
        {dispositivos.dados?.devices.length && conta.dados ? (
          <p>
            Conta ligada: {conta.dados.nome}
            {conta.dados.email ? ` · ${conta.dados.email}` : ""}
          </p>
        ) : null}
        <p>
          Guardar transcrições autorizadas no Drive. O áudio permanece no dispositivo de origem.
        </p>
        <p>
          Mostrar um calendário na Agenda não autoriza o envio automático. Escolha cada calendário
          abaixo.
        </p>
        {consulta.erro ? (
          <p role="alert">Não foi possível carregar os calendários autorizados.</p>
        ) : !consulta.dados ? (
          <p role="status">Carregando calendários…</p>
        ) : consulta.dados.calendars.length === 0 ? (
          <p>Nenhum calendário conectado com permissão de eventos.</p>
        ) : (
          <ul className="lista timbro-linhas">
            {consulta.dados.calendars.map((calendario) => (
              <li key={calendario.calendar_id}>
                <Icone nome="calendario" />
                <div>
                  <strong>{calendario.name}</strong>
                  <p>
                    {calendario.rule?.enabled
                      ? "Envio automático autorizado"
                      : "Envio automático desligado"}
                  </p>
                  {calendario.rule?.enabled && (
                    <p>
                      {calendario.next
                        ? `Próxima reunião: ${calendario.next.title} · ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(new Date(calendario.next.starts_at))} UTC`
                        : "Nenhuma reunião nas próximas 24 horas."}
                    </p>
                  )}
                </div>
                <Botao
                  variante="contorno"
                  disabled={ocupado}
                  onClick={() => void escolher(calendario)}
                >
                  {calendario.rule?.enabled
                    ? "Desligar envio automático"
                    : "Autorizar envio automático"}
                </Botao>
              </li>
            ))}
          </ul>
        )}
        {mensagem && <p role="status">{mensagem}</p>}
      </Bloco>
    </div>
  );
}

function VinculoDeTranscricao({ id }: { id: string }) {
  const cliente = useCliente();
  const [dados, definirDados] = useState<ReturnType<
    typeof respostaDeCandidatosDeTranscricao.parse
  > | null>(null);
  const [aberto, abrir] = useState(false);
  const [erro, informar] = useState("");
  const [ocupado, ocupar] = useState(false);
  const [selecionado, selecionar] = useState("");
  const pendente = useRef<{ chave: string; operacao: Operacao } | null>(null);
  useEffect(() => {
    let ativa = true;
    void cliente.dados
      .consultar("candidatosDeVinculoDeTranscricao", { id })
      .then((valor) => {
        if (ativa) definirDados(respostaDeCandidatosDeTranscricao.parse(valor));
      })
      .catch(() => {});
    return () => {
      ativa = false;
    };
  }, [cliente.dados, id]);
  async function carregar() {
    abrir(true);
    informar("");
    try {
      definirDados(
        respostaDeCandidatosDeTranscricao.parse(
          await cliente.dados.consultar("candidatosDeVinculoDeTranscricao", { id }),
        ),
      );
    } catch {
      informar("Não foi possível consultar os eventos. Tente de novo.");
    }
  }
  async function confirmar() {
    const candidato = dados?.candidates.find(
      (item) => JSON.stringify([item.calendar_id, item.occurrence_key]) === selecionado,
    );
    if (!candidato || ocupado) return;
    const campos = {
      calendar_id: candidato.calendar_id,
      occurrence_key: candidato.occurrence_key,
      occurrence_version: candidato.occurrence_version,
      starts_at: candidato.starts_at,
      ends_at: candidato.ends_at,
    };
    if (pendente.current?.chave !== selecionado) {
      pendente.current = {
        chave: selecionado,
        operacao: criarOperacao(
          {
            command: dados?.link ? "alterarVinculoDaTranscricao" : "vincularTranscricaoAoEvento",
            entity_id: id,
            observed_version: dados?.link?.version ?? null,
            changes: Object.fromEntries(
              Object.entries(campos).map(([campo, next]) => [campo, { next }]),
            ),
          },
          cliente,
        ),
      };
    }
    ocupar(true);
    informar("");
    try {
      const recibo = await cliente.dados.enviar(pendente.current.operacao);
      pendente.current = null;
      if (recibo.result === "applied") {
        if (dados)
          definirDados({
            ...dados,
            link: {
              calendar_id: candidato.calendar_id,
              occurrence_key: candidato.occurrence_key,
              version: recibo.version ?? (dados.link?.version ?? 0) + 1,
            },
          });
        abrir(false);
        selecionar("");
        informar("Evento vinculado à transcrição.");
      } else informar(recibo.message ?? "Não foi possível vincular o evento.");
    } catch (causa) {
      informar(avisoSemConcluir("Sem resposta. Confira a conexão e tente novamente.", causa));
    } finally {
      ocupar(false);
    }
  }
  return (
    <Bloco titulo="Evento">
      {dados?.link && (
        <p>
          Evento vinculado:{" "}
          {dados.candidates.find(
            (item) =>
              item.calendar_id === dados.link?.calendar_id &&
              item.occurrence_key === dados.link?.occurrence_key,
          )?.title ?? "evento indisponível"}
          .
        </p>
      )}
      {!aberto ? (
        <Botao variante="contorno" onClick={() => void carregar()}>
          Escolher evento
        </Botao>
      ) : !dados && !erro ? (
        <p role="status">Carregando eventos…</p>
      ) : (
        <>
          {dados?.candidates.length === 0 && <p>Nenhum evento próximo encontrado.</p>}
          {dados && dados.candidates.length > 0 && (
            <Grupo className="transcricao-eventos">
              <legend>Escolha um evento ou não vincule nenhum</legend>
              {dados.candidates.map((item) => {
                const chave = JSON.stringify([item.calendar_id, item.occurrence_key]);
                return (
                  <Radio
                    key={chave}
                    rotulo={`${item.title} · ${item.calendar_name} · ${new Intl.DateTimeFormat(
                      "pt-BR",
                      {
                        dateStyle: "short",
                        timeStyle: "short",
                        timeZone: "UTC",
                      },
                    ).format(new Date(item.starts_at))} UTC`}
                    name="evento-da-transcricao"
                    value={chave}
                    checked={selecionado === chave}
                    onChange={() => selecionar(chave)}
                  />
                );
              })}
            </Grupo>
          )}
          <div className="transcricao-acoes">
            <Botao
              variante="contorno"
              disabled={!selecionado || ocupado}
              onClick={() => void confirmar()}
            >
              Confirmar vínculo
            </Botao>
            <Botao
              variante="texto"
              disabled={ocupado}
              onClick={() => {
                abrir(false);
                selecionar("");
              }}
            >
              {dados?.link ? "Cancelar" : "Não vincular"}
            </Botao>
          </div>
        </>
      )}
      {erro && <p role="status">{erro}</p>}
      {aberto && erro && (
        <Botao variante="texto" onClick={() => void carregar()}>
          Tentar de novo
        </Botao>
      )}
    </Bloco>
  );
}
