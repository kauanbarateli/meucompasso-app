import type { Comando } from "@app/cliente/dados";
import { useCliente, useConsulta, useJanelaComRascunho } from "@app/cliente/interface";
import {
  avisoSemConcluir,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  Icone,
  PerguntaDeDescarte,
} from "@app/ui";
import { useEffect, useId, useRef, useState } from "react";
import {
  CODIGOS,
  type LivroLido,
  respostaSessaoDeLeitura,
  type SessaoDeLeitura,
} from "../contrato.ts";
import { CapaImpressa } from "./capa-impressa.tsx";
import { erroDeLeitura, medidas, useEnvioDeLeitura } from "./cliente.ts";

type Sessao = NonNullable<SessaoDeLeitura>;
type Acao = { comando: Comando; terminar?: boolean };
type Livros = { livros: LivroLido[]; inicial: string; aoRegistrar: (livro: string) => void };

function Relogio({ sessao, desvio }: { sessao: Sessao; desvio: number }) {
  const [, atualizar] = useState(0);
  useEffect(() => {
    if (!sessao.started_at) return;
    const id = window.setInterval(() => atualizar((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [sessao.started_at]);
  // O intervalo só redesenha. Suspender a aba não interrompe uma leitura em andamento.
  const desde = sessao.started_at
    ? Math.max(0, Date.now() + desvio - Date.parse(sessao.started_at))
    : 0;
  const segundos = Math.floor((sessao.accumulated_ms + desde) / 1000);
  const partes = [Math.floor(segundos / 3600), Math.floor(segundos / 60) % 60, segundos % 60];
  return (
    <span role="timer" aria-label="Tempo de leitura" className="biblioteca-relogio">
      {partes.map((n) => String(n).padStart(2, "0")).join(":")}
    </span>
  );
}

function mudanca(sessao: Sessao, command: string, status: string): Comando {
  return {
    command,
    entity_id: sessao.id,
    observed_version: sessao.version,
    changes: { status: { seen: sessao.status, next: status } },
  };
}

function useSessao() {
  return useConsulta("sessaoDeLeitura", {
    validar: respostaSessaoDeLeitura.parse,
    mudaComDia: false,
    segurarEntrada: true,
  });
}

export function LeituraCronometrada(props: Livros) {
  const consulta = useSessao();
  const [acionador, abrir] = useState<HTMLButtonElement>();
  return (
    <>
      <Botao variante="contorno" onClick={(e) => abrir(e.currentTarget)}>
        <Icone nome="relogio-leitura" tamanho={16} />
        {consulta.dados?.sessao ? "Voltar à leitura" : "Iniciar leitura"}
      </Botao>
      {acionador && (
        <JanelaDeLeitura
          {...props}
          acionador={acionador}
          fechar={() => abrir(undefined)}
          consulta={consulta}
        />
      )}
    </>
  );
}

function JanelaDeLeitura({
  livros,
  inicial,
  aoRegistrar,
  acionador,
  fechar,
  consulta,
}: Livros & {
  acionador: HTMLButtonElement;
  fechar: () => void;
  consulta: ReturnType<typeof useSessao>;
}) {
  const { ids } = useCliente();
  const { enviar, pendente, enviando } = useEnvioDeLeitura();
  const janela = useRef<HTMLDialogElement>(null);
  const [escolhido, escolher] = useState(inicial);
  const [falha, avisar] = useState<string>();
  const [repetir, guardar] = useState<Acao>();
  const [relendo, reler] = useState(false);
  const [fim, encerrar] = useState<Sessao>();
  const [descarte, descartar] = useState<Sessao>();
  const [volta, confirmar] = useState(false);
  const id = useId();
  const sessao = consulta.dados?.sessao;
  const descartando = descarte && descarte.id === sessao?.id && descarte.version === sessao.version;
  const livro = livros.find((l) => l.id === escolhido) ?? livros[0];
  const ocupado = enviando || relendo;
  const bloqueado = ocupado || !!repetir;
  const minutos = fim ? String(Math.max(1, Math.round(fim.accumulated_ms / 60000))) : "";
  const pagina = useRef<HTMLInputElement>(null);
  const tempo = useRef<HTMLInputElement>(null);
  const protecao = useJanelaComRascunho({
    dialogoRef: janela,
    ocupado: () => pendente.current || relendo,
    mudou: () => !!fim && (!!pagina.current?.value || tempo.current?.value !== minutos),
    aoFechar: fechar,
  });
  useEffect(() => {
    if (!janela.current?.open) janela.current?.showModal();
  }, []);
  const passo = volta
    ? "volta"
    : descartando
      ? "descarte"
      : fim
        ? "fim"
        : (sessao?.status ?? (consulta.dados ? "escolha" : "espera"));
  useEffect(() => {
    if (passo === "espera") return;
    janela.current?.querySelector<HTMLElement>("[data-foco]")?.focus();
  }, [passo]);
  async function agir(acao: Acao) {
    if (pendente.current || relendo) return;
    const { comando, terminar } = acao;
    avisar(undefined);
    try {
      const recibo = await enviar(comando);
      if (!recibo) return;
      guardar(undefined);
      if (recibo.result !== "applied") {
        if (recibo.code === CODIGOS.confirmarVolta) {
          confirmar(true);
          return;
        }
        if (recibo.code === CODIGOS.paginaAcimaDoTotal) {
          avisar("A página não pode passar do total do livro.");
          pagina.current?.focus();
          return;
        }
        avisar(recibo.message ?? "A leitura mudou. Confira e tente de novo.");
        if (
          ![CODIGOS.leituraEmAndamento, "versao_antiga", "nao_encontrado", "invalido"].includes(
            recibo.code ?? "",
          )
        )
          return;
      }
      reler(true);
      await consulta.revalidar();
      reler(false);
      const atual = consulta.ler()?.sessao;
      if (recibo.result !== "applied") {
        descartar(undefined);
        return;
      }
      if (comando.command === "encerrarSessaoDeLeitura" && fim) {
        aoRegistrar(fim.work_id);
        protecao.salvo();
      } else if (comando.command === "descartarSessaoDeLeitura") {
        protecao.salvo();
      } else if (terminar && atual?.id === comando.entity_id && atual.status === "pausada") {
        encerrar(atual);
      }
    } catch (erro) {
      reler(false);
      guardar(acao);
      avisar(avisoSemConcluir("Sem confirmação. Confira a conexão e tente de novo.", erro));
    }
  }
  function iniciar() {
    if (!livro || sessao) return;
    void agir({
      comando: {
        command: "iniciarSessaoDeLeitura",
        entity_id: ids.novo(),
        observed_version: null,
        changes: { work_id: { next: livro.id } },
      },
    });
  }
  function pausar(terminar: boolean) {
    if (!sessao) return;
    if (sessao.status === "pausada") {
      encerrar(sessao);
      return;
    }
    void agir({ comando: mudanca(sessao, "pausarSessaoDeLeitura", "pausada"), terminar });
  }
  function salvar(recuo: boolean) {
    if (!fim || mudou || bloqueado || (volta && !recuo)) return;
    const lido = medidas(pagina.current?.value ?? "", tempo.current?.value ?? "");
    if (Number.isNaN(lido.pagina)) {
      avisar("Informe uma página inteira, a partir de zero.");
      pagina.current?.focus();
      return;
    }
    if (lido.pagina !== null && fim.page_count !== null && lido.pagina > fim.page_count) {
      avisar("A página não pode passar do total do livro.");
      pagina.current?.focus();
      return;
    }
    if (!lido.minutos) {
      avisar("Informe minutos inteiros, a partir de 1.");
      tempo.current?.focus();
      return;
    }
    const comando = mudanca(fim, "encerrarSessaoDeLeitura", "concluida");
    comando.changes.page = { seen: null, next: lido.pagina };
    if (String(lido.minutos) !== minutos)
      comando.changes.minutes = { seen: null, next: lido.minutos };
    comando.changes.confirmed_rewind = { seen: null, next: recuo };
    void agir({ comando });
  }
  const atual = fim ?? sessao ?? livro;
  const desvio =
    consulta.dados && consulta.atualizadoEm
      ? Date.parse(consulta.dados.agora) - consulta.atualizadoEm
      : 0;
  const mudou = fim && (fim.id !== sessao?.id || fim.version !== sessao.version);
  return (
    <Dialogo
      ref={janela}
      acionador={acionador}
      className="biblioteca-sessao"
      aria-label="Sessão de leitura"
      onCancel={(e) => {
        e.preventDefault();
        protecao.fechar();
      }}
      onClose={protecao.finalizar}
    >
      <DialogoCabecalho>
        <h2>Leitura</h2>
        <Botao
          variante="texto"
          className="dialogo-fechar"
          aria-label="Fechar"
          aria-disabled={ocupado}
          onClick={protecao.fechar}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      {protecao.perguntando && (
        <DialogoCorpo>
          <PerguntaDeDescarte
            continuarRef={protecao.continuarRef}
            continuar={protecao.continuar}
            descartar={protecao.descartar}
          />
        </DialogoCorpo>
      )}
      <DialogoCorpo hidden={protecao.perguntando}>
        <div className="biblioteca-leitura">
          {atual && <CapaImpressa livro={atual} />}
          {(fim || sessao) && atual && (
            <div>
              <h3>{atual.title}</h3>
              {atual.author && <p>{atual.author}</p>}
            </div>
          )}
          {fim ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                salvar(false);
              }}
              onChange={() => {
                confirmar(false);
                avisar(undefined);
              }}
            >
              <Campo
                ref={pagina}
                data-foco={volta ? undefined : ""}
                id={`${id}-pagina`}
                rotulo="Em que página você parou?"
                inputMode="numeric"
                readOnly={bloqueado}
              />
              <Campo
                ref={tempo}
                id={`${id}-tempo`}
                rotulo="Minutos lidos"
                inputMode="numeric"
                defaultValue={minutos}
                readOnly={bloqueado}
              />
              {volta && <p role="alert">O livro vai voltar páginas. Confirme para continuar.</p>}
              {mudou && !repetir && (
                <p role="alert">
                  Esta leitura mudou em outro aparelho. Feche e confira o registro.
                </p>
              )}
              <div className="biblioteca-controles">
                <Botao variante="texto" aria-disabled={ocupado} onClick={protecao.fechar}>
                  Fechar
                </Botao>
                {!mudou &&
                  !repetir &&
                  (volta ? (
                    <Botao data-foco="" aria-disabled={bloqueado} onClick={() => salvar(true)}>
                      Confirmar volta
                    </Botao>
                  ) : (
                    <Botao type="submit" aria-disabled={bloqueado}>
                      Salvar leitura
                    </Botao>
                  ))}
              </div>
            </form>
          ) : consulta.erro ? (
            <>
              <p role="alert">{erroDeLeitura(consulta.erro)}</p>
              {!repetir && <Botao onClick={consulta.tentarDeNovo}>Tentar de novo</Botao>}
            </>
          ) : !consulta.dados ? (
            <p role="status">Carregando leitura…</p>
          ) : sessao ? (
            <>
              <Relogio sessao={sessao} desvio={desvio} />
              {descartando ? (
                <>
                  <p>Descartar o tempo desta leitura?</p>
                  <div className="biblioteca-controles">
                    <Botao
                      data-foco=""
                      variante="contorno"
                      aria-disabled={bloqueado}
                      onClick={() => descartar(undefined)}
                    >
                      Manter leitura
                    </Botao>
                    <Botao
                      variante="perigo"
                      aria-disabled={bloqueado}
                      onClick={() =>
                        void agir({
                          comando: mudanca(sessao, "descartarSessaoDeLeitura", "descartada"),
                        })
                      }
                    >
                      Descartar leitura
                    </Botao>
                  </div>
                </>
              ) : (
                <>
                  <p role="status">
                    {sessao.status === "andando" ? "Leitura em andamento" : "Leitura pausada"}
                    {sessao.page !== null && ` · Página ${sessao.page}`}
                  </p>
                  <div className="biblioteca-controles">
                    {sessao.status === "andando" ? (
                      <Botao data-foco="" aria-disabled={bloqueado} onClick={() => pausar(false)}>
                        Pausar
                      </Botao>
                    ) : (
                      <Botao
                        data-foco=""
                        aria-disabled={bloqueado}
                        onClick={() =>
                          void agir({
                            comando: mudanca(sessao, "retomarSessaoDeLeitura", "andando"),
                          })
                        }
                      >
                        Retomar
                      </Botao>
                    )}
                    <Botao
                      variante="contorno"
                      aria-disabled={bloqueado}
                      onClick={() => pausar(true)}
                    >
                      Terminar
                    </Botao>
                  </div>
                  <Botao
                    variante="texto"
                    aria-disabled={bloqueado}
                    onClick={() => descartar(sessao)}
                  >
                    Descartar leitura
                  </Botao>
                </>
              )}
            </>
          ) : (
            <>
              <CampoEscolha
                id={`${id}-livro`}
                data-foco=""
                rotulo="Escolha o livro"
                value={livro?.id}
                disabled={bloqueado}
                onChange={(e) => escolher(e.currentTarget.value)}
              >
                {livros.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.title}
                    {l.author && ` · ${l.author}`}
                  </option>
                ))}
              </CampoEscolha>
              <Botao aria-disabled={bloqueado} onClick={iniciar}>
                Começar
              </Botao>
            </>
          )}
          {falha && <p role="alert">{falha}</p>}
          {repetir && (
            <Botao carregando={ocupado} onClick={() => void agir(repetir)}>
              Tentar de novo
            </Botao>
          )}
        </div>
      </DialogoCorpo>
    </Dialogo>
  );
}
