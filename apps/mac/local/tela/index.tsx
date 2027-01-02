import { lerProduto } from "@app/base/produto";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { TelaHabitos } from "@app/habitos/interface";
import {
  campoDoProjeto,
  ProjetosNoMac,
  TelaProjetos,
  useColunaLocal,
  verProjetoDaTarefa,
} from "@app/projetos/interface";
import { ListaDeTarefas, ProvedorDeTarefas } from "@app/tarefas/interface";
import { Icone } from "@app/ui";
import { Activity, useCallback, useLayoutEffect, useMemo, useState } from "react";
import type { LocalIssue } from "../pagina/armazem.ts";
import { ids, relogio } from "../pagina/dados.ts";
import { AjustesLocais, useAjustes } from "./ajustes.tsx";
import { type Area, MenuLocal, titulos } from "./menu.tsx";
import { NotasLocais } from "./notas.tsx";
import "@app/ui/estilos.css";
import "./tela.css";

const problemas = {
  chave_perdida: "A chave que abre os dados deste Mac não foi encontrada.",
  banco_ilegivel: "Não foi possível ler os dados deste Mac.",
  versao_mais_nova: "Atualize o app para abrir estes dados.",
} satisfies Record<LocalIssue, string>;

type Entrada =
  { dados: PortaDeDados; falha?: never } | { falha: keyof typeof problemas; dados?: never };

// Não expõe uma mensagem técnica da ponte nem oferece recursos da casca com conta.
function portaLocal(porta: PortaDeDados): PortaDeDados {
  return {
    conta: porta.conta,
    consultar: (nome, parametros, opcoes) => porta.consultar(nome, parametros, opcoes),
    async enviar(operacao) {
      const projeto =
        operacao.command.includes("Projeto") ||
        ["vincularTarefa", "vincularRegistro", "desvincularRegistro", "refazerVinculo"].includes(
          operacao.command,
        );
      if (!projeto && !operacao.command.includes("Tarefa")) return porta.enviar(operacao);
      try {
        const recibo = await porta.enviar(operacao);
        if (recibo.result === "applied") return recibo;
        if (projeto)
          return { ...recibo, message: "Não foi salvo. Confira o projeto e tente de novo." };
        return { ...recibo, message: "Não foi salvo. Confira a tarefa atualizada." };
      } catch {
        throw new FalhaDeDados("gravacao_local", "Não foi salvo. Tente de novo.");
      }
    },
  };
}

function areaLocal(destino: string): destino is Area {
  return Object.hasOwn(titulos, destino);
}

function focar(area: Area) {
  document.querySelector<HTMLElement>(`#${area} h1`)?.focus();
}

function Moldura({ porta }: { porta: PortaDeDados }) {
  const [area, escolher] = useState<Area>("tarefas");
  const [abriuNotas, registrarNotas] = useState(false);
  const [navegou, marcar] = useState(false);
  const dados = useMemo(() => portaLocal(porta), [porta]);
  const ajustes = useAjustes(porta);
  const irPara = useCallback(
    (caminho: string) => {
      const destino = caminho.replace(/^\//, "");
      if (!areaLocal(destino)) return;
      if (destino === "notas") registrarNotas(true);
      if (destino === area) focar(area);
      else {
        marcar(true);
        escolher(destino);
      }
    },
    [area],
  );
  const navegacao = useMemo(() => ({ endereco: area, irPara }), [area, irPara]);
  useLayoutEffect(() => {
    document.title = titulos[area];
    if (navegou) focar(area);
  }, [area, navegou]);

  return (
    <ProvedorDoCliente dados={dados} ids={ids} relogio={relogio} navegacao={navegacao}>
      <Conteudo area={area} irPara={irPara} ajustes={ajustes} abriuNotas={abriuNotas} />
    </ProvedorDoCliente>
  );
}

type Origem = { tarefa: string } | { nota: string };
const acoes = [campoDoProjeto, { ...verProjetoDaTarefa, somenteConcluida: false }];

function Conteudo({
  area,
  irPara,
  ajustes,
  abriuNotas,
}: {
  area: Area;
  irPara: (destino: Area) => void;
  ajustes: ReturnType<typeof useAjustes>;
  abriuNotas: boolean;
}) {
  const coluna = useColunaLocal();
  const [projeto, selecionar] = useState<string | null>(null);
  const [origem, lembrar] = useState<Origem>();
  const [visita, visitar] = useState<{ alvo: Origem; foco: string; voltar: boolean }>();
  const [foco, retomar] = useState<string>();
  function menu(destino: Area) {
    selecionar(null);
    visitar(undefined);
    lembrar(undefined);
    retomar(undefined);
    irPara(destino);
  }
  function abrir(id: string | null, de?: Origem) {
    if (visita?.voltar && projeto === id) return voltar();
    retomar(id ? undefined : (projeto ?? undefined));
    selecionar(id);
    lembrar(de);
    visitar(undefined);
    irPara("projetos");
  }
  function sair(alvo: Origem, pasta?: string, volta = true) {
    visitar({ alvo, foco: pasta ?? ("tarefa" in alvo ? alvo.tarefa : alvo.nota), voltar: volta });
    irPara("tarefa" in alvo ? "tarefas" : "notas");
  }
  function voltar() {
    retomar(visita?.foco);
    visitar(undefined);
    irPara("projetos");
  }
  const tarefa = visita && "tarefa" in visita.alvo ? visita.alvo.tarefa : undefined;
  const nota = visita && "nota" in visita.alvo ? visita.alvo.nota : undefined;
  return (
    <ProjetosNoMac
      value={{
        projeto,
        abrir,
        foco,
        tarefa: (id, pasta) => sair({ tarefa: id }, pasta),
        nota: (id) => sair({ nota: id }),
        retorno: origem
          ? {
              rotulo: "tarefa" in origem ? "Voltar à tarefa" : "Voltar à nota",
              voltar: () => sair(origem, undefined, false),
            }
          : undefined,
      }}
    >
      <div className="tarefas-locais">
        <MenuLocal
          area={area}
          formato={ajustes.valor?.menu.format}
          irPara={menu}
          projetos={!!coluna}
        />
        {/* Suspende os atalhos de Tarefas sem perder a visualização e os filtros. */}
        <Activity mode={area === "tarefas" ? "visible" : "hidden"}>
          <main id="tarefas" className="casca-conteudo">
            <ProvedorDeTarefas
              semConta
              colunaExtra={coluna}
              acoesExtras={coluna ? acoes : undefined}
            >
              <ListaDeTarefas
                vinculada={
                  tarefa
                    ? {
                        id: tarefa,
                        aoFechar: () => (visita?.voltar ? voltar() : visitar(undefined)),
                      }
                    : undefined
                }
              />
            </ProvedorDeTarefas>
          </main>
        </Activity>
        {abriuNotas && (
          <NotasLocais
            visivel={area === "notas"}
            projetos={!!coluna}
            nota={nota}
            voltar={visita?.voltar ? voltar : undefined}
          />
        )}
        {area === "projetos" && (
          <main id="projetos" className="casca-conteudo">
            <TelaProjetos />
          </main>
        )}
        {area === "habitos" && (
          <main id="habitos" className="casca-conteudo">
            <TelaHabitos semConta />
          </main>
        )}
        {area === "ajustes" && (
          <main id="ajustes" className="casca-conteudo">
            <AjustesLocais {...ajustes} />
          </main>
        )}
      </div>
    </ProjetosNoMac>
  );
}

export function TelaLocal(entrada: Entrada) {
  if (entrada.falha)
    return (
      <main className="falha-local">
        <div role="alert">
          <Icone nome={entrada.falha === "chave_perdida" ? "chave" : "aviso"} />
          <h1>Não foi possível abrir {lerProduto().nomeCurto}</h1>
          <p>{problemas[entrada.falha]}</p>
        </div>
      </main>
    );
  return <Moldura porta={entrada.dados} />;
}
