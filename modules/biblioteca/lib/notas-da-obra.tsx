/** A nota ligada à obra: o bloco ao lado, a janela de ligar e desligar, e a obra vista da nota. */
import type { Comando } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Bloco, Botao, Campo, CampoEscolha, Icone, Lista } from "@app/ui";
import { type ComponentType, type MouseEvent, useId, useState } from "react";
import type { NotaLigada, NotasDasObras } from "../contrato.ts";
import { useNotasDasObras } from "./cliente.ts";
import { type MedidasDaObra, recusaDaReferencia, referenciaEscrita } from "./referencia.ts";
import { type Janela, Moldura } from "./video.tsx";

/** O começo da nota, desenhado por quem cuida das notas. Quem monta o aplicativo diz o que entra. */
export type TrechoDaNota = ComponentType<{ nota: { id: string } }>;

/** A obra, com o que é preciso para conferir a posição antes de enviar. */
export type ObraComNotas = MedidasDaObra & { id: string; titulo: string };

/** Abre o destino sem recarregar; com tecla junto, o navegador abre à parte. */
function useAbrirDestino() {
  const { navegacao } = useCliente();
  return (destino: string) => (evento: MouseEvent) => {
    if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.button !== 0) return;
    evento.preventDefault();
    const [caminho = destino] = destino.split("?");
    navegacao.irPara(caminho);
    // A tela de destino lê o parâmetro quando nasce.
    history.replaceState(history.state, "", destino);
  };
}

export function BlocoDaNota({
  ligacao,
  total,
  trecho: Trecho,
  abrirTodas,
}: {
  ligacao: NotaLigada;
  /** Quantas notas a mesma obra tem. */
  total: number;
  trecho?: TrechoDaNota | undefined;
  abrirTodas: (acionador: HTMLButtonElement) => void;
}) {
  const abrir = useAbrirDestino();
  const referencia = referenciaEscrita(ligacao);
  return (
    <Bloco
      titulo={ligacao.obra.tipo === "book" ? "Nota de leitura" : "Nota da obra"}
      icone="nota"
      className="biblioteca-nota"
    >
      <h4>{ligacao.nota.titulo}</h4>
      <p className="biblioteca-nota-obra">{ligacao.obra.titulo}</p>
      {Trecho && <Trecho key={ligacao.nota.id} nota={{ id: ligacao.nota.id }} />}
      {referencia && (
        <p className="biblioteca-referencia">
          <Icone nome="marcador" tamanho={17} />
          {referencia}
        </p>
      )}
      <a
        className="biblioteca-ver-nota"
        href={ligacao.nota.destino}
        onClick={abrir(ligacao.nota.destino)}
      >
        Ver nota completa <Icone nome="seta" tamanho={18} />
      </a>
      {total > 1 && (
        <Botao variante="texto" onClick={({ currentTarget }) => abrirTodas(currentTarget)}>
          Ver as {total} notas desta obra
        </Botao>
      )}
    </Bloco>
  );
}

const CAMPOS = [
  { nome: "chapter", rotulo: "Capítulo (opcional)", de: "book" },
  { nome: "page", rotulo: "Página (opcional)", de: "book" },
  { nome: "season", rotulo: "Temporada (opcional)", de: "series" },
  { nome: "episode", rotulo: "Episódio (opcional)", de: "series" },
] as const;

type Escrito = Record<(typeof CAMPOS)[number]["nome"], string>;
const VAZIO: Escrito = { chapter: "", page: "", season: "", episode: "" };

export function JanelaDeNotas({
  obra,
  notas,
  notaInicial,
  ...janela
}: Omit<Janela, "alvo"> & {
  notaInicial?: string | undefined;
  alvo: { acionador: HTMLButtonElement };
  obra: ObraComNotas;
  notas: NotasDasObras;
}) {
  const prefixo = useId();
  const { ids } = useCliente();
  const abrir = useAbrirDestino();
  const [novoId] = useState(() => ids.novo());
  const [nota, setNota] = useState(notaInicial ?? "");
  const [escrito, setEscrito] = useState(VAZIO);
  const daObra = notas.ligacoes.filter((ligacao) => ligacao.obra.id === obra.id);
  const livres = (notas.disponiveis ?? []).filter(
    ({ id }) => !daObra.some((ligacao) => ligacao.nota.id === id),
  );
  const campos = CAMPOS.filter(({ de }) => de === obra.kind);

  function montar(): Comando | string {
    if (!nota) return "Escolha uma nota.";
    const posicao = { chapter: null, page: null, season: null, episode: null } as Record<
      keyof Escrito,
      number | null
    >;
    for (const { nome } of campos) {
      const texto = escrito[nome].trim();
      if (!texto) continue;
      if (!/^[1-9]\d*$/.test(texto)) return "Use números inteiros, de 1 em diante.";
      posicao[nome] = Number(texto);
    }
    const recusa = recusaDaReferencia(obra, posicao);
    if (recusa) return recusa;
    return {
      command: "ligarNotaAObra",
      entity_id: novoId,
      observed_version: null,
      changes: {
        work_id: { next: obra.id },
        note_id: { next: nota },
        chapter: { next: posicao.chapter },
        page: { next: posicao.page },
        season: { next: posicao.season },
        episode: { next: posicao.episode },
      },
    };
  }

  return (
    <Moldura
      {...janela}
      titulo={`Notas de ${obra.titulo}`}
      montar={montar}
      rotuloDeSalvar={livres.length ? "Ligar nota" : undefined}
    >
      {(mandar) => (
        <>
          {daObra.length > 0 && (
            <Lista role="list" aria-label="Notas desta obra" className="biblioteca-lista">
              {daObra.map((ligacao) => (
                <li key={ligacao.id}>
                  <a href={ligacao.nota.destino} onClick={abrir(ligacao.nota.destino)}>
                    {ligacao.nota.titulo}
                  </a>
                  <span>{referenciaEscrita(ligacao)}</span>
                  <Botao
                    variante="texto"
                    aria-label={`Desligar ${ligacao.nota.titulo}`}
                    onClick={() =>
                      void mandar({
                        command: "desligarNotaDaObra",
                        entity_id: ligacao.id,
                        observed_version: ligacao.version,
                        changes: {},
                      })
                    }
                  >
                    Desligar
                  </Botao>
                </li>
              ))}
            </Lista>
          )}
          {notas.disponiveis === null ? (
            <p>As notas não estão disponíveis agora.</p>
          ) : livres.length ? (
            <>
              <CampoEscolha
                id={`${prefixo}-nota`}
                rotulo="Nota"
                value={nota}
                onChange={(evento) => setNota(evento.currentTarget.value)}
              >
                <option value="">Escolha uma nota</option>
                {livres.map(({ id, titulo }) => (
                  <option key={id} value={id}>
                    {titulo}
                  </option>
                ))}
              </CampoEscolha>
              {campos.map(({ nome, rotulo }) => (
                <Campo
                  key={nome}
                  id={`${prefixo}-${nome}`}
                  rotulo={rotulo}
                  inputMode="numeric"
                  autoComplete="off"
                  value={escrito[nome]}
                  onChange={(evento) => {
                    const { value } = evento.currentTarget;
                    setEscrito((atual) => ({ ...atual, [nome]: value }));
                  }}
                />
              ))}
            </>
          ) : (
            <p>
              Escreva a nota em{" "}
              <a href="/notas" onClick={abrir("/notas")}>
                Notas
              </a>{" "}
              e volte para ligá-la aqui.
            </p>
          )}
        </>
      )}
    </Moldura>
  );
}

/** No topo da nota: de quais obras ela é. Sem obra, não ocupa espaço. */
export function ObrasDaNota({ nota }: { nota: { id: string } }) {
  const { dados } = useNotasDasObras();
  const abrir = useAbrirDestino();
  const daNota = dados?.ligacoes.filter((ligacao) => ligacao.nota.id === nota.id) ?? [];
  if (!daNota.length) return null;
  return (
    <ul className="biblioteca-obras-da-nota" aria-label="Obras desta nota">
      {daNota.map((ligacao) => {
        const destino =
          ligacao.obra.tipo === "book" ? `/biblioteca?livro=${ligacao.obra.id}` : "/biblioteca";
        return (
          <li key={ligacao.id}>
            <Icone nome="biblioteca" tamanho={16} />
            <a data-work={ligacao.obra.id} href={destino} onClick={abrir(destino)}>
              {ligacao.obra.titulo}
            </a>
            <span>{referenciaEscrita(ligacao)}</span>
          </li>
        );
      })}
    </ul>
  );
}
