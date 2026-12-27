import { apagarCopiaDaConexao } from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { criarServicoDeAvisosSimulado } from "@app/conectores/clickup/simulador-de-avisos";
import { ESCOPO_FOTOS_SIMULADO } from "@app/conectores/google/fotos";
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
    contatos: (identidade) =>
      identidade === "conta-1"
        ? [
            {
              nome: "Pessoa sintética",
              enderecos: ["pessoa@exemplo.invalid"],
              padrao: false,
              tipo: "image/png",
              imagem: Uint8Array.from(
                Buffer.from(
                  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
                  "base64",
                ),
              ),
            },
          ]
        : [],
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
  const simulado = criarClickUpSimulado();
  const autorizador = criarProvedorSimulado({ endereco: `${origem}/simulacao-conexoes/clickup` });
  const renovacoes = new Map<string, string>();
  const registrarAcesso = (acesso: string, identidade: string) =>
    simulado.registrar(acesso, {
      workspace: "workspace-sintetico",
      identidade,
      spaces: [{ id: "espaco-sintetico", name: "Espaço de exemplo" }],
      folders: {},
      lists: { "espaco-sintetico": [{ id: "lista-sintetica", name: "Lista de exemplo" }] },
      tasks: [
        {
          id: "tarefa-sintetica",
          name: "Tarefa de exemplo",
          url: "https://app.clickup.com/t/sintetica",
          space: { id: "espaco-sintetico" },
          list: { id: "lista-sintetica" },
          status: { status: "Aberta", type: "open" },
          assignees: [{ id: identidade }],
        },
      ],
    });
  const clickup: ProvedorDeDesenvolvimento = {
    servico: "clickup",
    nome: "ClickUp",
    descricao: "Tarefas atribuídas a mim",
    icone: "plug",
    permissoes: [
      {
        id: "consultar_tarefas",
        nome: "Consultar tarefas atribuídas a mim",
        escopos: ["tarefas.ler"],
        acesso: "consultar",
      },
      {
        id: "alterar_tarefas",
        nome: "Alterar tarefas, com a sua confirmação",
        escopos: ["tarefas.escrever"],
        acesso: "confirmar",
      },
    ],
    autorizador: {
      ...autorizador,
      async trocar(...args) {
        const resultado = await autorizador.trocar(...args);
        if (resultado.situacao === "concedido") {
          registrarAcesso(resultado.acesso, resultado.identidade.id);
          if (resultado.renovacao) renovacoes.set(resultado.renovacao, resultado.identidade.id);
        }
        return resultado;
      },
      async renovar(credencial, sinal) {
        const identidade = renovacoes.get(credencial);
        const resultado = await autorizador.renovar(credencial, sinal);
        if (identidade && resultado.situacao === "renovado") {
          registrarAcesso(resultado.acesso, identidade);
          if (resultado.renovacao) renovacoes.set(resultado.renovacao, identidade);
        }
        return resultado;
      },
      async revogar(credencial, sinal) {
        await autorizador.revogar(credencial, sinal);
        simulado.revogar(credencial.acesso);
      },
    },
    avisosClickUp: criarServicoDeAvisosSimulado(),
    transportarClickUp: async (pedido) =>
      autorizador.aceita(pedido.headers.get("authorization") ?? "")
        ? simulado.transportar(pedido)
        : new Response(null, { status: 401 }),
    async apagarConteudo(contexto, { conexao, permissoes }) {
      if (permissoes === null || permissoes.includes("consultar_tarefas"))
        await apagarCopiaDaConexao(contexto, conexao);
    },
  };
  return [
    ...genericos,
    {
      ...provedorDoGoogle(google, google.transportar),
      autorizador: google,
      permissoes: [
        ...provedorDoGoogle(google, google.transportar).permissoes,
        {
          id: "consultar_fotos",
          nome: "Fotos dos participantes",
          escopos: [ESCOPO_FOTOS_SIMULADO],
          acesso: "consultar" as const,
          opcional: true,
        },
      ],
      buscarFoto: google.buscarFoto,
    },
    clickup,
  ];
}
