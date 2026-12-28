/**
 * Dois provedores simulados diferentes, ligados ao módulo como o aplicativo os ligaria, e a
 * pessoa sintética que autoriza neles. Os testes entram pelas portas e pela API.
 */
import { randomBytes } from "node:crypto";
import { podeMostrarFotoDaConta } from "@app/agenda/servidor";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import {
  criarProvedorSimulado,
  type ProvedorSimulado,
} from "@app/conectores/simulador-autorizacao";
import type { Contas } from "@app/conexoes/contrato";
import { type Conexoes, criarConexoes, type Provedor } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { type Api, criarApi } from "@app/servidor/api";
import { criarSegredos, lerChaves, type Segredos } from "@app/servidor/segredos";
import { criarExecutor, type Executor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { exigidos, textosAtuais } from "../../legal/textos.ts";
import { criarRotasDeConexao } from "../../servidor/rotas-de-conexao.ts";

export const AGENDA = "agenda-simulada";
export const TAREFAS = "tarefas-simuladas";

export interface Pessoa {
  titular: Id;
  cookie: string;
  /** Outra entrada da mesma conta: outro cookie, outra sessão. */
  entrarDeNovo(): Promise<Pessoa>;
}

export interface Apagamento {
  titular: Id;
  conexao: Id;
  /** Nulo: tudo da conexão. */
  permissoes: readonly string[] | null;
}

export interface Bancada {
  ambiente: Ambiente;
  conexoes: Conexoes;
  api: Api;
  executor: Executor;
  rotas: ReturnType<typeof criarRotasDeConexao>;
  agenda: ProvedorSimulado;
  tarefas: ProvedorSimulado;
  apagamentos: Apagamento[];
  registros: object[];
  iniciarNaApi(
    pessoa: Pessoa,
    servico: string,
    reconectar?: Id,
    origem?: string,
    finalidade?: "drive" | "drive_amplo" | "fotos" | "gmail" | "agenda_editar" | "gmail_envio",
  ): Promise<Response>;
  voltarNaApi(pessoa: Pessoa, servico: string, volta: string): Promise<Response>;
  abrirSeletorNaApi(pessoa: Pessoa, conexao: Id): Promise<Response>;
  voltarSeletorNaApi(pessoa: Pessoa, volta: string): Promise<Response>;
  pessoa(): Promise<Pessoa>;
  contas(pessoa: Pessoa): Promise<Contas>;
  /** Do pedido ao retorno: a pessoa decide na tela do provedor. */
  conectar(
    pessoa: Pessoa,
    servico: string,
    decisao?: {
      conta?: string;
      escopos?: readonly string[];
      reconectar?: Id;
    },
  ): ReturnType<Conexoes["concluir"]>;
  /** Só o começo: o endereço que o navegador abriria. */
  abrir(
    pessoa: Pessoa,
    servico: string,
    reconectar?: Id,
    finalidade?: "drive" | "drive_amplo" | "fotos" | "gmail" | "gmail_envio",
  ): Promise<string>;
  concluir(pessoa: Pessoa, servico: string, volta: string): ReturnType<Conexoes["concluir"]>;
  fechar(): Promise<void>;
}

export const conta = (id = "conta-1") => ({ id, rotulo: `${id}@exemplo.invalid` });

export async function montarBancada(
  segredos: Segredos = criarSegredos(lerChaves(`1:${randomBytes(32).toString("base64")}`)),
  adicionais: readonly Provedor[] = [],
  precisaDeEventos?: (
    contexto: import("@app/servidor/modulo").Contexto,
    calendario: string,
  ) => Promise<boolean>,
): Promise<Bancada> {
  const ambiente = await abrirAmbiente({ modulos: [], conta: contaNoServidor });
  const agenda = criarProvedorSimulado({ endereco: "http://agenda.invalid/autorizar" });
  const tarefas = criarProvedorSimulado({ endereco: "http://tarefas.invalid/autorizar" });
  const apagamentos: Apagamento[] = [];
  const registros: object[] = [];
  const apagarConteudo: Provedor["apagarConteudo"] = async ({ titular }, alvo) => {
    apagamentos.push({ titular, ...alvo });
  };
  const provedores: Provedor[] = [
    {
      servico: AGENDA,
      nome: "Agenda simulada",
      descricao: "Calendários e eventos",
      permissoes: [
        { id: "ver", nome: "Ver eventos", escopos: ["eventos.ler"], acesso: "consultar" },
        { id: "mudar", nome: "Mudar eventos", escopos: ["eventos.mudar"], acesso: "editar" },
      ],
      autorizador: agenda,
      apagarConteudo,
    },
    {
      servico: TAREFAS,
      nome: "Tarefas simuladas",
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
      autorizador: tarefas,
      apagarConteudo,
    },
    ...adicionais,
  ];
  const conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    podeMostrarFoto: podeMostrarFotoDaConta,
    aceitesExigidos: exigidos(),
    provedores,
    segredos,
    chaveDosResumos: "chave-sintetica",
    relogio: ambiente.relogio,
    ids: { novo: ambiente.novoId },
    retorno: (servico) => `${ORIGEM}/api/conexoes/${servico}/retorno`,
    prazoDaChamadaMs: 2000,
    registrar: (registro) => registros.push(registro),
    ...(precisaDeEventos ? { precisaDeEventos } : {}),
  });
  const fontes = {
    ...ambiente.fontes,
    aceitesExigidos: exigidos(),
    modulos: [contaNoServidor, conexoes.modulo],
  };
  const api = criarApi(fontes);
  const executor = criarExecutor(fontes);

  const rotas = criarRotasDeConexao({ ...fontes, conexoes });

  async function pessoa(): Promise<Pessoa> {
    const email = `${randomBytes(8).toString("hex")}@exemplo.invalid`;
    const senha = randomBytes(12).toString("hex");
    const titular = await ambiente.identidade.criarAcesso({ nome: "Pessoa", email, senha });
    await ambiente.banco.comoPessoa(titular, (banco) =>
      contaNoServidor.criar(
        banco,
        { titular, fuso: fuso("America/Sao_Paulo") },
        ambiente.relogio.agora(),
      ),
    );
    await aceitar(ambiente.banco, titular, textosAtuais());
    const entrar = async (): Promise<Pessoa> => {
      const cookie = await ambiente.identidade.entrar({ email, senha });
      return { titular, cookie, entrarDeNovo: entrar };
    };
    return entrar();
  }

  const bancada: Bancada = {
    ambiente,
    conexoes,
    api,
    executor,
    rotas,
    agenda,
    tarefas,
    apagamentos,
    registros,
    pessoa,
    async contas({ titular, cookie }) {
      const resposta = await api.tratar(
        new Request(`${ORIGEM}/api/v1/consultas/contasConectadas`, {
          headers: { cookie, "x-app-account": titular },
        }),
      );
      return ((await resposta.json()) as { data: Contas }).data;
    },
    iniciarNaApi({ titular, cookie }, servico, reconectar, origem = ORIGEM, finalidade) {
      return rotas.autorizar(
        new Request(`${ORIGEM}/api/conexoes/${servico}/autorizar`, {
          method: "POST",
          headers: {
            cookie,
            origin: origem,
            "x-app-account": titular,
            "content-type": "application/json",
          },
          body: JSON.stringify({ reconectar, finalidade }),
        }),
        servico,
      );
    },
    abrirSeletorNaApi({ titular, cookie }, conexao) {
      return rotas.abrirSeletorDrive(
        new Request(`${ORIGEM}/api/conexoes/google/seletor/autorizar`, {
          method: "POST",
          headers: {
            cookie,
            origin: ORIGEM,
            "x-app-account": titular,
            "content-type": "application/json",
          },
          body: JSON.stringify({ conexao }),
        }),
      );
    },
    voltarSeletorNaApi({ cookie }, volta) {
      return rotas.retornoSeletorDrive(new Request(volta, { headers: { cookie } }));
    },
    voltarNaApi({ cookie }, servico, volta) {
      return rotas.retorno(new Request(volta, { headers: { cookie } }), servico);
    },
    async abrir(quem, servico, reconectar, finalidade) {
      const resposta = await bancada.iniciarNaApi(quem, servico, reconectar, ORIGEM, finalidade);
      if (!resposta.ok) throw new Error(`Não abriu: ${resposta.status}`);
      return ((await resposta.json()) as { data: { endereco: string } }).data.endereco;
    },
    async concluir(quem, servico, volta) {
      const resposta = await bancada.voltarNaApi(quem, servico, volta);
      const parametros = new URL(resposta.headers.get("location") as string).searchParams;
      return {
        conexao: parametros.get("conexao") as Id | null,
        resultado: parametros.get("resultado") as Awaited<
          ReturnType<Conexoes["concluir"]>
        >["resultado"],
      };
    },
    async conectar(quem, servico, { conta: id, escopos, reconectar } = {}) {
      const endereco = await bancada.abrir(quem, servico, reconectar);
      const provedor = servico === AGENDA ? agenda : tarefas;
      const volta = provedor.decidir(endereco, { conta: conta(id), ...(escopos && { escopos }) });
      return bancada.concluir(quem, servico, volta);
    },
    fechar: () => ambiente.fechar(),
  };
  return bancada;
}
