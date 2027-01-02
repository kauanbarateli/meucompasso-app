/**
 * Duas contas com todos os módulos juntos (MC30-02, ADR 0135). Nada aqui nomeia uma operação:
 * comandos, consultas, privadas, trabalhos, arquivos, vistas da cópia, busca, perguntas, ações e
 * ferramentas saem do que os módulos declaram. Módulo novo entra com o exemplar dele, o mesmo que
 * a recuperação já pede, sem caso escrito aqui.
 */
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { criarPropostas } from "@app/assistente/servidor";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarArmazenamentoS3 } from "@app/conectores/armazenamento";
import { criarSimuladorS3 } from "@app/conectores/simulador-armazenamento";
import { aceitar } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import type { Banco } from "@app/servidor/banco";
import type { Contexto, ModuloNoServidor } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { semearExclusaoDasConexoes } from "../../../packages/testes/tests/exemplares.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CAPACIDADES_DOS_AGENTES } from "../servidor/aplicativos.ts";
import {
  entradaDe,
  entradaDoComando,
  entradaDoEsquema,
  frasesEm,
  identificadoresEm,
  linhasDe,
  pedeIdentificador,
  semearConta,
  tabelasComTitular,
} from "./acesso-cruzado-apoio.ts";
import { ligarAgente } from "./agentes-apoio.ts";
import { MODULOS_DE_TRABALHO_INVENTARIADOS } from "./inventario-de-trabalhos-mc30.ts";
import { abrirAmbienteComClickup } from "./montagem-clickup-simulada.ts";

const PRAZO = 600_000;
/** Linhas que só existem com um processo no meio do caminho: não há o que ler delas. */
const SEM_LINHA = new Set(["public.account_erasures"]);

let modulos: readonly ModuloNoServidor[];
let modulosDoControle: readonly ModuloNoServidor[];
let cenario: Awaited<ReturnType<typeof abrirAmbienteComClickup>>;
let cenarioDoControle: Awaited<ReturnType<typeof abrirAmbienteComClickup>>;
let ambiente: Ambiente;
let ambienteDoControle: Ambiente;
let a: Pessoa;
let b: Pessoa;
let controle: Pessoa;
let alvosDoControle: Id[];
let tabelas: string[];
let arquivo: { arquivo: Id; versao: Id };
/** Um identificador da conta A por tabela, e o que só ela tem: identificadores e textos. */
let alvos: Id[];
let segredos: Set<string>;
let frases: string[];

beforeAll(async () => {
  cenario = await abrirAmbienteComClickup();
  ambiente = cenario.ambiente;
  modulos = cenario.modulos;
  a = await ambiente.pessoa();
  await aceitar(ambiente.banco, a.titular, textosAtuais());
  // O acesso de um agente, para as tabelas dele também terem linha.
  await ligarAgente(ambiente, a, ["tarefas.ler"], {
    modulos,
    propostas: criarPropostas({ modulos, operacoes: cenario.operacoes }),
  });
  arquivo = await semearConta(ambiente, a);
  await cenario.conectar(a, "Zircônio sintético de A");
  // Só esta bateria mantém a exclusão em andamento para provar a tabela de conexões.
  await semearExclusaoDasConexoes(
    (texto, valores) => ambiente.comoAdmin(texto, valores),
    a.titular,
  );
  tabelas = await tabelasComTitular(ambiente);
  // A outra conta nasce depois: parte dos exemplares vai para "a primeira conta que houver".
  b = await ambiente.pessoa();
  await aceitar(ambiente.banco, b.titular, textosAtuais());
  await cenario.conectar(b, "Aurora sintética de B");
  // Os exemplares incluem tabelas globais e instruções que escolhem a primeira conta.
  // Uma base própria dá a mesma massa ao controle sem alterar os dados nem os globais de A.
  cenarioDoControle = await abrirAmbienteComClickup();
  ambienteDoControle = cenarioDoControle.ambiente;
  modulosDoControle = cenarioDoControle.modulos;
  controle = await ambienteDoControle.pessoa();
  await aceitar(ambienteDoControle.banco, controle.titular, textosAtuais());
  await ligarAgente(ambienteDoControle, controle, ["tarefas.ler"], {
    modulos: modulosDoControle,
    propostas: criarPropostas({
      modulos: modulosDoControle,
      operacoes: cenarioDoControle.operacoes,
    }),
  });
  await semearConta(ambienteDoControle, controle);
  await cenarioDoControle.conectar(controle, "Controle sintético");
  const linhasDoControle = await linhasDe(ambienteDoControle, tabelas, controle.titular);
  alvosDoControle = [...new Set(identificadoresEm(JSON.stringify(linhasDoControle)))] as Id[];

  const deA = await linhasDe(ambiente, tabelas, a.titular);
  const deB = await linhasDe(ambiente, tabelas, b.titular);
  const comuns = new Set(identificadoresEm(JSON.stringify(deB)));
  // Os identificadores fixos das sementes valem nas duas contas.
  segredos = new Set(
    identificadoresEm(JSON.stringify(deA)).filter(
      (id) => !comuns.has(id) && !id.startsWith("01990000-"),
    ),
  );
  segredos.add(a.titular);
  const frasesDeB = frasesEm(deB);
  frases = [...frasesEm(deA)].filter((frase) => !frasesDeB.has(frase));
  alvos = [
    ...new Set([
      a.titular,
      ...Object.values(deA).flatMap((linhas) =>
        linhas.flatMap((linha) => {
          const registro = JSON.parse(linha) as Record<string, unknown>;
          return [registro.id, registro.task_id, registro.object_id].filter(
            (id): id is Id => typeof id === "string" && segredos.has(id),
          );
        }),
      ),
    ]),
  ];
}, PRAZO);
afterAll(async () => {
  try {
    await ambienteDoControle?.fechar();
  } finally {
    await ambiente?.fechar();
  }
});

/** O que a resposta mostrou da outra conta. O que o próprio pedido mandou não conta. */
function vazou(
  resposta: unknown,
  mandado: readonly string[] = [],
  frasesEnviadas: readonly string[] = [],
) {
  const texto = JSON.stringify(resposta) ?? "";
  return [
    ...identificadoresEm(texto).filter((id) => segredos.has(id) && !mandado.includes(id)),
    ...frases.filter(
      (frase) =>
        !frasesEnviadas.includes(frase) && texto.includes(JSON.stringify(frase).slice(1, -1)),
    ),
  ];
}

/** Só dispensa uma frase inteira se ela estava em algum valor do pedido de B. */
function frasesEnviadasNoPedido(campos: unknown, sensiveis: readonly string[]) {
  const contem = (valor: unknown, frase: string): boolean => {
    if (typeof valor === "string") return valor.includes(frase);
    if (valor && typeof valor === "object")
      return Object.values(valor).some((item) => contem(item, frase));
    return false;
  };
  return sensiveis.filter((frase) => contem(campos, frase));
}

it("só desconta frases inteiras enviadas por B, inclusive no documento", () => {
  const pedido = { title: "Nota sintética", content: '{"texto":"Curso sintético"}' };
  expect(
    frasesEnviadasNoPedido(pedido, [
      "Nota sintética",
      "Curso sintético",
      "Nota sintética de A",
      "Segredo de A",
    ]),
  ).toEqual(["Nota sintética", "Curso sintético"]);
});

/** A resposta sem o que só ecoa o pedido, para comparar um identificador com outro. */
const semEco = (resposta: unknown, id: string) =>
  (JSON.stringify(resposta) ?? "")
    .replaceAll(id, "<id>")
    .replace(/"(request_id|operation_id)":"[^"]*",?/g, "");

// Uma resposta vazia ou um erro não prova que o alvo próprio existe.
function temDadoProprio(resultado: unknown): boolean {
  const dado =
    typeof resultado === "object" && resultado !== null && "data" in resultado
      ? resultado.data
      : resultado;
  if (dado === null || dado === undefined || dado === false || dado === "" || dado === 0)
    return false;
  if (Array.isArray(dado)) return dado.some(temDadoProprio);
  if (typeof dado !== "object") return true;
  const metadados = new Set([
    "version",
    "version_id",
    "request_id",
    "cursor",
    "after",
    "before",
    "next",
    "offset",
    "limit",
    "total",
    "count",
    "contagem",
    "mais",
    "has_more",
  ]);
  return Object.entries(dado).some(
    ([campo, valor]) => !metadados.has(campo) && temDadoProprio(valor),
  );
}

const contextoDe = (
  pessoa: Pessoa,
  banco: Contexto["banco"],
  origem: Ambiente = ambiente,
): Contexto => ({
  banco,
  titular: pessoa.titular,
  fuso: fuso("America/Sao_Paulo"),
  agora: origem.relogio.agora(),
  cadastro: origem.relogio.agora(),
  doAplicativo: true,
  temCapacidade: () => true,
  alcanca: () => true,
});

/** Roda como a conta B. A falha vira resposta: ela também não pode contar nada. */
async function comoB(trabalho: (contexto: Contexto) => Promise<unknown>): Promise<unknown> {
  try {
    return await ambiente.banco.comoPessoa(b.titular, (banco) => trabalho(contextoDe(b, banco)));
  } catch (falha) {
    return { falha: falha instanceof Error ? falha.message : "desconhecida" };
  }
}

/** A conta A tem de continuar exatamente como estava. */
async function semTocarEmA(trabalho: () => Promise<void>) {
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  await trabalho();
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
}

/** Cada exclusão aparece como JSON curto, sem conteúdo da pessoa. */
type ExclusaoDoControle = { tipo: string; modulo: string; nome: string; motivo: string };

// Cada exclusão precisa apontar um caso de isolamento já conferido.
type ExclusaoEsperada = ExclusaoDoControle & {
  prova: { arquivo: string; caso: string };
};
const EXCLUSOES_ESPERADAS: ExclusaoEsperada[] = [
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "iniciarSessaoDeLeitura",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "modules/biblioteca/tests/leitura-em-andamento.banco.test.ts",
      caso: "outra conta não vê nem encerra a leitura",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "pausarSessaoDeLeitura",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "modules/biblioteca/tests/leitura-em-andamento.banco.test.ts",
      caso: "outra conta não vê nem encerra a leitura",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "retomarSessaoDeLeitura",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "modules/biblioteca/tests/leitura-em-andamento.banco.test.ts",
      caso: "outra conta não vê nem encerra a leitura",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "encerrarSessaoDeLeitura",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "modules/biblioteca/tests/leitura-em-andamento.banco.test.ts",
      caso: "outra conta não vê nem encerra a leitura",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "descartarSessaoDeLeitura",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "modules/biblioteca/tests/leitura-em-andamento.banco.test.ts",
      caso: "outra conta não vê nem encerra a leitura",
    },
  },
  {
    tipo: "consulta",
    modulo: "biblioteca",
    nome: "procurarCapas",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/capas.banco.test.ts",
      caso: "capa achada: a busca sai do servidor só com título e autor",
    },
  },
  {
    tipo: "consulta",
    modulo: "clickup",
    nome: "pendentePublicacaoClickUp",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/clickup-alteracao.banco.test.ts",
      caso: "comentário preserva o texto, recusa outra conta e não repete após resposta perdida",
    },
  },
  {
    tipo: "consulta",
    modulo: "agenda",
    nome: "agendasGoogleParaCriar",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-consultas.banco.test.ts",
      caso: "agendasGoogleParaCriar e regrasDeTranscricao: cada conta vê sua agenda e regra",
    },
  },
  {
    tipo: "consulta",
    modulo: "biblioteca",
    nome: "historicoDeLeitura",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "isola livro e registro, inclusive com os mesmos identificadores nas duas contas",
    },
  },
  {
    tipo: "consulta",
    modulo: "notas",
    nome: "notasExcluidas",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-consultas.banco.test.ts",
      caso: "notasExcluidas: cada conta vê apenas sua nota excluída",
    },
  },
  {
    tipo: "consulta",
    modulo: "notas",
    nome: "sobrasDeVersoes",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-consultas.banco.test.ts",
      caso: "sobrasDeVersoes: cada conta vê apenas sua versão resolvida",
    },
  },
  {
    tipo: "consulta",
    modulo: "arquivos",
    nome: "anexosParaGmail",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-consultas.banco.test.ts",
      caso: "anexosParaGmail: cada conta lista somente seus anexos prontos",
    },
  },
  {
    tipo: "consulta",
    modulo: "reunioes",
    nome: "conexoesDeTranscricao",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/pareamento-timbro.banco.test.ts",
      caso: "mostra só a conexão da conta e encerra sem apagar transcrições",
    },
  },
  {
    tipo: "consulta",
    modulo: "reunioes",
    nome: "regrasDeTranscricao",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-consultas.banco.test.ts",
      caso: "agendasGoogleParaCriar e regrasDeTranscricao: cada conta vê sua agenda e regra",
    },
  },
  {
    tipo: "consulta",
    modulo: "clickup",
    nome: "tarefaNoClickUp",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/clickup-busca.banco.test.ts",
      caso: "a conta de A não aparece para B",
    },
  },
  {
    tipo: "consulta",
    modulo: "projetos",
    nome: "itensDoProjeto",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-consultas.banco.test.ts",
      caso: "itensDoProjeto: cada conta lê somente os próprios vínculos",
    },
  },
  {
    tipo: "consulta",
    modulo: "projetos",
    nome: "materiaisRecentes",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/vinculos.banco.test.ts",
      caso: "materiais recentes só incluem vínculos acessíveis da própria conta",
    },
  },
  {
    tipo: "consulta",
    modulo: "arquivos",
    nome: "pesquisarGmail",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-consultas.banco.test.ts",
      caso: "pesquisarGmail: B pesquisa sua conta e não pesquisa a conta de A",
    },
  },
  {
    tipo: "comando",
    modulo: "clickup",
    nome: "iniciarCargaClickUp",
    motivo: "controle próprio não foi aplicado: HTTP 200, código sem_permissao",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-clickup.banco.test.ts",
      caso: "iniciarCargaClickUp: B não inicia a carga da conexão de A",
    },
  },
  {
    tipo: "comando",
    modulo: "clickup",
    nome: "descobrirClickUp",
    motivo: "controle próprio não foi aplicado: HTTP 200, código sem_permissao",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-clickup.banco.test.ts",
      caso: "descobrirClickUp: B não descobre os espaços pela conexão de A",
    },
  },
  {
    tipo: "comando",
    modulo: "clickup",
    nome: "proporAlteracaoClickUp",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/clickup-alteracao.banco.test.ts",
      caso: "outra conta não lê, não propõe nem confirma a mudança de uma tarefa que não é dela",
    },
  },
  {
    tipo: "comando",
    modulo: "clickup",
    nome: "proporComentarioClickUp",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/clickup-alteracao.banco.test.ts",
      caso: "comentário preserva o texto, recusa outra conta e não repete após resposta perdida",
    },
  },
  {
    tipo: "comando",
    modulo: "clickup",
    nome: "proporCriacaoClickUp",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-clickup.banco.test.ts",
      caso: "proporCriacaoClickUp: B não propõe criar na lista de A",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "restaurarEvento",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/agenda.banco.test.ts",
      caso: "a restauração de uma série excluída pertence à conta que a criou",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "moverReserva",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/reserva.banco.test.ts",
      caso: "B não reserva sobre tarefa de A, não vê nem move a reserva e pode usar seu próprio identificador",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "excluirReserva",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "excluirReserva não alcança a reserva da outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "restaurarReserva",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "restaurarReserva não alcança a reserva excluída da outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "criarReserva",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/reserva.banco.test.ts",
      caso: "B não reserva sobre tarefa de A, não vê nem move a reserva e pode usar seu próprio identificador",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "proporAlteracaoAgendaGoogle",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/agenda-descricao-google.banco.test.ts",
      caso: "guarda a descrição nova em operação aberta, mas não grava a anterior em nenhuma tabela",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "proporCriacaoAgendaGoogle",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/agenda-descricao-google.banco.test.ts",
      caso: "guarda a descrição nova em operação aberta, mas não grava a anterior em nenhuma tabela",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "proporAgendaSemDescricao",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/agenda-descricao-google.banco.test.ts",
      caso: "guarda a descrição nova em operação aberta, mas não grava a anterior em nenhuma tabela",
    },
  },
  {
    tipo: "comando",
    modulo: "arquivos",
    nome: "proporEnvioGmail",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "proporEnvioGmail não propõe o rascunho da outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "avisos",
    nome: "mudarAviso",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera o aviso, a escolha e a preferência de A",
    },
  },
  {
    tipo: "comando",
    modulo: "avisos",
    nome: "marcarAviso",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/avisos.banco.test.ts",
      caso: "B não vê nem mexe no aviso de A",
    },
  },
  {
    tipo: "comando",
    modulo: "cofre",
    nome: "editarItemDoCofre",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "editarItemDoCofre: B não edita o item de A, nem com o passe do próprio Cofre",
    },
  },
  {
    tipo: "comando",
    modulo: "cofre",
    nome: "recomecarCofre",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "recomecarCofre: B, com a própria senha, não recomeça o Cofre de A",
    },
  },
  {
    tipo: "comando",
    modulo: "cofre",
    nome: "trocarCofrePorSenha",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "trocarCofrePorSenha: B não troca as vias do Cofre de A com provas iguais às dele",
    },
  },
  {
    tipo: "comando",
    modulo: "cofre",
    nome: "trocarCofrePorRecuperacao",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/cofre.banco.test.ts",
      caso: "troca as duas vias na mesma gravação, revoga passes e repete o recibo",
    },
  },
  {
    tipo: "comando",
    modulo: "cofre",
    nome: "criarItemDoCofre",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/cofre.banco.test.ts",
      caso: "grava só envelopes com passe, isola contas, detecta conflito e limpa o item excluído",
    },
  },
  {
    tipo: "comando",
    modulo: "conexoes",
    nome: "desligarGmailDoGoogle",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "não desliga a conexão da outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "conexoes",
    nome: "desligarEnvioDoGmailDoGoogle",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "não desliga a conexão da outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "conexoes",
    nome: "desligarDriveDoGoogle",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/conexoes/drive-autorizacao.banco.test.ts",
      caso: "pede Drive só para a conexão escolhida, conserva a Agenda e não aceita conexão de outra pessoa",
    },
  },
  {
    tipo: "comando",
    modulo: "conta",
    nome: "desconectarOutrosAparelhos",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "modules/conta/tests/aparelhos.banco.test.ts",
      caso: "lista os aparelhos ligados à conta, marca o atual e desconecta só os outros",
    },
  },
  {
    tipo: "comando",
    modulo: "conta",
    nome: "encerrarAgente",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem revoga o agente de A",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "selecionarCurso",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não lê, não altera e não escolhe o curso de A",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "acertarOcorrencia",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "acertarOcorrencia não altera ocorrência alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "excluirItemDaFatura",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera o cartão, a compra, o item e o pagamento de A",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "restaurarItemDaFatura",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera o cartão, a compra, o item e o pagamento de A",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "gerarOcorrencia",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/repeticoes.banco.test.ts",
      caso: "B não vê a regra de A, nem a muda, nem gera dela",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "lancarNaFatura",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "lancarNaFatura não usa cartão alheio",
    },
  },
  {
    tipo: "comando",
    modulo: "painel",
    nome: "mudarPainel",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "os perfis do Painel ficam separados mesmo com identificador fixo",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "encerrarConexaoDeTranscricao",
    motivo: "sem entidade semeada na conta dona",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não encerra o aparelho de transcrição de A",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "corrigirRegistroDeLeitura",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "isola livro e registro, inclusive com os mesmos identificadores nas duas contas",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "excluirRegistroDeLeitura",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "excluirRegistroDeLeitura não exclui leitura alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "desfazerExclusaoDeLeitura",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "desfazerExclusaoDeLeitura não restaura leitura alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "desfazerAssistido",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "desfazerAssistido não altera filme alheio",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "alterarObra",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "alterarObra não edita obra alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "excluirObra",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "isola filme, registro assistido e a estante entre as contas",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "desfazerExclusaoDeObra",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "desfazerExclusaoDeObra não restaura obra alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "desligarNotaDaObra",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê, não desliga e não usa as notas ligadas às obras de A",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "religarNotaAObra",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê, não desliga e não usa as notas ligadas às obras de A",
    },
  },
  {
    tipo: "comando",
    modulo: "conexoes",
    nome: "desligarAgendaDoGoogle",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "não desliga a conexão da outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "conexoes",
    nome: "desligarFotosDoGoogle",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "não desliga a conexão da outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "conexoes",
    nome: "escolherCalendarioDoGoogle",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/conexoes/calendarios-google.banco.test.ts",
      caso: "grava cada escolha, mantém o que ainda existe e não transfere escolhas para calendários novos",
    },
  },
  {
    tipo: "comando",
    modulo: "notas",
    nome: "escolherVersaoDaNota",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/versoes-de-nota.banco.test.ts",
      caso: "B não lê, não guarda sobre a nota de A e não escolhe a versão de A",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "apagarResumoDaReuniao",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "apagarResumoDaReuniao: B não apaga resumo pronto de A",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "aceitarSugestao",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê, não aceita e não usa a reunião de A para criar tarefa",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "recusarSugestao",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "recusarSugestao: B não recusa sugestão da reunião de A",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "alterarVinculoDaTranscricao",
    motivo: "sem entidade compatível na conta de controle",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "alterarVinculoDaTranscricao: B não altera vínculo de A",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "editarOcorrencia",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "editarOcorrencia não alcança a série da outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "agenda",
    nome: "excluirEvento",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "excluirEvento não alcança o evento da outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "cofre",
    nome: "configurarCofre",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "configurarCofre: os identificadores de A, usados por B, valem como quaisquer outros",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "pausarSessaoEstudo",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "não muda sessão alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "retomarSessaoEstudo",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "não muda sessão alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "encerrarSessaoEstudo",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "não muda sessão alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "corrigirSessaoEstudo",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "não muda sessão alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "desfazerSessaoEstudo",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "modules/estudos/tests/sessoes.banco.test.ts",
      caso: "repetir a mesma sessão não soma duas vezes; desfazer devolve o tempo e não alcança outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "editarCurso",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não lê, não altera e não escolhe o curso de A",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "replanejarPlano",
    motivo: "entrada alheia ou ausente inválida",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "replanejarPlano não altera plano alheio",
    },
  },
  {
    tipo: "comando",
    modulo: "habitos",
    nome: "marcarDia",
    motivo: "controle próprio não foi aplicado: HTTP 200, código dia_sem_marca",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "marcarDia não marca o hábito de outra conta",
    },
  },
  {
    tipo: "consulta",
    modulo: "agenda",
    nome: "pendenciaAgendaGoogle",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "pendenciaAgendaGoogle não revela a operação da outra conta",
    },
  },
  {
    tipo: "consulta",
    modulo: "agenda",
    nome: "detalheDaReserva",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/reserva.banco.test.ts",
      caso: "B não reserva sobre tarefa de A, não vê nem move a reserva e pode usar seu próprio identificador",
    },
  },
  {
    tipo: "consulta",
    modulo: "assistente",
    nome: "propostasDoAssistente",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/propostas.banco.test.ts",
      caso: "outra conta não vê nem decide a proposta",
    },
  },
  {
    tipo: "consulta",
    modulo: "assistente",
    nome: "previaDaRegra",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "previaDaRegra: B não vê o que a regra faria no calendário de A",
    },
  },
  {
    tipo: "consulta",
    modulo: "avisos",
    nome: "avisoDoItem",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/avisos.banco.test.ts",
      caso: "B não vê nem mexe no aviso de A",
    },
  },
  {
    tipo: "consulta",
    modulo: "captura",
    nome: "capturas",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/captura.banco.test.ts",
      caso: "não traz nada, nem pelo identificador nem como ponto de partida da página",
    },
  },
  {
    tipo: "consulta",
    modulo: "captura",
    nome: "capturaDeOrigem",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/captura.banco.test.ts",
      caso: "uma conta não vê, não converte e não desfaz a captura de outra",
    },
  },
  {
    tipo: "consulta",
    modulo: "conexoes",
    nome: "eventosDoGoogle",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/conexoes/eventos-google.banco.test.ts",
      caso: "consulta eventos durante a pausa sem registrar leitura nem agendar trabalho",
    },
  },
  {
    tipo: "consulta",
    modulo: "estudos",
    nome: "previaDoPlano",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "previaDoPlano não revela o curso de outra conta",
    },
  },
  {
    tipo: "consulta",
    modulo: "projetos",
    nome: "projetosDoRegistro",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê, não desliga e não usa os vínculos de A",
    },
  },
  {
    tipo: "consulta",
    modulo: "reunioes",
    nome: "origemDaReuniao",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê, não aceita e não usa a reunião de A para criar tarefa",
    },
  },
  {
    tipo: "consulta",
    modulo: "reunioes",
    nome: "transcricaoDaOcorrencia",
    motivo: "entrada própria não passou ou não distinguiu alvo ausente",
    prova: {
      arquivo: "apps/web/tests/leitura-transcricao.banco.test.ts",
      caso: "oferece eventos próximos e grava só a escolha explícita do titular",
    },
  },
  {
    tipo: "consulta",
    modulo: "agenda",
    nome: "leituraAgendaGoogle",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "leituraAgendaGoogle não lê o evento da outra conta",
    },
  },
  {
    tipo: "consulta",
    modulo: "arquivos",
    nome: "mensagemGmail",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/gmail.banco.test.ts",
      caso: "pesquisa por conta, isola erro e nunca grava o conteúdo ou termo",
    },
  },
  {
    tipo: "consulta",
    modulo: "arquivos",
    nome: "metadadosDaCopiaDoGoogle",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-copia-google.banco.test.ts",
      caso: "metadadosDaCopiaDoGoogle usa a seleção e a credencial reais do titular",
    },
  },
  {
    tipo: "consulta",
    modulo: "assistente",
    nome: "perguntaLivre",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "perguntaLivre: o identificador da conversa de A, usado por B, não traz nada de A",
    },
  },
  {
    tipo: "consulta",
    modulo: "conexoes",
    nome: "arquivosGoogle",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "arquivosGoogle não lista os arquivos da outra conta",
    },
  },
  {
    tipo: "consulta",
    modulo: "conexoes",
    nome: "navegarDriveGoogle",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/conexoes/drive-seletor.banco.test.ts",
      caso: "a navegação ampla exige concessão por conta e só lê o simulador",
    },
  },
  {
    tipo: "consulta",
    modulo: "conexoes",
    nome: "fotoDoParticipante",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/conexoes/fotos-google.banco.test.ts",
      caso: "pede fotos separadamente, isola titulares e origens e não exporta a imagem",
    },
  },
  {
    tipo: "consulta",
    modulo: "projetos",
    nome: "historicoDeDelegacoesDoProjeto",
    motivo: "provedor simulado não configurado ou entrada própria recusada",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "historicoDeDelegacoesDoProjeto: B não lê o histórico de A",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "registrarLeitura",
    motivo: "controle próprio não foi aplicado: HTTP 200, código nao_encontrado",
    prova: {
      arquivo: "modules/biblioteca/tests/biblioteca.banco.test.ts",
      caso: "não permite apontar um registro para um livro de outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "registrarAssistido",
    motivo: "controle próprio não foi aplicado: HTTP 200, código nao_encontrado",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "isola filme, registro assistido e a estante entre as contas",
    },
  },
  {
    tipo: "comando",
    modulo: "biblioteca",
    nome: "ligarNotaAObra",
    motivo: "controle próprio não foi aplicado: HTTP 200, código nao_encontrado",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê, não desliga e não usa as notas ligadas às obras de A",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "gerarResumoDaReuniao",
    motivo: "controle próprio não foi aplicado: HTTP 200, código nao_encontrado",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "gerarResumoDaReuniao: B não gera resumo de transcrição de A",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "procurarTarefasNaReuniao",
    motivo: "controle próprio não foi aplicado: HTTP 200, código nao_encontrado",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "procurarTarefasNaReuniao: B não procura na transcrição de A",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "criarTarefaDaFala",
    motivo: "controle próprio não foi aplicado: HTTP 200, código nao_encontrado",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê, não aceita e não usa a reunião de A para criar tarefa",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "criarRegraDeTranscricao",
    motivo: "controle próprio não foi aplicado: HTTP 200, código nao_encontrado",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "criarRegraDeTranscricao: B não referencia o calendário de A",
    },
  },
  {
    tipo: "comando",
    modulo: "reunioes",
    nome: "vincularTranscricaoAoEvento",
    motivo: "controle próprio não foi aplicado: HTTP 200, código nao_encontrado",
    prova: {
      arquivo: "apps/web/tests/leitura-transcricao.banco.test.ts",
      caso: "oferece eventos próximos e grava só a escolha explícita do titular",
    },
  },
  {
    tipo: "comando",
    modulo: "busca",
    nome: "registrarAbertura",
    motivo: "controle próprio não foi aplicado: HTTP 200, código registro_indisponivel",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "registrarAbertura: B não registra a tarefa de A",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "fixarSessao",
    motivo: "controle próprio não foi aplicado: HTTP 200, código registro_indisponivel",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não lê, não altera e não escolhe o curso de A",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "excluirPlano",
    motivo: "controle próprio não foi aplicado: HTTP 200, código registro_indisponivel",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não lê, não altera e não escolhe o curso de A",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "iniciarSessaoEstudo",
    motivo: "controle próprio não foi aplicado: HTTP 200, código registro_indisponivel",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "não usa curso alheio",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "registrarSessaoEstudo",
    motivo: "controle próprio não foi aplicado: HTTP 200, código registro_indisponivel",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "não usa curso alheio",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "aceitarPlano",
    motivo: "controle próprio não foi aplicado: HTTP 200, código registro_indisponivel",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "aceitarPlano não aceita curso de outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "cofre",
    nome: "confirmarCofre",
    motivo: "controle próprio não foi aplicado: HTTP 400, código invalido",
    prova: {
      arquivo: "apps/web/tests/cofre.banco.test.ts",
      caso: "confirma só a configuração atual e invalida a chave anterior na retomada",
    },
  },
  {
    tipo: "comando",
    modulo: "operacoes",
    nome: "confirmarOperacao",
    motivo: "controle próprio não foi aplicado: HTTP 400, código invalido",
    prova: {
      arquivo: "packages/servidor/tests/operacoes.banco.test.ts",
      caso: "B não vê nem decide o que é de A, mesmo com o identificador e o resumo",
    },
  },
  {
    tipo: "comando",
    modulo: "operacoes",
    nome: "encerrarOperacao",
    motivo: "controle próprio não foi aplicado: HTTP 400, código invalido",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "encerrarOperacao: B não encerra a operação de A que está a conferir",
    },
  },
  {
    tipo: "comando",
    modulo: "operacoes",
    nome: "reproporOperacao",
    motivo: "controle próprio não foi aplicado: HTTP 400, código invalido",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "reproporOperacao: B não propõe de novo a operação de A",
    },
  },
  {
    tipo: "comando",
    modulo: "notas",
    nome: "guardarVersaoDaNota",
    motivo: "controle próprio não foi aplicado: HTTP 200, código nota_excluida",
    prova: {
      arquivo: "apps/web/tests/versoes-de-nota.banco.test.ts",
      caso: "B não lê, não guarda sobre a nota de A e não escolhe a versão de A",
    },
  },
  {
    tipo: "comando",
    modulo: "assistente",
    nome: "desfazerExecucaoDaRegra",
    motivo: "controle próprio não foi aplicado: HTTP 200, código regra_indisponivel",
    prova: {
      arquivo: "apps/web/tests/regras-pessoais.banco.test.ts",
      caso: "B não vê, não desliga e não desfaz a regra de A",
    },
  },
  {
    tipo: "comando",
    modulo: "assistente",
    nome: "desfazerItemDaRegra",
    motivo: "controle próprio não foi aplicado: HTTP 200, código regra_indisponivel",
    prova: {
      arquivo: "apps/web/tests/regras-pessoais.banco.test.ts",
      caso: "B não vê, não desliga e não desfaz a regra de A",
    },
  },
  {
    tipo: "comando",
    modulo: "assistente",
    nome: "criarRegraPessoal",
    motivo: "controle próprio não foi aplicado: HTTP 200, código regra_indisponivel",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "criarRegraPessoal: B não liga regra sobre o calendário de A",
    },
  },
  {
    tipo: "comando",
    modulo: "projetos",
    nome: "vincularTarefa",
    motivo: "controle próprio não foi aplicado: HTTP 200, código projeto_indisponivel",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera o projeto de A, nem o projeto das tarefas de A",
    },
  },
  {
    tipo: "comando",
    modulo: "projetos",
    nome: "vincularRegistro",
    motivo: "controle próprio não foi aplicado: HTTP 200, código projeto_indisponivel",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê, não desliga e não usa os vínculos de A",
    },
  },
  {
    tipo: "comando",
    modulo: "avisos",
    nome: "adiarAviso",
    motivo: "controle próprio não foi aplicado: HTTP 200, código ainda_nao_tocou",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera o aviso, a escolha e a preferência de A",
    },
  },
  {
    tipo: "comando",
    modulo: "avisos",
    nome: "marcarAvisoVisto",
    motivo: "controle próprio não foi aplicado: HTTP 200, código ainda_nao_tocou",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera o aviso, a escolha e a preferência de A",
    },
  },
  {
    tipo: "comando",
    modulo: "assistente",
    nome: "confirmarProposta",
    motivo: "controle próprio não foi aplicado: HTTP 200, código acao_indisponivel",
    prova: {
      arquivo: "apps/web/tests/propostas.banco.test.ts",
      caso: "outra conta não vê nem decide a proposta",
    },
  },
  {
    tipo: "comando",
    modulo: "assistente",
    nome: "prepararProposta",
    motivo: "controle próprio não foi aplicado: HTTP 200, código acao_indisponivel",
    prova: {
      arquivo: "apps/web/tests/propostas-sonda.banco.test.ts",
      caso: "[guarda] outra conta não prepara a proposta externa",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "criarCompra",
    motivo: "controle próprio não foi aplicado: HTTP 200, código cartao_indisponivel",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera o cartão, a compra, o item e o pagamento de A",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "pagarFatura",
    motivo: "controle próprio não foi aplicado: HTTP 200, código cartao_indisponivel",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "pagarFatura não usa cartão alheio",
    },
  },
  {
    tipo: "comando",
    modulo: "arquivos",
    nome: "copiarDoGoogle",
    motivo: "controle próprio não foi aplicado: HTTP 200, código sem_permissao",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-copia-google.banco.test.ts",
      caso: "copiarDoGoogle usa a autorização real por titular e por cada referência",
    },
  },
  {
    tipo: "comando",
    modulo: "conexoes",
    nome: "registrarArquivoGoogle",
    motivo: "controle próprio não foi aplicado: HTTP 200, código sem_permissao",
    prova: {
      arquivo: "apps/web/tests/conexoes/drive-seletor.banco.test.ts",
      caso: "a navegação ampla exige concessão por conta e só lê o simulador",
    },
  },
  {
    tipo: "comando",
    modulo: "tarefas",
    nome: "concluirTarefa",
    motivo: "controle próprio não foi aplicado: HTTP 200, código situacao_invalida",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "responde igual para o registro de A e para um identificador que não existe",
    },
  },
  {
    tipo: "comando",
    modulo: "tarefas",
    nome: "restaurarTarefaEditada",
    motivo: "controle próprio não foi aplicado: HTTP 200, código versao_antiga",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "restaurarTarefaEditada: B não restaura a tarefa excluída de A",
    },
  },
  {
    tipo: "comando",
    modulo: "estudos",
    nome: "ligarEstudoAoHabito",
    motivo: "controle próprio não foi aplicado: HTTP 200, código habito_indisponivel",
    prova: {
      arquivo: "apps/web/tests/estudo-no-habito.banco.test.ts",
      caso: "uma conta não liga nem vê o hábito e o curso da outra",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "pagarConta",
    motivo: "controle próprio não foi aplicado: HTTP 200, código ja_paga",
    prova: {
      arquivo: "apps/web/tests/financas.banco.test.ts",
      caso: "B não vê nem mexe na conta a pagar de A",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "excluirLancamento",
    motivo: "controle próprio não foi aplicado: HTTP 200, código lancamento_da_fatura",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera a conta bancária, o lançamento e a preferência de valores de A",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "excluirCompra",
    motivo: "controle próprio não foi aplicado: HTTP 200, código compra_ja_paga",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera o cartão, a compra, o item e o pagamento de A",
    },
  },
  {
    tipo: "comando",
    modulo: "captura",
    nome: "converterCaptura",
    motivo: "controle próprio não foi aplicado: HTTP 200, código destino_indisponivel",
    prova: {
      arquivo: "apps/web/tests/captura-conta-a-pagar.banco.test.ts",
      caso: "B não converte a captura de A, e o mesmo identificador em B é outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "assistente",
    nome: "desfazerProposta",
    motivo: "controle próprio não foi aplicado: HTTP 200, código sem_desfazer",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "desfazerProposta: B não desfaz a proposta que A confirmou",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "dividirRepeticao",
    motivo: "controle próprio não foi aplicado: HTTP 200, código repeticao_mudou",
    prova: {
      arquivo: "apps/web/tests/repeticoes.banco.test.ts",
      caso: "B não vê a regra de A, nem a muda, nem gera dela",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "criarLancamento",
    motivo: "controle próprio não foi aplicado: HTTP 200, código lancamento_invalido",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "criarLancamento não usa conta bancária alheia",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "criarOrcamento",
    motivo: "controle próprio não foi aplicado: HTTP 200, código orcamento_do_mes_ja_existe",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-rotina.banco.test.ts",
      caso: "criarOrcamento mantém os orçamentos de A e B separados",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "registrarAporte",
    motivo: "controle próprio não foi aplicado: HTTP 200, código meta_indisponivel",
    prova: {
      arquivo: "apps/web/tests/isolamento.banco.test.ts",
      caso: "B não vê nem altera o orçamento, a meta e o aporte de A",
    },
  },
  {
    tipo: "comando",
    modulo: "financas",
    nome: "importarExtrato",
    motivo: "controle próprio não foi aplicado: HTTP 200, código extrato_invalido",
    prova: {
      arquivo: "apps/web/tests/extrato-importacao.banco.test.ts",
      caso: "uma conta não importa, não lê e não reverte o que é da outra",
    },
  },
  {
    tipo: "comando",
    modulo: "arquivos",
    nome: "registrarEnvioDoDrive",
    motivo: "controle próprio não foi aplicado: HTTP 200, código envio_invalido",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-google.banco.test.ts",
      caso: "registrarEnvioDoDrive não reclama o envio reservado pela outra conta",
    },
  },
  {
    tipo: "comando",
    modulo: "assistente",
    nome: "autorizarFonteDaIa",
    motivo: "controle próprio não foi aplicado: HTTP 200, código politica_desatualizada",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-guarda.banco.test.ts",
      caso: "autorizarFonteDaIa: B não autoriza a conta conectada de A",
    },
  },
  {
    tipo: "comando",
    modulo: "modulos",
    nome: "criarEscolhaDeModulo",
    motivo: "controle próprio não foi aplicado: HTTP 200, código escolha_existente",
    prova: {
      arquivo: "apps/web/tests/acesso-cruzado-trabalho.banco.test.ts",
      caso: "criarEscolhaDeModulo: escolhas independentes não atravessam contas",
    },
  },
];
const exclusoesDoControle: ExclusaoDoControle[] = [];
const matrizesConcluidas = new Set<string>();

function excluirDoControle(tipo: string, modulo: string, nome: string, motivo: string) {
  exclusoesDoControle.push({ tipo, modulo, nome, motivo });
}

function ordenarExclusoes(exclusoes: readonly ExclusaoDoControle[]) {
  const chave = ({ tipo, modulo, nome, motivo }: ExclusaoDoControle) =>
    [tipo, modulo, nome, motivo].join("\0");
  return [...exclusoes].sort((a, b) => (chave(a) < chave(b) ? -1 : chave(a) > chave(b) ? 1 : 0));
}

/** Uma linha JSON por módulo; listas longas são repartidas sem perder nomes. */
function emitirLacunas(
  modulo: string,
  tabelasSemMassa: string[],
  consultasSemMassa: string[],
  rotasSemProva: string[],
) {
  const partes = {
    tabelas_sem_massa: tabelasSemMassa,
    consultas_sem_massa: consultasSemMassa,
    rotas_sem_prova: rotasSemProva,
  };
  let linha = {
    medida: "mc30-02",
    modulo,
    tabelas_sem_massa: [] as string[],
    consultas_sem_massa: [] as string[],
    rotas_sem_prova: [] as string[],
  };
  for (const campo of Object.keys(partes) as (keyof typeof partes)[]) {
    for (const nome of partes[campo]) {
      linha[campo].push(nome);
      if (Buffer.byteLength(JSON.stringify(linha), "utf8") > 1100) {
        linha[campo].pop();
        console.info(JSON.stringify(linha));
        linha = {
          medida: "mc30-02",
          modulo,
          tabelas_sem_massa: [],
          consultas_sem_massa: [],
          rotas_sem_prova: [],
        };
        linha[campo].push(nome);
      }
    }
  }
  console.info(JSON.stringify(linha));
}

it(
  "emite as lacunas por módulo em linhas JSON curtas",
  async () => {
    const deA = await linhasDe(ambiente, tabelas, a.titular);
    const id = ambiente.novoId();
    for (const modulo of modulos) {
      const semMassa = modulo.inventario
        .filter((item) => "guarda" in item && !deA[item.tabela]?.length)
        .map((item) => item.tabela)
        .sort();
      const semEntrada = Object.entries(modulo.consultas)
        .filter(
          ([nome, consulta]) =>
            !consulta.entrada.safeParse(entradaDe(consulta.entrada, id, nome)).success,
        )
        .map(([nome]) => nome)
        .sort();
      emitirLacunas(modulo.id, semMassa, semEntrada, []);
    }
    // Até existir uma correspondência demonstrada por rota, não se dá ausência de prova por coberta.
    const rotas = Object.keys(
      import.meta.glob(["../app/**/route.ts", "../app/.well-known/**/route.ts"]),
    )
      .map((arquivo) => arquivo.replace("../app", "").replace(/\/route\.ts$/, ""))
      .sort();
    const doServico = tabelas.filter(
      (tabela) =>
        !modulos.some((modulo) => modulo.inventario.some((item) => item.tabela === tabela)) &&
        !deA[tabela]?.length,
    );
    emitirLacunas("servico", doServico, [], rotas);
  },
  PRAZO,
);

it("as consultas apontadas na matriz aceitam a massa sintética", () => {
  const nomes = [
    "previaDoPlano",
    "semanaDaAgenda",
    "mesDaAgenda",
    "previaDosAvisos",
    "candidatosDeVinculoDeTranscricao",
    "detalheDaTranscricao",
    "resumoDaReuniao",
    "sugestoesDaReuniao",
    "transcricaoDaOcorrencia",
    "trechosDaTranscricao",
  ];
  const consultas = modulos.flatMap((modulo) => Object.entries(modulo.consultas));
  const id = ambiente.novoId();
  for (const nome of nomes) {
    const consulta = consultas.find(([chave]) => chave === nome)?.[1];
    if (!consulta) throw new Error(`Consulta ausente: ${nome}`);
    expect(consulta.entrada.safeParse(entradaDe(consulta.entrada, id, nome)).success, nome).toBe(
      true,
    );
  }
});

it("a massa cobre toda tabela que os módulos declaram com titular", async () => {
  const deA = await linhasDe(ambiente, tabelas, a.titular);
  const declaradas = modulos.flatMap((modulo) => modulo.inventario.map(({ tabela }) => tabela));
  const vazias = declaradas.filter((tabela) => deA[tabela]?.length === 0 && !SEM_LINHA.has(tabela));
  expect(vazias).toEqual([]);
  expect(alvos.length).toBeGreaterThan(30);
  expect(frases.length).toBeGreaterThan(10);
});

it("as rotas de consulta e lote não revelam tarefa de outra conta", async () => {
  // As rotas são as da aplicação, ligadas ao servidor do banco sintético.
  vi.resetModules();
  vi.doMock("../servidor/montagem.ts", async (original) => ({
    ...(await original<typeof import("../servidor/montagem.ts")>()),
    api: () => ambiente.api,
  }));
  try {
    const lote = await import("../app/api/v1/lote-de-consultas/route.ts");
    const consulta = await import("../app/api/v1/consultas/[nome]/route.ts");
    const [tarefa] = await ambiente.comoAdmin<{ id: string }>(
      "SELECT id FROM tasks WHERE owner_id = $1 AND title = $2",
      [a.titular, "Zircônio: tarefa da conta A"],
    );
    if (!tarefa) throw new Error("Tarefa sintética ausente.");
    const planos = [
      {
        nome: "/api/v1/consultas/[nome]",
        pedir: (pessoa: Pessoa, id: string) => {
          const endereco = new URL("/api/v1/consultas/detalheDaTarefa", ORIGEM);
          endereco.searchParams.set("id", id);
          return consulta.GET(new Request(endereco, { headers: pessoa.cabecalhos }));
        },
      },
      {
        nome: "/api/v1/lote-de-consultas",
        pedir: (pessoa: Pessoa, id: string) =>
          lote.POST(
            new Request(`${ORIGEM}/api/v1/lote-de-consultas`, {
              method: "POST",
              headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
              body: JSON.stringify({ consultas: [{ nome: "detalheDaTarefa", params: { id } }] }),
            }),
          ),
      },
    ];
    await semTocarEmA(async () => {
      for (const plano of planos) {
        const deA = await plano.pedir(a, tarefa.id);
        expect(deA.status, plano.nome).toBe(200);
        expect(JSON.stringify(await deA.json()), plano.nome).toContain(
          "Zircônio: tarefa da conta A",
        );
        const inexistente = ambiente.novoId();
        const vistoPorB = await plano.pedir(b, tarefa.id);
        const nadaPorB = await plano.pedir(b, inexistente);
        expect(vistoPorB.status, plano.nome).toBe(nadaPorB.status);
        const corpoB: unknown = await vistoPorB.json();
        const corpoNada: unknown = await nadaPorB.json();
        expect(JSON.stringify(corpoB), plano.nome).not.toContain("Zircônio");
        expect(semEco(corpoB, tarefa.id), plano.nome).toBe(semEco(corpoNada, inexistente));
      }
    });
  } finally {
    vi.doUnmock("../servidor/montagem.ts");
  }
});

it("a rota de comando não altera tarefa alheia nem distingue id ausente", async () => {
  const [tarefa] = await ambiente.comoAdmin<{ id: Id; version: number }>(
    "SELECT id, version FROM tasks WHERE owner_id = $1 AND title = $2",
    [a.titular, "Zircônio: tarefa da conta A"],
  );
  if (!tarefa) throw new Error("Tarefa sintética ausente.");
  vi.resetModules();
  vi.doMock("../servidor/montagem.ts", async (original) => ({
    ...(await original<typeof import("../servidor/montagem.ts")>()),
    api: () => ambiente.api,
  }));
  try {
    const { POST } = await import("../app/api/v1/comandos/route.ts");
    const pedir = async (entity_id: Id) => {
      const operacao = b.envelope("editarTarefa", {
        entity_id,
        observed_version: tarefa.version,
        changes: { title: { seen: "Zircônio: tarefa da conta A", next: "Alteração sintética" } },
      });
      const resposta = await POST(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { ...b.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify(operacao),
        }),
      );
      return { status: resposta.status, corpo: await resposta.json() };
    };
    await semTocarEmA(async () => {
      const ausente = ambiente.novoId();
      const deA = await pedir(tarefa.id);
      const deNada = await pedir(ausente);
      expect(deA.status).toBe(deNada.status);
      expect(semEco(deA.corpo, tarefa.id)).toBe(semEco(deNada.corpo, ausente));
      expect(vazou(deA.corpo, [tarefa.id])).toEqual([]);
    });
  } finally {
    vi.doUnmock("../servidor/montagem.ts");
  }
});

it(
  "uma consulta interrompida após a leitura não entrega dados parciais e pode ser repetida",
  async () => {
    const antes = await linhasDe(ambiente, tabelas, a.titular);
    let leu = 0;
    const banco: Banco = {
      ...ambiente.banco,
      comoPessoa: (titular, trabalho, opcoes) =>
        ambiente.banco.comoPessoa(
          titular,
          async (tx) => {
            await trabalho(tx);
            leu++;
            throw new Error("MARCADOR-QUEDA-CONSULTA");
          },
          opcoes,
        ),
      lerComoPessoa: (titular, trabalho) =>
        ambiente.banco.lerComoPessoa(titular, async (tx) => {
          await trabalho(tx);
          leu++;
          throw new Error("MARCADOR-QUEDA-CONSULTA");
        }),
    };
    const quebrada = criarApi({ ...ambiente.fontes, banco });
    const rota = `${ORIGEM}/api/v1/consultas/listaDeTarefas`;
    const interrompida = await quebrada.tratar(new Request(rota, { headers: a.cabecalhos }));
    expect(leu).toBeGreaterThan(0);
    expect(interrompida.status).toBe(503);
    const corpo = await interrompida.text();
    expect(corpo).not.toContain("Zircônio");
    expect(corpo).not.toContain("MARCADOR-QUEDA-CONSULTA");
    expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
    const repetida = await ambiente.api.tratar(new Request(rota, { headers: a.cabecalhos }));
    expect(repetida.status).toBe(200);
    expect(await repetida.text()).toContain("Zircônio: tarefa da conta A");
  },
  PRAZO,
);

it(
  "cada tabela com titular e amostra recusa leitura, alteração e exclusão entre contas",
  async () => {
    const deA = await linhasDe(ambiente, tabelas, a.titular);
    const vazias = tabelas.filter((tabela) => !deA[tabela]?.length);
    // Tabela vazia não é prova de isolamento: a relação sai na prova para completar a massa.
    console.info("MC30-02 tabelas sem amostra:", JSON.stringify(vazias));
    const povoadas = tabelas.filter((tabela) => (deA[tabela]?.length ?? 0) > 0);
    expect(povoadas.length).toBeGreaterThan(30);
    for (const tabela of povoadas) {
      for (const operacao of ["ler", "alterar", "excluir"] as const) {
        try {
          await ambiente.banco.comoPessoa(b.titular, async (banco) => {
            // O nome é produzido pelo catálogo do Postgres, nunca pelo pedido da pessoa.
            const nome = sql.raw(tabela);
            const consulta =
              operacao === "ler"
                ? sql`SELECT 1 FROM ${nome} WHERE owner_id = ${a.titular}`
                : operacao === "alterar"
                  ? sql`UPDATE ${nome} SET owner_id = owner_id WHERE owner_id = ${a.titular} RETURNING 1`
                  : sql`DELETE FROM ${nome} WHERE owner_id = ${a.titular} RETURNING 1`;
            const resultado = await consulta.execute(banco);
            // Se uma linha aparecer, lançar dentro da transação desfaz qualquer alteração.
            expect(resultado.rows, `${tabela}: ${operacao}`).toEqual([]);
          });
        } catch (erro) {
          // Uma tabela fora do alcance do papel da pessoa é protegida por falta de privilégio.
          if (
            !(typeof erro === "object" && erro !== null && "code" in erro && erro.code === "42501")
          )
            throw erro;
        }
      }
    }
    expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(deA);
  },
  PRAZO,
);

it(
  "nenhuma consulta, pela rota ou por dentro, mostra algo da outra conta",
  async () => {
    const achados: string[] = [];
    let controlesValidos = 0;
    let total = 0;
    let tentativas = 0;
    let semNenhuma = 0;
    let semIdEVazia = 0;
    vi.resetModules();
    vi.doMock("../servidor/montagem.ts", async (original) => ({
      ...(await original<typeof import("../servidor/montagem.ts")>()),
      api: () => ambiente.api,
    }));
    try {
      const { GET } = await import("../app/api/v1/consultas/[nome]/route.ts");
      for (const modulo of modulos) {
        for (const [nome, consulta] of Object.entries(modulo.consultas)) {
          if (consulta.deFora || consulta.entradaNoCorpo) continue;
          total += 1;
          const porFora = !consulta.soNoAplicativo;
          const perguntar = async (pessoa: Pessoa, id: string) => {
            const entrada = entradaDe(consulta.entrada, id, nome);
            const lida = consulta.entrada.safeParse(entrada);
            try {
              if (!porFora) {
                const resultado = await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
                  const contexto = contextoDe(pessoa, banco);
                  const dados = lida.success ? lida.data : (entrada as never);
                  return consulta.montar(await consulta.carregar(contexto, dados), dados);
                });
                return { ok: lida.success, resultado };
              }
              const textos = Object.entries(entrada).flatMap(([chave, valor]) =>
                typeof valor === "string" ? [[chave, valor] as const] : [],
              );
              const endereco = new URL(`/api/v1/consultas/${nome}`, ORIGEM);
              endereco.search = new URLSearchParams(Object.fromEntries(textos)).toString();
              const resposta = await GET(new Request(endereco, { headers: pessoa.cabecalhos }));
              return { ok: resposta.status === 200, resultado: await resposta.json() };
            } catch (erro) {
              return {
                ok: false,
                resultado: { falha: erro instanceof Error ? erro.message : "desconhecida" },
              };
            }
          };
          const temIdentificador = pedeIdentificador(consulta.entrada, nome);
          const nada = ambiente.novoId();
          const proprioAusente = temIdentificador ? await perguntar(a, nada) : null;
          const positivos: Id[] = [];
          for (const id of temIdentificador ? alvos : [nada]) {
            const proprio = await perguntar(a, id);
            const temConteudo = temDadoProprio(proprio.resultado);
            if (!temIdentificador && proprio.ok && !temConteudo) semIdEVazia += 1;
            if (!proprio.ok || !temConteudo) continue;
            // Um 200 vazio para qualquer id não comprova que a massa pertence ao titular.
            if (
              temIdentificador &&
              semEco(proprio.resultado, id) === semEco(proprioAusente?.resultado, nada)
            )
              continue;
            positivos.push(id);
          }
          if (!positivos.length) {
            excluirDoControle(
              "consulta",
              modulo.id,
              nome,
              "entrada própria não passou ou não distinguiu alvo ausente",
            );
          } else {
            controlesValidos += 1;
          }
          const alvosDaTentativa = temIdentificador ? alvos : [nada];
          if (!alvosDaTentativa.length) {
            excluirDoControle("tentativa", modulo.id, nome, "sem identificador da conta dona");
            if (!positivos.length) semNenhuma += 1;
            continue;
          }
          tentativas += 1;
          await semTocarEmA(async () => {
            const semNada = await perguntar(b, nada);
            for (const id of alvosDaTentativa) {
              const resposta = await perguntar(b, id);
              for (const item of vazou(resposta, [id]))
                achados.push(`${modulo.id}.${nome}: ${item}`);
              if (temIdentificador && semEco(resposta, id) !== semEco(semNada, nada))
                achados.push(`${modulo.id}.${nome}: respondeu diferente para ${id}`);
            }
          });
        }
      }
      console.info(
        JSON.stringify({
          medida: "mc30-02-matriz",
          matriz: "consultas",
          sem_id_e_resposta_vazia: semIdEVazia,
          total,
          com_controle_positivo: controlesValidos,
          com_tentativa_alheia: tentativas,
          sem_controle_e_sem_tentativa: semNenhuma,
        }),
      );
      matrizesConcluidas.add("consultas");
      expect(achados).toEqual([]);
      expect(controlesValidos).toBeGreaterThan(0);
    } finally {
      vi.doUnmock("../servidor/montagem.ts");
    }
  },
  PRAZO,
);

it(
  "consultas de fora e consultas pelo corpo não revelam a outra conta pela API",
  async () => {
    const achados: string[] = [];
    let controlesValidos = 0;
    let total = 0;
    let tentativas = 0;
    let semNenhuma = 0;
    let semIdEVazia = 0;
    vi.resetModules();
    vi.doMock("../servidor/montagem.ts", async (original) => ({
      ...(await original<typeof import("../servidor/montagem.ts")>()),
      api: () => ambiente.api,
    }));
    const transporte = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Transporte externo bloqueado na prova."));
    try {
      const rota = await import("../app/api/v1/consultas/[nome]/route.ts");
      for (const modulo of modulos) {
        for (const [nome, consulta] of Object.entries(modulo.consultas)) {
          if (!consulta.deFora && !consulta.entradaNoCorpo) continue;
          total += 1;
          const pedir = async (pessoa: Pessoa, id: string) => {
            const dados = entradaDe(consulta.entrada, id, nome);
            const url = new URL(`/api/v1/consultas/${nome}`, ORIGEM);
            if (!consulta.entradaNoCorpo) {
              for (const [campo, valor] of Object.entries(dados)) {
                if (typeof valor === "string") url.searchParams.set(campo, valor);
              }
            }
            const resposta = await (consulta.entradaNoCorpo ? rota.POST : rota.GET)(
              new Request(url, {
                method: consulta.entradaNoCorpo ? "POST" : "GET",
                headers: {
                  ...pessoa.cabecalhos,
                  origin: ORIGEM,
                  ...(consulta.entradaNoCorpo && { "content-type": "application/json" }),
                },
                ...(consulta.entradaNoCorpo && { body: JSON.stringify(dados) }),
              }),
            );
            return { ok: resposta.status === 200, corpo: await resposta.json() };
          };
          const nada = ambiente.novoId();
          const temIdentificador = pedeIdentificador(consulta.entrada, nome);
          const proprioAusente = temIdentificador ? await pedir(a, nada) : null;
          const positivos: Id[] = [];
          for (const id of temIdentificador ? alvos : [nada]) {
            const proprio = await pedir(a, id);
            const temConteudo = temDadoProprio(proprio.corpo);
            if (!temIdentificador && proprio.ok && !temConteudo) semIdEVazia += 1;
            if (!proprio.ok || !temConteudo) continue;
            if (
              temIdentificador &&
              semEco(proprio.corpo, id) === semEco(proprioAusente?.corpo, nada)
            )
              continue;
            positivos.push(id);
          }
          if (!positivos.length) {
            excluirDoControle(
              "consulta",
              modulo.id,
              nome,
              consulta.deFora
                ? "provedor simulado não configurado ou entrada própria recusada"
                : "entrada própria não passou ou não distinguiu alvo ausente",
            );
          } else {
            controlesValidos += 1;
          }
          const alvosDaTentativa = temIdentificador ? alvos : [nada];
          if (!alvosDaTentativa.length) {
            excluirDoControle("tentativa", modulo.id, nome, "sem identificador da conta dona");
            if (!positivos.length) semNenhuma += 1;
            continue;
          }
          tentativas += 1;
          await semTocarEmA(async () => {
            const semNada = await pedir(b, nada);
            for (const id of alvosDaTentativa) {
              const resultado = await pedir(b, id);
              for (const valor of vazou(resultado, [id]))
                achados.push(`${modulo.id}.${nome}: ${valor}`);
              if (temIdentificador && semEco(resultado, id) !== semEco(semNada, nada))
                achados.push(`${modulo.id}.${nome}: resposta distingue a conta A`);
            }
          });
        }
      }
      console.info(
        JSON.stringify({
          medida: "mc30-02-matriz",
          matriz: "consultas de fora e pelo corpo",
          sem_id_e_resposta_vazia: semIdEVazia,
          total,
          com_controle_positivo: controlesValidos,
          com_tentativa_alheia: tentativas,
          sem_controle_e_sem_tentativa: semNenhuma,
        }),
      );
      matrizesConcluidas.add("consultas de fora e pelo corpo");
      expect(achados).toEqual([]);
      // A lista pode ser vazia se todas as consultas exigirem provedores não montados.
      console.info(
        JSON.stringify({
          medida: "mc30-02-controle",
          tipo: "consultas-corpo",
          aprovados: controlesValidos,
        }),
      );
    } finally {
      transporte.mockRestore();
      vi.doUnmock("../servidor/montagem.ts");
    }
  },
  PRAZO,
);

// As sondas genéricas não substituem um controle positivo; cada registro informa o alcance.
type Evidencia = { arquivo: string; caso: string; alcance: string; parametrizado?: boolean };
const PROVAS_DAS_PRIVADAS: Record<string, Evidencia> = {
  abrirCofrePorSenha: {
    arquivo: "apps/web/tests/cofre.banco.test.ts",
    caso: "limita tentativas por via e não devolve envelope de outra conta ou cofre pendente",
    alcance: "Outra conta não recebe envelope; abertura própria demonstrada em caso separado.",
  },
  abrirCofrePorRecuperacao: {
    arquivo: "apps/web/tests/acesso-cruzado-cofre-privado.banco.test.ts",
    caso: "abrirCofrePorRecuperacao: B não recebe o envelope de recuperação de A",
    alcance: "Alheio e ausente comparados, com controles das duas contas.",
  },
  pedirPasseDoCofre: {
    arquivo: "apps/web/tests/acesso-cruzado-cofre-privado.banco.test.ts",
    caso: "pedirPasseDoCofre: B, com a própria prova, não recebe passe do Cofre de A",
    alcance: "Alheio e ausente comparados, com controles das duas contas.",
  },
  bloquearCofre: {
    arquivo: "apps/web/tests/acesso-cruzado-cofre-privado.banco.test.ts",
    caso: "bloquearCofre: B não bloqueia o Cofre de A, nem com o passe de A na mão",
    alcance: "Alheio e ausente comparados; o bloqueio próprio tem efeito.",
  },
  listarItensDoCofre: {
    arquivo: "apps/web/tests/cofre.banco.test.ts",
    caso: "grava só envelopes com passe, isola contas, detecta conflito e limpa o item excluído",
    alcance: "A lista seu item e B não usa o passe e o identificador de A.",
  },
};
const PROVAS_DAS_ACOES: Record<string, Evidencia> = {
  "financas.registrar_pagamento": {
    arquivo: "apps/web/tests/acesso-cruzado-leituras.banco.test.ts",
    caso: "financas.registrar_pagamento não propõe a conta alheia",
    alcance: "Alheio e ausente comparados; a conta dona tem resumo.",
  },
  "clickup.concluir": {
    arquivo: "apps/web/tests/acesso-cruzado-clickup.banco.test.ts",
    caso: "clickup.concluir: o agente de B não propõe concluir a tarefa de A",
    alcance: "Alheio e ausente comparados; a dona cria proposta.",
  },
  "tarefas.criar": {
    arquivo: "apps/web/tests/acesso-cruzado.banco.test.ts",
    caso: "nenhuma ação proponível fala do registro da outra conta",
    alcance: "Sonda genérica com entrada e controle próprio; não cita alvo de outra conta.",
  },
};

// Tipos agendados também entram: nem todos são declarados em acompanha.
const ARQUIVO_DOS_TRABALHOS = "apps/web/tests/acesso-cruzado-trabalhos.banco.test.ts";
const PROVAS_DOS_TRABALHOS: Record<string, Evidencia> = {
  "assistente.resumo_reuniao": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos.banco.test.ts",
    caso: "assistente.%s: B não envia a reunião de A à IA",
    alcance: "B não envia dados à IA; a dona obtém o resultado.",
  },
  "assistente.tarefas_reuniao": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos.banco.test.ts",
    caso: "assistente.%s: B não envia a reunião de A à IA",
    alcance: "B não envia dados à IA; a dona obtém o resultado.",
  },
  "assistente.tarefas_regra": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos.banco.test.ts",
    caso: "assistente.tarefas_regra: B não envia a reunião de A à IA",
    alcance: "B não envia dados à IA; a dona obtém o resultado.",
  },
  "assistente.regra_reuniao": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos.banco.test.ts",
    caso: "assistente.regra_reuniao: B não analisa a reunião de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "assistente.regra_aplicar": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos.banco.test.ts",
    caso: "assistente.regra_aplicar: B não aplica a regra à reunião de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "assistente.exclusao_conversa": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos.banco.test.ts",
    caso: "assistente.exclusao_conversa: B não registra a retirada da conversa de A",
    alcance: "B não registra a retirada; a dona a registra.",
  },
  "arquivos.copiaDoGoogle": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos-copias.banco.test.ts",
    caso: "arquivos.copiaDoGoogle não baixa a cópia de A para B",
    alcance: "B não baixa; a dona conclui a cópia.",
  },
  "arquivos.copiaParaFinalizar": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos-copias.banco.test.ts",
    caso: "arquivos.copiaParaFinalizar não publica a cópia de A para B",
    alcance: "B não publica; a dona finaliza a cópia.",
  },
  "arquivos.chave": {
    arquivo: "apps/web/tests/drive.banco.test.ts",
    caso: "outra conta não reclama, confirma ou vê a chave alheia nem a chave sem titular",
    alcance: "B não reclama, confirma ou lê a chave de A nem a sem titular.",
  },
  "exportacao.montar": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos-copias.banco.test.ts",
    caso: "exportacao.montar não monta a cópia de A para B",
    alcance: "Alheio e ausente cancelados; a dona monta a cópia.",
  },
  "exportacao.vencer": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos-copias.banco.test.ts",
    caso: "não remove os arquivos de A para B",
    alcance: "Alheio e ausente cancelados; a dona remove os arquivos.",
    parametrizado: true,
  },
  "exportacao.limpar_fragmentos": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos-copias.banco.test.ts",
    caso: "não remove os arquivos de A para B",
    alcance: "Alheio e ausente cancelados; a dona remove os arquivos.",
    parametrizado: true,
  },
  "exportacao.limpar_tudo": {
    arquivo: "apps/web/tests/acesso-cruzado-trabalhos-copias.banco.test.ts",
    caso: "não remove os arquivos de A para B",
    alcance: "Alheio e ausente cancelados; a dona remove os arquivos.",
    parametrizado: true,
  },
  "financas.repeticao": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "financas.repeticao: B não gera contas da regra de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.aviso": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.aviso: B não toca o aviso de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.tarefa": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.tarefa: B não remarca o aviso da tarefa de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.contaapagar": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.contaapagar: B não marca aviso da conta de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.propostadoassistente": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.propostadoassistente: B não marca aviso da proposta de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.regrapessoal": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.regrapessoal: B não marca aviso da regra de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "reunioes.retirada": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "reunioes.retirada: B não anota a retirada de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "operacoes.operacao_externa": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "operacoes.operacao_externa: B não envia operação confirmada de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "conexoes.renovarConexao": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "conexoes.renovarConexao: B não renova a conexão de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "conexoes.revogarConexao": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "conexoes.revogarConexao: B não revoga a conexão de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "conexoes.apagarCopiaDeConexao": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "conexoes.apagarCopiaDeConexao: B não apaga a cópia de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "conexoes.revogarConcessaoDeConexao": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "conexoes.revogarConcessaoDeConexao: B não revoga a concessão de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "conexoes.listarCalendariosDoGoogle": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "conexoes.listarCalendariosDoGoogle: B não consulta a conexão de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "conexoes.sincronizarEventosDoGoogle": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "conexoes.sincronizarEventosDoGoogle: B não lê eventos da agenda de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "conexoes.verificarRetencaoSerieGoogle": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "conexoes.verificarRetencaoSerieGoogle: B não apaga série antiga de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "reunioes.transcricao": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "reunioes.%s: B não indexa a transcrição de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "reunioes.itemDoDrive": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "reunioes.%s: B não indexa a transcrição de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.conta": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.%s: B não reconcilia avisos de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.modulo": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.%s: B não reconcilia avisos de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.compromisso": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.%s: B não varre os compromissos de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.compromissos": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.%s: B não varre os compromissos de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.compromissos_adiante": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.%s: B não varre os compromissos de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.evento": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.%s: B não varre os compromissos de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.reserva": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.%s: B não varre os compromissos de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.conexao": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.%s: B não varre os compromissos de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "avisos.calendarioDoGoogle": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "avisos.%s: B não varre os compromissos de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "busca.curso": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "busca.%s: B não indexa o registro de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "busca.itemDoDrive": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "busca.%s: B não indexa o registro de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "busca.nota": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "busca.%s: B não indexa o registro de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "busca.obra": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "busca.%s: B não indexa o registro de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "busca.projeto": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "busca.%s: B não indexa o registro de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "clickup.descobrirClickUp": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "clickup.descobrirClickUp: B não descobre a conta de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "clickup.carregarTarefasClickUp": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "clickup.carregarTarefasClickUp: B não carrega tarefas da conta de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "clickup.conferirTarefaClickUp": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "clickup.conferirTarefaClickUp: B não confere tarefa da conta de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "clickup.conferirAvisoClickUp": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "clickup.conferirAvisoClickUp: B não processa aviso do canal de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "clickup.conferirPeriodicaClickUp": {
    arquivo: ARQUIVO_DOS_TRABALHOS,
    caso: "clickup.conferirPeriodicaClickUp: B não assegura o canal de A",
    alcance: "Alheio e ausente comparados; efeito da dona conferido.",
  },
  "busca.tarefa": {
    arquivo: "apps/web/tests/acesso-cruzado.banco.test.ts",
    caso: "o trabalho real de busca indexa a tarefa própria e não indexa a tarefa alheia",
    alcance: "Índice da tarefa própria e ausência da tarefa alheia.",
  },
};

it("inventaria privadas, ações e módulos de trabalho com suas provas e pendências", () => {
  const privadas = modulos.flatMap((modulo) =>
    Object.keys(modulo.privadas ?? {}).map((nome) => ({
      tipo: "privada",
      modulo: modulo.id,
      nome,
      prova: PROVAS_DAS_PRIVADAS[nome] ?? null,
    })),
  );
  const acoes = modulos.flatMap((modulo) =>
    (modulo.acoes ?? []).map(({ nome }) => ({
      tipo: "acao",
      modulo: modulo.id,
      nome,
      prova: PROVAS_DAS_ACOES[nome] ?? null,
    })),
  );
  const modulosComProva = [
    ...new Set(Object.keys(PROVAS_DOS_TRABALHOS).map((chave) => chave.split(".")[0])),
  ].sort();
  // A trava compara também com o executor completo; módulos sem caso falham até receber prova.
  expect(modulosComProva).toEqual([...MODULOS_DE_TRABALHO_INVENTARIADOS].sort());
  const nomesDosTrabalhos = new Set(Object.keys(PROVAS_DOS_TRABALHOS));
  // O despacho do ClickUp declara estes tipos fora de acompanha.
  for (const tipo of [
    "descobrirClickUp",
    "carregarTarefasClickUp",
    "conferirTarefaClickUp",
    "conferirAvisoClickUp",
    "conferirPeriodicaClickUp",
  ])
    nomesDosTrabalhos.add(`clickup.${tipo}`);
  for (const modulo of modulos.filter((item) => item.trabalho)) {
    for (const tipo of modulo.acompanha ?? []) nomesDosTrabalhos.add(`${modulo.id}.${tipo}`);
    if (
      !modulo.acompanha?.length &&
      ![...nomesDosTrabalhos].some((nome) => nome.startsWith(`${modulo.id}.`))
    )
      nomesDosTrabalhos.add(`${modulo.id}.*`);
  }
  const trabalhos = [...nomesDosTrabalhos].sort().map((chave) => {
    const ponto = chave.indexOf(".");
    return {
      tipo: "trabalho",
      modulo: chave.slice(0, ponto),
      nome: chave.slice(ponto + 1),
      prova: PROVAS_DOS_TRABALHOS[chave] ?? null,
    };
  });
  for (const linha of [...privadas, ...acoes, ...trabalhos]) {
    if (linha.prova) {
      const fonte = readFileSync(
        new URL(`../../../${linha.prova.arquivo}`, import.meta.url),
        "utf8",
      );
      expect(fonte, `${linha.tipo} ${linha.nome}: caso ausente`).toContain(linha.prova.caso);
      if (
        linha.tipo === "trabalho" &&
        (linha.prova.caso.includes("%s") || linha.prova.parametrizado)
      )
        expect(fonte, `${linha.tipo} ${linha.nome}: parâmetro ausente`).toContain(
          JSON.stringify(linha.nome),
        );
    }
    console.info(JSON.stringify({ medida: "mc30-02-inventario", ...linha }));
  }
  expect(privadas.filter(({ prova }) => !prova)).toEqual([]);
  expect(acoes.filter(({ prova }) => !prova)).toEqual([]);
  expect(trabalhos.length).toBeGreaterThan(0);
  expect(
    trabalhos.filter(({ prova }) => !prova).map(({ modulo, nome }) => `${modulo}.${nome}`),
  ).toEqual([]);
});

it(
  "nenhuma leitura privada abre o que é da outra conta",
  () =>
    semTocarEmA(async () => {
      const achados: string[] = [];
      vi.resetModules();
      vi.doMock("../servidor/montagem.ts", async (original) => ({
        ...(await original<typeof import("../servidor/montagem.ts")>()),
        api: () => ambiente.api,
      }));
      try {
        const rota = await import("../app/api/v1/privadas/[nome]/route.ts");
        for (const modulo of modulos) {
          for (const [nome, operacao] of Object.entries(modulo.privadas ?? {})) {
            const pedir = async (id: string) => {
              const resposta = await rota.POST(
                new Request(`${ORIGEM}/api/v1/privadas/${nome}`, {
                  method: "POST",
                  headers: { ...b.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
                  body: JSON.stringify(entradaDe(operacao.entrada, id)),
                }),
              );
              return { status: resposta.status, corpo: await resposta.json() };
            };
            const nada = ambiente.novoId();
            const semNada = await pedir(nada);
            for (const id of alvos) {
              const resposta = await pedir(id);
              for (const item of vazou(resposta, [id])) achados.push(`${nome}: ${item}`);
              if (resposta.status !== semNada.status)
                achados.push(`${nome}: outro código para ${id}`);
              if (semEco(resposta.corpo, id) !== semEco(semNada.corpo, nada))
                achados.push(`${nome}: resposta distingue o identificador alheio`);
            }
          }
        }
        expect(achados).toEqual([]);
      } finally {
        vi.doUnmock("../servidor/montagem.ts");
      }
    }),
  PRAZO,
);

it("as vistas da cópia só têm linha do próprio titular", async () => {
  const fontes = modulos.flatMap((modulo) => modulo.copia ?? []);
  for (const { vista } of fontes) {
    const donos = await ambiente.banco.comoPessoa(b.titular, async (banco) => {
      const lidas = await sql<{ owner_id: string }>`
        SELECT DISTINCT owner_id FROM ${sql.table(vista)}`.execute(banco);
      return lidas.rows.map(({ owner_id }) => owner_id);
    });
    expect(
      donos.filter((dono) => dono !== b.titular),
      vista,
    ).toEqual([]);
  }
  expect(fontes.length).toBeGreaterThan(0);
});

// Sem controle na massa comum: cada exceção aponta o caso A/B que a supre.
const ARQUIVO_DAS_LEITURAS = "apps/web/tests/acesso-cruzado-leituras.banco.test.ts";
type ProvaDaLeitura = {
  nome: string;
  arquivo: string;
  caso: string;
  marca?: string;
  motivo?: string;
};
const LEITURAS_SEM_CONTROLE: readonly ProvaDaLeitura[] = [
  {
    nome: "tarefas.pergunta.hoje",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "tarefas.pergunta.hoje.ler separa as tarefas",
  },
  {
    nome: "financas.busca.lancamento.ler",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "financas.busca.lancamento.ler separa os lançamentos",
  },
  {
    nome: "financas.busca.lancamento.listar",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: `\${nome}.busca.\${tipo}.listar é deliberadamente vazia nas duas contas`,
    marca: '["financas", "lancamento"]',
    motivo: "Listagem vazia por desenho, inclusive para a dona.",
  },
  {
    nome: "avisos.pergunta.avisos",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "avisos.pergunta.avisos.ler separa os avisos",
  },
  {
    nome: "biblioteca.vinculavel.serie.listar",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: `biblioteca.vinculavel.\${tipo}.listar separa as obras`,
    marca: '["serie", "filme"]',
  },
  {
    nome: "biblioteca.vinculavel.serie.ler",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: `biblioteca.vinculavel.\${tipo}.ler separa as obras`,
    marca: '["serie", "filme"]',
  },
  {
    nome: "biblioteca.vinculavel.filme.listar",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: `biblioteca.vinculavel.\${tipo}.listar separa as obras`,
    marca: '["serie", "filme"]',
  },
  {
    nome: "biblioteca.vinculavel.filme.ler",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: `biblioteca.vinculavel.\${tipo}.ler separa as obras`,
    marca: '["serie", "filme"]',
  },
  {
    nome: "arquivos.busca.arquivo.ler",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "arquivos.busca.arquivo.ler separa os arquivos",
  },
  {
    nome: "arquivos.busca.arquivo.listar",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "arquivos.busca.arquivo.listar separa os arquivos",
  },
  {
    nome: "arquivos.vinculavel.arquivo.ler",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "arquivos.vinculavel.arquivo.ler separa os arquivos",
  },
  {
    nome: "arquivos.vinculavel.arquivo.listar",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "arquivos.vinculavel.arquivo.listar separa os arquivos",
  },
  {
    nome: "reunioes.busca.fala_reuniao.ler",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "reunioes.busca.fala_reuniao.ler separa as falas",
  },
  {
    nome: "reunioes.busca.fala_reuniao.listar",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: `\${nome}.busca.\${tipo}.listar é deliberadamente vazia nas duas contas`,
    marca: '["reunioes", "fala_reuniao"]',
    motivo: "Listagem vazia por desenho, inclusive para a dona.",
  },
  {
    nome: "conexoes.vinculavel.arquivo_google.listar",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "conexoes.vinculavel.arquivo_google.listar separa as seleções",
  },
];
const ACOES_SEM_CONTROLE: readonly ProvaDaLeitura[] = [
  {
    nome: "financas.financas.registrar_pagamento",
    arquivo: ARQUIVO_DAS_LEITURAS,
    caso: "financas.registrar_pagamento não propõe a conta alheia",
  },
];
function conferirExcecoes(observadas: readonly string[], esperadas: readonly ProvaDaLeitura[]) {
  for (const { nome, arquivo, caso, marca } of esperadas) {
    const conteudo = readFileSync(new URL(`../../../${arquivo}`, import.meta.url), "utf8");
    expect(conteudo, `${nome}: caso ausente`).toContain(caso);
    if (marca) expect(conteudo, `${nome}: parâmetro ausente`).toContain(marca);
  }
  expect([...observadas].sort()).toEqual(esperadas.map(({ nome }) => nome).sort());
}

it("busca, vínculos e perguntas não alcançam a outra conta", () =>
  semTocarEmA(async () => {
    const achados: string[] = [];
    const semControle: string[] = [];
    const naConta = <T>(pessoa: Pessoa, ler: (contexto: Contexto) => Promise<T>) =>
      ambiente.banco.comoPessoa(pessoa.titular, (banco) => ler(contextoDe(pessoa, banco)));
    const conferir = async (onde: string, ler: (contexto: Contexto) => Promise<unknown>) => {
      // Um erro deve falhar o teste; não é resposta vazia nem prova de isolamento.
      const propria = await naConta(a, ler);
      if (!temDadoProprio(propria)) semControle.push(onde);
      const alheia = await naConta(b, ler);
      for (const item of vazou(alheia)) achados.push(`${onde}: ${item}`);
    };
    for (const modulo of modulos) {
      for (const fonte of modulo.busca?.fontes ?? []) {
        const onde = `${modulo.id}.busca.${fonte.tipo}`;
        await conferir(`${onde}.ler`, (contexto) => fonte.ler(contexto, alvos));
        await conferir(`${onde}.listar`, (contexto) => fonte.listar(contexto, null, 500));
      }
      for (const origem of modulo.busca?.origens ?? [])
        await conferir(`${modulo.id}.origem.${origem.tipo ?? "todos"}`, async (contexto) => [
          ...(await origem.ler(contexto, alvos)),
        ]);
      for (const tipo of modulo.vinculaveis ?? []) {
        const onde = `${modulo.id}.vinculavel.${tipo.tipo}`;
        await conferir(`${onde}.listar`, (contexto) => tipo.listar(contexto, 100));
        await conferir(`${onde}.ler`, async (contexto) => [
          ...(await tipo.ler(contexto, alvos)).values(),
        ]);
      }
      for (const fonte of modulo.perguntas ?? [])
        await conferir(`${modulo.id}.pergunta.${fonte.tipo}`, (contexto) => fonte.ler(contexto));
    }
    expect(achados).toEqual([]);
    // Uma fonte sem amostra de A precisa constar, com a prova própria.
    conferirExcecoes(semControle, LEITURAS_SEM_CONTROLE);
  }));

it(
  "nenhuma ação proponível fala do registro da outra conta",
  () =>
    semTocarEmA(async () => {
      const achados: string[] = [];
      const invalidas = new Set<string>();
      const semControle: string[] = [];
      let conferidas = 0;
      const naConta = <T>(pessoa: Pessoa, ler: (contexto: Contexto) => Promise<T>) =>
        ambiente.banco.comoPessoa(pessoa.titular, (banco) => ler(contextoDe(pessoa, banco)));
      for (const modulo of modulos) {
        for (const acao of modulo.acoes ?? []) {
          const conferir = async (pessoa: Pessoa, id: string) => {
            const lida = acao.entrada.safeParse(entradaDe(acao.entrada, id));
            if (!lida.success) {
              invalidas.add(`${modulo.id}.${acao.nome}`);
              return null;
            }
            if (pessoa === b) conferidas += 1;
            return naConta(pessoa, (contexto) => acao.conferir(contexto, lida.data));
          };
          const nada = ambiente.novoId();
          const semNada = await conferir(b, nada);
          const ids = pedeIdentificador(acao.entrada) ? alvos : [nada];
          let proprioValido = false;
          for (const id of ids) {
            const propria = await conferir(a, id);
            if (propria && "resumo" in propria && propria.resumo) proprioValido = true;
            const resposta = await conferir(b, id);
            for (const item of vazou(resposta, [id])) achados.push(`${acao.nome}: ${item}`);
            if (semEco(resposta, id) !== semEco(semNada, nada))
              achados.push(`${acao.nome}: respondeu diferente para ${id}`);
          }
          if (!proprioValido) semControle.push(`${modulo.id}.${acao.nome}`);
        }
      }
      expect(achados).toEqual([]);
      expect(conferidas).toBeGreaterThan(0);
      // Uma entrada inválida ou sem cenário próprio não comprova recusa de B.
      expect([...invalidas].sort()).toEqual([]);
      conferirExcecoes(semControle, ACOES_SEM_CONTROLE);
    }),
  PRAZO,
);

it(
  "o agente de B não acha nada de A, em nenhuma ferramenta",
  () =>
    semTocarEmA(async () => {
      const pedir = await ligarAgente(
        ambiente,
        b,
        CAPACIDADES_DOS_AGENTES.map(({ nome }) => nome),
        { modulos, propostas: criarPropostas({ modulos, operacoes: cenario.operacoes }) },
      );
      const { tools } = (await pedir("tools/list")) as {
        tools: { name: string; inputSchema: object }[];
      };
      const achados: string[] = [];
      for (const ferramenta of tools) {
        const comIdentificador = JSON.stringify(ferramenta.inputSchema).includes('"uuid"');
        for (const id of comIdentificador ? alvos : [ambiente.novoId()]) {
          // Passa da janela de um minuto, para o limite de chamadas não calar a prova.
          ambiente.relogio.avancar(61_000);
          const resposta = await pedir("tools/call", {
            name: ferramenta.name,
            arguments: entradaDoEsquema(ferramenta.inputSchema, id),
          });
          for (const item of vazou(resposta, [id])) achados.push(`${ferramenta.name}: ${item}`);
        }
      }
      expect(achados).toEqual([]);
      expect(tools.length).toBeGreaterThan(5);
    }),
  PRAZO,
);

it(
  "arquivo da outra conta não abre, não se conclui e não se substitui",
  () =>
    semTocarEmA(async () => {
      const agora = () => new Date(ambiente.relogio.agora());
      const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
      const simulador = criarSimuladorS3({ acesso, agora });
      const api = criarApiDeArquivos({
        ...ambiente.fontes,
        armazenamento: criarArmazenamentoS3({
          acesso,
          agora,
          origem: "https://armazenamento.exemplo.invalid",
          regiao: "local",
          bucket: "privado",
          enviar: simulador.atender,
        }),
      });
      vi.resetModules();
      vi.doMock("../servidor/arquivos.ts", () => ({ apiDeArquivos: () => api }));
      try {
        const rota = await import("../app/api/v1/arquivos/[...caminho]/route.ts");
        const pedir = async (caminho: string, dados?: object) => {
          const resposta = await (dados ? rota.POST : rota.GET)(
            new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
              method: dados ? "POST" : "GET",
              headers: { ...b.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
              ...(dados && { body: JSON.stringify(dados) }),
            }),
          );
          return { status: resposta.status, corpo: await resposta.text() };
        };
        for (const [deA, deNada] of [
          [await pedir(arquivo.arquivo), await pedir(ambiente.novoId())],
          [
            await pedir("finalizar", {
              operation_id: ambiente.novoId(),
              id: arquivo.arquivo,
              version_id: arquivo.versao,
            }),
            await pedir("finalizar", {
              operation_id: ambiente.novoId(),
              id: ambiente.novoId(),
              version_id: ambiente.novoId(),
            }),
          ],
        ]) {
          expect(deA?.status).toBe(deNada?.status);
          expect(vazou(deA?.corpo, [arquivo.arquivo, arquivo.versao])).toEqual([]);
          const semIds = (texto: string | undefined) =>
            texto?.replace(
              /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi,
              "<id>",
            );
          expect(semIds(deA?.corpo)).toBe(semIds(deNada?.corpo));
        }
        const finalidades = modulos.flatMap((modulo) =>
          Object.entries(modulo.finalidadesDeArquivo ?? {}),
        );
        for (const [purpose, finalidade] of finalidades) {
          const resposta = await pedir("pedir", {
            operation_id: ambiente.novoId(),
            object_id: arquivo.arquivo,
            purpose,
            name: "sintetico",
            size: Math.min(10, finalidade.tamanhoMaximo),
            sha256: "0".repeat(64),
          });
          expect(vazou(resposta.corpo, [arquivo.arquivo]), purpose).toEqual([]);
        }
      } finally {
        vi.doUnmock("../servidor/arquivos.ts");
      }
    }),
  PRAZO,
);

it(
  "o trabalho real de busca indexa a tarefa própria e não indexa a tarefa alheia",
  async () => {
    const busca = modulos.find((modulo) => modulo.id === "busca");
    expect(busca?.trabalho).toBeDefined();
    expect(busca?.acompanha).toContain("tarefa");
    const [tarefaDeA] = await ambiente.comoAdmin<{ id: Id }>(
      "SELECT id FROM tasks WHERE owner_id=$1 AND title=$2",
      [a.titular, "Zircônio: tarefa da conta A"],
    );
    if (!tarefaDeA) throw new Error("Tarefa própria de A ausente.");
    const outra = await ambiente.pessoa();
    await aceitar(ambiente.banco, outra.titular, textosAtuais());
    const tarefaDeB = ambiente.novoId();
    const criada = await outra.comando("criarTarefa", {
      entity_id: tarefaDeB,
      changes: {
        title: { next: "Tarefa sintética de B" },
        description: { next: "" },
        due_on: { next: "2026-03-18" },
      },
    });
    expect(criada.corpo.receipt.result).toBe("applied");
    // Isola a fila deste cenário; a execução não deve usar trabalhos de A.
    await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1 OR owner_id = $2", [
      a.titular,
      outra.titular,
    ]);
    const trabalhoAlheio = ambiente.novoId();
    const trabalhoProprio = ambiente.novoId();
    await ambiente.comoAdmin(
      `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
       VALUES ($1,$2,'busca','tarefa',$3,$6),($1,$4,'busca','tarefa',$5,$6)`,
      [
        outra.titular,
        trabalhoAlheio,
        tarefaDeA.id,
        trabalhoProprio,
        tarefaDeB,
        ambiente.relogio.agora(),
      ],
    );
    await semTocarEmA(async () => {
      const executor = criarExecutor({
        ...ambiente.fontes,
        modulos: modulos.filter(({ id }) => id === "busca"),
      });
      for (let rodada = 0; rodada < 3; rodada += 1) await executor.executar();
      const trabalhos = await ambiente.comoAdmin<{ id: string; status: string }>(
        "SELECT id, status FROM jobs WHERE owner_id=$1 AND id=ANY($2::uuid[]) ORDER BY id",
        [outra.titular, [trabalhoAlheio, trabalhoProprio]],
      );
      expect(trabalhos).toHaveLength(2);
      expect(trabalhos.every(({ status }) => status === "done")).toBe(true);
      const indice = await ambiente.comoAdmin<{ entity_id: string }>(
        "SELECT entity_id FROM search_entries WHERE owner_id=$1 AND entity_type='tarefa'",
        [outra.titular],
      );
      expect(indice).toContainEqual({ entity_id: tarefaDeB });
      expect(indice).not.toContainEqual({ entity_id: tarefaDeA.id });
    });
    // O inventário aponta os casos por tipo e mostra os tipos ainda sem prova.
  },
  PRAZO,
);

// Por último: criar com o identificador alheio deixa na conta B registros com ele.
it(
  "nenhum comando lê nem altera o registro da outra conta, mesmo com o identificador",
  () =>
    semTocarEmA(async () => {
      const achados: string[] = [];
      let apiDaRota = ambiente.api;
      vi.resetModules();
      vi.doMock("../servidor/montagem.ts", async (original) => ({
        ...(await original<typeof import("../servidor/montagem.ts")>()),
        api: () => apiDaRota,
      }));
      try {
        const { POST } = await import("../app/api/v1/comandos/route.ts");
        const codigoSeguro = (valor: unknown) =>
          typeof valor === "string" && /^[a-z0-9_]{1,80}$/.test(valor) ? valor : "ausente";
        const enviarPeloControle = async (operacao: ReturnType<Pessoa["envelope"]>) => {
          apiDaRota = ambienteDoControle.api;
          let resposta: Response;
          try {
            resposta = await POST(
              new Request(`${ORIGEM}/api/v1/comandos`, {
                method: "POST",
                headers: {
                  ...controle.cabecalhos,
                  origin: ORIGEM,
                  "content-type": "application/json",
                },
                body: JSON.stringify(operacao),
              }),
            );
          } finally {
            apiDaRota = ambiente.api;
          }
          const corpo = (await resposta.json().catch(() => null)) as {
            receipt?: { result?: unknown; code?: unknown };
            error?: { code?: unknown };
          } | null;
          return {
            status: resposta.status,
            resultado: codigoSeguro(corpo?.receipt?.result),
            codigo: codigoSeguro(
              corpo?.receipt?.code ?? corpo?.error?.code ?? corpo?.receipt?.result,
            ),
          };
        };
        const sentinela = await enviarPeloControle(
          controle.envelope("criarTarefa", {
            entity_id: ambienteDoControle.novoId(),
            changes: {
              title: { next: "Tarefa sintética do controle" },
              description: { next: "" },
              due_on: { next: "2026-03-18" },
            },
          }),
        );
        expect(
          [sentinela.status, sentinela.resultado],
          `Sentinela do controle: HTTP ${sentinela.status}, código ${sentinela.codigo}`,
        ).toEqual([200, "applied"]);
        const comandos = modulos.flatMap((modulo) =>
          Object.entries(modulo.comandos).map(([nome, comando]) => ({
            modulo: modulo.id,
            nome,
            comando,
          })),
        );
        let controlesValidos = 0;
        let tentativas = 0;
        let semNenhuma = 0;
        let criacoesComReferencia = 0;
        let criacoesSemReferencia = 0;
        // Primeiro o que muda o que existe; criar com o identificador alheio vem por último.
        const emOrdem = [...comandos].sort(
          (um, outro) =>
            Number(um.comando.operacao === "criar") - Number(outro.comando.operacao === "criar"),
        );
        for (const { modulo, nome, comando } of emOrdem) {
          const deA = await ambiente.banco.comoPessoa(a.titular, async (banco) => {
            for (const id of alvos) {
              const registro = await comando.entidade.ler(contextoDe(a, banco), id);
              if (registro) return { id, registro };
            }
            return null;
          });
          if (!deA)
            excluirDoControle("comando", modulo, nome, "sem entidade semeada na conta dona");
          const id = deA?.id ?? alvos[0];
          if (!id) {
            excluirDoControle("tentativa", modulo, nome, "sem identificador da conta dona");
            semNenhuma += 1;
            continue;
          }
          const nada = ambiente.novoId();
          const controleAplicado = await (async () => {
            if (!deA) return false;
            const comandoDoControle = modulosDoControle.find((item) => item.id === modulo)
              ?.comandos[nome];
            if (!comandoDoControle)
              throw new Error(`Comando ${modulo}.${nome} ausente no controle.`);
            const deControle =
              comando.operacao === "criar"
                ? null
                : await ambienteDoControle.banco.comoPessoa(controle.titular, async (banco) => {
                    for (const candidato of alvosDoControle) {
                      const registro = await comandoDoControle.entidade.ler(
                        contextoDe(controle, banco, ambienteDoControle),
                        candidato,
                      );
                      if (registro) return { id: candidato, registro };
                    }
                    return null;
                  });
            if (comando.operacao !== "criar" && !deControle) {
              excluirDoControle(
                "comando",
                modulo,
                nome,
                "sem entidade compatível na conta de controle",
              );
              return false;
            }
            const camposDeA = comando.campos ? entradaDoComando(comando.campos, id, nome) : {};
            const camposAusentes = comando.campos
              ? entradaDoComando(comando.campos, nada, nome)
              : {};
            if (
              comando.campos &&
              (!comando.campos.safeParse(camposDeA).success ||
                !comando.campos.safeParse(camposAusentes).success)
            ) {
              excluirDoControle("comando", modulo, nome, "entrada alheia ou ausente inválida");
              return false;
            }
            const idControle = deControle?.id ?? ambienteDoControle.novoId();
            const camposControle = comando.campos
              ? entradaDoComando(comando.campos, idControle, nome)
              : {};
            if (comando.campos && !comando.campos.safeParse(camposControle).success) {
              excluirDoControle("comando", modulo, nome, "gerador não produziu campos válidos");
              return false;
            }
            const changesControle = Object.fromEntries(
              Object.entries(camposControle).map(([campo, next]) => [
                campo,
                comando.operacao === "criar"
                  ? { next }
                  : { seen: deControle?.registro.campos[campo] ?? null, next },
              ]),
            );
            const positivo = controle.envelope(nome, {
              entity_id: idControle,
              observed_version: deControle?.registro.versao ?? null,
              changes: changesControle,
            });
            const respostaControle = await enviarPeloControle(positivo);
            if (respostaControle.status !== 200 || respostaControle.resultado !== "applied") {
              excluirDoControle(
                "comando",
                modulo,
                nome,
                `controle próprio não foi aplicado: HTTP ${respostaControle.status}, código ${respostaControle.codigo}`,
              );
              return false;
            }
            if (comando.operacao === "criar") alvosDoControle.push(idControle);
            return true;
          })();
          if (controleAplicado) controlesValidos += 1;
          tentativas += 1;
          const lido = await comoB((contexto) => comando.entidade.ler(contexto, id));
          for (const item of vazou(lido)) achados.push(`${nome} (leitura): ${item}`);
          const pedir = async (entity_id: Id, referencia: string) => {
            const campos = comando.campos ? entradaDoComando(comando.campos, referencia, nome) : {};
            const changes = Object.fromEntries(
              Object.entries(campos).map(([campo, next]) => [
                campo,
                comando.operacao === "criar"
                  ? { next }
                  : { seen: deA?.registro.campos[campo] ?? null, next },
              ]),
            );
            const operacao = b.envelope(nome, {
              entity_id,
              observed_version: comando.operacao === "criar" ? null : (deA?.registro.versao ?? 1),
              changes,
            });
            const resposta = await POST(
              new Request(`${ORIGEM}/api/v1/comandos`, {
                method: "POST",
                headers: { ...b.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
                body: JSON.stringify(operacao),
              }),
            );
            return {
              status: resposta.status,
              corpo: (await resposta.json()) as { receipt?: { result?: string } },
            };
          };
          const criar = comando.operacao === "criar";
          const camposComAlvo = comando.campos ? entradaDoComando(comando.campos, id, nome) : {};
          const camposComAusente = comando.campos
            ? entradaDoComando(comando.campos, nada, nome)
            : {};
          const temReferencia =
            criar &&
            JSON.stringify(camposComAlvo).includes(id) &&
            JSON.stringify(camposComAusente).includes(nada);
          if (criar && temReferencia) criacoesComReferencia += 1;
          if (criar && !temReferencia) {
            criacoesSemReferencia += 1;
            console.info(
              JSON.stringify({ medida: "mc30-02-criacao-sem-referencia", modulo, nome }),
            );
          }
          // A entidade nova de B não pode ser confundida com a referência alheia.
          const entidadeAusente = criar ? ambiente.novoId() : nada;
          const entidadeAlheia = criar ? ambiente.novoId() : id;
          const antesDeB = criar ? await linhasDe(ambiente, tabelas, b.titular) : null;
          const semNada = await pedir(entidadeAusente, nada);
          const comDeA = await pedir(entidadeAlheia, id);
          const mandados = [id, ...identificadoresEm(JSON.stringify(deA?.registro.campos ?? {}))];
          for (const item of vazou(comDeA.corpo, mandados)) achados.push(`${nome}: ${item}`);
          const normalizar = (resposta: unknown, referencia: string, entidade: string) => {
            const r = resposta as {
              status?: number;
              corpo?: { receipt?: { result?: string } };
            } | null;
            // Duas criações aplicadas de B avançam seu próprio contador sequencial do diário.
            // O restante do recibo continua sujeito à comparação, inclusive erros e conflitos.
            const comparavel =
              criar && r?.corpo?.receipt?.result === "applied"
                ? { ...r, corpo: { ...r.corpo, receipt: { ...r.corpo.receipt, change_number: 0 } } }
                : resposta;
            return semEco(comparavel, referencia).replaceAll(entidade, "<entidade>");
          };
          if (nome === "criarRascunhoGmail") {
            // Só os nomes dos campos são publicados; valores e texto permanecem no processo.
            const campos = [
              "result",
              "code",
              "message",
              "version",
              "change_number",
              "recorded_at",
              "conflicts",
              "last_change",
            ] as const;
            const antes = semNada.corpo.receipt as Record<string, unknown> | undefined;
            const depois = comDeA.corpo.receipt as Record<string, unknown> | undefined;
            const diferentes: string[] = campos.filter(
              (campo) =>
                normalizar(antes?.[campo], nada, entidadeAusente) !==
                normalizar(depois?.[campo], id, entidadeAlheia),
            );
            if (semNada.status !== comDeA.status) diferentes.unshift("status");
            console.info(JSON.stringify({ medida: "mc30-02-rascunho-campos", campos: diferentes }));
          }
          if (
            (temReferencia || (!criar && semNada.corpo.receipt?.result !== "applied")) &&
            normalizar(comDeA, id, entidadeAlheia) !== normalizar(semNada, nada, entidadeAusente)
          )
            achados.push(`${nome}: respondeu diferente para o registro da outra conta`);
          if (antesDeB) {
            const depoisDeB = await linhasDe(ambiente, tabelas, b.titular);
            for (const tabela of tabelas) {
              const antes = new Set(antesDeB[tabela] ?? []);
              for (const linha of depoisDeB[tabela] ?? []) {
                if (antes.has(linha)) continue;
                // O pedido pode ecoar seus próprios identificadores; conteúdo de A nunca pode.
                for (const item of vazou(
                  JSON.parse(linha),
                  identificadoresEm(JSON.stringify(camposComAlvo)),
                  frasesEnviadasNoPedido(camposComAlvo, frases),
                ))
                  achados.push(`${nome} (linha nova em ${tabela}): ${item}`);
                if (linha.includes(id)) {
                  // Rascunho privado guarda exatamente o que B digitou. O caso em
                  // rascunho-gmail-isolamento.banco.test.ts prova a recusa ao propor envio.
                  if (nome === "criarRascunhoGmail" && tabela === "public.gmail_drafts") {
                    const registro = JSON.parse(linha) as {
                      id?: string;
                      owner_id?: string;
                      content?: unknown;
                    };
                    const enviado = (camposComAlvo as { draft?: unknown }).draft;
                    if (
                      registro.id === entidadeAlheia &&
                      registro.owner_id === b.titular &&
                      isDeepStrictEqual(registro.content, enviado)
                    )
                      continue;
                  }
                  achados.push(`${nome}: gravou referência alheia em ${tabela}`);
                }
              }
            }
          }
        }
        console.info(
          JSON.stringify({
            medida: "mc30-02-matriz",
            matriz: "comandos",
            total: comandos.length,
            com_controle_positivo: controlesValidos,
            com_tentativa_alheia: tentativas,
            sem_controle_e_sem_tentativa: semNenhuma,
            criacoes_com_referencia: criacoesComReferencia,
            criacoes_sem_referencia: criacoesSemReferencia,
          }),
        );
        matrizesConcluidas.add("comandos");
        expect(achados).toEqual([]);
        expect(comandos.length).toBeGreaterThan(80);
        expect(controlesValidos).toBeGreaterThan(0);
      } finally {
        vi.doUnmock("../servidor/montagem.ts");
      }
    }),
  PRAZO,
);

// Depois das três matrizes: tanto uma exclusão nova quanto uma removida exige revisão.
it("a lista de entradas sem controle positivo corresponde às exclusões observadas", () => {
  expect([...matrizesConcluidas].sort()).toEqual([
    "comandos",
    "consultas",
    "consultas de fora e pelo corpo",
  ]);
  for (const { nome, prova } of EXCLUSOES_ESPERADAS) {
    if (!prova) throw new Error(`${nome}: falta a prova entre contas.`);
    const conteudo = readFileSync(new URL(`../../../${prova.arquivo}`, import.meta.url), "utf8");
    expect(conteudo, `${nome}: entrada ausente em ${prova.arquivo}`).toContain(nome);
    expect(conteudo, `${nome}: caso ausente em ${prova.arquivo}`).toContain(prova.caso);
  }
  expect(ordenarExclusoes(exclusoesDoControle)).toEqual(
    ordenarExclusoes(EXCLUSOES_ESPERADAS.map(({ prova: _prova, ...exclusao }) => exclusao)),
  );
});

it("os diagnósticos da montagem não recebem título, nome, endereço ou valor enviados", async () => {
  const titulo = "MARCADOR-MC30-TITULO";
  const texto = "MARCADOR-MC30-TEXTO";
  const endereco = "marcador-mc30@exemplo.invalid";
  const nome = "MARCADOR-MC30-NOME";
  const valor = 947_381_263;
  const inicio = ambiente.diagnosticos.length;
  const tarefa = await a.comando("criarTarefa", {
    changes: {
      title: { next: titulo },
      description: { next: `${texto} ${endereco}` },
      due_on: { next: null },
    },
  });
  expect(tarefa.corpo.receipt.result).toBe("applied");
  const conta = await a.comando("criarContaBancaria", {
    changes: {
      name: { next: nome },
      kind: { next: "corrente" },
      initial_cents: { next: valor },
    },
  });
  expect(conta.corpo.receipt.result).toBe("applied");
  await a.consulta("listaDeTarefas");
  const registros = ambiente.diagnosticos.slice(inicio);
  expect(registros.length).toBeGreaterThanOrEqual(3);
  const anotado = JSON.stringify(registros);
  for (const marcador of [titulo, texto, endereco, nome, String(valor), a.titular])
    expect(anotado).not.toContain(marcador);
});

it("nenhum registro de operação levou texto ou identificador da conta A", () => {
  const anotado = JSON.stringify(ambiente.diagnosticos);
  expect(frases.filter((frase) => anotado.includes(frase))).toEqual([]);
});
