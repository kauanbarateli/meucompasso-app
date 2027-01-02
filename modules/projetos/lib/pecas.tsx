/** O que a lista, a página e o bloco do Painel mostram do mesmo jeito. */
import { BarraDeProgresso, Botao, Icone } from "@app/ui";
import type { useSelecaoMultipla } from "@app/ui/selecao-multipla";
import { useEffect, useId, useRef } from "react";
import type { CenaDaPasta } from "../contrato.ts";
import { corDoProjeto, fraseDasCanceladas, fraseDoProgresso, type Progresso } from "../dominio.ts";
import { useAbrirDestino } from "./abrir.ts";
import { gravuraDaPasta } from "./capa-gravuras.tsx";
import { useLocalPhoto } from "./foto-local.tsx";
import { useImagemDoProjeto } from "./imagem.tsx";
import { useProjetosNoMac } from "./no-mac.tsx";

export const classeDaCor = (id: string) => `projetos-cor--${corDoProjeto(id)}`;

/** A barra e o percentual. Sem tarefa que conte, nada aparece: a frase já diz "Sem etapas". */
export function Avanco({ progresso }: { progresso: Progresso }) {
  if (progresso.porcentagem === null) return null;
  return (
    <span className="projetos-avanco">
      <BarraDeProgresso valor={progresso.concluidas} total={progresso.contam} aria-hidden="true" />
      <strong>{progresso.porcentagem}%</strong>
    </span>
  );
}

export interface PastaLida {
  id: string;
  nome: string;
  progresso: Progresso;
  capa_id: string | null;
  cena?: CenaDaPasta | null | undefined;
  folhas: readonly { id: string; title: string }[];
}

/** A aba mantém a cor do projeto enquanto a miniatura carrega ou se ela não estiver disponível. */
export function FrenteDaPasta({
  projeto,
  aoAbrir,
}: {
  projeto: PastaLida;
  aoAbrir?: (id: string) => void;
}) {
  const foto = useImagemDoProjeto(projeto.cena ? null : projeto.capa_id);
  const coverRef = useRef<HTMLSpanElement>(null);
  const local = useLocalPhoto(projeto.cena ? undefined : projeto.id, coverRef);
  const imagem = projeto.cena ? gravuraDaPasta(projeto.cena) : (local?.src ?? foto);
  const canceladas = fraseDasCanceladas(projeto.progresso);
  return (
    <>
      <span
        ref={coverRef}
        className="projetos-pasta-capa"
        data-cena={projeto.cena}
        aria-hidden="true"
      >
        {imagem ? (
          <img src={imagem} alt="" />
        ) : (
          <svg
            viewBox="0 0 300 240"
            preserveAspectRatio="xMidYMin slice"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M121 36q7 -3 12 1q3 -6 10 -7q-6 3 -9 10q-6 -5 -13 -4M152 24q4 -3 9 0q3 -4 8 -4l-8 7Z" />
            <circle cx="215" cy="40" r="22" opacity=".65" />
            <path d="M0 67Q54 27 135 59T300 35V240H0Z" opacity=".26" />
            <path d="M0 81Q64 99 159 66T300 73V240H0Z" opacity=".38" />
          </svg>
        )}
      </span>
      <div className="projetos-pasta-frente">
        <span className="projetos-cartao-nome">{projeto.nome}</span>
        {aoAbrir && (
          <button
            type="button"
            className="projetos-abrir-pagina"
            onClick={() => aoAbrir(projeto.id)}
            aria-label={`Abrir projeto ${projeto.nome}`}
          >
            <Icone nome="seta-diagonal" tamanho={17} />
          </button>
        )}
        <Avanco progresso={projeto.progresso} />
        <span className="projetos-base">
          {projeto.progresso.porcentagem === 100 && <Icone nome="concluido" tamanho={16} />}
          {fraseDoProgresso(projeto.progresso)}
        </span>
        {canceladas && <span className="projetos-canceladas">{canceladas}</span>}
      </div>
    </>
  );
}

/** As folhas ficam montadas para a transição poder mudar de direção no meio do movimento. */
function Folhas({ projeto, aberto, id }: { projeto: PastaLida; aberto: boolean; id: string }) {
  const abrir = useAbrirDestino();
  const local = useProjetosNoMac();
  if (!projeto.folhas.length)
    return (
      <span id={id} className="projetos-sem-folhas" hidden={!aberto}>
        Sem tarefas abertas
      </span>
    );
  return (
    <ul
      id={id}
      className="projetos-pasta-folhas"
      aria-label={`Tarefas de ${projeto.nome}`}
      aria-hidden={!aberto}
      inert={!aberto}
    >
      {projeto.folhas.map((folha) => {
        const destino = `/tarefas?tarefa=${folha.id}`;
        return (
          <li key={folha.id}>
            <a
              href={destino}
              onClick={
                local
                  ? (event) => {
                      event.preventDefault();
                      local.tarefa(folha.id, projeto.id);
                    }
                  : abrir(destino)
              }
              className="projetos-pasta-folha"
              title={folha.title}
            >
              <span>{folha.title}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** Uma pasta abre sobre a grade, sem transferir o foco até a pessoa escolher o destino. */
export function Cartao({
  projeto,
  aoAbrir,
  aberto,
  definirPastaAberta,
  selecao,
}: {
  projeto: PastaLida;
  aoAbrir(id: string): void;
  aberto: boolean;
  definirPastaAberta(id: string | null): void;
  selecao?: ReturnType<typeof useSelecaoMultipla>;
}) {
  const botao = useRef<HTMLButtonElement>(null);
  const pasta = useRef<HTMLDivElement>(null);
  const id = useId();
  const frase = fraseDoProgresso(projeto.progresso);
  const { porcentagem } = projeto.progresso;
  const canceladas = fraseDasCanceladas(projeto.progresso);
  const rotulo = `Pasta ${projeto.nome}: ${frase}${porcentagem === null ? "" : `, ${porcentagem}%`}`;
  useEffect(() => {
    if (!aberto) return;
    function sair(evento: Event) {
      if (evento.target instanceof Node && !pasta.current?.contains(evento.target))
        definirPastaAberta(null);
    }
    function fechar(evento: KeyboardEvent) {
      if (evento.key !== "Escape" || evento.defaultPrevented) return;
      evento.preventDefault();
      definirPastaAberta(null);
      botao.current?.focus();
    }
    document.addEventListener("pointerdown", sair);
    document.addEventListener("focusin", sair);
    document.addEventListener("keydown", fechar);
    return () => {
      document.removeEventListener("pointerdown", sair);
      document.removeEventListener("focusin", sair);
      document.removeEventListener("keydown", fechar);
    };
  }, [aberto, definirPastaAberta]);
  return (
    <div
      ref={pasta}
      className={`projetos-pasta ${classeDaCor(projeto.id)}`}
      data-aberta={aberto || undefined}
    >
      <button
        ref={(elemento) => {
          botao.current = elemento;
          if (elemento) selecao?.elementos.current.set(projeto.id, elemento);
          else selecao?.elementos.current.delete(projeto.id);
        }}
        type="button"
        className="projetos-cartao"
        data-projeto={projeto.id}
        aria-label={canceladas ? `${rotulo}. ${canceladas}` : rotulo}
        aria-expanded={aberto}
        aria-controls={id}
        onKeyDown={(evento) => {
          if (aberto && evento.key === "Escape") return;
          selecao?.teclado(evento, projeto.id);
        }}
        onClick={(evento) => {
          if (selecao && (evento.shiftKey || evento.metaKey || evento.ctrlKey)) {
            evento.preventDefault();
            selecao.escolher(projeto.id, {
              intervalo: evento.shiftKey,
              adicionar: evento.metaKey || evento.ctrlKey,
            });
          } else {
            evento.currentTarget.focus({ preventScroll: true });
            definirPastaAberta(aberto ? null : projeto.id);
          }
        }}
      />
      <Folhas projeto={projeto} aberto={aberto} id={id} />
      <FrenteDaPasta projeto={projeto} aoAbrir={aoAbrir} />
    </div>
  );
}

export function AvisoDeFalha({ texto, tentar }: { texto: string; tentar: () => void }) {
  return (
    <div className="projetos-falha">
      <span role="alert">{texto}</span>
      <Botao variante="suave" onClick={tentar}>
        Tentar de novo
      </Botao>
    </div>
  );
}
