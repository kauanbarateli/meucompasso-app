"use client";

import { SinoDeAvisos } from "@app/avisos/interface";
/**
 * O primeiro acesso, pelos quadros 5-162 e 5-195. A prévia mostra o que se está escrevendo,
 * sem executar ações nos registros.
 */
import { type DiaCivil, diaCivilDe, somarDias } from "@app/base/tempo";
import { BotaoCapturar } from "@app/captura/interface";
import { useCliente } from "@app/cliente/interface";
import { MolduraDaEntrada, usePessoaDoPerfil } from "@app/conta/interface";
import { contaEmOutroMes } from "@app/financas/interface";
import {
  type BlocoDoPainel,
  CabecalhoDoPainel,
  ProvedorDePerfis,
  SeAtiva,
} from "@app/painel/interface";
import { PrimeiraTarefa, useTarefasDeHoje } from "@app/tarefas/interface";
import { Botao, Grupo, Icone } from "@app/ui";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { esquecerDoAplicativo } from "./marca-do-aplicativo.ts";
import { esquecerPrimeirosEnvios } from "./primeiro-envio.ts";
import { PrimeiroRegistro, type RascunhosIniciais } from "./primeiro-registro.tsx";
import "./primeiro-acesso.css";

const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"] as const;

/** A semana de segunda a domingo em que o dia cai. O dia civil não tem fuso. */
function semanaDe(hoje: DiaCivil) {
  const desdeSegunda = (new Date(`${hoje}T00:00:00Z`).getUTCDay() + 6) % 7;
  return DIAS.map((nome, indice) => ({ nome, dia: somarDias(hoje, indice - desdeSegunda) }));
}

const VOLTE = "Conta pronta. Volte ao aplicativo.";
const COMO_VOLTAR =
  "No aplicativo, clique em Entrar. Se ele ainda estiver esperando, clique em Tentar de novo.";

/** Quem sai da configuração no meio: a moldura das etapas, sem a estrutura do aplicativo. */
export function VolteAoAplicativoNaMoldura({ marca }: { marca: ReactNode }) {
  useEffect(esquecerDoAplicativo, []);
  return (
    <MolduraDaEntrada
      marca={marca}
      painel={{ personagem: "radiante", destaque: true }}
      titulo={VOLTE}
    >
      <p role="status">{COMO_VOLTAR}</p>
      <a href="/">Continuar no navegador</a>
    </MolduraDaEntrada>
  );
}

/** O fim do primeiro acesso de quem criou a conta a partir do aplicativo. */
export function VolteAoAplicativo() {
  useEffect(esquecerDoAplicativo, []);
  return (
    <div className="primeiro-acesso">
      <section className="primeiro-registro" aria-labelledby="volte-titulo">
        <h2 id="volte-titulo">{VOLTE}</h2>
        <p role="status">{COMO_VOLTAR}</p>
        <a href="/">Continuar no navegador</a>
      </section>
    </div>
  );
}

/** Cada casca entrega os blocos e os avisos que ela registra. */
export interface DoPainelDaCasca {
  blocos: readonly BlocoDoPainel[];
  enderecoDoItem: ComponentProps<typeof SinoDeAvisos>["enderecoDoItem"];
}

export function PrimeiroAcesso({
  blocos,
  enderecoDoItem,
  doAplicativo = false,
}: DoPainelDaCasca & { doAplicativo?: boolean }) {
  const { navegacao, relogio } = useCliente();
  const { pessoa, erro } = usePessoaDoPerfil();
  const { dados, erro: erroDeTarefas, tentarDeNovo } = useTarefasDeHoje();
  const [rascunho, setRascunho] = useState("");
  const [tipo, setTipo] = useState<"tarefa" | "leitura" | "conta" | "nota" | "habito">("tarefa");
  const [ultimoTipo, setUltimoTipo] = useState<"leitura" | "conta" | "nota" | "habito">("leitura");
  const tiposRef = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    const mostrarEscolhido = () => {
      const faixa = tiposRef.current;
      const escolhido = faixa?.querySelector<HTMLButtonElement>(`button[data-tipo="${tipo}"]`);
      if (!faixa || !escolhido || faixa.scrollWidth <= faixa.clientWidth) return;
      const area = faixa.getBoundingClientRect();
      const botao = escolhido.getBoundingClientRect();
      if (botao.left < area.left) faixa.scrollLeft += botao.left - area.left - 4;
      else if (botao.right > area.right) faixa.scrollLeft += botao.right - area.right + 4;
    };
    mostrarEscolhido();
    window.addEventListener("resize", mostrarEscolhido);
    return () => window.removeEventListener("resize", mostrarEscolhido);
  }, [tipo]);
  const [ocupado, setOcupado] = useState(false);
  const [salvo, setSalvo] = useState(false);
  const [contaSalva, setContaSalva] = useState<ReturnType<typeof contaEmOutroMes>>(null);
  const [versaoDaTarefa, setVersaoDaTarefa] = useState(0);
  const [outros, setOutros] = useState<RascunhosIniciais>({
    leitura: "",
    conta: "",
    nota: "",
    habito: "",
    valor: "",
    vencimento: "",
  });
  const opcoes = [
    { id: "tarefa", nome: "Tarefa", icone: "tarefas" },
    { id: "leitura", nome: "Leitura", icone: "livro" },
    { id: "conta", nome: "Conta", icone: "carteira" },
    { id: "nota", nome: "Nota", icone: "nota" },
    { id: "habito", nome: "Hábito", icone: "alvo" },
  ] as const;
  const selecionada = opcoes.find((opcao) => opcao.id === tipo) ?? opcoes[0];
  const texto = tipo === "tarefa" ? rascunho : outros[tipo];
  const [concluido, setConcluido] = useState(false);
  const irAoPainel = () => (doAplicativo ? setConcluido(true) : navegacao.irPara("inicio"));
  const pular = () => {
    esquecerPrimeirosEnvios();
    irAoPainel();
  };
  const aoSalvar = (salva: "tarefa" | "leitura" | "conta" | "nota" | "habito") => {
    const sobrou =
      (salva !== "tarefa" && rascunho.length > 0) ||
      Object.entries(outros).some(([campo, valor]) => {
        const dono = campo === "valor" || campo === "vencimento" ? "conta" : campo;
        return dono !== salva && valor.length > 0;
      });
    let hoje: string | null = dados?.hoje ?? null;
    if (!hoje && pessoa) hoje = diaCivilDe(relogio.agora(), pessoa.fuso);
    const avisoDaConta = salva === "conta" ? contaEmOutroMes(outros.vencimento, hoje) : null;
    if (avisoDaConta) setContaSalva(avisoDaConta);
    if (!sobrou && !avisoDaConta && !contaSalva) {
      irAoPainel();
      return;
    }
    if (salva === "tarefa") {
      setRascunho("");
      setVersaoDaTarefa((anterior) => anterior + 1);
      setOcupado(false);
    } else {
      setOutros((anterior) => ({
        ...anterior,
        [salva]: "",
        ...(salva === "conta" ? { valor: "", vencimento: "" } : {}),
      }));
    }
    setSalvo(sobrou);
  };

  return (
    <>
      <ProvedorDePerfis registros={blocos}>
        <CabecalhoDoPainel
          pessoa={pessoa}
          agora={relogio.agora()}
          capitalizarData
          erro={erro}
          acoes={
            <>
              <SeAtiva modulo="avisos">
                <SinoDeAvisos enderecoDoItem={enderecoDoItem} />
              </SeAtiva>
              <SeAtiva modulo="captura">
                <BotaoCapturar />
              </SeAtiva>
            </>
          }
        />
      </ProvedorDePerfis>
      {concluido ? (
        <VolteAoAplicativo />
      ) : (
        <div className="primeiro-acesso">
          <section className="primeiro-registro" aria-labelledby="primeiro-registro-titulo">
            <h2 id="primeiro-registro-titulo">O que você quer organizar primeiro?</h2>
            <p>Você pode começar sem conectar nenhuma conta.</p>
            {doAplicativo && <p>Depois deste passo, volte ao aplicativo e clique em Entrar.</p>}
            <Grupo ref={tiposRef} className="primeiro-tipos" aria-label="Tipo de registro">
              {opcoes.map((opcao) => (
                <Botao
                  key={opcao.id}
                  data-tipo={opcao.id}
                  variante={tipo === opcao.id ? "suave" : "contorno"}
                  aria-pressed={tipo === opcao.id}
                  disabled={ocupado}
                  onClick={() => {
                    setTipo(opcao.id);
                    if (opcao.id !== "tarefa") setUltimoTipo(opcao.id);
                  }}
                >
                  <Icone nome={opcao.icone} tamanho={16} />
                  {opcao.nome}
                </Botao>
              ))}
            </Grupo>
            <div hidden={tipo !== "tarefa"}>
              {!dados &&
                (erroDeTarefas ? (
                  <div role="alert">
                    <p>Não foi possível carregar as tarefas.</p>
                    <Botao variante="texto" onClick={tentarDeNovo}>
                      Tentar de novo
                    </Botao>
                  </div>
                ) : (
                  <p role="status">Carregando tarefas…</p>
                ))}
              <PrimeiraTarefa
                key={versaoDaTarefa}
                fuso={dados?.fuso ?? null}
                aoDigitar={setRascunho}
                aoSalvar={() => aoSalvar("tarefa")}
                aoPular={pular}
                aoOcupar={setOcupado}
              />
            </div>
            {salvo && <p role="status">Salvo. Os outros textos continuam aqui.</p>}
            {contaSalva && (
              <div role="status">
                <p>{contaSalva.texto} Ela aparece em Finanças nesse mês.</p>
                {!rascunho.trim() && !Object.values(outros).some((valor) => valor.trim()) && (
                  <Botao variante="suave" disabled={ocupado} onClick={irAoPainel}>
                    Ir para o Painel
                  </Botao>
                )}
              </div>
            )}
            <div hidden={tipo === "tarefa"}>
              <PrimeiroRegistro
                tipo={ultimoTipo}
                rascunhos={outros}
                mudar={(campo, valor) => setOutros((anterior) => ({ ...anterior, [campo]: valor }))}
                aoSalvar={() => aoSalvar(ultimoTipo)}
                aoPular={pular}
                aoOcupar={setOcupado}
              />
            </div>
            <div className="primeiro-conexoes">
              <Botao
                variante="texto"
                disabled={
                  ocupado ||
                  Boolean(rascunho.trim() || Object.values(outros).some((valor) => valor.trim()))
                }
                onClick={() => navegacao.irPara("/ajustes/conexoes")}
              >
                <Icone nome="vinculo" tamanho={18} /> Configurar conexões quando quiser
              </Botao>
              <p>
                Você escolhe quais registros entram aqui. Para configurar agora, salve ou limpe o
                texto.
              </p>
            </div>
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
              <Icone nome={selecionada.icone} tamanho={19} />
              {tipo === "tarefa" ? "Tarefas de hoje" : selecionada.nome}
            </h3>
            {texto.trim() ? (
              <div className="primeira-previa-tarefa">
                <span className="primeira-previa-caixa" aria-hidden="true" />
                <p>{texto}</p>
                <p className="primeira-previa-nota">
                  {tipo === "tarefa"
                    ? "Prévia da tarefa"
                    : `Prévia de ${selecionada.nome.toLowerCase()}`}
                </p>
              </div>
            ) : (
              <p className="primeira-previa-vazia">
                {tipo === "tarefa"
                  ? "Sua tarefa vai aparecer aqui."
                  : "Seu registro vai aparecer aqui."}
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}
