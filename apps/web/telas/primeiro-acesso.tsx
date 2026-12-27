"use client";

/**
 * O primeiro acesso, pelos quadros 5-162 e 5-195. Oferece só o que existe: a tarefa. A prévia
 * mostra o que se está escrevendo, sem ação nenhuma.
 */
import { type DiaCivil, somarDias } from "@app/base/tempo";
import { useCliente } from "@app/cliente/interface";
import { useMinhaConta } from "@app/conta/interface";
import { CabecalhoDoPainel } from "@app/painel/interface";
import { PrimeiraTarefa, useTarefasDeHoje } from "@app/tarefas/interface";
import { Icone } from "@app/ui";
import { useState } from "react";
import "./primeiro-acesso.css";

const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"] as const;

/** A semana de segunda a domingo em que o dia cai. O dia civil não tem fuso. */
function semanaDe(hoje: DiaCivil) {
  const desdeSegunda = (new Date(`${hoje}T00:00:00Z`).getUTCDay() + 6) % 7;
  return DIAS.map((nome, indice) => ({ nome, dia: somarDias(hoje, indice - desdeSegunda) }));
}

/** O fim do primeiro acesso de quem criou a conta a partir do aplicativo. */
export function VolteAoAplicativo() {
  return (
    <div className="primeiro-acesso">
      <section className="primeiro-registro" aria-labelledby="volte-titulo">
        <h2 id="volte-titulo">Conta pronta. Volte ao aplicativo.</h2>
        <p role="status">
          No aplicativo, clique em Entrar. Se ele ainda estiver esperando, clique em Tentar de novo.
        </p>
        <a href="/">Continuar no navegador</a>
      </section>
    </div>
  );
}

export function PrimeiroAcesso({ doAplicativo = false }: { doAplicativo?: boolean }) {
  const { navegacao, relogio } = useCliente();
  const { dados: pessoa, erro } = useMinhaConta();
  const { dados } = useTarefasDeHoje();
  const [rascunho, setRascunho] = useState("");
  const [concluido, setConcluido] = useState(false);
  const irAoPainel = () => (doAplicativo ? setConcluido(true) : navegacao.irPara("inicio"));

  return (
    <>
      <CabecalhoDoPainel
        pessoa={pessoa?.fuso ? { ...pessoa, fuso: pessoa.fuso } : null}
        agora={relogio.agora()}
        erro={Boolean(erro || (pessoa && !pessoa.fuso))}
      />
      {concluido ? (
        <VolteAoAplicativo />
      ) : (
        <div className="primeiro-acesso">
          <section className="primeiro-registro" aria-labelledby="primeiro-registro-titulo">
            <h2 id="primeiro-registro-titulo">O que você quer organizar primeiro?</h2>
            <p>Você pode começar sem conectar nenhuma conta.</p>
            {doAplicativo && <p>Depois deste passo, volte ao aplicativo e clique em Entrar.</p>}
            <PrimeiraTarefa
              fuso={dados?.fuso ?? null}
              aoDigitar={setRascunho}
              aoSalvar={irAoPainel}
              aoPular={irAoPainel}
            />
          </section>
          <section className="primeira-previa" aria-labelledby="primeira-previa-titulo">
            <h2 id="primeira-previa-titulo">
              <Icone nome="painel" tamanho={20} />
              Seu painel
            </h2>
            {dados && (
              <ul className="primeira-semana" aria-label="Esta semana">
                {semanaDe(dados.hoje).map(({ nome, dia }) => (
                  <li key={dia} aria-current={dia === dados.hoje ? "date" : undefined}>
                    <span>{nome}</span>
                    <span className="primeira-semana-dia">{Number(dia.slice(8))}</span>
                  </li>
                ))}
              </ul>
            )}
            <h3>
              <Icone nome="tarefas" tamanho={19} />
              Tarefas de hoje
            </h3>
            {rascunho.trim() ? (
              <div className="primeira-previa-tarefa">
                <span className="primeira-previa-caixa" aria-hidden="true" />
                <p>{rascunho}</p>
                <p className="primeira-previa-nota">Prévia da tarefa</p>
              </div>
            ) : (
              <p className="primeira-previa-vazia">Sua tarefa vai aparecer aqui.</p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
