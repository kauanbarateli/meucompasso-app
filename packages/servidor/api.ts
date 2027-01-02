/**
 * O tratador de `/api/v1`. Recebe um `Request` e devolve um `Response`, sem saber quem o
 * publica: hoje as rotas do Next.js, depois um serviço próprio.
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import { sql } from "kysely";
import { versaoDasAcoes } from "./atividade.ts";
import { type Banco, CopiaPausada } from "./banco.ts";
import {
  lerComSessao,
  type Sessao,
  type VerificadorDeSessao,
  vinculoDaSessaoParaGravacao,
} from "./identidade.ts";
import { exigirModuloLigado, type Interruptores } from "./interruptores.ts";
import { contaComAceite } from "./lib/aceite.ts";
import { escondidaDeQuemPede, podeAlcancar } from "./lib/acesso.ts";
import { conferirPasseDoComando, executarComando, reciboExistente } from "./lib/comando.ts";
import {
  escopoDeModulo,
  type LimiteDeTentativas,
  observarEpoca,
  recursoDeclarado,
  reservarTentativa,
} from "./lib/controle-de-acesso.ts";
import type { CotasDeContaNova } from "./lib/cotas-conta-nova.ts";
import {
  catalogoDeDiagnostico,
  type Diagnostico,
  descreverFalha,
  type MetadadosDoDiagnostico,
  protegerRegistro,
  type RegistrarDiagnostico,
} from "./lib/diagnostico.ts";
import { type Envelope, lerEnvelope } from "./lib/envelope.ts";
import { criarTratadorDePrivadas } from "./lib/operacao-privada.ts";
import {
  consultaDoRecebimento,
  fonteDeTarefas,
  lerRecebimento,
  paginaDeRecebimento,
} from "./lib/recebimento.ts";
import { Recusa } from "./lib/recusa.ts";
import { codigoPorVersao, type VersoesMinimas } from "./lib/versao.ts";
import type {
  AcessoDaOperacao,
  ComandoComImpedimento,
  Contexto,
  LeitorDeConta,
  Ler,
  ModuloNoServidor,
  Transacao,
} from "./modulo.ts";
import { travarContadorDeMudancas } from "./modulo.ts";

export type { Recibo } from "./lib/comando.ts";
export { exigirCotaDeArquivo, exigirCotaDeGravacao } from "./lib/cotas-conta-nova.ts";
export { type Diagnostico, filtrarDiagnostico } from "./lib/diagnostico.ts";
export type { VersoesMinimas } from "./lib/versao.ts";
export { contaComAceite, descreverFalha, Recusa };

export interface FontesDaApi {
  banco: Banco;
  sessoes: VerificadorDeSessao;
  conta: LeitorDeConta;
  modulos: readonly ModuloNoServidor[];
  relogio: Relogio;
  ids: GeradorDeIds;
  /**
   * A versão de cada texto que quem usa precisa ter aceitado. Sem ela, nenhum comando nem
   * consulta passa, por qualquer canal. Quem monta diz quais são.
   */
  aceitesExigidos?: Readonly<Record<string, number>>;
  /** A única origem de onde um pedido com cookie pode escrever. */
  origem: string;
  /** Chave do resumo de conteúdo guardado no recibo. */
  chave: string;
  registrar: RegistrarDiagnostico;
  /** Falha de papel ou da consulta de sessão precisa de destino que não dependa do banco. */
  registrarFalhaDePapel?: RegistrarDiagnostico;
  diagnostico?: MetadadosDoDiagnostico;
  /** A contagem usa a transação da visita e não agenda outra conexão. */
  medirConsumo?: boolean;
  /**
   * Chamado depois de montar a resposta a quem tem sessão, para a fila rodar sem atrasar a
   * pessoa. Quem monta decide como adiar.
   */
  gatilho?: () => void;
  /** Fora da transação: falha de correio não desfaz uma escrita já concluída. */
  avisarSeguranca?: (titular: Id) => void;
  /** Abaixo delas, o app instalado recebe `app_desatualizado`. */
  versoesMinimas?: VersoesMinimas;
  /** Módulo desligado pela operação responde `modulo_desligado` (ADR 0076). */
  interruptores?: Interruptores;
  /** Proteção configurável para contas recentes; nulo mantém a política desligada. */
  cotasDeContaNova?: () => CotasDeContaNova | null;
}

export interface Api {
  contadores(): { semSessao: number };
  tratar(pedido: Request, opcoes?: { consultasAdicionais: readonly string[] }): Promise<Response>;
}

/** A conta para a qual a tela foi montada. Com sessão por cookie, todo pedido a leva. */
const CONTA_DA_TELA = "x-app-account";
const COMANDO_DO_CORPO = "x-app-command";

/**
 * O cookie é um só para todas as abas: entrar como outra pessoa troca a sessão por baixo da
 * tela aberta. Sessão sem cookie não muda sozinha e não precisa dizer.
 */
function conferirConta(pedido: Request, sessao: Sessao) {
  if (!pedido.headers.has("cookie")) return;
  const conta = pedido.headers.get(CONTA_DA_TELA);
  if (!conta) throw new Recusa("invalido");
  if (conta !== sessao.titular) throw new Recusa("sem_sessao");
}

/** Folga sobre o maior texto aceito hoje, mesmo escrito todo em escapes. */
const CORPO_MAXIMO = 256 * 1024;
const RECEBIMENTO = "/api/v1/sync/recebimento";
const COMANDOS = /^\/api\/v1\/comandos$/;
const CONSULTAS = /^\/api\/v1\/consultas\/([A-Za-z]+)$/;
const LOTE = "/api/v1/lote-de-consultas";
const CONSULTAS_POR_LOTE = 20;
const PRIVADAS = /^\/api\/v1\/privadas\/([a-z][A-Za-z0-9]{0,63})$/;

/** `1e999` vira infinito na leitura e nulo no resumo do recibo: passaria por repetição. */
function recusarForaDaFaixa(_chave: string, valor: unknown) {
  if (typeof valor === "number" && !Number.isFinite(valor)) throw new RangeError("Número.");
  return valor;
}

async function lerCorpoBruto(
  pedido: Request,
  maximo = CORPO_MAXIMO,
): Promise<{ valor: unknown; tamanho: number }> {
  const recusado = { valor: null, tamanho: 0 };
  if (!/^application\/json\b/i.test(pedido.headers.get("content-type") ?? "")) return recusado;
  const pedacos: Uint8Array[] = [];
  let tamanho = 0;
  for await (const pedaco of pedido.body ?? []) {
    tamanho += pedaco.byteLength;
    if (tamanho > maximo) return recusado;
    pedacos.push(pedaco);
  }
  try {
    const texto = Buffer.concat(pedacos).toString("utf8");
    return { valor: JSON.parse(texto, recusarForaDaFaixa), tamanho };
  } catch {
    return recusado;
  }
}

/** A conferência de versão para as rotas fora de `/api/v1`. Nulo quando o pedido segue. */
export function recusarPorVersao(pedido: Request, minimas: VersoesMinimas): Response | null {
  const codigo = codigoPorVersao(pedido, minimas);
  if (!codigo) return null;
  const { status, message } = new Recusa(codigo);
  return Response.json(
    { error: { code: codigo, message } },
    { status, headers: { "cache-control": "no-store" } },
  );
}

export function criarApi(fontes: FontesDaApi): Api {
  const { banco, sessoes, modulos, relogio } = fontes;
  const corpos = new WeakMap<Request, { valor: unknown; tamanho: number }>();
  const lerCorpo = async (pedido: Request, maximo = CORPO_MAXIMO) =>
    corpos.get(pedido) ?? lerCorpoBruto(pedido, maximo);

  // Quanto se lê antes de saber qual é o comando. O limite de cada um é conferido depois. O que
  // passa dele só é lido para o comando anunciado no cabeçalho.
  const comandos = modulos.flatMap((modulo) => Object.entries(modulo.comandos));
  const corpoDosComandos = Math.max(
    CORPO_MAXIMO,
    ...comandos.map(([, c]) => (c.corpoPeloNome ? 0 : (c.corpoMaximo ?? 0))),
  );
  const corposAnunciados = new Map(
    comandos.flatMap(([nome, c]) =>
      c.corpoPeloNome && c.corpoMaximo ? [[nome, c.corpoMaximo] as const] : [],
    ),
  );
  const corpoDoPedido = (pedido: Request) =>
    corposAnunciados.get(pedido.headers.get(COMANDO_DO_CORPO) ?? "") ?? corpoDosComandos;
  const serieDaAtividade = versaoDasAcoes(modulos);
  const consultasNoCorpo = new Set(
    modulos.flatMap((modulo) =>
      Object.entries(modulo.consultas).flatMap(([nome, consulta]) =>
        consulta.entradaNoCorpo ? [nome] : [],
      ),
    ),
  );
  let semSessao = 0;
  const catalogo = catalogoDeDiagnostico(modulos);
  const registrar = protegerRegistro(fontes.registrar, catalogo, fontes.diagnostico);
  const registrarFalhaDePapel = protegerRegistro(
    fontes.registrarFalhaDePapel ?? ((registro) => console.error(JSON.stringify(registro))),
    catalogo,
  );
  /**
   * O nome vem do cliente. Um módulo fechado é invisível, inclusive nos diagnósticos, e a
   * operação só do aplicativo também é, para quem não é dele: a mesma resposta do que não existe.
   */
  function procurar<T extends AcessoDaOperacao>(
    registro: (modulo: ModuloNoServidor) => Record<string, T>,
    nome: string,
    sessao: Sessao,
  ): { operacao: T; modulo: string; dono: ModuloNoServidor } | undefined {
    const modulo = modulos.find((candidato) => Object.hasOwn(registro(candidato), nome));
    if (!modulo || modulo.liberado?.(sessao.titular) === false) return undefined;
    const operacao = registro(modulo)[nome];
    if (!operacao || escondidaDeQuemPede(sessao, operacao)) return undefined;
    return { operacao, modulo: modulo.id, dono: modulo };
  }

  /** Da reservada ao aplicativo, só a que diz a recusa chega aqui para quem é de fora. */
  function autorizar(sessao: Sessao, acesso: AcessoDaOperacao) {
    if (!podeAlcancar(sessao, acesso)) throw new Recusa("sem_permissao");
  }

  /**
   * Antes de ler a entrada e de abrir a escrita: desligado responde o código dele, e nada é
   * gravado nem vira recibo. O fuso da conta só é lido quando há aviso a dar.
   */
  async function recusarDesligado(sessao: Sessao, modulo: ModuloNoServidor) {
    const interruptores = fontes.interruptores;
    if (!interruptores || modulo.nuncaDesliga) return;
    if (await interruptores.desligado("module", modulo.id))
      await comConta(
        sessao,
        (contexto) => interruptores.exigirModulo(modulo, contexto.fuso),
        undefined,
        true,
      );
  }

  /** Conta e trabalho na mesma transação, já no papel da pessoa. */
  function comConta<T>(
    sessao: Sessao,
    trabalho: (contexto: Contexto) => Promise<T>,
    evento?: "consulta" | "comando",
    leitura = false,
    escreveNaConta?: boolean,
  ) {
    const { capacidades } = sessao;
    const naTransacao = async (transacao: Transacao) => {
      const dados = await contaComAceite(fontes, transacao, sessao.titular);
      const resultado = await trabalho({
        banco: transacao,
        titular: sessao.titular,
        fuso: dados.fuso,
        cadastro: dados.cadastro,
        agora: relogio.agora(),
        ...(sessao.sessao && { sessao: sessao.sessao }),
        doAplicativo: sessao.doAplicativo,
        ...(sessao.aparelho && { aparelho: { cliente: sessao.cliente, id: sessao.aparelho } }),
        temCapacidade: (capacidade) => capacidades === "todas" || capacidades.has(capacidade),
        alcanca: (acesso) => podeAlcancar(sessao, acesso),
      });
      if (fontes.medirConsumo && evento) {
        // A falha da métrica não deve invalidar a operação da pessoa.
        await sql`SAVEPOINT contagem_de_consumo`.execute(transacao);
        try {
          await sql`SELECT operation_diagnostics.contar_visita(${evento}, ${relogio.agora().slice(0, 10)}::date)`.execute(
            transacao,
          );
        } catch {
          await sql`ROLLBACK TO SAVEPOINT contagem_de_consumo`.execute(transacao);
        }
        await sql`RELEASE SAVEPOINT contagem_de_consumo`.execute(transacao);
      }
      return resultado;
    };
    if (leitura) return banco.lerComoPessoa(sessao.titular, naTransacao);
    return banco.comoPessoa(sessao.titular, naTransacao, {
      ...(escreveNaConta && { escreveNaConta }),
    });
  }

  /** Cookie vai junto em pedido de outra origem; o navegador sempre diz de onde escreve. */
  function conferirOrigem(pedido: Request, sessao: Sessao) {
    if (sessao.canal === "web" && pedido.headers.get("origin") !== fontes.origem)
      throw new Recusa("sem_permissao");
  }

  /**
   * O que o comando pergunta a um serviço de fora, sem transação aberta. O banco se lê em
   * transações curtas, com o módulo conferido em cada uma.
   */
  async function conferirAntes(
    sessao: Sessao,
    comando: ComandoComImpedimento,
    dono: ModuloNoServidor,
    envelope: Envelope,
  ) {
    if (!comando.conferirAntes) return undefined;
    const campos = comando.campos?.safeParse(
      Object.fromEntries(Object.entries(envelope.changes).map(([nome, m]) => [nome, m.next])),
    );
    // O pedido malformado segue para a resposta de sempre, sem chamar ninguém.
    if (!campos?.success) return undefined;
    const gravar: Ler = (escrita) => comConta(sessao, escrita);
    const ler: Ler = (leitura) =>
      comConta(
        sessao,
        async (contexto) => {
          await exigirModuloLigado(fontes.interruptores, dono, contexto);
          return leitura(contexto);
        },
        undefined,
        true,
      );
    return comando.conferirAntes(ler, gravar, identificador(envelope.entity_id), campos.data);
  }

  async function comandar(pedido: Request, sessao: Sessao, nota: Diagnostico) {
    conferirOrigem(pedido, sessao);
    const { valor, tamanho } = await lerCorpo(pedido, corpoDoPedido(pedido));
    const nome =
      valor && typeof valor === "object" && !Array.isArray(valor)
        ? (valor as Record<string, unknown>).command
        : undefined;
    if (typeof nome !== "string") throw new Recusa("invalido");
    const achado = procurar((modulo) => modulo.comandos, nome, sessao);
    if (!achado) throw new Recusa("invalido");
    const { operacao: comando, modulo, dono } = achado;
    const envelopeComum = comando.passe ? null : lerEnvelope(valor);
    if (!comando.passe && (!envelopeComum || tamanho > (comando.corpoMaximo ?? CORPO_MAXIMO)))
      throw new Recusa("invalido");
    nota.nome = nome;
    nota.modulo = modulo;
    autorizar(sessao, comando);
    await recusarDesligado(sessao, dono);
    const conferido = envelopeComum
      ? await conferirAntes(sessao, comando, dono, envelopeComum)
      : undefined;

    let tentativa: { limite: LimiteDeTentativas; epoca: string } | undefined;
    let provaDaConta:
      | {
          derivado: string;
          sessaoWeb: string | null;
          tokenHash: string | null;
          cliente: string | null;
          aparelho: string | null;
        }
      | undefined;
    if (comando.confirmarSenhaDaConta && (!comando.tentativas || !comando.soNoAplicativo))
      throw new Recusa("sem_permissao");
    if (comando.tentativas) {
      // Repetir uma troca já gravada não depende de uma credencial que ela mesma revogou.
      if (!envelopeComum || comando.passe) throw new Recusa("sem_permissao");
      const anterior = await comConta(
        sessao,
        async (contexto) => {
          await exigirModuloLigado(fontes.interruptores, dono, contexto);
          return reciboExistente(envelopeComum, contexto, fontes.chave, comando);
        },
        undefined,
        true,
      );
      if (anterior) {
        nota.codigo = anterior.code ?? anterior.result;
        return { receipt: anterior };
      }
      const regra = comando.tentativas;
      const campos = Object.fromEntries(
        Object.entries(envelopeComum.changes).map(([nome, valor]) => [nome, valor.next]),
      );
      const recurso = comando.confirmarSenhaDaConta
        ? sessao.titular
        : recursoDeclarado(campos, regra.campoRecurso);
      if (!recurso) throw new Recusa("sem_permissao");
      const limite = { ...regra, grupo: escopoDeModulo(dono.id, regra.grupo), recurso };
      if (!(await reservarTentativa(banco, sessao.titular, limite)))
        throw new Recusa("sem_permissao");
      const epoca = await observarEpoca(banco, sessao.titular, limite.grupo, limite.recurso);
      tentativa = { limite, epoca };
      if (comando.confirmarSenhaDaConta) {
        const senha = campos[comando.confirmarSenhaDaConta.campo];
        const verificarSenha = fontes.sessoes.verificarSenhaDaConta;
        if (typeof senha !== "string" || !sessao.sessao || !verificarSenha)
          throw new Recusa("sem_permissao");
        // A época precede esta segunda conferência: saída e revogação em voo mudam a época.
        const atual = await fontes.sessoes.sessaoDe(pedido, relogio.agora(), { renovar: false });
        if (
          !atual?.doAplicativo ||
          atual.titular !== sessao.titular ||
          atual.sessao !== sessao.sessao
        )
          throw new Recusa("sem_permissao");
        const vinculo = vinculoDaSessaoParaGravacao(pedido, atual);
        if (!vinculo) throw new Recusa("sem_permissao");
        const derivado = await verificarSenha(sessao.titular, senha);
        if (!derivado) throw new Recusa("sem_permissao");
        provaDaConta = { derivado, ...vinculo };
      }
    }

    const versaoDoApp = pedido.headers.get("x-app-version");
    let gravado = false;
    const recibo = await comConta(
      sessao,
      async (contexto) => {
        await exigirModuloLigado(fontes.interruptores, dono, contexto);
        if (comando.passe) {
          // Mesma ordem de travas das demais gravações.
          await travarContadorDeMudancas(contexto);
          if (!(await conferirPasseDoComando(valor, comando, contexto, dono)))
            throw new Recusa("sem_permissao");
        }
        const envelope = envelopeComum ?? lerEnvelope(valor);
        if (!envelope || tamanho > (comando.corpoMaximo ?? CORPO_MAXIMO))
          throw new Recusa("invalido");
        return executarComando(
          {
            envelope,
            comando,
            contexto: versaoDoApp ? { ...contexto, versaoDoApp } : contexto,
            canal: sessao.canal,
            cliente: sessao.cliente,
            conferido,
            aoGravar: () => {
              gravado = true;
            },
            ...(tentativa && { tentativa }),
            ...(provaDaConta && { provaDaConta }),
          },
          { ...fontes, serieDaAtividade },
        );
      },
      "comando",
      false,
      comando.escreveNaConta,
    );
    if (gravado && recibo.result === "applied" && comando.alertaDeSeguranca) {
      try {
        fontes.avisarSeguranca?.(sessao.titular);
      } catch {
        /* A falha do correio não desfaz a ação. */
      }
    }
    nota.codigo = recibo.code ?? recibo.result;
    return { receipt: recibo };
  }

  const privada = criarTratadorDePrivadas({
    banco,
    modulos,
    conferirOrigem,
    autorizar,
    lerCorpo: async (pedido) => (await lerCorpo(pedido)).valor,
    comConta: (sessao, trabalho, somenteLeitura) =>
      comConta(sessao, trabalho, undefined, somenteLeitura),
    verificarModulo: recusarDesligado,
    procurar: (nome, sessao) => procurar((modulo) => modulo.privadas ?? {}, nome, sessao)?.operacao,
  });
  /** O corpo de uma consulta com texto livre: um objeto de textos, e mais nada no endereço. */
  async function lerEntradaDoCorpo(pedido: Request, url: URL, sessao: Sessao) {
    // Cookie vai junto em pedido de outra origem; o navegador sempre diz de onde pede.
    if (sessao.canal === "web" && pedido.headers.get("origin") !== fontes.origem)
      throw new Recusa("sem_permissao");
    const { valor } = await lerCorpo(pedido);
    if (url.search || typeof valor !== "object" || valor === null || Array.isArray(valor))
      throw new Recusa("invalido");
    return valor;
  }

  async function consultar(
    pedido: Request,
    url: URL,
    nome: string,
    sessao: Sessao,
    nota: Diagnostico,
    adicionais: readonly string[],
  ) {
    const encontrar = (nomeDaConsulta: string) => {
      const consulta = procurar((modulo) => modulo.consultas, nomeDaConsulta, sessao);
      if (!consulta) throw new Recusa("nao_encontrado");
      return consulta;
    };
    const consultaPrincipal = encontrar(nome);
    const noCorpo = consultaPrincipal.operacao.entradaNoCorpo === true;
    nota.nome = nome;
    nota.modulo = consultaPrincipal.modulo;
    autorizar(sessao, consultaPrincipal.operacao);
    await recusarDesligado(sessao, consultaPrincipal.dono);
    const preparar = (
      { operacao: consulta, dono }: typeof consultaPrincipal,
      parametros: object,
    ) => {
      autorizar(sessao, consulta);
      const entrada = consulta.entrada.safeParse(parametros);
      if (!entrada.success) throw new Recusa("invalido");
      return { dono, consulta, entrada: entrada.data };
    };
    const principal = preparar(
      consultaPrincipal,
      noCorpo ? await lerEntradaDoCorpo(pedido, url, sessao) : Object.fromEntries(url.searchParams),
    );
    const { deFora } = principal.consulta;
    if (deFora) {
      // O serviço de fora não é chamado com transação aberta: o banco se lê em transações curtas.
      const ler: Ler = (leitura) => comConta(sessao, leitura, undefined, true);
      // Antes de qualquer coisa sair daqui: a conta, o aceite e o módulo que a pessoa desativou.
      const conferir = (somenteLeitura: boolean) =>
        comConta(
          sessao,
          (contexto) => exigirModuloLigado(fontes.interruptores, principal.dono, contexto),
          "consulta",
          somenteLeitura,
        );
      try {
        await conferir(false);
      } catch (erro) {
        // Na pausa da cópia a busca segue, só lendo: nem a visita é contada.
        if (!(erro instanceof CopiaPausada)) throw erro;
        await conferir(true);
      }
      const data = await deFora(
        ler,
        principal.entrada,
        (quantos) => {
          nota.contagem = quantos;
        },
        (escrita) => comConta(sessao, escrita),
      );
      if (data === null) throw new Recusa("nao_encontrado");
      return { data };
    }
    const outras = adicionais.map((nomeAdicional) => ({
      nome: nomeAdicional,
      ...preparar(encontrar(nomeAdicional), {}),
    }));
    const executarConsulta = (somenteLeitura: boolean) =>
      comConta(
        sessao,
        async (contexto) => {
          const ler = async ({ consulta, entrada }: typeof principal) => {
            const carregar = somenteLeitura
              ? (consulta.carregarSemEfeito ?? consulta.carregar)
              : consulta.carregar;
            return consulta.montar(await carregar(contexto, entrada), entrada);
          };
          const data = await ler(principal);
          const extras: Record<string, unknown> = {};
          for (const outra of outras) {
            // A consulta que veio de carona fica de fora; quem precisa dela pede e recebe o aviso.
            const { id, nuncaDesliga } = outra.dono;
            if (!nuncaDesliga && (await fontes.interruptores?.desligado("module", id))) continue;
            extras[outra.nome] = await ler(outra);
          }
          return { data, extras };
        },
        "consulta",
        somenteLeitura,
      );
    let resultado: Awaited<ReturnType<typeof executarConsulta>>;
    try {
      resultado = await executarConsulta(false);
    } catch (erro) {
      if (!(erro instanceof CopiaPausada)) throw erro;
      resultado = await executarConsulta(true);
    }
    if (resultado.data === null) throw new Recusa("nao_encontrado");
    return adicionais.length
      ? { data: resultado.data, adicionais: resultado.extras }
      : { data: resultado.data };
  }

  /**
   * Várias consultas num pedido e numa leitura só (ADR 0134). Cada uma passa pelo que passaria
   * sozinha, e a recusa ou a falha de uma fica só nela.
   */
  async function consultarEmLote(
    pedido: Request,
    url: URL,
    sessao: Sessao,
    nota: Diagnostico,
    registrarItem: (item: Diagnostico) => void,
  ) {
    const conferir = async () => {
      const { consultas, ...resto } = (await lerEntradaDoCorpo(pedido, url, sessao)) as Record<
        string,
        unknown
      >;
      if (
        !Array.isArray(consultas) ||
        consultas.length === 0 ||
        consultas.length > CONSULTAS_POR_LOTE ||
        Object.keys(resto).length
      )
        throw new Recusa("invalido");
      return consultas.map((item: unknown) => {
        const { nome, params = {}, ...sobra } = (item ?? {}) as Record<string, unknown>;
        if (typeof nome !== "string" || Object.keys(sobra).length) throw new Recusa("invalido");
        const achada = procurar((modulo) => modulo.consultas, nome, sessao);
        // Nome que não existe é texto de quem pediu: não vai para o diagnóstico.
        if (!achada) return { nome: null, modulo: undefined, erro: new Recusa("nao_encontrado") };
        const { operacao, dono, modulo } = achada;
        try {
          // Texto digitado, leitura de fora, leitura que grava e o que o módulo reserva só vão
          // sozinhos: aqui há uma transação só, e ela não espera provedor nem toma trava.
          if (
            operacao.entradaNoCorpo ||
            operacao.deFora ||
            operacao.carregarSemEfeito ||
            dono.foraDoLote
          )
            throw new Recusa("invalido");
          autorizar(sessao, operacao);
          const entrada = operacao.entrada.safeParse(params);
          if (!entrada.success || operacao.sozinhaQuando?.(entrada.data))
            throw new Recusa("invalido");
          return { nome, modulo, dono, consulta: operacao, entrada: entrada.data };
        } catch (erro) {
          if (!(erro instanceof Recusa)) throw erro;
          return { nome, modulo, erro };
        }
      });
    };
    let conferidas: Awaited<ReturnType<typeof conferir>>;
    try {
      conferidas = await conferir();
    } catch (erro) {
      // O formato só é recusado depois do aceite, que a transação confere antes de tudo.
      await comConta(sessao, async () => undefined, undefined, true);
      throw erro;
    }
    // O interruptor se lê antes: dentro da transação, pediria uma segunda conexão ao conjunto.
    const preparadas: typeof conferidas = [];
    for (const item of conferidas) {
      if ("erro" in item) preparadas.push(item);
      else
        try {
          await recusarDesligado(sessao, item.dono);
          preparadas.push(item);
        } catch (erro) {
          // A área desligada fica no item; o que recusa a conta inteira segue para o pedido.
          if (!(erro instanceof Recusa) || erro.codigo !== "modulo_desligado") throw erro;
          preparadas.push({ nome: item.nome, modulo: item.modulo, erro });
        }
    }
    for (const item of preparadas)
      if ("erro" in item && item.erro)
        registrarItem({
          ...nota,
          nome: item.nome,
          modulo: item.modulo,
          codigo: item.erro.codigo,
        });
    nota.contagem = preparadas.length;
    const executar = (somenteLeitura: boolean) =>
      comConta(
        sessao,
        async (contexto) => {
          const respostas: object[] = [];
          for (const item of preparadas) {
            if ("erro" in item) {
              const { codigo, message } = item.erro as Recusa;
              respostas.push({ error: { code: codigo, message } });
              continue;
            }
            const { consulta, entrada } = item;
            // A falha de uma desfaz só o que ela fez; a transação segue para as outras.
            await sql`SAVEPOINT item_do_lote`.execute(contexto.banco);
            try {
              const data = consulta.montar(await consulta.carregar(contexto, entrada), entrada);
              if (data === null) throw new Recusa("nao_encontrado");
              respostas.push({ data });
            } catch (erro) {
              if (erro instanceof CopiaPausada) throw erro;
              await sql`ROLLBACK TO SAVEPOINT item_do_lote`.execute(contexto.banco);
              const recusa = erro instanceof Recusa ? erro : new Recusa("indisponivel");
              registrarItem({
                ...nota,
                nome: item.nome,
                modulo: item.modulo,
                codigo: recusa.codigo,
                ...(recusa !== erro && { falha: descreverFalha(erro) }),
              });
              respostas.push({ error: { code: recusa.codigo, message: recusa.message } });
            }
            await sql`RELEASE SAVEPOINT item_do_lote`.execute(contexto.banco);
          }
          return respostas;
        },
        "consulta",
        somenteLeitura,
      );
    try {
      return { data: await executar(false) };
    } catch (erro) {
      if (!(erro instanceof CopiaPausada)) throw erro;
      return { data: await executar(true) };
    }
  }

  /** A falha do gatilho não muda a resposta: o agendador ainda passa. */
  function disparar(request_id: string) {
    try {
      fontes.gatilho?.();
    } catch (erro) {
      registrar({
        evento: "fila",
        arquivo: "api.ts",
        nome: null,
        canal: "trabalho",
        codigo: "indisponivel",
        duracao_ms: 0,
        request_id,
        falha: descreverFalha(erro),
      });
    }
  }

  return {
    contadores: () => ({ semSessao }),
    async tratar(pedido, opcoes) {
      const inicio = performance.now();
      const url = new URL(pedido.url);
      const consulta = CONSULTAS.exec(url.pathname)?.[1];
      const escrita = COMANDOS.test(url.pathname);
      const nomePrivada = PRIVADAS.exec(url.pathname)?.[1];
      const recebimento = url.pathname === RECEBIMENTO;
      const emLote = url.pathname === LOTE;
      const nota: Diagnostico = {
        evento: escrita ? "comando" : "consulta",
        arquivo: "api.ts",
        nome: null,
        canal: null,
        codigo: "ok",
        duracao_ms: 0,
        request_id: fontes.ids.novo(),
      };
      const cabecalhos = new Headers({ "cache-control": "no-store" });
      let status = 200;
      let corpo: object;
      let titular: Id | undefined;
      let falhaNaSessao = false;
      let idDoRecebimento: string | undefined;
      const lerPedidoDeRecebimento = async () => {
        const lido = lerRecebimento((await lerCorpo(pedido)).valor);
        idDoRecebimento = lido?.request_id;
        return lido;
      };

      try {
        // Antes da sessão: a recusa não chega ao banco.
        const antigo = fontes.versoesMinimas && codigoPorVersao(pedido, fontes.versoesMinimas);
        if (antigo) throw new Recusa(antigo);
        // Consulta com texto livre e operação privada usam POST; a privada verifica sessão e aceite primeiro.
        const porCorpo = Boolean(consulta) && consultasNoCorpo.has(consulta as string);
        const rota =
          escrita || nomePrivada || recebimento || emLote || porCorpo
            ? "POST"
            : consulta
              ? "GET"
              : null;
        if (!nomePrivada && pedido.method !== rota) throw new Recusa("nao_encontrado");
        let sessao: Sessao | null;
        const inicioDaSessao = relogio.agora();
        try {
          sessao = await sessoes.sessaoDe(pedido, inicioDaSessao);
        } catch (erro) {
          falhaNaSessao = true;
          throw erro;
        }
        if (!sessao) throw new Recusa("sem_sessao");
        // Antes de qualquer leitura ou gravação, e antes de acordar a fila.
        conferirConta(pedido, sessao);
        nota.canal = sessao.canal;
        titular = sessao.titular;
        if (nomePrivada) {
          // O aceite antecede a leitura também nas operações privadas.
          await comConta(sessao, async () => undefined, undefined, true);
          if (pedido.method !== "POST") throw new Recusa("nao_encontrado");
        }
        if (escrita || nomePrivada) conferirOrigem(pedido, sessao);
        if (
          (porCorpo || emLote) &&
          sessao.canal === "web" &&
          pedido.headers.get("origin") !== fontes.origem
        )
          throw new Recusa("sem_permissao");
        if (escrita || recebimento || emLote || porCorpo || nomePrivada) {
          const lido = await lerComSessao(
            sessao,
            relogio,
            async () => {
              const corpoLido = await lerCorpoBruto(
                pedido,
                escrita ? corpoDoPedido(pedido) : CORPO_MAXIMO,
              );
              corpos.set(pedido, corpoLido);
              if (recebimento) idDoRecebimento = lerRecebimento(corpoLido.valor)?.request_id;
              return corpoLido;
            },
            (agora) => sessoes.sessaoDe(pedido, agora, { renovar: false }),
            inicioDaSessao,
          );
          sessao = lido.sessao;
          conferirConta(pedido, sessao);
        }
        if (recebimento) {
          // A cópia do aparelho é leitura dos próprios dados e não passa pelo interruptor.
          // Depois da sessão e antes de qualquer transação: corpo lento não segura conexão.
          const pedidoDeRecebimento = await lerPedidoDeRecebimento();
          // O formato só é recusado depois do aceite, que a transação confere antes de tudo.
          if (!pedidoDeRecebimento)
            throw await comConta(sessao, async () => new Recusa("invalido"), undefined, true);
          const fonte = procurar((modulo) => modulo.consultas, consultaDoRecebimento, sessao);
          // Pedidos antigos conservam também as recusas anteriores.
          if (!pedidoDeRecebimento.types) {
            if (!fonte) throw new Recusa("nao_encontrado");
            autorizar(sessao, fonte.operacao);
          }
          const disponiveis = [
            {
              fonte: fonteDeTarefas,
              modulo: modulos.find((item) => Object.hasOwn(item.consultas, consultaDoRecebimento)),
            },
            ...modulos.flatMap((modulo) =>
              (modulo.copia ?? []).map((fonte) => ({ fonte, modulo })),
            ),
          ];
          if (new Set(disponiveis.map(({ fonte }) => fonte.tipo)).size !== disponiveis.length)
            throw new Error("Tipo de cópia duplicado.");
          const solicitados = pedidoDeRecebimento.types ?? [fonteDeTarefas.tipo];
          const permitidas = disponiveis.flatMap(({ fonte, modulo }) => {
            if (
              !solicitados.includes(fonte.tipo) ||
              !modulo ||
              modulo.liberado?.(sessao.titular) === false
            )
              return [];
            const acesso = modulo.consultas[fonte.consulta];
            if (!acesso || (acesso.soNoAplicativo && !sessao.doAplicativo)) return [];
            try {
              autorizar(sessao, acesso);
              return [fonte];
            } catch (erro) {
              if (erro instanceof Recusa && erro.codigo === "sem_permissao") return [];
              throw erro;
            }
          });
          if (fonte) {
            nota.nome = consultaDoRecebimento;
            nota.modulo = fonte.modulo;
          }
          const lerPagina = (leitura: boolean) =>
            comConta(
              sessao,
              (contexto) =>
                paginaDeRecebimento(contexto, pedidoDeRecebimento, fontes.chave, permitidas),
              "consulta",
              leitura,
            );
          let pagina: Awaited<ReturnType<typeof lerPagina>>;
          try {
            pagina = await lerPagina(false);
          } catch (erro) {
            if (!(erro instanceof CopiaPausada)) throw erro;
            pagina = await lerPagina(true);
          }
          nota.codigo = pagina.status;
          nota.contagem = pagina.status === "ok" ? pagina.changes.length : 0;
          corpo = pagina;
        } else if (nomePrivada) {
          corpo = await privada(pedido, nomePrivada, sessao, nota);
        } else if (emLote) {
          corpo = await consultarEmLote(pedido, url, sessao, nota, (item) =>
            registrar(item, sessao.titular),
          );
        } else {
          corpo = consulta
            ? await consultar(
                pedido,
                url,
                consulta,
                sessao,
                nota,
                opcoes?.consultasAdicionais ?? [],
              )
            : await comandar(pedido, sessao, nota);
        }
      } catch (erro) {
        const recusa = erro instanceof Recusa ? erro : new Recusa("indisponivel");
        if (recusa !== erro && !nomePrivada) nota.falha = descreverFalha(erro);
        nota.codigo = recusa.codigo;
        status = recusa.status;
        // A recusa anterior à leitura também devolve o id: sem ele, o aparelho lê falta de rede.
        if (recebimento && pedido.method === "POST" && !pedido.bodyUsed)
          await lerPedidoDeRecebimento().catch(() => {});
        corpo = {
          ...(recebimento && { contract: "sync/v1" }),
          error: { code: recusa.codigo, message: recusa.message },
        };
      }

      nota.duracao_ms = Math.round(performance.now() - inicio);
      if (!titular) semSessao++;
      if (nota.falha?.tipo === "PapelRecusado" || (falhaNaSessao && nota.falha))
        registrarFalhaDePapel(nota);
      else if (titular) registrar(nota, titular);
      // O canal só existe com sessão: sem ela, ninguém faz o banco trabalhar.
      if (nota.canal) disparar(nota.request_id);
      return Response.json(
        { request_id: idDoRecebimento ?? nota.request_id, ...corpo },
        { status, headers: cabecalhos },
      );
    },
  };
}
