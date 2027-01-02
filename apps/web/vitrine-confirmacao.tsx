/** Quadros da janela de confirmação (FN-06), com dados sintéticos e sem servidor. */
"use client";

import { Botao } from "@app/ui";
import {
  ConfirmacaoDeOperacao,
  type ConfirmacaoDeOperacaoProps,
  type SituacaoDaConfirmacao,
} from "@app/ui/confirmacao";
import { useEffect, useRef, useState } from "react";
import "./vitrine-confirmacao.css";

type Quadro = Omit<ConfirmacaoDeOperacaoProps, "situacao" | "aoFechar" | "ref"> & {
  situacao: (registrar: (acao: string) => void) => SituacaoDaConfirmacao;
};

const proposta =
  (extra: Partial<Extract<SituacaoDaConfirmacao, { tipo: "proposta" }>> = {}) =>
  (registrar: (acao: string) => void): SituacaoDaConfirmacao => ({
    tipo: "proposta",
    verbo: "Concluir nos dois",
    aoConfirmar: () => registrar("confirmar"),
    aoCancelar: () => registrar("cancelar"),
    aoConferirDeNovo: () => registrar("conferir de novo"),
    ...extra,
  });

const tarefa: Quadro = {
  titulo: "Tarefa do ClickUp",
  servico: { nome: "ClickUp", item: "a tarefa" },
  origem: { texto: "Aurora   /   Hoje, 11:00", tom: "clickup" },
  objeto: "Revisar os custos da campanha",
  conta: "Conta de exemplo",
  destino: "Aurora, lista Campanha",
  mudancas: [{ campo: "situação", antes: "Em andamento", depois: "Concluída" }],
  consequencia: "A mudança será registrada nos dois aplicativos.",
  situacao: proposta(),
};

const longo =
  "Revisar os custos da campanha de divulgação do segundo semestre, conferindo cada linha do orçamento com o que já foi gasto";

export const QUADROS: Record<string, Quadro> = {
  Proposta: tarefa,
  Irreversível: {
    titulo: "Mensagem do Gmail",
    servico: { nome: "Gmail", item: "o rascunho" },
    origem: { texto: "Gmail   /   Rascunho" },
    objeto: "Orçamento revisado",
    conta: "Conta de exemplo",
    destino: "Equipe de exemplo",
    mudancas: [{ campo: "situação", antes: "Rascunho", depois: "Enviada" }],
    consequencia: "A mensagem sai da sua conta.",
    irreversivel: true,
    situacao: proposta({ verbo: "Enviar" }),
  },
  "Texto longo": {
    ...tarefa,
    objeto: longo,
    conta: `Conta de exemplo com um nome bem comprido ${"semespaco".repeat(8)}`,
    destino: "Espaço Aurora, pasta Planejamento, lista Campanhas do segundo semestre",
    mudancas: [
      { campo: "título", antes: longo, depois: `${longo}, e avisar quem cuida do orçamento` },
      { campo: "descrição", antes: "", depois: `Primeira linha.\nSegunda linha.\n${longo}.` },
      { campo: "prazo", antes: "Hoje, 11:00", depois: "Amanhã, 18:00" },
    ],
    situacao: proposta({ verbo: "Salvar nos dois" }),
  },
  "Longo e irreversível": {
    ...tarefa,
    objeto: longo,
    mudancas: [{ campo: "descrição", antes: longo.repeat(3), depois: longo.repeat(3) }],
    irreversivel: true,
    situacao: proposta({ verbo: "Salvar nos dois" }),
  },
  Vencida: { ...tarefa, situacao: proposta({ vencida: true }) },
  "Nada saiu": { ...tarefa, situacao: proposta({ motivo: "nao_feita", vencida: true }) },
  "Versão mudou": {
    ...tarefa,
    mudancas: [
      { campo: "situação", antes: "Em revisão", depois: "Concluída", anterior: "Em andamento" },
    ],
    situacao: proposta({ motivo: "versao_mudou" }),
  },
  Incerta: { ...tarefa, situacao: () => ({ tipo: "incerta", conferindo: true }) },
  "Incerta entre tentativas": {
    ...tarefa,
    situacao: () => ({ tipo: "incerta", conferindo: false }),
  },
  Recusada: {
    ...tarefa,
    situacao: () => ({ tipo: "recusada", motivo: "A conta não pode mudar esta tarefa." }),
  },
  "A conferir à mão": {
    ...tarefa,
    situacao: (registrar) => ({
      tipo: "a_conferir",
      aoEncerrar: () => registrar("encerrar"),
      aoProporDeNovo: () => registrar("propor de novo"),
    }),
  },
  "Ainda pode concluir": {
    ...tarefa,
    situacao: (registrar) => ({
      tipo: "a_conferir",
      aoEncerrar: () => registrar("encerrar"),
      podeProporAPartirDe: "das 14:30",
    }),
  },
  "Ainda pode concluir, sem hora": {
    ...tarefa,
    situacao: (registrar) => ({ tipo: "a_conferir", aoEncerrar: () => registrar("encerrar") }),
  },
  Feita: { ...tarefa, situacao: () => ({ tipo: "feita" }) },
  "Sem rede": { ...tarefa, semRede: true },
  "Muda ao confirmar": tarefa,
  Agenda: {
    titulo: "Compromisso da Agenda",
    servico: { nome: "Agenda", artigo: "a", item: "o compromisso" },
    origem: { texto: "Agenda   /   Amanhã, 9:00" },
    objeto: "Reunião de planejamento",
    conta: "Conta de exemplo",
    destino: "Calendário de exemplo",
    mudancas: [{ campo: "horário", antes: "9:00", depois: "10:00" }],
    situacao: proposta({ verbo: "Remarcar", motivo: "versao_mudou" }),
  },
};

export function VitrineDaConfirmacao() {
  const [nome, setNome] = useState<string | null>(null);
  const [tema, setTema] = useState("claro");
  const [acoes, setAcoes] = useState<string[]>([]);
  const janela = useRef<HTMLDialogElement>(null);
  const mudou = nome === "Muda ao confirmar" && acoes.includes("confirmar");
  const quadro = nome ? QUADROS[mudou ? "Versão mudou" : nome] : undefined;
  const registrar = (acao: string) => setAcoes((atuais) => [...atuais, acao]);

  useEffect(() => {
    document.documentElement.dataset.mcTheme = tema;
  }, [tema]);
  useEffect(() => {
    if (nome && !janela.current?.open) janela.current?.showModal();
  }, [nome]);

  return (
    <main className="quadros">
      <h1>Confirmação de operação externa</h1>
      <Botao variante="contorno" onClick={() => setTema(tema === "claro" ? "grafite" : "claro")}>
        Tema: {tema}
      </Botao>
      <ul>
        {Object.keys(QUADROS).map((rotulo) => (
          <li key={rotulo}>
            <Botao variante="suave" onClick={() => setNome(rotulo)}>
              {rotulo}
            </Botao>
          </li>
        ))}
      </ul>
      <output aria-label="Ações pedidas">{acoes.join(", ")}</output>
      {quadro && (
        <ConfirmacaoDeOperacao
          {...quadro}
          ref={janela}
          situacao={quadro.situacao(registrar)}
          aoFechar={() => setNome(null)}
        />
      )}
    </main>
  );
}
