/** A nota aberta: caderno, título, situação do salvamento e o editor. */
import { useCliente, useHistoricoDaJanela } from "@app/cliente/interface";
import { AvisoDeRascunho } from "@app/cliente/rascunhos-interface";
import { Botao, Campo, CampoEscolha, Icone } from "@app/ui";
import { type ComponentType, useEffect, useId, useRef, useState } from "react";
import { LIMITES, respostaVersoes } from "../contrato.ts";
import {
  type Documento,
  emUmaLinha,
  lerDocumento,
  pertoDoLimite,
  textoDoDocumento,
} from "../dominio.ts";
import type { Edicao } from "./edicoes.ts";
import { Editor } from "./editor.tsx";
import { useRascunhoDaNota } from "./rascunho-da-nota.ts";
import type { Rascunho, Situacao } from "./salvamento.ts";
import { quando } from "./textos.ts";

/** O que quem monta acrescenta no topo da nota, como a captura de onde ela veio. */
export interface ExtraDaNota {
  id: string;
  Acao: ComponentType<{ nota: { id: string } }>;
}

const SITUACOES: Record<Situacao, string> = {
  salvando: "Salvando",
  salvo: "Salvo",
  neste_mac: "Só neste Mac",
  nao_salvo: "Não foi salvo",
  sem_confirmacao: "Sem confirmação",
};

/** Na tela estreita, o voltar do navegador devolve a lista. */
export function VoltaDaNota({ aoFechar }: { aoFechar: () => void }) {
  const fechar = useHistoricoDaJanela({ aoFechar });
  return (
    <Botao variante="texto" className="nota-voltar" onClick={fechar}>
      <Icone nome="voltar" tamanho={16} /> Voltar às notas
    </Botao>
  );
}

/** O texto corrido do que está na tela, mesmo acima do limite de guardar. */
function textoParaCopiar(titulo: string, conteudo: string) {
  const texto = textoDoDocumento(JSON.parse(conteudo) as Documento);
  return titulo.trim() ? `${titulo.trim()}\n\n${texto}` : texto;
}

export function NotaAberta({
  edicao,
  nome,
  cadernos,
  alteradaEm,
  agora,
  fuso,
  extras,
  aoVoltar,
  aoMudarDeCaderno,
  aoExcluir,
  aoArquivar,
  aoVerAtual,
  aoGuardarAParte,
  aoComparar,
  rascunhoOcupado = false,
  local = false,
}: {
  local?: boolean;
  edicao: Edicao;
  /** O nome do caderno em que ela está. */
  nome: string;
  cadernos: readonly { id: string; name: string }[];
  alteradaEm: string | null;
  agora: () => string;
  fuso: string | undefined;
  extras: readonly ExtraDaNota[];
  aoVoltar?: (() => void) | undefined;
  aoMudarDeCaderno: (destino: string | null) => void;
  aoExcluir: () => void;
  aoArquivar: () => void;
  /** Joga fora o que não entrou e abre a versão do serviço. */
  aoVerAtual: () => void;
  /** O texto recusado está guardado: é hora de comparar. */
  aoGuardarAParte: () => void;
  /** Só quando há duas versões esperando escolha. */
  aoComparar?: (() => void) | undefined;
  /** Outra nota nova, ainda por salvar, já ocupa o rascunho de nota nova. */
  rascunhoOcupado?: boolean;
}) {
  const base = useId();
  const data = alteradaEm && quando(alteradaEm, agora(), fuso);
  const { salvamento } = edicao;
  const rascunho = salvamento.rascunho();
  const situacao = salvamento.situacao();
  const problema = salvamento.problema();
  const guardadaAParte = salvamento.aParte() && !salvamento.pendente();
  const comparar = useRef(aoGuardarAParte);
  comparar.current = aoGuardarAParte;
  const nova = salvamento.versao() === null;
  const [anunciado, setAnunciado] = useState("");
  const [copiado, setCopiado] = useState("");
  const tituloRef = useRef<HTMLInputElement>(null);
  const enderecoDoLink = useRef("");
  // O editor lê o documento ao montar; o que se digita depois é dele.
  function inicial() {
    const lido = lerDocumento(rascunho.content);
    const documento =
      "documento" in lido ? lido.documento : (JSON.parse(rascunho.content) as Documento);
    return { numero: 0, documento, origem: salvamento };
  }
  const [partida, setPartida] = useState(inicial);
  if (local && partida.origem !== salvamento) setPartida(inicial());
  const { dados } = useCliente();
  /** Enquanto a escolha do rascunho espera o serviço, nada se digita: seria substituído. */
  const [conferindo, setConferindo] = useState(false);
  /** O editor é remontado com o texto retomado. */
  function mostrar(texto: Rascunho) {
    const lido = lerDocumento(texto.content);
    if ("documento" in lido) {
      setPartida(({ numero }) => ({
        numero: numero + 1,
        documento: lido.documento,
        origem: salvamento,
      }));
    }
  }
  const protegido = useRascunhoDaNota({
    salvamento,
    noRascunho: edicao.noRascunho,
    ativo: !rascunhoOcupado,
    async aoRetomar(texto, versaoVista) {
      if (versaoVista === null || versaoVista === salvamento.versao()) {
        salvamento.digitar(texto);
        mostrar(texto);
        return;
      }
      // Já guardado à parte, com o recibo perdido: não se guarda de novo.
      setConferindo(true);
      const guardadas = await dados
        .consultar("versoesDaNota", { id: salvamento.id })
        .then((valor) => respostaVersoes.parse(valor).items)
        .catch(() => null);
      setConferindo(false);
      if (guardadas?.some((v) => v.title === texto.title && v.content === texto.content)) {
        void protegido.estado.porta?.remover("detalhe-nota", salvamento.id);
        comparar.current();
        return;
      }
      mostrar(texto);
      await salvamento.retomar(texto, versaoVista);
    },
  });

  // Sair da nota, da tela ou do app grava o que falta.
  useEffect(() => {
    const gravar = () => void salvamento.salvarJa();
    const aoEsconder = () => {
      if (document.visibilityState === "hidden") gravar();
    };
    const aoReconectar = () => {
      if (salvamento.problema()?.tipo === "sem_resposta") gravar();
    };
    document.addEventListener("visibilitychange", aoEsconder);
    window.addEventListener("pagehide", gravar);
    window.addEventListener("online", aoReconectar);
    return () => {
      document.removeEventListener("visibilitychange", aoEsconder);
      window.removeEventListener("pagehide", gravar);
      window.removeEventListener("online", aoReconectar);
      gravar();
    };
  }, [salvamento]);

  /** Nota nova sem texto não está salva nem por salvar: nada a dizer, na tela ou no leitor. */
  const comSituacao = !nova || salvamento.pendente();
  // Uma vez por mudança: "Salvando" não é anunciado a cada pausa de quem escreve.
  useEffect(() => {
    if (situacao !== "salvando") setAnunciado(comSituacao ? SITUACOES[situacao] : "");
  }, [situacao, comSituacao]);

  useEffect(() => {
    if (guardadaAParte) comparar.current();
  }, [guardadaAParte]);

  const ultima = useRef<string | null>(null);
  useEffect(() => {
    if (local && ultima.current === salvamento.id) return;
    ultima.current = salvamento.id;
    if (salvamento.versao() === null) tituloRef.current?.focus();
    else {
      const painel = tituloRef.current?.closest<HTMLElement>(".notas-painel");
      if (!painel) return;
      const topo = painel.getBoundingClientRect().top;
      painel.focus({ preventScroll: local && topo >= 0 && topo < window.innerHeight / 2 });
    }
  }, [salvamento, local]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(textoParaCopiar(rascunho.title, rascunho.content));
      setCopiado("Texto copiado.");
    } catch {
      setCopiado("Não foi possível copiar. Selecione o texto e copie.");
    }
  }

  return (
    <div className="nota-aberta">
      <Editor
        key={partida.numero}
        atualizar={local}
        enderecoDoLink={enderecoDoLink}
        documento={partida.documento}
        rotulo="Texto da nota"
        parado={conferindo}
        aoMudar={(content) => salvamento.digitar({ ...salvamento.rascunho(), content })}
      >
        <div className="nota-cabecalho">
          <CampoEscolha
            id={`${base}-caderno`}
            rotulo={`Caderno da nota, agora ${nome}`}
            variante="linha"
            value={salvamento.caderno() ?? ""}
            onChange={(evento) => aoMudarDeCaderno(evento.currentTarget.value || null)}
          >
            <option value="">Notas rápidas</option>
            {cadernos.map((caderno) => (
              <option key={caderno.id} value={caderno.id}>
                {caderno.name}
              </option>
            ))}
          </CampoEscolha>
          <p className="nota-situacao">
            {data && alteradaEm && (
              <time dateTime={alteradaEm} title={data}>
                · {data.split(",")[0]}
              </time>
            )}
            {comSituacao && <span>{SITUACOES[situacao]}</span>}
            <span role="status" className="leitor">
              {anunciado}
            </span>
          </p>
        </div>
        {!nova &&
          extras
            .filter(({ id }) => id !== "projetos")
            .map(({ id, Acao }) => <Acao key={id} nota={{ id: salvamento.id }} />)}
        <Campo
          rotulo="Título"
          rotuloOculto
          id={`${base}-titulo`}
          ref={tituloRef}
          className="nota-titulo"
          placeholder="Nota sem título"
          autoComplete="off"
          maxLength={LIMITES.titulo}
          readOnly={conferindo}
          value={rascunho.title}
          onChange={(evento) =>
            salvamento.digitar({
              ...salvamento.rascunho(),
              title: emUmaLinha(evento.currentTarget.value),
            })
          }
        />
        {problema && !(local && guardadaAParte) && (
          <div className="nota-problema" role="alert">
            <p>{problema.mensagem}</p>
            {["sem_resposta", "recusado", "mudou"].includes(problema.tipo) && (
              <Botao variante="contorno" onClick={() => void salvamento.salvarJa()}>
                Tentar de novo
              </Botao>
            )}
            <Botao variante="contorno" onClick={() => void copiar()}>
              Copiar tudo
            </Botao>
            {!local && problema.tipo === "mudou" && (
              <Botao variante="texto" onClick={aoVerAtual}>
                Descartar o meu e ver a atual
              </Botao>
            )}
            <p role="status">{copiado}</p>
          </div>
        )}
        {aoComparar && !problema && (
          <div className="nota-problema" role="status">
            <p>Esta nota tem duas versões.</p>
            <Botao variante="contorno" onClick={aoComparar}>
              Comparar
            </Botao>
          </div>
        )}
        {protegido.estado.porta && protegido.grande && (
          <p className="nota-problema" role="status">
            Esta nota é grande demais para o rascunho protegido. O texto depende desta aba aberta
            até ser salvo.
          </p>
        )}
        {protegido.estado.porta &&
          !protegido.grande &&
          (protegido.estado.oferta || salvamento.pendente()) && (
            <AvisoDeRascunho estado={protegido.estado} Botao={Botao} />
          )}
        {conferindo && (
          <p className="nota-problema" role="status">
            Conferindo o rascunho guardado…
          </p>
        )}
        {!problema && pertoDoLimite(rascunho.content) && (
          <p className="nota-problema" role="status">
            Esta nota está perto do limite de tamanho. Continue em outra para não perder o
            salvamento.
          </p>
        )}
      </Editor>
      {!nova && (
        <div className="nota-relacoes">
          {extras
            .filter(({ id }) => id === "projetos")
            .map(({ id, Acao }) => (
              <Acao key={id} nota={{ id: salvamento.id }} />
            ))}
        </div>
      )}
      <div className="nota-rodape">
        {aoVoltar && <VoltaDaNota aoFechar={aoVoltar} />}
        {!nova && (
          <Botao variante="texto" onClick={aoArquivar}>
            {edicao.arquivada ? "Desarquivar" : "Arquivar"}
          </Botao>
        )}
        <Botao variante="texto" onClick={aoExcluir}>
          Excluir nota
        </Botao>
      </div>
    </div>
  );
}
