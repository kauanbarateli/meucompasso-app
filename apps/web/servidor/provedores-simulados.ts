import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { criarProvedorSimulado } from "@app/conectores/simulador-autorizacao";
import { type Provedor, provedorDoGoogle } from "@app/conexoes/servidor";
import type { ProvedorDeDesenvolvimento } from "./registro-provedores.ts";

const SERVICOS = [
  {
    servico: "agenda-simulada",
    nome: "Agenda simulada",
    icone: "calendar-days",
    descricao: "Calendários e eventos",
    permissoes: [
      { id: "ver", nome: "Ver eventos", escopos: ["eventos.ler"], acesso: "consultar" },
      { id: "mudar", nome: "Mudar eventos", escopos: ["eventos.mudar"], acesso: "editar" },
    ],
  },
  {
    servico: "tarefas-simuladas",
    nome: "Tarefas simuladas",
    icone: "mail",
    descricao: "Espaços e tarefas",
    permissoes: [
      { id: "ver", nome: "Ver tarefas", escopos: ["tarefas.ler"], acesso: "consultar" },
      {
        id: "propor",
        nome: "Alterar com confirmação",
        escopos: ["tarefas.propor"],
        acesso: "confirmar",
      },
    ],
  },
] as const satisfies readonly Omit<Provedor, "autorizador">[];

export function provedoresSimulados(origem: string): readonly ProvedorDeDesenvolvimento[] {
  const genericos = SERVICOS.map((servico) => ({
    ...servico,
    autorizador: criarProvedorSimulado({
      endereco: `${origem}/simulacao-conexoes/${servico.servico}`,
    }),
  }));
  const google = criarGoogleSimulado({
    endereco: `${origem}/simulacao-conexoes/google`,
    calendarios: (identidade) =>
      identidade === "conta-1"
        ? [
            { id: "pessoal", nome: "Agenda pessoal" },
            {
              id: "comprido",
              nome: "Calendário com um nome comprido para conferir a quebra na janela",
            },
            { id: "reunioes", nome: "Reuniões" },
            { id: "viagens", nome: "Viagens" },
            { id: "aulas", nome: "Aulas" },
            { id: "aniversarios", nome: "Aniversários" },
            { id: "consultas", nome: "Consultas" },
          ]
        : [],
  });
  return [...genericos, { ...provedorDoGoogle(google, google.transportar), autorizador: google }];
}
