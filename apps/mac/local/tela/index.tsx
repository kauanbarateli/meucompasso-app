import { lerProduto } from "@app/base/produto";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { TelaHabitos } from "@app/habitos/interface";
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
      if (!operacao.command.includes("Tarefa")) return porta.enviar(operacao);
      try {
        const recibo = await porta.enviar(operacao);
        if (recibo.result === "applied") return recibo;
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
    (destino: string) => {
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
      <div className="tarefas-locais">
        <MenuLocal area={area} formato={ajustes.valor?.menu.format} irPara={irPara} />
        {/* Suspende os atalhos de Tarefas sem perder a visualização e os filtros. */}
        <Activity mode={area === "tarefas" ? "visible" : "hidden"}>
          <main id="tarefas" className="casca-conteudo">
            <ProvedorDeTarefas semConta>
              <ListaDeTarefas />
            </ProvedorDeTarefas>
          </main>
        </Activity>
        {abriuNotas && <NotasLocais visivel={area === "notas"} />}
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
    </ProvedorDoCliente>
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
