/**
 * As duas versões de uma nota lado a lado. A diferença é dita por texto e por sinal, além do
 * destaque, e a escolha leva a versão que foi mostrada: mudando no meio, ela é recusada e a
 * tela relê.
 */
import { useCliente, useRevalidar } from "@app/cliente/interface";
import { usePortaDeRascunhos } from "@app/cliente/rascunhos-interface";
import { Botao, Esqueleto } from "@app/ui";
import { useEffect, useId, useRef, useState } from "react";
import { respostaVersoes, type VersoesDaNota } from "../contrato.ts";
import {
  compararDocumentos,
  compararTextos,
  type LinhaComparada,
  lerDocumento,
  type Pedaco,
} from "../dominio.ts";
import { escolherVersao, useComando } from "./comandos.ts";
import { quando } from "./textos.ts";

type Escolha = "nota" | "recusada" | "duas";

const ONDE: Record<string, string> = {
  web: "Navegador",
  mac: "App do Mac",
  timbro: "Timbro",
  assistente: "Assistente",
  agente: "Agente",
  trabalho: "Serviço",
};

const FEITO: Record<Escolha, string> = {
  nota: "Ficou a versão da nota.",
  recusada: "Ficou a outra versão.",
  duas: "Agora são duas notas.",
};

function Pedacos({ pedacos }: { pedacos: readonly Pedaco[] }) {
  let posicao = 0;
  return pedacos.map(({ texto, diferente }) => {
    const chave = posicao;
    posicao += texto.length;
    return diferente ? (
      <mark key={chave} className="nota-difere">
        {texto}
      </mark>
    ) : (
      <span key={chave}>{texto}</span>
    );
  });
}

function Linha({ linha }: { linha: LinhaComparada }) {
  const marca = linha.marca === "mudou" ? "≠ Diferente" : "+ Só nesta";
  return (
    <li className="nota-linha" data-tipo={linha.tipo}>
      {linha.marca !== "igual" && <span className="nota-marca">{marca}</span>}
      <span className="nota-linha-texto">
        {(linha.tipo === "bullet_list" || linha.tipo === "ordered_list") && "• "}
        <Pedacos pedacos={linha.pedacos} />
      </span>
    </li>
  );
}

function Lado({
  nome,
  detalhe,
  titulo,
  linhas,
}: {
  nome: string;
  detalhe: string;
  titulo: readonly Pedaco[];
  linhas: readonly LinhaComparada[] | null;
}) {
  const id = useId();
  const mudouOTitulo = titulo.some(({ diferente }) => diferente);
  let posicao = 0;
  return (
    <section className="nota-lado" aria-labelledby={id}>
      <h3 id={id}>{nome}</h3>
      <p className="nota-lado-detalhe">{detalhe}</p>
      <p className="nota-lado-titulo">
        {mudouOTitulo && <span className="nota-marca">≠ Título diferente</span>}
        {titulo.length ? <Pedacos pedacos={titulo} /> : "Nota sem título"}
      </p>
      {linhas ? (
        <ul>
          {linhas.map((linha) => {
            posicao += 1;
            return <Linha key={posicao} linha={linha} />;
          })}
        </ul>
      ) : (
        <p>Este texto só abre com internet.</p>
      )}
    </section>
  );
}

const documento = (conteudo: string | null) => {
  const lido = conteudo === null ? null : lerDocumento(conteudo);
  return lido && "documento" in lido ? lido.documento : null;
};

export function Comparacao({
  id,
  marca,
  agora,
  fuso,
  aoVerNota,
  aoEscolher,
}: {
  id: string;
  /** Muda quando a lista muda: a nota pode ter sido editada enquanto se compara. */
  marca: unknown;
  agora: () => string;
  fuso: string | undefined;
  aoVerNota: () => void;
  aoEscolher: (aviso: string, restam: boolean) => void;
}) {
  const { dados: porta, ids } = useCliente();
  const revalidar = useRevalidar();
  const { enviar, enviando } = useComando();
  const [lidas, setLidas] = useState<VersoesDaNota | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [leitura, setLeitura] = useState(0);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  /** Uma nota nova por versão: repetir o pedido sem resposta não cria duas. */
  const novas = useRef(new Map<string, string>());

  useEffect(() => tituloRef.current?.focus(), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a marca e o número pedem releitura.
  useEffect(() => {
    let vigente = true;
    void porta
      .consultar("versoesDaNota", { id })
      .then((valor) => {
        if (!vigente) return;
        setLidas(respostaVersoes.parse(valor));
        setFalha(null);
      })
      .catch((erro) => {
        if (vigente)
          setFalha(erro instanceof Error ? erro.message : "Não foi possível ler as versões.");
      });
    return () => {
      vigente = false;
    };
  }, [porta, id, marca, leitura]);

  // O texto que o serviço já guardou à parte sai do rascunho, mesmo com o recibo perdido.
  const rascunhos = usePortaDeRascunhos();
  useEffect(() => {
    if (!lidas || rascunhos?.estado() !== "ligado") return;
    void rascunhos
      .ler("detalhe-nota", id)
      .then((salvo) => {
        const guardado = lidas.items.some(
          (item) => item.title === salvo?.titulo && item.content === salvo.descricao,
        );
        return guardado ? rascunhos.remover("detalhe-nota", id) : false;
      })
      .catch(() => false);
  }, [rascunhos, lidas, id]);

  const nota = lidas?.nota;
  const versao = lidas?.items[0];

  async function escolher(escolha: Escolha) {
    if (!nota || !versao || !lidas) return;
    let nova: string | null = null;
    if (escolha === "duas") {
      nova = novas.current.get(versao.id) ?? ids.novo();
      novas.current.set(versao.id, nova);
    }
    setAviso(null);
    const motivo = await enviar(escolherVersao(versao, escolha, nota.version, nova));
    setLeitura((numero) => numero + 1);
    if (motivo) {
      setAviso(motivo);
      return;
    }
    revalidar(["cadernos", "notas", "sobrasDeVersoes"]);
    aoEscolher(FEITO[escolha], lidas.items.length > 1);
  }

  const cabecalho = (
    <h2 ref={tituloRef} tabIndex={-1}>
      Duas versões
    </h2>
  );
  if (!lidas) {
    return (
      <div className="nota-versoes">
        {cabecalho}
        {falha ? (
          <>
            <p role="alert">{falha}</p>
            <Botao variante="contorno" onClick={() => setLeitura((numero) => numero + 1)}>
              Tentar de novo
            </Botao>
          </>
        ) : (
          <Esqueleto rotulo="Carregando as versões" />
        )}
      </div>
    );
  }
  if (!nota || !versao) {
    return (
      <div className="nota-versoes">
        {cabecalho}
        <p role="status">
          {nota ? "Não há mais duas versões desta nota." : "Esta nota foi excluída."}
        </p>
        <Botao variante="contorno" onClick={aoVerNota}>
          Ver a nota
        </Botao>
      </div>
    );
  }

  const [daNota, daOutra] = [documento(nota.content), documento(versao.content)];
  const linhas = daNota && daOutra ? compararDocumentos(daNota, daOutra) : null;
  const [tituloDaNota, tituloDaOutra] = compararTextos(nota.title, versao.title);
  return (
    <div className="nota-versoes">
      {cabecalho}
      <p>Esta nota mudou em dois lugares. Nada se perde até você escolher.</p>
      {lidas.items.length > 1 && (
        <p>Há {lidas.items.length} versões guardadas. Escolha uma de cada vez.</p>
      )}
      {(aviso ?? falha) && (
        <p className="nota-problema" role="alert">
          {aviso ?? falha}
        </p>
      )}
      <div className="nota-lados">
        <Lado
          nome="Na nota"
          detalhe={`${ONDE[nota.changed_channel] ?? "Outro lugar"} · ${quando(nota.changed_at, agora(), fuso)}`}
          titulo={tituloDaNota}
          linhas={linhas?.[0] ?? null}
        />
        <Lado
          nome="A outra versão"
          detalhe={`${ONDE[versao.written_channel] ?? "Outro lugar"} · ${quando(versao.created_at, agora(), fuso)}`}
          titulo={tituloDaOutra}
          linhas={linhas?.[1] ?? null}
        />
      </div>
      <div className="nota-escolhas">
        <Botao disabled={!linhas} carregando={enviando} onClick={() => void escolher("nota")}>
          Ficar com a da nota
        </Botao>
        <Botao disabled={!linhas} carregando={enviando} onClick={() => void escolher("recusada")}>
          Ficar com a outra
        </Botao>
        <Botao
          variante="contorno"
          disabled={!linhas}
          carregando={enviando}
          onClick={() => void escolher("duas")}
        >
          Salvar como duas notas
        </Botao>
        <Botao variante="texto" onClick={aoVerNota}>
          Voltar à nota
        </Botao>
      </div>
      <p>A que não ficar pode ser recuperada por 30 dias, em Excluídas.</p>
    </div>
  );
}
