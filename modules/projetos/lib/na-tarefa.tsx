/** O que Projetos registra em Tarefas: o campo do detalhe e a coluna da Lista. */
import { CampoEscolha, Esqueleto } from "@app/ui";
import { useCallback, useId, useMemo } from "react";
import { useVinculoDaTarefa, useVinculos } from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { AvisoDeFalha } from "./pecas.tsx";

function CampoDoProjeto({
  tarefa,
}: {
  tarefa: { id: string; title: string; source?: { id: string } | undefined };
}) {
  const base = useId();
  const { lido, erro, reler } = useVinculoDaTarefa(tarefa.id, !!tarefa.source);
  const { enviar, enviando, falha } = useEnvio();
  if (erro === "falha")
    return <AvisoDeFalha texto="Não foi possível ler o projeto." tentar={reler} />;
  if (!lido) return erro ? null : <Esqueleto rotulo="Lendo o projeto…" anunciar={false} />;
  async function mudar(projeto: string) {
    if (!lido) return;
    await enviar({
      command: "vincularTarefa",
      entity_id: tarefa.id,
      observed_version: lido.version,
      changes: { project: { seen: lido.projeto, next: projeto || null } },
    });
    reler();
  }
  return (
    <div className="projetos-campo">
      <CampoEscolha
        id={`${base}-projeto`}
        rotulo="Projeto"
        value={lido.projeto ?? ""}
        disabled={enviando}
        onChange={(evento) => void mudar(evento.currentTarget.value)}
      >
        <option value="">Sem projeto</option>
        {lido.projetos.map((projeto) => (
          <option key={projeto.id} value={projeto.id}>
            {projeto.nome}
          </option>
        ))}
      </CampoEscolha>
      {lido.projetos.length === 0 && <p>Crie um projeto em Projetos para ligar esta tarefa.</p>}
      {falha && (
        <p role="alert" className="erro">
          {falha}
        </p>
      )}
    </div>
  );
}

export const campoDoProjeto = { id: "projeto", origens: ["clickup"], Acao: CampoDoProjeto };

/** Uma leitura para a lista inteira; a linha só procura o nome. */
function useNomeDoProjeto() {
  const { dados } = useVinculos();
  const porTarefa = useMemo(
    () => new Map(dados?.vinculos.map(({ tarefa, nome }) => [tarefa as string, nome]) ?? []),
    [dados],
  );
  return useCallback((tarefa: string) => porTarefa.get(tarefa) ?? "", [porTarefa]);
}

export const colunaDoProjeto = { titulo: "Projeto", useValor: useNomeDoProjeto };
