import { type Id, identificador } from "@app/base/identificadores";
import {
  pedidoDeAutorizacao,
  pedidoDeCalendariosDoGoogle,
  pedidoDeChave,
} from "@app/conexoes/contrato";
import type { Conexoes, Fim } from "@app/conexoes/servidor";
import { contaComAceite, type FontesDaApi, Recusa } from "@app/servidor/api";
import { lerComSessao, type Sessao } from "@app/servidor/identidade";
import { exigirModuloLigado } from "@app/servidor/interruptores";
import { marcaDaSessao } from "@app/servidor/marca-da-sessao";
import type { Canal } from "@app/servidor/modulo";
import { SegredoIlegivel } from "@app/servidor/segredos";

type Fontes = Pick<
  FontesDaApi,
  | "banco"
  | "sessoes"
  | "conta"
  | "relogio"
  | "origem"
  | "ids"
  | "registrar"
  | "gatilho"
  | "interruptores"
> & {
  aceitesExigidos: NonNullable<FontesDaApi["aceitesExigidos"]>;
  conexoes: Conexoes;
};

const ERROS = {
  invalido: [400, "Confira os campos e tente de novo."],
  sem_sessao: [401, "Entre de novo para continuar."],
  aceite_pendente: [403, new Recusa("aceite_pendente").message],
  sem_permissao: [403, "Este acesso não permite essa ação."],
  nao_encontrado: [404, "Serviço ou conexão não encontrado."],
  limite_de_contas: [
    409,
    "Você já tem três contas Google conectadas ou em autorização. Desconecte uma para adicionar outra.",
  ],
  muitas_tentativas: [
    429,
    "Muitas tentativas de conexão em pouco tempo. Aguarde alguns minutos e tente de novo.",
  ],
  indisponivel: [503, "Não foi possível concluir agora. Tente de novo."],
  chave_invalida: [400, "Isto não parece uma chave do serviço. Copie a chave inteira."],
  chave_recusada: [422, "O serviço não aceitou esta chave. Gere outra e tente de novo."],
  chave_sem_acesso: [403, "O serviço não deixou esta chave ler a sua conta."],
  outra_conta: [409, "Esta chave é de outra conta. Use a chave da mesma conta."],
  servico_indisponivel: [503, "O serviço não respondeu. Tente de novo em instantes."],
} as const;

const cabecalhos = () =>
  new Headers({ "cache-control": "no-store", "referrer-policy": "no-referrer" });

function recusar(code: keyof typeof ERROS, headers = cabecalhos()) {
  const [status, message] = ERROS[code];
  return Response.json({ error: { code, message } }, { status, headers });
}

async function corpo(pedido: Request): Promise<unknown> {
  if (!/^application\/json\b/i.test(pedido.headers.get("content-type") ?? "")) return null;
  const partes: Uint8Array[] = [];
  let tamanho = 0;
  for await (const parte of pedido.body ?? []) {
    tamanho += parte.byteLength;
    if (tamanho > 1024) return null;
    partes.push(parte);
  }
  try {
    return JSON.parse(Buffer.concat(partes).toString("utf8"));
  } catch {
    return null;
  }
}

function tipoDaFalha(erro: unknown) {
  if (erro instanceof SegredoIlegivel) return "SegredoIlegivel";
  if (erro instanceof TypeError) return "TypeError";
  if (erro instanceof RangeError) return "RangeError";
  return erro instanceof Error ? "Error" : "desconhecida";
}

export function criarRotasDeConexao({
  banco,
  sessoes,
  conta,
  aceitesExigidos,
  relogio,
  origem,
  ids,
  registrar,
  gatilho,
  conexoes,
  interruptores,
}: Fontes) {
  function registrarFalha(
    nome: "autorizarConexao" | "retornoConexao",
    inicio: number,
    erro: unknown,
    canal: Canal = "web",
  ) {
    registrar({
      evento: "comando",
      nome,
      canal,
      codigo: "indisponivel",
      duracao_ms: Math.round(performance.now() - inicio),
      request_id: ids.novo(),
      falha: { tipo: tipoDaFalha(erro), sqlstate: null },
    });
  }

  async function sessaoDe(pedido: Request) {
    const marca = marcaDaSessao(pedido);
    if (!marca) return null;
    const sessao = await sessoes.sessaoDe(pedido, relogio.agora());
    if (sessao?.canal !== "web") return null;
    return { ...sessao, sessao: marca };
  }

  /**
   * A sessão do aplicativo do próprio aparelho: nem agente, nem timbro, nem acesso delegado. Só a
   * entrada da chave a aceita (ADR 0145).
   */
  const doAplicativoDoMac = (sessao: Sessao) =>
    sessao.canal === "mac" &&
    sessao.doAplicativo &&
    Boolean(sessao.aparelho) &&
    Boolean(sessao.sessao);

  /** Quem cola uma chave: o navegador, pelo cookie, ou o aplicativo do Mac, pela ponte. */
  async function sessaoDaChave(pedido: Request) {
    if (marcaDaSessao(pedido)) return sessaoDe(pedido);
    const sessao = await sessoes.sessaoDe(pedido, relogio.agora());
    return sessao && doAplicativoDoMac(sessao)
      ? { ...sessao, sessao: sessao.sessao as string }
      : null;
  }

  function conferirAceite(titular: Id) {
    return banco.lerComoPessoa(titular, (tx) =>
      contaComAceite({ conta, aceitesExigidos }, tx, titular),
    );
  }

  /** Conexões desativadas pela pessoa não abrem autorização nem recebem o retorno. */
  function exigirConexoes(titular: Id) {
    return banco.lerComoPessoa(titular, (tx) =>
      exigirModuloLigado(interruptores, { id: "conexoes" }, { banco: tx, titular }),
    );
  }

  function irParaEntradaOuAceite(caminho: "/entrar" | "/aceite", headers: Headers) {
    headers.set("location", new URL(caminho, origem).href);
    return new Response(null, { status: 303, headers });
  }

  function voltar({ resultado, conexao }: Fim, headers: Headers) {
    const destino = new URL("/ajustes/conexoes", origem);
    if (conexao) destino.searchParams.set("conexao", conexao);
    destino.searchParams.set("resultado", resultado);
    headers.set("location", destino.href);
    return new Response(null, { status: 303, headers });
  }

  /** O que a pessoa resolve sai com o próprio código; `null` é falha nossa. */
  function recusaDaPessoa(erro: unknown, headers: Headers) {
    if (!(erro instanceof Recusa)) return null;
    if (erro.codigo === "sem_sessao" || erro.codigo === "aceite_pendente")
      return recusar(erro.codigo, headers);
    if (erro.codigo !== "modulo_desligado" && erro.codigo !== "modulo_desativado") return null;
    return Response.json(
      { error: { code: erro.codigo, message: erro.message } },
      { status: erro.status, headers },
    );
  }

  return {
    async chave(pedido: Request, servico: string) {
      const inicio = performance.now();
      const headers = cabecalhos();
      if (pedido.headers.get("origin") !== origem) return recusar("sem_permissao", headers);
      let canal: Canal = "web";
      try {
        const inicioDaSessao = relogio.agora();
        const sessao = await sessaoDaChave(pedido);
        // O cookie é um só para todas as abas: a tela diz a conta. O aplicativo, sem cookie, pode
        // omitir; se disser, tem de ser a dele.
        const tela = pedido.headers.get("x-app-account");
        if (!sessao || (tela === null ? sessao.canal === "web" : tela !== sessao.titular))
          return recusar("sem_sessao", headers);
        canal = sessao.canal;
        await conferirAceite(sessao.titular);
        const lido = await lerComSessao(
          sessao,
          relogio,
          () => corpo(pedido),
          (agora) => sessoes.sessaoDe(pedido, agora, { renovar: false }),
          inicioDaSessao,
        );
        if (lido.sessao.canal !== canal) return recusar("sem_sessao", headers);
        const dados = pedidoDeChave.safeParse(lido.corpo);
        if (!dados.success) return recusar("invalido", headers);
        await interruptores?.exigirConector(servico);
        await exigirConexoes(sessao.titular);
        const fim = await conexoes.conectarPorChave({
          titular: lido.sessao.titular,
          sessao: sessao.sessao,
          servico,
          chave: dados.data.chave,
          permissoes: dados.data.permissoes,
          reconectar: dados.data.reconectar ? identificador(dados.data.reconectar) : undefined,
          trazer: dados.data.trazer,
          canal,
          async sessaoAindaVale() {
            const atual = await sessoes.sessaoDe(pedido, relogio.agora(), { renovar: false });
            return (
              atual?.canal === canal &&
              atual.titular === sessao.titular &&
              (canal === "web" || doAplicativoDoMac(atual))
            );
          },
        });
        if (fim.situacao !== "conectada") {
          if (fim.situacao === "limite_de_contas")
            return Response.json(
              {
                error: {
                  code: fim.situacao,
                  message: "Você já tem três contas deste serviço. Desconecte uma para adicionar.",
                },
              },
              { status: 409, headers },
            );
          return recusar(fim.situacao, headers);
        }
        gatilho?.();
        return Response.json(fim, { headers });
      } catch (erro) {
        const recusa = recusaDaPessoa(erro, headers);
        if (recusa) return recusa;
        registrarFalha("autorizarConexao", inicio, erro, canal);
        return recusar("indisponivel", headers);
      }
    },
    async abrirSeletorDrive(pedido: Request) {
      const headers = cabecalhos();
      if (pedido.headers.get("origin") !== origem) return recusar("sem_permissao", headers);
      try {
        const inicioDaSessao = relogio.agora();
        const sessao = await sessaoDe(pedido);
        if (!sessao || pedido.headers.get("x-app-account") !== sessao.titular)
          return recusar("sem_sessao", headers);
        await conferirAceite(sessao.titular);
        await exigirConexoes(sessao.titular);
        await interruptores?.exigirConector("google");
        const lido = await lerComSessao(
          sessao,
          relogio,
          () => corpo(pedido),
          (agora) => sessoes.sessaoDe(pedido, agora, { renovar: false }),
          inicioDaSessao,
        );
        if (lido.sessao.canal !== "web") return recusar("sem_sessao", headers);
        const entrada = pedidoDeCalendariosDoGoogle.safeParse(lido.corpo);
        if (!entrada.success) return recusar("invalido", headers);
        const endereco = await conexoes.abrirSeletorDrive({
          titular: lido.sessao.titular,
          sessao: sessao.sessao,
          conexao: identificador(entrada.data.conexao),
        });
        if (!endereco) return recusar("nao_encontrado", headers);
        return Response.json({ data: { endereco } }, { headers });
      } catch (erro) {
        return recusaDaPessoa(erro, headers) ?? recusar("indisponivel", headers);
      }
    },
    async retornoSeletorDrive(pedido: Request) {
      const headers = cabecalhos();
      let aviso = "";
      const sair = () => {
        const destino = new URL("/drive", origem);
        destino.hash = aviso;
        headers.set("location", destino.href);
        return new Response(null, { status: 303, headers });
      };
      try {
        const sessao = await sessaoDe(pedido);
        if (!sessao) return irParaEntradaOuAceite("/entrar", headers);
        await conferirAceite(sessao.titular);
        await exigirConexoes(sessao.titular);
        await interruptores?.exigirConector("google");
        const parametros = new URL(pedido.url).searchParams;
        const estado = parametros.get("state") ?? "";
        const codigo = parametros.get("code") ?? "";
        const recebidos = parametros.get("picked_file_ids") ?? "";
        if (!recebidos || recebidos.length > 20_100) return sair();
        const resultado = await conexoes.concluirSeletorDrive({
          ...sessao,
          estado,
          codigo,
          ids: recebidos.split(","),
          async sessaoAindaVale() {
            const atual = await sessoes.sessaoDe(pedido, relogio.agora(), { renovar: false });
            return (
              atual?.canal === "web" &&
              atual.titular === sessao.titular &&
              marcaDaSessao(pedido) === sessao.sessao
            );
          },
        });
        aviso = !resultado ? "selecao-indisponivel" : resultado.recusados ? "selecao-parcial" : "";
      } catch (erro) {
        // A volta é navegação: quem falta entrar ou aceitar o texto vai para a tela disso.
        if (erro instanceof Recusa) {
          if (erro.codigo === "aceite_pendente") return irParaEntradaOuAceite("/aceite", headers);
          if (erro.codigo === "sem_sessao") return irParaEntradaOuAceite("/entrar", headers);
        }
        aviso = "selecao-indisponivel";
        /* O endereço do retorno não deve permanecer na tela em nenhuma falha. */
      }
      return sair();
    },
    async autorizar(pedido: Request, servico: string) {
      const inicio = performance.now();
      const headers = cabecalhos();
      if (pedido.headers.get("origin") !== origem) return recusar("sem_permissao", headers);
      try {
        const inicioDaSessao = relogio.agora();
        const sessao = await sessaoDe(pedido);
        if (!sessao || pedido.headers.get("x-app-account") !== sessao.titular)
          return recusar("sem_sessao", headers);
        await conferirAceite(sessao.titular);
        const lido = await lerComSessao(
          sessao,
          relogio,
          () => corpo(pedido),
          (agora) => sessoes.sessaoDe(pedido, agora, { renovar: false }),
          inicioDaSessao,
        );
        if (lido.sessao.canal !== "web") return recusar("sem_sessao", headers);
        const dados = pedidoDeAutorizacao.safeParse(lido.corpo);
        if (!dados.success) return recusar("invalido", headers);
        await interruptores?.exigirConector(servico);
        await exigirConexoes(sessao.titular);
        const aberto = await conexoes.iniciar({
          titular: lido.sessao.titular,
          sessao: sessao.sessao,
          servico,
          reconectar: dados.data.reconectar ? identificador(dados.data.reconectar) : undefined,
          finalidade: dados.data.finalidade,
        });
        if (aberto.situacao !== "abrir") return recusar(aberto.situacao, headers);
        return Response.json({ data: { endereco: aberto.endereco } }, { headers });
      } catch (erro) {
        const recusa = recusaDaPessoa(erro, headers);
        if (recusa) return recusa;
        registrarFalha("autorizarConexao", inicio, erro);
        return recusar("indisponivel", headers);
      }
    },
    async retorno(pedido: Request, servico: string) {
      const inicio = performance.now();
      const headers = cabecalhos();
      try {
        const sessao = await sessaoDe(pedido);
        if (!sessao) return irParaEntradaOuAceite("/entrar", headers);
        await conferirAceite(sessao.titular);
        if (await interruptores?.desligado("connector", servico))
          return voltar({ resultado: "indisponivel", conexao: null }, headers);
        await exigirConexoes(sessao.titular);
        const parametros = new URL(pedido.url).searchParams;
        const fim = await conexoes.concluir({
          ...sessao,
          servico,
          estado: parametros.get("state"),
          codigo: parametros.get("code"),
          erro: parametros.get("error"),
          async sessaoAindaVale() {
            const atual = await sessoes.sessaoDe(pedido, relogio.agora(), { renovar: false });
            return atual?.canal === "web" && atual.titular === sessao.titular;
          },
        });
        if (fim.resultado === "conectado" || fim.resultado === "conectado_em_parte") gatilho?.();
        return voltar(fim, headers);
      } catch (erro) {
        if (erro instanceof Recusa) {
          if (erro.codigo === "aceite_pendente") return irParaEntradaOuAceite("/aceite", headers);
          if (erro.codigo === "sem_sessao") return irParaEntradaOuAceite("/entrar", headers);
        }
        registrarFalha("retornoConexao", inicio, erro);
        return voltar({ resultado: "indisponivel", conexao: null }, headers);
      }
    },
  };
}
