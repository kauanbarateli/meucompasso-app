/** A linha de tarefa das entregas e da página do projeto. */
import { useCliente } from "@app/cliente/interface";
import { Botao, Icone, Selecao } from "@app/ui";
import type { TarefaNaTela } from "./consultar.ts";
import { useProjetosNoMac, useRetornoDoProjeto } from "./no-mac.tsx";
import { prazoDaTarefa } from "./textos.ts";

export function LinhaDeTarefa({
  tarefa,
  hoje,
  legenda,
  concluir,
  desligar,
  ocupada,
}: {
  tarefa: TarefaNaTela;
  hoje: string;
  legenda?: string;
  concluir: (tarefa: TarefaNaTela) => void;
  desligar?: (tarefa: TarefaNaTela) => void;
  ocupada: boolean;
}) {
  const { navegacao } = useCliente();
  const local = useProjetosNoMac();
  const foco = useRetornoDoProjeto<HTMLButtonElement>(tarefa.id);
  const prazo = prazoDaTarefa(tarefa, hoje);
  const feita = tarefa.status === "done";
  const cancelada = tarefa.status === "cancelled";
  function abrir() {
    if (local) return local.tarefa(tarefa.id);
    navegacao.irPara("/tarefas");
    const url = new URL(location.href);
    url.searchParams.set("tarefa", tarefa.id);
    history.replaceState(history.state, "", url);
  }
  return (
    <li className="projetos-linha" data-situacao={tarefa.status}>
      {!tarefa.externa && (
        <Selecao
          somenteCaixa
          rotulo={`${feita ? "Reabrir" : "Concluir"} ${tarefa.title}`}
          checked={feita}
          disabled={ocupada || cancelada}
          onChange={() => concluir(tarefa)}
        />
      )}
      <span className="projetos-linha-texto">
        <button type="button" ref={foco} className="projetos-linha-titulo" onClick={abrir}>
          {tarefa.title}
        </button>
        {legenda && <span className="projetos-linha-legenda">{legenda}</span>}
        {cancelada && <span className="projetos-linha-legenda">Cancelada</span>}
      </span>
      <span className={`projetos-linha-prazo${prazo.atrasada ? " projetos-atrasada" : ""}`}>
        {prazo.texto}
      </span>
      {desligar && (
        <Botao
          variante="texto"
          className="botao-icone"
          aria-label={`Tirar ${tarefa.title} do projeto`}
          disabled={ocupada}
          onClick={() => desligar(tarefa)}
        >
          <Icone nome="fechar" tamanho={17} />
        </Botao>
      )}
    </li>
  );
}
