/**
 * O estado do envio ao lado da conta, só quando há o que dizer, e a janela com o detalhe e as
 * escolhas. A mudança é anunciada sem mover o foco.
 */
import { type Fuso, fuso as lerFuso } from "@app/base/tempo";
import { useHistoricoDoDialogo, useJanelaAberta } from "@app/cliente/interface";
import { useMinhaConta } from "@app/conta/interface";
import { RascunhoRecuperado, ResolverConflito } from "@app/tarefas/interface";
import {
  avisoSemServico,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  type NomeIcone,
  servicoDesteMac,
  tituloSemServico,
} from "@app/ui";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { CapturaPresaNaFila } from "./captura-presa.tsx";
import type { EnvioNaTela, ResumoDoEnvio, SituacaoDoEnvio, TipoDaFila } from "./envio.ts";
import { focarTitulo } from "./foco.ts";

const rotulos: Record<Exclude<SituacaoDoEnvio, "sem_internet">, string> = {
  em_dia: "Tudo enviado",
  enviando: "Enviando",
  esperando: "Esperando para enviar",
  precisa_de_voce: "Precisa de você",
};

const rotulo = (situacao: SituacaoDoEnvio) =>
  situacao === "sem_internet" ? tituloSemServico("Sem internet") : rotulos[situacao];

const icones: Record<SituacaoDoEnvio, NomeIcone> = {
  em_dia: "marcado",
  sem_internet: "offline",
  enviando: "sincronizando",
  esperando: "repetir",
  precisa_de_voce: "aviso",
};

const NOMES_DA_PRESA = {
  captura: { uma: "Uma captura", ver: "a captura" },
  nota: { uma: "Uma nota", ver: "a nota" },
  projeto: { uma: "Um projeto", ver: "o projeto" },
};

const contadas = (n: number) => (n === 1 ? "1 mudança" : `${n} mudanças`);

export function fraseDoEnvio({ situacao, esperando }: ResumoDoEnvio): string {
  const espera = esperando === 1 ? "espera" : "esperam";
  if (situacao === "sem_internet") {
    if (!esperando)
      return avisoSemServico(
        "Sem internet. Nada espera para sair.",
        undefined,
        "Nada espera para sair.",
      );
    const oque = servicoDesteMac() ? "o serviço deste Mac ligar" : "a internet";
    return `${contadas(esperando)} ${espera} ${oque}.`;
  }
  if (situacao === "enviando") return `Enviando ${contadas(esperando)}.`;
  if (situacao === "esperando") return `${contadas(esperando)} ${espera} para sair.`;
  if (situacao === "precisa_de_voce") {
    const base = "Há algo esperando por você.";
    return esperando ? `${base} ${contadas(esperando)} também ${espera} para sair.` : base;
  }
  return "Tudo enviado.";
}

export function horaNaTela(momento: number | string, fuso: Fuso, agora = Date.now()): string {
  const escrever = (opcoes: Intl.DateTimeFormatOptions, quando: number) =>
    new Intl.DateTimeFormat("pt-BR", { timeZone: fuso, ...opcoes }).format(quando);
  const quando = new Date(momento).getTime();
  const dia: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit" };
  const hora = escrever({ hour: "2-digit", minute: "2-digit" }, quando);
  return escrever(dia, quando) === escrever(dia, agora) ? hora : `${escrever(dia, quando)} ${hora}`;
}

export function IndicadorDoEnvio({ envio }: { envio: EnvioNaTela }) {
  const resumo = useSyncExternalStore(envio.observar, envio.resumo, envio.resumo);
  const janela = useJanelaAberta<true>();
  // "Tudo enviado" só se anuncia a quem ouviu antes que algo esperava.
  const [houve, setHouve] = useState(false);
  const situacao = resumo?.situacao ?? "em_dia";
  if (situacao !== "em_dia" && !houve) setHouve(true);
  return (
    <>
      {/* Sempre montada: o leitor de tela só anuncia mudanças numa região que já existe. */}
      <span className="leitor" role="status" aria-label="Envio deste Mac">
        {situacao !== "em_dia" || houve ? rotulo(situacao) : ""}
      </span>
      {resumo && situacao !== "em_dia" && (
        <Botao
          variante="texto"
          className="envio-indicador"
          data-situacao={situacao}
          aria-haspopup="dialog"
          onClick={() => janela.abrir(true)}
        >
          <Icone nome={icones[situacao]} tamanho={17} />
          <span className="envio-indicador-texto">{rotulo(situacao)}</span>
        </Botao>
      )}
      {resumo &&
        janela.montar((_, fechar) => (
          <JanelaDoEnvio envio={envio} resumo={resumo} aoFechar={fechar} />
        ))}
    </>
  );
}

type Vista =
  | { tipo: "resumo" }
  | { tipo: "conflito" | "rascunho"; id: string; operacao?: string }
  | { tipo: "captura"; id: string; tipoDaFila: Exclude<TipoDaFila, "tarefa"> };

function JanelaDoEnvio({
  envio,
  resumo,
  aoFechar,
}: {
  envio: EnvioNaTela;
  resumo: ResumoDoEnvio;
  aoFechar: () => void;
}) {
  const { dados } = useMinhaConta();
  const fuso = dados?.fuso ?? lerFuso(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const nome = useId();
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const noAr = useRef(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [vista, setVista] = useState<Vista>({ tipo: "resumo" });
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    segurar: () => noAr.current,
    aoFechar,
  });
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);

  const conflito =
    vista.tipo === "conflito"
      ? // A tarefa e o projeto dela têm o mesmo identificador: a operação diz qual dos dois.
        resumo.conflitos.find(
          ({ id, operacao }) => id === vista.id && operacao === (vista.operacao ?? operacao),
        )
      : undefined;
  const rascunho =
    vista.tipo === "rascunho" ? resumo.rascunhos.find(({ id }) => id === vista.id) : undefined;
  const captura =
    vista.tipo === "captura"
      ? resumo.capturas.find(
          ({ id, tipoDaFila }) => id === vista.id && (tipoDaFila ?? "captura") === vista.tipoDaFila,
        )
      : undefined;
  const noResumo = !conflito && !rascunho && !captura;
  // De volta ao resumo, o foco vai ao título: o controle em que estava saiu da tela.
  const jaSaiu = useRef(false);
  useEffect(() => {
    if (!noResumo) jaSaiu.current = true;
    else if (jaSaiu.current && titulo.current) focarTitulo(titulo.current);
  }, [noResumo]);

  function voltar() {
    setErro(null);
    setVista({ tipo: "resumo" });
  }

  async function escolher(acao: () => Promise<void>) {
    noAr.current = true;
    setOcupado(true);
    setErro(null);
    try {
      await acao();
      voltar();
    } catch {
      setErro("Não foi possível salvar a escolha. Confira os valores e tente de novo.");
    } finally {
      noAr.current = false;
      setOcupado(false);
    }
  }

  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={nome}
      className="envio-janela"
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <DialogoCabecalho>
        <h2 id={nome} ref={titulo} tabIndex={-1}>
          Envio deste Mac
        </h2>
        <Botao
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          onClick={fechar}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>
        {conflito ? (
          <ResolverConflito
            key={conflito.operacao}
            conflito={conflito}
            fuso={fuso}
            ocupado={ocupado}
            erro={erro}
            aoSalvar={(escolhas) => void escolher(() => envio.resolverConflito(conflito, escolhas))}
            aoVoltar={voltar}
          />
        ) : rascunho ? (
          <RascunhoRecuperado
            key={rascunho.id}
            rascunho={rascunho}
            tituloConhecido={rascunho.titulo ?? undefined}
            fuso={fuso}
            ocupado={ocupado}
            erro={erro}
            aoCriarDeNovo={(campos) => void escolher(() => envio.criarDeNovo(rascunho.id, campos))}
            aoDescartar={() => void escolher(() => envio.descartarRascunho(rascunho.id))}
            aoVoltar={voltar}
          />
        ) : captura ? (
          <CapturaPresaNaFila
            key={captura.id}
            presa={captura}
            ocupado={ocupado}
            erro={erro}
            aoDescartar={() =>
              void escolher(() =>
                envio.descartarRascunho(captura.id, captura.tipoDaFila ?? "captura"),
              )
            }
            aoVoltar={voltar}
          />
        ) : (
          <DetalheDoEnvio resumo={resumo} fuso={fuso} aoAbrir={setVista} />
        )}
      </DialogoCorpo>
      <DialogoRodape hidden={!noResumo}>
        <Botao onClick={envio.tentarAgora} carregando={resumo.situacao === "enviando"}>
          Tentar agora
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}

export function DetalheDoEnvio({
  resumo,
  fuso,
  aoAbrir,
}: {
  resumo: ResumoDoEnvio;
  fuso: Fuso;
  aoAbrir: (vista: Exclude<Vista, { tipo: "resumo" }>) => void;
}) {
  const { conflitos, rascunhos, paradas, ultimaLeitura, proximaTentativa, situacao } = resumo;
  const marcas = resumo.marcasParadas ?? 0;
  const compromissos = resumo.compromissosParados ?? 0;
  const { capturas } = resumo;
  return (
    <div className="envio-detalhe">
      <p>{fraseDoEnvio(resumo)}</p>
      <dl>
        <div>
          <dt>Última atualização</dt>
          <dd>{ultimaLeitura ? horaNaTela(ultimaLeitura, fuso) : "Ainda não houve"}</dd>
        </div>
        {situacao !== "em_dia" && proximaTentativa !== null && (
          <div>
            <dt>Próxima tentativa</dt>
            <dd>{horaNaTela(proximaTentativa, fuso)}</dd>
          </div>
        )}
      </dl>
      {(conflitos.length > 0 || rascunhos.length > 0 || capturas.length > 0) && (
        <ul className="envio-escolhas" aria-label="O que espera você">
          {conflitos.map(({ id, titulo, operacao }) => (
            <li key={operacao}>
              <span>
                <strong>{titulo}</strong> mudou nos dois aparelhos.
              </span>
              <Botao
                variante="suave"
                aria-label={`Escolher o que fica em ${titulo}`}
                onClick={() => aoAbrir({ tipo: "conflito", id, operacao })}
              >
                Escolher
              </Botao>
            </li>
          ))}
          {rascunhos.map(({ id, titulo }) => (
            <li key={id}>
              <span>
                <strong>{titulo ?? "Uma tarefa"}</strong> foi excluída em outro lugar.
              </span>
              <Botao
                variante="suave"
                aria-label={`Ver o que você escreveu em ${titulo ?? "uma tarefa excluída"}`}
                onClick={() => aoAbrir({ tipo: "rascunho", id })}
              >
                Ver
              </Botao>
            </li>
          ))}
          {capturas.map(({ id, texto, emConflito, sobre, tipoDaFila }) => (
            <li key={`${tipoDaFila ?? "captura"}~${id}`}>
              <span>
                <strong>{NOMES_DA_PRESA[sobre ?? "captura"].uma}</strong>{" "}
                {emConflito ? "mudou nos dois aparelhos." : "não saiu deste Mac."}
              </span>
              <Botao
                variante="suave"
                aria-label={`Ver ${NOMES_DA_PRESA[sobre ?? "captura"].ver} que não saiu${
                  texto ? `: ${texto.slice(0, 60)}` : ""
                }`}
                onClick={() =>
                  aoAbrir({ tipo: "captura", id, tipoDaFila: tipoDaFila ?? "captura" })
                }
              >
                Ver
              </Botao>
            </li>
          ))}
        </ul>
      )}
      {compromissos > 0 && (
        <p>
          {compromissos === 1 ? "1 compromisso pede" : `${compromissos} compromissos pedem`} atenção
          na tela Agenda.
        </p>
      )}
      {paradas > 0 && (
        <p>
          {paradas === 1 ? "1 tarefa pede" : `${paradas} tarefas pedem`} atenção na lista de
          Tarefas.
        </p>
      )}
      {marcas > 0 && (
        <p>
          {marcas === 1 ? "1 marca de hábito pede" : `${marcas} marcas de hábito pedem`} atenção na
          tela Hábitos.
        </p>
      )}
    </div>
  );
}
