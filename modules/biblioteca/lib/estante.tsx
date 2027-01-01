import { useHistoricoDaJanela } from "@app/cliente/interface";
import { BarraDeProgresso, Botao, Icone, Lista } from "@app/ui";
import { useEffect, useId } from "react";
import type { Estante, LivroLido } from "../contrato.ts";
import { CapaImpressa } from "./capa-impressa.tsx";
import { mostrarMinutos, mostrarNumero } from "./livro.tsx";
import { nomeDaSituacao } from "./video.tsx";

type Exemplar = { livro: LivroLido; situacao: Estante["livros"][number]["situacao"] | undefined };

export function prateleiras(livros: LivroLido[], estante: Estante | undefined) {
  const situacoes = new Map(estante?.livros.map((obra) => [obra.id, obra.situacao]));
  const emLeitura: Exemplar[] = [];
  const restantes: Exemplar[] = [];
  for (const livro of livros) {
    const situacao = situacoes.get(livro.id);
    const grupo = situacao === "em_andamento" ? emLeitura : restantes;
    grupo.push({ livro, situacao });
  }
  return { emLeitura, restantes };
}

export function VoltarAEstante({
  voltar,
  livroRemovido,
}: {
  voltar: () => void;
  livroRemovido: boolean;
}) {
  const fechar = useHistoricoDaJanela({ aoFechar: voltar });
  // Uma exclusão fecha primeiro a confirmação. Só depois se retira a própria ficha
  // do histórico, para o Voltar seguinte não parar numa entrada vazia.
  useEffect(() => {
    if (livroRemovido) fechar();
  }, [livroRemovido, fechar]);
  return (
    <Botao className="biblioteca-voltar" variante="texto" onClick={fechar}>
      <Icone nome="voltar" tamanho={16} /> Biblioteca
    </Botao>
  );
}

function LivroNaEstante({ item, abrir }: { item: Exemplar; abrir: (id: string) => void }) {
  const { livro, situacao } = item;
  const { pagina, minutos, percentual } = livro.progresso;
  const autor = useId();
  const posicao = useId();
  const lendo = situacao === "em_andamento";
  const texto =
    lendo && pagina !== null
      ? `Pág. ${mostrarNumero(pagina)}${livro.page_count === null ? "" : ` de ${mostrarNumero(livro.page_count)}`}`
      : lendo && minutos
        ? mostrarMinutos(minutos)
        : situacao && nomeDaSituacao(situacao, "book");
  return (
    <li>
      <button
        type="button"
        className="biblioteca-exemplar"
        data-livro={livro.id}
        aria-label={livro.title}
        aria-describedby={livro.author ? `${autor} ${posicao}` : posicao}
        onClick={() => abrir(livro.id)}
      >
        <CapaImpressa livro={livro} />
        <strong>{livro.title}</strong>
        {livro.author && <span id={autor}>{livro.author}</span>}
        {lendo && percentual !== null && (
          <BarraDeProgresso aria-hidden="true" valor={percentual} total={100} />
        )}
        <span id={posicao}>{texto}</span>
      </button>
    </li>
  );
}

export function Prateleira({
  titulo,
  itens,
  abrir,
  destaque = false,
}: {
  titulo: string;
  itens: Exemplar[];
  abrir: (id: string) => void;
  destaque?: boolean;
}) {
  if (!itens.length) return null;
  return (
    <section className="biblioteca-prateleira" data-destaque={destaque || undefined}>
      <h2>{titulo}</h2>
      <Lista role="list" aria-label={titulo}>
        {itens.map((item) => (
          <LivroNaEstante key={item.livro.id} item={item} abrir={abrir} />
        ))}
      </Lista>
    </section>
  );
}
