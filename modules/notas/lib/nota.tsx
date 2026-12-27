/** A nota aberta: caderno, título, situação do salvamento e o editor. */
import { useHistoricoDaJanela } from "@app/cliente/interface";
import { Botao, CampoEscolha, Icone } from "@app/ui";
import { type ComponentType, useEffect, useId, useRef, useState } from "react";
import { LIMITES } from "../contrato.ts";
import {
  type Documento,
  emUmaLinha,
  lerDocumento,
  pertoDoLimite,
  textoDoDocumento,
} from "../dominio.ts";
import type { Edicao } from "./edicoes.ts";
import { Editor } from "./editor.tsx";
import type { Situacao } from "./salvamento.ts";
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
};

/** Na tela estreita, o voltar do navegador devolve a lista. */
export function VoltaDaNota({ aoFechar }: { aoFechar: () => void }) {
  const fechar = useHistoricoDaJanela({ aoFechar });
  return (
    <Botao variante="texto" className="nota-voltar" onClick={fechar}>
      Voltar às notas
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
  aoMudarDeCaderno,
  aoExcluir,
  aoArquivar,
  aoVerAtual,
  aoGuardarAParte,
  aoComparar,
}: {
  edicao: Edicao;
  /** O nome do caderno em que ela está. */
  nome: string;
  cadernos: readonly { id: string; name: string }[];
  alteradaEm: string | null;
  agora: () => string;
  fuso: string | undefined;
  extras: readonly ExtraDaNota[];
  aoMudarDeCaderno: (destino: string | null) => void;
  aoExcluir: () => void;
  aoArquivar: () => void;
  /** Joga fora o que não entrou e abre a versão do serviço. */
  aoVerAtual: () => void;
  /** O texto recusado está guardado: é hora de comparar. */
  aoGuardarAParte: () => void;
  /** Só quando há duas versões esperando escolha. */
  aoComparar?: (() => void) | undefined;
}) {
  const base = useId();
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
  // O editor lê o documento ao montar; o que se digita depois é dele.
  const [inicial] = useState(() => {
    const lido = lerDocumento(rascunho.content);
    return "documento" in lido ? lido.documento : (JSON.parse(rascunho.content) as Documento);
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

  // Uma vez por mudança: "Salvando" não é anunciado a cada pausa de quem escreve.
  useEffect(() => {
    if (situacao !== "salvando") setAnunciado(SITUACOES[situacao]);
  }, [situacao]);

  useEffect(() => {
    if (guardadaAParte) comparar.current();
  }, [guardadaAParte]);

  useEffect(() => {
    if (salvamento.versao() === null) tituloRef.current?.focus();
  }, [salvamento]);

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
      <div className="nota-cabecalho">
        <Icone nome="biblioteca" />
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
        {!nova && (
          <Botao variante="texto" onClick={aoArquivar}>
            {edicao.arquivada ? "Desarquivar" : "Arquivar"}
          </Botao>
        )}
        <Botao variante="texto" onClick={aoExcluir}>
          Excluir nota
        </Botao>
      </div>
      {!nova && extras.map(({ id, Acao }) => <Acao key={id} nota={{ id: salvamento.id }} />)}
      <label htmlFor={`${base}-titulo`} className="leitor">
        Título
      </label>
      <input
        id={`${base}-titulo`}
        ref={tituloRef}
        className="nota-titulo"
        placeholder="Nota sem título"
        autoComplete="off"
        maxLength={LIMITES.titulo}
        value={rascunho.title}
        onChange={(evento) =>
          salvamento.digitar({
            ...salvamento.rascunho(),
            title: emUmaLinha(evento.currentTarget.value),
          })
        }
      />
      <p className="nota-situacao">
        {alteradaEm && <span>{quando(alteradaEm, agora(), fuso)}</span>}
        {(!nova || salvamento.pendente()) && <span>{SITUACOES[situacao]}</span>}
        <span role="status" className="leitor">
          {anunciado}
        </span>
      </p>
      {problema && (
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
          {problema.tipo === "mudou" && (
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
      {!problema && pertoDoLimite(rascunho.content) && (
        <p className="nota-problema" role="status">
          Esta nota está perto do limite de tamanho. Continue em outra para não perder o salvamento.
        </p>
      )}
      <Editor
        documento={inicial}
        rotulo="Texto da nota"
        aoMudar={(content) => salvamento.digitar({ ...salvamento.rascunho(), content })}
      />
    </div>
  );
}
