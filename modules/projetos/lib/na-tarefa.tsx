/** O que Projetos registra em Tarefas: o campo do detalhe e a coluna da Lista. */
import { useCliente, useDepoisDeEnviar } from "@app/cliente/interface";
import { Botao, CampoEscolha, Esqueleto, Icone } from "@app/ui";
import { useCallback, useEffect, useId, useMemo } from "react";
import { useProjetos, useVinculoDaTarefa, useVinculos } from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { useProjetosNoMac } from "./no-mac.tsx";
import { AvisoDeFalha, classeDaCor } from "./pecas.tsx";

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
      {lido.projetos.length === 0 && <p>Nenhum projeto disponível.</p>}
      {falha && (
        <p role="alert" className="erro">
          {falha}
        </p>
      )}
    </div>
  );
}

/** A leitura já filtra projeto excluído e tarefa inacessível; uma tarefa tem um só projeto. */
function VerProjetoDaTarefa({
  tarefa,
  aposFechar,
}: {
  tarefa: { id: string; source?: { id: string } | undefined };
  aposFechar?: ((acao: () => void) => void) | undefined;
}) {
  const cliente = useCliente();
  const local = useProjetosNoMac();
  const { lido, erro, reler } = useVinculoDaTarefa(tarefa.id, Boolean(tarefa.source));
  useDepoisDeEnviar(reler);
  useEffect(() => {
    window.addEventListener("focus", reler);
    return () => window.removeEventListener("focus", reler);
  }, [reler]);
  if (erro || !lido?.projeto || !aposFechar) return null;
  const projeto = lido.projeto;
  return (
    <Botao
      variante={local ? "suave" : "principal"}
      onClick={() =>
        aposFechar(() => {
          if (local) return local.abrir(projeto, { tarefa: tarefa.id });
          cliente.navegacao.irPara("/projetos");
          const endereco = new URL(location.href);
          endereco.searchParams.set("projeto", projeto);
          history.replaceState(history.state, "", endereco);
          dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
        })
      }
    >
      Ver projeto
    </Botao>
  );
}

/** O nome, para a linha da origem de uma tarefa (22-2575). */
export function NomeDoProjeto({ projeto }: { projeto: string }) {
  const { dados } = useProjetos({ mudaComDia: false });
  const nome = dados?.projetos.find((um) => um.id === projeto)?.nome;
  return nome ? ` · ${nome}` : null;
}

export const verProjetoDaTarefa = {
  id: "ver-projeto",
  origens: ["clickup"],
  posicao: "rodape" as const,
  somenteConcluida: true,
  Acao: VerProjetoDaTarefa,
};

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

/** A miniatura com a cor do projeto, a mesma da pasta dele. */
function useMiniaturaDoProjeto() {
  const { dados } = useVinculos();
  const porTarefa = useMemo(
    () => new Map(dados?.vinculos.map(({ tarefa, projeto }) => [tarefa as string, projeto]) ?? []),
    [dados],
  );
  return useCallback((tarefa: string) => miniatura(porTarefa.get(tarefa)), [porTarefa]);
}

function miniatura(projeto: string | undefined) {
  return projeto ? (
    <span className={`projetos-miniatura ${classeDaCor(projeto)}`} aria-hidden="true">
      <Icone nome="pasta" tamanho={14} />
    </span>
  ) : null;
}

export const colunaDoProjeto = {
  titulo: "Projeto",
  useValor: useNomeDoProjeto,
  useMiniatura: useMiniaturaDoProjeto,
};

/** A primeira resposta dos vínculos habilita o menu. O registro da coluna pode
 * chegar com a lista já montada, sem trocar os hooks dela nem perder o filtro. */
export function useColunaLocal() {
  const { dados } = useVinculos();
  return useMemo(() => {
    if (!dados) return undefined;
    const porId = new Map(dados.vinculos.map((item) => [String(item.tarefa), item]));
    return {
      titulo: "Projeto",
      useValor: () => (id: string) => porId.get(id)?.nome ?? "",
      useMiniatura: () => (id: string) => miniatura(porId.get(id)?.projeto),
    };
  }, [dados]);
}
