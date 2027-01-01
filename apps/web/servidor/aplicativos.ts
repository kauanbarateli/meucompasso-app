/** O que o app do Mac pede à conta, com o texto que a pessoa lê na tela de aceite. */
import type { CapacidadeDoAplicativo } from "@app/servidor/identidade";

export const CAPACIDADES_DOS_APLICATIVOS: readonly CapacidadeDoAplicativo[] = [
  { nome: "assistente.ler", texto: "Ver as fontes autorizadas para inteligência artificial" },
  { nome: "assistente.escrever", texto: "Dar ou retirar permissões da inteligência artificial" },
  { nome: "captura.ler", texto: "Ver as suas capturas" },
  { nome: "captura.escrever", texto: "Capturar ideias e decidir o destino delas" },
  { nome: "notas.ler", texto: "Ver os seus cadernos e notas" },
  { nome: "notas.escrever", texto: "Escrever e organizar as suas notas" },
  { nome: "conta.ler", texto: "Ver os dados da sua conta" },
  {
    nome: "conta.escrever",
    texto:
      "Alterar a aparência e o menu, a imagem e os perfis do Painel, as áreas que você usa e os dispositivos conectados à sua conta",
  },
  { nome: "tarefas.ler", texto: "Ver as suas tarefas" },
  { nome: "tarefas.escrever", texto: "Criar e alterar as suas tarefas" },
  { nome: "agenda.ler", texto: "Ver os seus compromissos na Agenda" },
  { nome: "agenda.detalhes", texto: "Ver os detalhes e participantes dos seus eventos conectados" },
  { nome: "agenda.escrever", texto: "Criar e alterar os seus compromissos na Agenda" },
  { nome: "habitos.ler", texto: "Ver os seus hábitos, os dias marcados e o seu personagem" },
  {
    nome: "habitos.escrever",
    texto: "Criar, alterar e marcar os seus hábitos e mudar o seu personagem",
  },
  { nome: "financas.ler", texto: "Ver as suas finanças e contas a pagar" },
  { nome: "financas.escrever", texto: "Lançar, pagar e alterar as suas finanças" },
  { nome: "avisos.ler", texto: "Ver os seus avisos" },
  { nome: "avisos.escrever", texto: "Marcar, adiar e desligar os seus avisos" },
  { nome: "clickup.anotacoes", texto: "Ler e alterar anotações particulares e opções do ClickUp" },
  { nome: "clickup.escrever", texto: "Preparar ações e anotações de tarefas do ClickUp" },
  { nome: "operacoes.ler", texto: "Ver o andamento das mudanças enviadas a outros serviços" },
  { nome: "operacoes.confirmar", texto: "Confirmar mudanças em outros serviços" },
  { nome: "biblioteca.ler", texto: "Ver os seus livros, filmes, séries e o progresso deles" },
  {
    nome: "biblioteca.escrever",
    texto: "Cadastrar e alterar livros, filmes, séries e o progresso",
  },
  { nome: "arquivos:ler", texto: "Ver e baixar os seus arquivos do Drive" },
  { nome: "arquivos:escrever", texto: "Enviar e organizar os seus arquivos do Drive" },
];

/** O que se pode marcar para um agente de fora (MC26-01): consultar e propor, nunca confirmar. */
export const CAPACIDADES_DOS_AGENTES: readonly CapacidadeDoAplicativo[] = [
  { nome: "tarefas.ler", texto: "Ver as suas tarefas" },
  { nome: "notas.ler", texto: "Ver os seus cadernos e notas" },
  { nome: "agenda.ler", texto: "Ver os seus compromissos na Agenda" },
  { nome: "tarefas.propor", texto: "Propor tarefas novas, para você confirmar" },
  { nome: "clickup.ler", texto: "Ver as tarefas que você trouxe do ClickUp" },
  {
    nome: "externo.propor",
    texto: "Propor concluir tarefas do ClickUp que ele vê, para você confirmar",
  },
];

/** O cliente de transcrições recebe apenas estas capacidades, separadas das do Mac. */
export const CLIENTES_NATIVOS_DELEGADOS = {
  timbro: {
    tipo: "Timbro",
    canal: "timbro",
    capacidades: [
      { nome: "transcricoes.publicar", texto: "Publicar transcrições confirmadas" },
      { nome: "transcricoes.consultar", texto: "Consultar recibos das publicações" },
      { nome: "transcricoes.ocorrencias", texto: "Ver reuniões dos calendários autorizados" },
      { nome: "transcricoes.retirar", texto: "Retirar publicações autorizadas" },
    ],
    naoEnvia: "Não envia áudio, gravações ou reuniões não confirmadas.",
  },
} as const;

/** As mesmas definições valem para a rota OAuth e para a API montada. */
export const OPCOES_DOS_CLIENTES = {
  capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  clientesNativosDelegados: CLIENTES_NATIVOS_DELEGADOS,
  capacidadesDosAgentes: CAPACIDADES_DOS_AGENTES,
} as const;
