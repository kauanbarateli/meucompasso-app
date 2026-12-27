/** O que a lista, a página e o bloco do Painel mostram do mesmo jeito. */
import { Botao, Icone } from "@app/ui";
import { corDoProjeto, fraseDoProgresso, type Progresso } from "../dominio.ts";

export const classeDaCor = (id: string) => `projetos-cor--${corDoProjeto(id)}`;

/** A barra e o percentual. Sem tarefa que conte, nada aparece: a frase já diz "Sem etapas". */
export function Avanco({ progresso }: { progresso: Progresso }) {
  if (progresso.porcentagem === null) return null;
  return (
    <span className="projetos-avanco">
      <progress value={progresso.concluidas} max={progresso.contam} aria-hidden="true" />
      <strong>{progresso.porcentagem}%</strong>
    </span>
  );
}

/** O cartão sólido, no tamanho em que a pasta vai entrar. */
export function Cartao({
  projeto,
  aoAbrir,
}: {
  projeto: { id: string; nome: string; progresso: Progresso };
  aoAbrir: (id: string) => void;
}) {
  const frase = fraseDoProgresso(projeto.progresso);
  return (
    <button
      type="button"
      className={`projetos-cartao ${classeDaCor(projeto.id)}`}
      data-projeto={projeto.id}
      aria-label={`${projeto.nome}: ${frase}`}
      onClick={() => aoAbrir(projeto.id)}
    >
      <Icone nome="pastas" />
      <span className="projetos-cartao-nome">{projeto.nome}</span>
      <Avanco progresso={projeto.progresso} />
      <span className="projetos-base">{frase}</span>
    </button>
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
