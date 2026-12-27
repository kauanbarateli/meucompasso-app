/** Orquestra a leitura privada e as únicas gravações técnicas autorizadas. */
import type { Banco } from "../banco.ts";
import type { Sessao } from "../identidade.ts";
import type { AcessoDaOperacao, Contexto, ModuloNoServidor, OperacaoPrivada } from "../modulo.ts";
import {
  bloquearComPasse,
  concluirTentativa,
  conferirPasse,
  emitirPasse,
  escopoDeModulo,
  geracaoDeclarada,
  observarEpoca,
  recursoDeclarado,
  reservarTentativa,
} from "./controle-de-acesso.ts";
import type { Diagnostico } from "./diagnostico.ts";
import { Recusa } from "./recusa.ts";

export function criarTratadorDePrivadas({
  banco,
  modulos,
  conferirOrigem,
  procurar,
  autorizar,
  verificarModulo,
  lerCorpo,
  comConta,
}: {
  banco: Banco;
  modulos: readonly ModuloNoServidor[];
  conferirOrigem(pedido: Request, sessao: Sessao): void;
  procurar(nome: string, sessao: Sessao): OperacaoPrivada | undefined;
  autorizar(sessao: Sessao, acesso: AcessoDaOperacao): void;
  verificarModulo(sessao: Sessao, modulo: ModuloNoServidor): Promise<void>;
  lerCorpo(pedido: Request): Promise<unknown>;
  comConta<T>(
    sessao: Sessao,
    trabalho: (contexto: Contexto) => Promise<T>,
    somenteLeitura?: boolean,
  ): Promise<T>;
}) {
  return async function privada(pedido: Request, nome: string, sessao: Sessao, nota: Diagnostico) {
    conferirOrigem(pedido, sessao);
    const operacao = procurar(nome, sessao);
    if (!operacao) throw new Recusa("nao_encontrado");
    nota.nome = nome;
    autorizar(sessao, operacao);
    if (!sessao.sessao) throw new Recusa("sem_sessao");
    if ([operacao.passe, operacao.exigirPasse, operacao.bloquear].filter(Boolean).length > 1)
      throw new Recusa("invalido");
    const modulo = modulos.find((candidato) => Object.hasOwn(candidato.privadas ?? {}, nome));
    if (!modulo) throw new Recusa("nao_encontrado");
    nota.modulo = modulo.id;
    await verificarModulo(sessao, modulo);
    const corpo = await lerCorpo(pedido);
    if (!corpo || typeof corpo !== "object") throw new Recusa("invalido");
    const declaracao = operacao.tentativas;
    const id = declaracao && recursoDeclarado(corpo, declaracao.campoRecurso);
    if (declaracao && !id) throw new Recusa("invalido");
    const limite =
      declaracao && id
        ? { ...declaracao, grupo: escopoDeModulo(modulo.id, declaracao.grupo), recurso: id }
        : undefined;
    if (limite && !(await reservarTentativa(banco, sessao.titular, limite))) {
      throw new Recusa("sem_permissao");
    }
    const epocaDaTentativa = limite
      ? await observarEpoca(banco, sessao.titular, limite.grupo, limite.recurso)
      : undefined;
    const passe = operacao.passe;
    const recursoDoPasse = passe && recursoDeclarado(corpo, passe.campoRecurso);
    const geracaoDoPasse = passe && geracaoDeclarada(corpo, passe.campoGeracao);
    if (passe && (!recursoDoPasse || !geracaoDoPasse)) throw new Recusa("invalido");
    // A época é tomada antes de qualquer validação que possa conferir uma prova.
    const epoca =
      passe && recursoDoPasse
        ? await observarEpoca(
            banco,
            sessao.titular,
            escopoDeModulo(modulo.id, passe.grupo),
            recursoDoPasse,
          )
        : undefined;
    const entrada = operacao.entrada.safeParse(corpo);
    if (!entrada.success)
      throw new Recusa(
        limite || passe || operacao.exigirPasse || operacao.bloquear ? "sem_permissao" : "invalido",
      );
    if (declaracao && recursoDeclarado(entrada.data, declaracao.campoRecurso) !== id)
      throw new Recusa("sem_permissao");
    if (
      passe &&
      (recursoDeclarado(entrada.data, passe.campoRecurso) !== recursoDoPasse ||
        geracaoDeclarada(entrada.data, passe.campoGeracao) !== geracaoDoPasse)
    )
      throw new Recusa("invalido");
    const exigencia = operacao.exigirPasse;
    const camposDaEntrada =
      entrada.data && typeof entrada.data === "object"
        ? (entrada.data as Record<string, unknown>)
        : {};
    const recursoExigido = exigencia && recursoDeclarado(entrada.data, exigencia.campoRecurso);
    const geracaoExigida = exigencia && geracaoDeclarada(entrada.data, exigencia.campoGeracao);
    const autorizacao = exigencia && camposDaEntrada[exigencia.campoAutorizacao];
    const conferirAutorizacao = async () => {
      if (!exigencia || !recursoExigido || !geracaoExigida || typeof autorizacao !== "string")
        return false;
      return banco.comoPessoa(sessao.titular, (transacao) =>
        conferirPasse(transacao, sessao.titular, autorizacao, {
          grupo: escopoDeModulo(modulo.id, exigencia.grupo),
          recurso: recursoExigido,
          geracao: geracaoExigida,
          sessao: sessao.sessao as string,
          validadeSegundos: exigencia.validadeSegundos,
        }),
      );
    };
    if (exigencia && !(await conferirAutorizacao())) throw new Recusa("sem_permissao");
    const bloquear = operacao.bloquear;
    if (bloquear) {
      const recurso = recursoDeclarado(entrada.data, bloquear.campoRecurso);
      const geracao = geracaoDeclarada(entrada.data, bloquear.campoGeracao);
      const campos =
        entrada.data && typeof entrada.data === "object"
          ? (entrada.data as Record<string, unknown>)
          : {};
      const autorizacao = campos[bloquear.campoAutorizacao];
      if (
        !recurso ||
        !geracao ||
        typeof autorizacao !== "string" ||
        !(await bloquearComPasse(banco, sessao.titular, autorizacao, {
          grupo: escopoDeModulo(modulo.id, bloquear.grupo),
          recurso,
          geracao,
          sessao: sessao.sessao,
          validadeSegundos: bloquear.validadeSegundos,
        }))
      )
        throw new Recusa("sem_permissao");
    }
    // A transação de reserva já terminou: falhas ou quedas daqui em diante não a desfazem.
    let data: unknown;
    try {
      data = await comConta(sessao, (contexto) => operacao.executar(contexto, entrada.data), true);
    } catch (erro) {
      if ((limite || passe || operacao.exigirPasse || operacao.bloquear) && erro instanceof Recusa)
        throw new Recusa("sem_permissao");
      throw erro;
    }
    if (exigencia && !(await conferirAutorizacao())) throw new Recusa("sem_permissao");
    if (limite || passe) {
      if (
        !data ||
        typeof data !== "object" ||
        !Object.hasOwn(data, "dados") ||
        (data as Record<string, unknown>).comprovada !== true ||
        (data as Record<string, unknown>).dados === undefined
      )
        throw new Recusa("sem_permissao");
      data = (data as Record<string, unknown>).dados;
    }
    if (
      limite &&
      (!epocaDaTentativa ||
        !(await concluirTentativa(banco, sessao.titular, limite, epocaDaTentativa)))
    )
      throw new Recusa("sem_permissao");
    if (!passe || !recursoDoPasse || !geracaoDoPasse || !epoca) return { data };
    const authorization = await emitirPasse(banco, sessao.titular, {
      grupo: escopoDeModulo(modulo.id, passe.grupo),
      recurso: recursoDoPasse,
      geracao: geracaoDoPasse,
      sessao: sessao.sessao,
      validadeSegundos: passe.validadeSegundos,
      epoca,
    });
    return { data, authorization };
  };
}
