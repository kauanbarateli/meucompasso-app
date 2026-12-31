/** O registro das telas do app de Mac: módulo novo entra com uma linha. */

import {
  acaoDeReservarTempo,
  blocoDaAgenda,
  telaDaAgenda,
  useItensDaAgendaDoSeuDia,
} from "@app/agenda/interface";
import { AcoesPropostas, AjustesDeIa, type JanelaDaOrigem } from "@app/assistente/interface";
import { AjustesDeAvisos, AvisoNoEvento, avisoDaTarefa, SinoDeAvisos } from "@app/avisos/interface";
import { Biblioteca, blocoDeLeituraAtual, ObrasDaNota } from "@app/biblioteca/interface";
import { comandosDaCasca } from "@app/busca/dominio";
import { AjustesDeAtalhos } from "@app/busca/interface";
import { COMANDOS_DA_CAPTURA } from "@app/captura/dominio";
import {
  AtalhoDePendentes,
  BotaoCapturar,
  origemDaNota,
  origemDaTarefa,
  TelaCapturas,
} from "@app/captura/interface";
import {
  AlterarNoClickUp,
  buscaDoClickUp,
  ComentarNoClickUp,
  ConfirmarPropostaNoClickUp,
  ConfirmarRetornoNoClickUp,
  CriarNoClickUp,
} from "@app/clickup/interface";
import type { ComandoDeTeclado } from "@app/cliente/comandos";
import { useCliente } from "@app/cliente/interface";
import { ConviteDeConexoes } from "@app/conexoes/interface";
import {
  AjustesDeAgentes,
  AjustesDeAparelhos,
  AjustesDeAparencia,
  AtalhosDoPerfil,
  AvisoDeEmailPendente,
  MeuPerfil,
  SecaoDeSuporte,
  SugestaoDeFuso,
  useImagemDaCapa,
  useMinhaConta,
  usePessoaDoPerfil,
} from "@app/conta/interface";
import { COMANDOS_DOS_ESTUDOS } from "@app/estudos/dominio";
import {
  AcaoDaSessaoEmTarefas,
  ComProjetoDoEstudo,
  PropostaDeEstudos,
  projetoDaTarefaDeEstudo,
  TelaEstudos,
} from "@app/estudos/interface";
import { blocoDeContasAPagar, blocoDeOrcamento, TelaFinancas } from "@app/financas/interface";
import { COMANDOS_DOS_HABITOS } from "@app/habitos/dominio";
import { blocoDeHabitos, TelaHabitos } from "@app/habitos/interface";
import { COMANDOS_DAS_NOTAS } from "@app/notas/dominio";
import { CriarNotaRapida, TelaNotas, TrechoDaNota } from "@app/notas/interface";
import {
  AjustesDeAreas,
  type BlocoDoPainel,
  CabecalhoDoPainel,
  LinhaDoPerfilDoPainel,
  Painel,
  ProvedorDePerfis,
  type ReferenciaDaLeitura,
  SeAtiva,
  type SecaoDeAjustes,
  SeuDia,
  type TelaRegistrada,
  useAreas,
} from "@app/painel/interface";
import { COMANDOS_DOS_PROJETOS } from "@app/projetos/dominio";
import {
  blocoDeProjetos,
  campoDoProjeto,
  colunaDoProjeto,
  NomeDoProjeto,
  ProjetosDoRegistro,
  TelaProjetos,
  verProjetoDaTarefa,
} from "@app/projetos/interface";
import {
  AjustesDeTranscricao,
  DispositivosDeTranscricao,
  reuniaoDaTarefa,
} from "@app/reunioes/interface";
import { COMANDOS_DAS_TAREFAS } from "@app/tarefas/dominio";
import {
  type AcaoRegistradaDaBarra,
  type AcaoRegistradaDaTarefa,
  blocoDeTarefasDeHoje,
  ContadorDeTarefas,
  JanelaDeTarefasDoPainel,
  ListaDeTarefas,
  useItensDeTarefasDoSeuDia,
} from "@app/tarefas/interface";
// novo-modulo: imports
import {
  type ComponentProps,
  createContext,
  createElement,
  Fragment,
  useContext,
  useMemo,
} from "react";
import { comRetomada } from "../../web/telas/com-retomada.tsx";
import { AjustesDaCapturaNoMac } from "./ajustes-captura.tsx";
import { AlertasDesteMac } from "./alertas.tsx";
import { BaixarDadosNoMac } from "./baixar-dados.tsx";
import { ConexoesNoMac } from "./conexoes.tsx";
import { blocoDoDriveNoMac, DriveMac } from "./drive.tsx";
import { ExcluirContaNoMac } from "./excluir-conta.tsx";
import { PreviaNaTroca } from "./previa-do-fuso.tsx";
import { AjustesDoWidget } from "./widget.tsx";

/** A proposta externa é confirmada na janela da própria origem (ADR 0127). */
export const janelaDaOrigem: JanelaDaOrigem = ({ proposta, preparar, aoMudar, aoFechar }) => {
  const tarefa = proposta.records[0];
  if (proposta.action !== "clickup.concluir" || !tarefa) return null;
  return proposta.state === "pendente"
    ? createElement(ConfirmarPropostaNoClickUp, { tarefa, preparar, aoMudar, aoFechar })
    : // Já confirmada e sem terminar: a janela comum da tarefa, com a operação que ficou aberta.
      createElement(AlterarNoClickUp, {
        tarefa: { id: tarefa, source: { id: "clickup" } },
        aoMudar,
        destino: { coluna: "done", aoFechar },
      });
};

const SecaoDoAssistente = () =>
  createElement(
    Fragment,
    null,
    createElement(AjustesDeIa),
    createElement(AcoesPropostas, { janelaDaOrigem }),
  );

const ReferenciaDoPainel = createContext<ReferenciaDaLeitura | null>(null);
export const ProvedorDaReferenciaDoPainel = ReferenciaDoPainel.Provider;

const acompanhamento = blocoDeTarefasDeHoje.acompanhamento;
export const BLOCOS: readonly BlocoDoPainel[] = [
  {
    ...blocoDeTarefasDeHoje,
    acompanhamento: {
      ...acompanhamento,
      useLeitura() {
        const referencia = useContext(ReferenciaDoPainel);
        return { ...acompanhamento.useLeitura(), referencia };
      },
    },
  },
  blocoDeHabitos,
  { ...blocoDeContasAPagar, modelos: ["trabalho"] },
  { ...blocoDeOrcamento, modelos: ["trabalho"] },
  blocoDoDriveNoMac,
  { ...blocoDeLeituraAtual, modelos: ["faculdade"] },
  blocoDaAgenda,
  blocoDeProjetos,
];
/** O campo do projeto sai do detalhe com Projetos desativado; a tarefa segue igual. */
const campoDoProjetoSeAtivo = {
  ...campoDoProjeto,
  Acao: (props: ComponentProps<typeof campoDoProjeto.Acao>) =>
    createElement(SeAtiva, { modulo: "projetos" }, createElement(campoDoProjeto.Acao, props)),
};
/** "Projetos" junto de um registro que não é tarefa; sai com a área desativada. */
const projetosDo = (tipo: string, id: string) =>
  createElement(SeAtiva, { modulo: "projetos" }, createElement(ProjetosDoRegistro, { tipo, id }));
const projetosDaNota = {
  id: "projetos",
  Acao: ({ nota }: { nota: { id: string } }) => projetosDo("nota", nota.id),
};
const NoEventoDaAgenda = ({ evento }: { evento: { id: string } }) =>
  createElement(
    Fragment,
    null,
    createElement(AvisoNoEvento, { evento }),
    projetosDo("compromisso", evento.id),
  );
const ProjetosNoLivro = ({ livro }: { livro: { id: string } }) => projetosDo("livro", livro.id);
const ProjetosNoVideo = ({ obra }: { obra: { id: string; tipo: "series" | "film" } }) =>
  projetosDo(obra.tipo === "series" ? "serie" : "filme", obra.id);
const buscaDoClickUpSeAtiva = {
  ...buscaDoClickUp,
  Acao: () => createElement(SeAtiva, { modulo: "clickup" }, createElement(buscaDoClickUp.Acao)),
};
const AcaoCriarNoClickUp = () =>
  createElement(SeAtiva, { modulo: "clickup" }, createElement(CriarNoClickUp));
export const ACOES_DA_BARRA_DE_TAREFAS: readonly AcaoRegistradaDaBarra[] = [
  buscaDoClickUpSeAtiva,
  { id: "criar-clickup", Acao: AcaoCriarNoClickUp },
];
export const ACOES_DAS_TAREFAS: readonly AcaoRegistradaDaTarefa[] = [
  campoDoProjetoSeAtivo,
  {
    ...verProjetoDaTarefa,
    Acao: (props: ComponentProps<typeof verProjetoDaTarefa.Acao>) =>
      createElement(SeAtiva, { modulo: "projetos" }, createElement(verProjetoDaTarefa.Acao, props)),
  },
  {
    ...projetoDaTarefaDeEstudo,
    Acao: (props: ComponentProps<typeof projetoDaTarefaDeEstudo.Acao>) =>
      createElement(
        SeAtiva,
        { modulo: "estudos" },
        createElement(
          SeAtiva,
          { modulo: "projetos" },
          createElement(projetoDaTarefaDeEstudo.Acao, props),
        ),
      ),
  },
  {
    id: "nome-do-projeto-do-estudo",
    origens: ["estudos"],
    posicao: "caminho",
    somenteOrigem: true,
    Acao: ({ tarefa }) =>
      createElement(
        SeAtiva,
        { modulo: "estudos" },
        createElement(
          SeAtiva,
          { modulo: "projetos" },
          createElement(ComProjetoDoEstudo, {
            tarefa,
            escrever: (projeto: string) => createElement(NomeDoProjeto, { projeto }),
          }),
        ),
      ),
  },
  acaoDeReservarTempo,
  origemDaTarefa,
  reuniaoDaTarefa,
  avisoDaTarefa,
];
export const COLUNA_DAS_TAREFAS = colunaDoProjeto;

const AvisoDeEmailNoMac = () => <AvisoDeEmailPendente somenteNavegador />;
/** Onde cada tipo de aviso abre o seu item. */
export const ITENS_COM_AVISO: Record<string, { tela: string; parametro: string; rotulo?: string }> =
  {
    tarefa: { tela: "/tarefas", parametro: "tarefa" },
    contaapagar: { tela: "/financas", parametro: "conta", rotulo: "Abrir conta" },
    compromisso: { tela: "/agenda", parametro: "semana", rotulo: "Abrir na Agenda" },
    regrapessoal: {
      tela: "/ajustes/inteligencia-artificial",
      parametro: "regra",
      rotulo: "Abrir nos Ajustes",
    },
  };
export const enderecoDoItem = (tipo: string) => ITENS_COM_AVISO[tipo] ?? null;

export const SinoDaCasca = () =>
  createElement(SeAtiva, { modulo: "avisos" }, createElement(SinoDeAvisos, { enderecoDoItem }));

const SeuDiaDaCasca = () => {
  const tarefas = useItensDeTarefasDoSeuDia();
  const agenda = useItensDaAgendaDoSeuDia();
  const { pessoa } = usePessoaDoPerfil();
  return createElement(SeuDia, {
    fontes: [tarefas, agenda],
    fuso: pessoa?.fuso ?? tarefas.fuso ?? agenda.fuso,
  });
};
const TelaDaAgendaComAviso = () => {
  const { pessoa } = usePessoaDoPerfil();
  return createElement(telaDaAgenda.Tela, {
    noEvento: NoEventoDaAgenda,
    fusoInicial: pessoa?.fuso,
  });
};

const ProjetosComEstudos = () =>
  createElement<ComponentProps<typeof TelaProjetos>>(TelaProjetos, {
    Proposta: PropostaDeEstudos,
    Retorno: ConfirmarRetornoNoClickUp,
  });

const EstudosDaCasca = () => {
  const { pessoa } = usePessoaDoPerfil();
  return createElement(TelaEstudos, { fuso: pessoa?.fuso ?? null });
};

const TelaPainel = () => {
  const { pessoa, erro } = usePessoaDoPerfil();
  const capa = useImagemDaCapa();
  const { relogio } = useCliente();
  return createElement(
    ProvedorDePerfis,
    { registros: BLOCOS },
    createElement(CabecalhoDoPainel, {
      pessoa,
      capa,
      agora: relogio.agora(),
      erro,
      acoes: createElement(
        Fragment,
        null,
        createElement(SeAtiva, { modulo: "captura" }, createElement(AtalhoDePendentes)),
        createElement(SinoDaCasca),
        // Quadro 3-190: Capturar fica no canto, logo depois do sino.
        createElement(SeAtiva, { modulo: "captura" }, createElement(BotaoCapturar)),
      ),
    }),
    createElement(AvisoDeEmailNoMac),
    createElement(SugestaoDeFuso, { Previa: PreviaNaTroca }),
    createElement(Painel, {
      blocos: BLOCOS,
      seuDia: createElement(SeuDiaDaCasca),
      JanelaDeTarefasDoPainel,
    }),
    createElement(SeAtiva, { modulo: "conexoes" }, createElement(ConviteDeConexoes)),
    createElement(AtalhosDoPerfil),
  );
};

const SessaoNaTarefa = ({
  id,
  aoMudar,
  aoFechar,
}: {
  id: string;
  aoMudar: () => void;
  aoFechar?: (() => void) | undefined;
}) => {
  const { pessoa } = usePessoaDoPerfil();
  return createElement(
    SeAtiva,
    { modulo: "estudos" },
    createElement(AcaoDaSessaoEmTarefas, { id, fuso: pessoa?.fuso ?? null, aoMudar, aoFechar }),
  );
};
const TelaTarefas = () =>
  createElement(ListaDeTarefas, {
    // Confirmar no ClickUp precisa do serviço: sem internet, a janela diz e nada fica na fila.
    acoesDaOrigem: (tarefa, aoMudar, destino) =>
      tarefa.source?.id === "estudos"
        ? createElement(SessaoNaTarefa, { id: tarefa.id, aoMudar, aoFechar: destino?.aoFechar })
        : createElement(
            Fragment,
            null,
            createElement(AlterarNoClickUp, { tarefa, aoMudar, destino }),
            !destino &&
              createElement(
                SeAtiva,
                { modulo: "clickup" },
                createElement(ComentarNoClickUp, { tarefa }),
              ),
          ),
  });
const TelaDasCapturas = () => {
  const { dados } = useMinhaConta();
  return createElement(TelaCapturas, { fuso: dados?.fuso ?? undefined });
};
export const CAPTURAS: TelaRegistrada = {
  id: "capturas",
  aceitaAssistente: true,
  modulo: "captura",
  titulo: "Capturas",
  endereco: "/capturas",
  icone: "lista",
  Tela: TelaDasCapturas,
};

const PerfilNoMac = comRetomada(() => <MeuPerfil Previa={PreviaNaTroca} somenteNavegador />);

/** Os comandos que os módulos declaram. O Cofre não declara nenhum. */
export const COMANDOS_DECLARADOS: readonly ComandoDeTeclado[] = [
  ...COMANDOS_DA_CAPTURA,
  ...COMANDOS_DAS_TAREFAS,
  ...COMANDOS_DAS_NOTAS,
  ...COMANDOS_DOS_PROJETOS,
  ...COMANDOS_DOS_HABITOS,
  ...COMANDOS_DOS_ESTUDOS,
];

/** Os que valem nesta casca, com as áreas que a conta deixa ligadas. */
export function useComandosDaCasca(
  telas: readonly TelaRegistrada[] = TELAS,
): readonly ComandoDeTeclado[] {
  const { desativadas } = useAreas();
  return useMemo(
    () => comandosDaCasca(COMANDOS_DECLARADOS, telas, desativadas),
    [telas, desativadas],
  );
}

const SecaoDeAtalhos = () => createElement(AjustesDeAtalhos, { comandos: useComandosDaCasca() });

/** "Perfil do painel" abre a lista de Aparência (20-1176): a linha é do Painel, a seção, da Conta. */
const AparenciaComPerfil = () =>
  createElement(AjustesDeAparencia, { perfil: createElement(LinhaDoPerfilDoPainel) });

export const SECOES: readonly SecaoDeAjustes[] = [
  {
    id: "perfil",
    modulo: "conta",
    titulo: "Meu perfil",
    icone: "perfil",
    endereco: "/ajustes/perfil",
    lugar: { coluna: "estreita", ordem: 1 },
    precisaDeInternet: false,
    Secao: PerfilNoMac,
  },
  {
    id: "conexoes",
    modulo: "conexoes",
    titulo: "Contas e conexões",
    icone: "plug",
    endereco: "/ajustes/conexoes",
    lugar: { coluna: "larga", ordem: 3 },
    precisaDeInternet: true,
    Secao: ConexoesNoMac,
  },
  {
    id: "excluir-conta",
    modulo: "conta",
    titulo: "Excluir minha conta",
    icone: "excluir",
    endereco: "/ajustes/excluir-conta",
    lugar: { coluna: "larga", ordem: 9 },
    precisaDeInternet: false,
    Secao: ExcluirContaNoMac,
  },
  {
    id: "timbro",
    modulo: "reunioes",
    titulo: "Timbro",
    icone: "permissao",
    endereco: "/ajustes/timbro",
    lugar: { coluna: "larga", ordem: 5 },
    precisaDeInternet: true,
    Secao: AjustesDeTranscricao,
  },
  {
    id: "dispositivos",
    modulo: "reunioes",
    titulo: "Dispositivos",
    icone: "permissao",
    endereco: "/ajustes/dispositivos",
    lugar: { coluna: "larga", ordem: 4 },
    precisaDeInternet: true,
    Secao: DispositivosDeTranscricao,
  },
  {
    id: "baixar-dados",
    modulo: "conta",
    titulo: "Baixar meus dados",
    icone: "lista",
    endereco: "/ajustes/baixar-dados",
    lugar: { coluna: "larga", ordem: 8 },
    precisaDeInternet: false,
    Secao: BaixarDadosNoMac,
  },
  {
    id: "aparencia",
    modulo: "conta",
    titulo: "Aparência",
    icone: "aparencia",
    endereco: "/ajustes/aparencia",
    lugar: { coluna: "larga", ordem: 1 },
    precisaDeInternet: false,
    Secao: AparenciaComPerfil,
  },
  {
    id: "avisos",
    modulo: "avisos",
    titulo: "Avisos",
    icone: "sino",
    endereco: "/ajustes/avisos",
    lugar: { coluna: "larga", ordem: 2 },
    precisaDeInternet: true,
    Secao: AjustesDeAvisos,
  },
  {
    id: "alertas",
    modulo: "avisos",
    titulo: "Alertas neste Mac",
    icone: "sino",
    endereco: "/ajustes/alertas",
    lugar: { coluna: "estreita", ordem: 3 },
    // É a escolha deste Mac, e vale sem rede.
    precisaDeInternet: false,
    Secao: AlertasDesteMac,
  },
  {
    id: "widget-mac",
    modulo: "conta",
    titulo: "Widget neste Mac",
    icone: "aparencia",
    endereco: "/ajustes/widget-mac",
    lugar: { coluna: "estreita", ordem: 5 },
    precisaDeInternet: false,
    Secao: AjustesDoWidget,
  },
  {
    id: "captura-mac",
    modulo: "captura",
    titulo: "Captura neste Mac",
    icone: "lista",
    endereco: "/ajustes/captura-mac",
    lugar: { coluna: "estreita", ordem: 4 },
    precisaDeInternet: false,
    Secao: AjustesDaCapturaNoMac,
  },
  // novo-modulo: ajustes
  {
    id: "inteligencia-artificial",
    modulo: "assistente",
    titulo: "Inteligência artificial",
    icone: "permissao",
    endereco: "/ajustes/inteligencia-artificial",
    lugar: { coluna: "estreita", ordem: 6 },
    precisaDeInternet: true,
    Secao: SecaoDoAssistente,
  },
  {
    id: "atalhos",
    modulo: "busca",
    titulo: "Atalhos do teclado",
    icone: "lista",
    endereco: "/ajustes/atalhos",
    lugar: { coluna: "larga", ordem: 6 },
    precisaDeInternet: true,
    Secao: SecaoDeAtalhos,
  },
  {
    id: "aparelhos",
    modulo: "conta",
    titulo: "Aparelhos conectados",
    icone: "protecao",
    endereco: "/ajustes/aparelhos",
    lugar: { coluna: "estreita", ordem: 9 },
    precisaDeInternet: true,
    Secao: AjustesDeAparelhos,
  },
  {
    id: "agentes",
    modulo: "conta",
    titulo: "Agentes conectados",
    icone: "permissao",
    endereco: "/ajustes/agentes",
    lugar: { coluna: "estreita", ordem: 7 },
    precisaDeInternet: true,
    Secao: AjustesDeAgentes,
  },
  {
    id: "areas",
    modulo: "painel",
    titulo: "Áreas",
    icone: "lista",
    endereco: "/ajustes/areas",
    lugar: { coluna: "larga", ordem: 7 },
    precisaDeInternet: true,
    Secao: AjustesDeAreas,
  },
  {
    id: "suporte",
    modulo: "conta",
    titulo: "Ajuda e suporte",
    icone: "informacao",
    endereco: "/ajustes/suporte",
    lugar: { coluna: "estreita", ordem: 8 },
    precisaDeInternet: false,
    // O app leva as telas no pacote: sem as páginas do serviço, a seção só prepara o texto.
    Secao: SecaoDeSuporte,
  },
];

/** O trecho é desenhado por Notas, e de qual obra a nota é, pela Biblioteca: nenhum importa o outro. */
const TrechoNaBiblioteca = ({ nota }: { nota: { id: string } }) =>
  createElement(SeAtiva, { modulo: "notas" }, createElement(TrechoDaNota, { nota }));
const obrasDaNota = {
  id: "biblioteca",
  Acao: ({ nota }: { nota: { id: string } }) =>
    createElement(SeAtiva, { modulo: "biblioteca" }, createElement(ObrasDaNota, { nota })),
};
const TelaDasNotas = () => {
  const { dados } = useMinhaConta();
  return createElement(TelaNotas, {
    fuso: dados?.fuso ?? undefined,
    extras: [origemDaNota, obrasDaNota, projetosDaNota],
  });
};
const TelaDaBiblioteca = () => {
  const { desativadas } = useAreas();
  return createElement(Biblioteca, {
    noLivro: ProjetosNoLivro,
    noVideo: ProjetosNoVideo,
    trechoDaNota: TrechoNaBiblioteca,
    criarNota: desativadas.has("notas") ? undefined : CriarNotaRapida,
  });
};

export const TELAS: readonly TelaRegistrada[] = [
  {
    id: "painel",
    aceitaAssistente: true,
    titulo: "Painel",
    endereco: "/",
    icone: "painel",
    Tela: TelaPainel,
  },
  {
    id: "tarefas",
    aceitaAssistente: true,
    titulo: "Tarefas",
    endereco: "/tarefas",
    icone: "tarefas",
    Tela: TelaTarefas,
    Contador: ContadorDeTarefas,
  },
  { ...telaDaAgenda, aceitaAssistente: true, Tela: TelaDaAgendaComAviso },
  {
    id: "projetos",
    aceitaAssistente: true,
    titulo: "Projetos",
    endereco: "/projetos",
    icone: "pastas",
    Tela: ProjetosComEstudos,
  },
  {
    id: "habitos",
    aceitaAssistente: true,
    titulo: "Hábitos",
    endereco: "/habitos",
    icone: "alvo",
    Tela: TelaHabitos,
  },
  { id: "estudos", titulo: "Estudos", endereco: "/estudos", icone: "capelo", Tela: EstudosDaCasca },
  {
    id: "notas",
    aceitaAssistente: true,
    titulo: "Notas",
    endereco: "/notas",
    icone: "arquivo",
    Tela: TelaDasNotas,
  },
  {
    id: "financas",
    aceitaAssistente: true,
    titulo: "Finanças",
    endereco: "/financas",
    icone: "carteira",
    Tela: TelaFinancas,
  },
  {
    id: "biblioteca",
    aceitaAssistente: true,
    titulo: "Biblioteca",
    endereco: "/biblioteca",
    icone: "biblioteca",
    Tela: TelaDaBiblioteca,
  },
  // novo-modulo: telas
  {
    id: "drive",
    aceitaAssistente: true,
    modulo: "arquivos",
    titulo: "Drive",
    endereco: "/drive",
    icone: "drive",
    Tela: DriveMac,
  },
];
