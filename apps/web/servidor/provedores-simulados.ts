import { apagarCopiaDaConexao } from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { criarServicoDeAvisosSimulado } from "@app/conectores/clickup/simulador-de-avisos";
import { ESCOPO_FOTOS_SIMULADO } from "@app/conectores/google/fotos";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { criarEnvioGmailSimulado } from "@app/conectores/google/simulador-envio-gmail";
import { criarGmailSimulado } from "@app/conectores/google/simulador-gmail";
import { criarProvedorSimulado } from "@app/conectores/simulador-autorizacao";
import {
  FORMATO_DA_CHAVE_DO_CLICKUP,
  type Provedor,
  provedorDoGoogle,
} from "@app/conexoes/servidor";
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
            { id: "pessoal", nome: "Agenda pessoal", propria: true },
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
  const gmailHabilitado = process.env.GMAIL_SIMULADOR_HABILITADO === "1";
  const gmail = criarGmailSimulado();
  const envioGmail = criarEnvioGmailSimulado();
  const renovacoesDoGmail = new Map<string, string>();
  function registrarGmail(acesso: string, identidade: string) {
    envioGmail.registrar(acesso, identidade, [
      { conversa: `conversa-${identidade}`, messageId: "<mensagem@exemplo.invalid>" },
    ]);
    gmail.registrar(acesso, [
      {
        id: "mensagem-sintetica",
        assunto: "Plano de ensino",
        remetente: "docente@example.invalid",
        data: "2026-12-01",
        texto: `Olá, conta ${identidade}.`,
        html: null,
        resposta: {
          conversa: `conversa-${identidade}`,
          messageId: "<mensagem@exemplo.invalid>",
          referencias: [],
          replyTo: ["docente@exemplo.invalid"],
          from: "docente@exemplo.invalid",
          to: [`${identidade}@exemplo.invalid`],
          cc: [],
        },
        anexos: [
          {
            id: "anexo-sintetico",
            nome: "plano.pdf",
            tipo: "application/pdf",
            tamanho: 128,
            linkDoDrive: null,
          },
        ],
      },
      {
        id: "mensagem-hostil-sintetica",
        assunto: "Mensagem hostil sintética",
        remetente: "sintetico@example.invalid",
        data: "2026-12-02",
        texto: "",
        html: '<script>window.top.golpe = true</script><img src="https://rastreador.invalid/p" onerror="alert(1)"><svg onload="alert(1)"></svg><form action="https://rastreador.invalid"><input></form><meta http-equiv="refresh" content="0;url=https://rastreador.invalid"><base href="https://rastreador.invalid"><div style="background:url(https://rastreador.invalid/css)">Texto sintético</div><a href="javascript:alert(1)">ruim</a><a href="data:text/html,teste">ruim</a>',
        anexos: [],
      },
    ]);
  }
  const autorizadorGoogle = {
    ...google,
    async trocar(...args: Parameters<typeof google.trocar>) {
      const resposta = await google.trocar(...args);
      if (resposta.situacao === "concedido") {
        registrarGmail(resposta.acesso, resposta.identidade.id);
        if (resposta.renovacao) renovacoesDoGmail.set(resposta.renovacao, resposta.identidade.id);
      }
      return resposta;
    },
    async renovar(credencial: string, sinal: AbortSignal) {
      const identidade = renovacoesDoGmail.get(credencial);
      const resposta = await google.renovar(credencial, sinal);
      if (identidade && resposta.situacao === "renovado") {
        registrarGmail(resposta.acesso, identidade);
        if (resposta.renovacao) renovacoesDoGmail.set(resposta.renovacao, identidade);
      }
      return resposta;
    },
  };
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
  // Chaves sintéticas que a pessoa colou: `pk_<número da conta>_<resto>`.
  const chaves = new Set<string>();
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
    porChave: {
      formato: FORMATO_DA_CHAVE_DO_CLICKUP,
      async conferir(chave) {
        if (chave.includes("RECUSADA")) return { situacao: "recusada" };
        const identidade = /^pk_(\d+)_/.exec(chave)?.[1] ?? "1";
        registrarAcesso(chave, identidade);
        chaves.add(chave);
        return {
          situacao: "valida",
          identidade: { id: identidade, rotulo: `Conta sintética ${identidade}` },
        };
      },
    },
    avisosClickUp: criarServicoDeAvisosSimulado(),
    transportarClickUp: async (pedido) =>
      autorizador.aceita(pedido.headers.get("authorization") ?? "") ||
      chaves.has(pedido.headers.get("authorization") ?? "")
        ? simulado.transportar(pedido)
        : new Response(null, { status: 401 }),
    async apagarConteudo(contexto, { conexao, permissoes, avisar }) {
      if (permissoes === null || permissoes.includes("consultar_tarefas"))
        await apagarCopiaDaConexao(contexto, conexao, avisar);
    },
  };
  return [
    ...genericos,
    {
      ...provedorDoGoogle(
        autorizadorGoogle,
        google.transportar,
        undefined,
        false,
        gmailHabilitado,
        true,
      ),
      autorizador: autorizadorGoogle,
      transportarGoogle: google.transportar,
      simulado: true as const,
      ...(gmailHabilitado && {
        transporteGmail: gmail.transporte,
        envioGmail: envioGmail.transporte,
      }),
      permissoes: [
        ...provedorDoGoogle(
          autorizadorGoogle,
          google.transportar,
          undefined,
          false,
          gmailHabilitado,
          true,
        ).permissoes,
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
