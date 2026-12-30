/** O que a lista, a página e o bloco do Painel mostram do mesmo jeito. */
import { BarraDeProgresso, Botao, Icone } from "@app/ui";
import type { useSelecaoMultipla } from "@app/ui/selecao-multipla";
import { type KeyboardEvent, useRef } from "react";
import { corDoProjeto, fraseDasCanceladas, fraseDoProgresso, type Progresso } from "../dominio.ts";
import { useImagemDoProjeto } from "./imagem.tsx";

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
  folhas: readonly { id: string; title: string }[];
}

/** A imagem é decorativa: o nome do projeto é anunciado pelo botão. */
export function FrenteDaPasta({
  projeto,
  arquivada = false,
}: {
  projeto: PastaLida;
  arquivada?: boolean;
}) {
  const imagem = useImagemDoProjeto(projeto.capa_id);
  const frase = fraseDoProgresso(projeto.progresso);
  const canceladas = fraseDasCanceladas(projeto.progresso);
  return (
    <>
      <span className="projetos-pasta-capa" aria-hidden="true">
        {imagem && <img src={imagem} alt="" />}
      </span>
      <span className="projetos-pasta-folhas" aria-hidden="true">
        {!arquivada &&
          projeto.folhas.map((folha) => (
            <span key={folha.id} className="projetos-pasta-folha">
              {folha.title}
            </span>
          ))}
      </span>
      <span className="projetos-pasta-frente">
        <span className="projetos-cartao-nome">{projeto.nome}</span>
        <Avanco progresso={projeto.progresso} />
        <span className="projetos-base">{frase}</span>
        {canceladas && <span className="projetos-canceladas">{canceladas}</span>}
      </span>
    </>
  );
}

/** Uma pasta abre sobre a grade, sem transferir o foco até a pessoa escolher o destino. */
export function Cartao({
  projeto,
  aoAbrir,
  aberto,
  alternar,
  selecao,
}: {
  projeto: PastaLida;
  aoAbrir(id: string): void;
  aberto: boolean;
  alternar(): void;
  selecao?: ReturnType<typeof useSelecaoMultipla>;
}) {
  const botao = useRef<HTMLButtonElement>(null);
  const frase = fraseDoProgresso(projeto.progresso);
  function fecharPelaTecla(evento: KeyboardEvent<HTMLButtonElement>) {
    if (evento.key === "Escape" && aberto) {
      evento.preventDefault();
      alternar();
      botao.current?.focus();
    }
  }
  return (
    <div className="projetos-pasta" data-aberta={aberto || undefined}>
      <button
        ref={(elemento) => {
          botao.current = elemento;
          if (elemento) selecao?.elementos.current.set(projeto.id, elemento);
          else selecao?.elementos.current.delete(projeto.id);
        }}
        type="button"
        className={`projetos-cartao ${classeDaCor(projeto.id)}`}
        data-projeto={projeto.id}
        aria-label={`Pasta ${projeto.nome}: ${frase}${projeto.progresso.porcentagem === null ? "" : `, ${projeto.progresso.porcentagem}%`}${fraseDasCanceladas(projeto.progresso) ? `. ${fraseDasCanceladas(projeto.progresso)}` : ""}`}
        aria-expanded={aberto}
        onKeyDown={(evento) => {
          selecao?.teclado(evento, projeto.id);
          if (!evento.defaultPrevented) fecharPelaTecla(evento);
        }}
        onClick={(evento) => {
          if (selecao && (evento.shiftKey || evento.metaKey || evento.ctrlKey)) {
            evento.preventDefault();
            selecao.escolher(projeto.id, {
              intervalo: evento.shiftKey,
              adicionar: evento.metaKey || evento.ctrlKey,
            });
          } else alternar();
        }}
      >
        <FrenteDaPasta projeto={projeto} />
      </button>
      {aberto && (
        <div className="projetos-pasta-aberta">
          <button
            type="button"
            className="projetos-abrir-pagina"
            onKeyDown={fecharPelaTecla}
            onClick={() => aoAbrir(projeto.id)}
            aria-label={`Abrir projeto ${projeto.nome}`}
          >
            Abrir projeto <Icone nome="seta-diagonal" tamanho={15} />
          </button>
          {projeto.folhas.length > 0 && (
            <ul>
              {projeto.folhas.map((folha) => (
                <li key={folha.id}>{folha.title}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function AvisoDeFalha({ texto, tentar }: { texto: string; tentar: () => void }) {
  return (
    <div role="alert" className="projetos-falha">
      <span>{texto}</span>
      <Botao variante="suave" onClick={tentar}>
        Tentar de novo
      </Botao>
    </div>
  );
}
