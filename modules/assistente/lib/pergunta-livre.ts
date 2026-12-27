import { identificador } from "@app/base/identificadores";
import { contaComAceite } from "@app/servidor/api";
import { desativadoPelaPessoa, exigirModuloLigado } from "@app/servidor/interruptores";
import {
  type Contexto,
  consultaDeFora,
  type Ler,
  type ModuloNoServidor,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { pedidoDaPerguntaLivre, validarRespostaDaPergunta } from "../contrato.ts";
import { chaveDaFonte } from "../dominio.ts";
import {
  concluirConversa,
  type IntegracaoDePropostas,
  iniciarConversa,
  marcarConversaIndisponivel,
} from "./conversas.ts";
import { type AmbienteDaIa, executarIa } from "./executar.ts";
import { corresponde, fonteEstaAutorizada, fontesDisponiveis, permissoesDaIa } from "./fontes.ts";
import { perguntarAoRegistro, registrarPerguntas } from "./perguntas.ts";

/** A conversa nasce antes do transporte; repetir o id nunca inicia uma segunda chamada. */
export function consultaDaPerguntaLivre(
  ambiente: AmbienteDaIa,
  portas?: IntegracaoDePropostas,
  modulos: readonly ModuloNoServidor[] = [],
  desligado?: (modulo: string) => Promise<unknown>,
) {
  const perguntas = registrarPerguntas(modulos);
  // A projeção de Estudos entra na contagem do Painel, mas ainda não tem autorização de IA.
  const estudosSemAutorizacao = modulos.some(({ id }) => id === "estudos");
  return consultaDeFora({
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.ler",
    entrada: pedidoDaPerguntaLivre,
    async deFora(ler: Ler, pedido, contar) {
      const pessoa = await ler(async (contexto) => ({
        titular: contexto.titular,
        fuso: contexto.fuso,
        doAplicativo: contexto.doAplicativo === true,
        temCapacidade: (capacidade: string) => contexto.temCapacidade?.(capacidade) === true,
        alcanca: (acesso: Parameters<NonNullable<Contexto["alcanca"]>>[0]) =>
          contexto.alcanca?.(acesso) === true,
      }));
      const contextoDe = (banco: Contexto["banco"]): Contexto => ({
        ...pessoa,
        banco,
        agora: ambiente.relogio.agora(),
      });
      const naConta = <T>(trabalho: (contexto: Contexto) => Promise<T>) =>
        ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
          await contaComAceite(ambiente, banco, pessoa.titular);
          const contexto = contextoDe(banco);
          await exigirModuloLigado(undefined, { id: "assistente" }, contexto);
          return trabalho(contexto);
        });
      const id = identificador(pedido.id);
      const inicio = await naConta((contexto) =>
        iniciarConversa(contexto, id, pedido.pergunta, "assistente"),
      );
      if (inicio.situacao === "conflito") return { situacao: "conflito" };
      if (inicio.situacao === "repetida") return { situacao: inicio.conversa.state, id };
      const preparacao = await ler(async (contexto) => {
        const fontes = await fontesDisponiveis(ambiente, contexto);
        const permissoes = await permissoesDaIa(contexto);
        const disponiveis = [];
        const naoConsultadas: string[] = [];
        for (const fonte of fontes) {
          const permissao = permissoes.find((item) => corresponde(item, fonte));
          if (
            !fonte.modulo ||
            !fonte.acesso ||
            !fonte.procurar ||
            contexto.alcanca?.(fonte.acesso) !== true ||
            (await desativadoPelaPessoa(contexto, fonte.modulo)) ||
            (await desligado?.(fonte.modulo)) ||
            !fonteEstaAutorizada(permissao, fonte, ambiente.configuracao?.politica)
          ) {
            naoConsultadas.push(fonte.titulo);
          } else disponiveis.push({ fonte: fonte.fonte, registros: [] });
        }
        return { disponiveis, naoConsultadas };
      });
      const ehHoje =
        pedido.pergunta
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, " ")
          .trim() === "o que falta fazer hoje";
      const validarFontesDeHoje = async (contexto: Contexto) => {
        if (estudosSemAutorizacao) return null;
        const fontes = await fontesDisponiveis(ambiente, contexto, true);
        const permissoes = await permissoesDaIa(contexto, true);
        const relevantes = fontes.filter(
          (fonte) => fonte.modulo === "tarefas" || (fonte.modulo === "clickup" && fonte.ler),
        );
        if (!relevantes.some((fonte) => fonte.modulo === "tarefas")) return null;
        const marcas: string[] = [];
        for (const fonte of relevantes) {
          const permissao = permissoes.find((item) => corresponde(item, fonte));
          if (
            !fonte.modulo ||
            !fonte.acesso ||
            contexto.alcanca?.(fonte.acesso) !== true ||
            (await desativadoPelaPessoa(contexto, fonte.modulo)) ||
            (await desligado?.(fonte.modulo)) ||
            !fonteEstaAutorizada(permissao, fonte, ambiente.configuracao?.politica)
          )
            return null;
          marcas.push(
            `${chaveDaFonte(fonte.fonte)}:${permissao.version}:${fonte.geracao ?? "local"}`,
          );
        }
        return { fontes: relevantes.map(({ fonte }) => fonte), marcas: marcas.sort() };
      };
      const hoje = ehHoje
        ? await naConta(async (contexto) => {
            await travarContadorDeMudancas(contexto);
            const fontes = await validarFontesDeHoje(contexto);
            if (!fontes) return null;
            const resultado = await perguntarAoRegistro(
              contexto,
              perguntas,
              "hoje",
              async () => true,
            );
            return resultado.situacao === "encontrada" ? { ...resultado, ...fontes } : null;
          })
        : undefined;
      if (ehHoje && !hoje) {
        await naConta((contexto) => marcarConversaIndisponivel(contexto, id));
        return {
          situacao: "sem_fontes",
          id,
          naoConsultadas: [
            ...new Set([
              ...preparacao.naoConsultadas,
              ...(estudosSemAutorizacao ? ["Estudos"] : []),
            ]),
          ],
        };
      }
      const fontesDeHojeContinuam = async (contexto: Contexto) => {
        if (!hoje) return true;
        const atual = await validarFontesDeHoje(contexto);
        return atual !== null && JSON.stringify(atual.marcas) === JSON.stringify(hoje.marcas);
      };
      if (hoje && hoje.total === 0) {
        const gravada = await naConta(async (contexto) => {
          await travarContadorDeMudancas(contexto);
          if (!(await fontesDeHojeContinuam(contexto))) return false;
          return concluirConversa(contexto, id, {
            texto: "Você não tem tarefas em aberto hoje.",
            referencias: [],
            contagem: 0,
          });
        });
        if (!gravada) await naConta((contexto) => marcarConversaIndisponivel(contexto, id));
        return {
          situacao: gravada ? "gravado" : "descartado",
          id,
          naoConsultadas: preparacao.naoConsultadas,
        };
      }
      const consultados = new Set<ReturnType<typeof identificador>>();
      const acoes = portas ? await ler((contexto) => portas.acoesDisponiveis(contexto)) : [];
      let resultado: Awaited<ReturnType<typeof executarIa>>;
      try {
        resultado = await executarIa(ambiente, {
          titular: pessoa.titular,
          fuso: pessoa.fuso,
          acesso: pessoa,
          idDoEnvio: id,
          operacao: "pergunta_livre",
          pergunta: pedido.pergunta,
          fonteLiberada: async (modulo) => !(await desligado?.(modulo)),
          fontes: hoje
            ? hoje.fontes.map((fonte) => ({ fonte, registros: hoje.registros.map(({ id }) => id) }))
            : preparacao.disponiveis,
          ...(hoje && {
            contagemConferida: hoje.total,
            dadosDeHoje: new Map(
              hoje.registros.map(({ id, titulo, hora }) => [id, { titulo, hora }]),
            ),
            podeEnviar: fontesDeHojeContinuam,
          }),
          acoesDisponiveis: acoes.map(({ nome, risco, descricao, esquema }) => ({
            nome,
            risco,
            descricao,
            esquema,
          })),
          interpretar(texto, lidos) {
            const referencias = new Set(
              lidos.map(({ fonte, registro }) => `${chaveDaFonte(fonte)}:${registro}`),
            );
            const resposta = validarRespostaDaPergunta(texto, referencias, hoje?.total ?? null);
            if (!resposta || (!portas && resposta.propostas?.length)) return null;
            for (const { registro } of lidos) consultados.add(registro);
            return resposta;
          },
          async gravar(contexto, resposta) {
            if (!(await fontesDeHojeContinuam(contexto))) throw new Error("Fonte indisponível.");
            const gravada = await concluirConversa(
              contexto,
              id,
              resposta,
              portas ? { portas, consultados: [...consultados] } : undefined,
            );
            if (!gravada) throw new Error("Conversa indisponível.");
          },
        });
      } catch {
        resultado = { codigo: "indisponivel", fontes: [] };
      }
      if (resultado.codigo !== "gravado")
        await naConta((contexto) => marcarConversaIndisponivel(contexto, id));
      contar(resultado.fontes.length);
      return {
        situacao:
          resultado.codigo === "sem_fontes" && preparacao.disponiveis.length > 0
            ? "sem_resultado"
            : resultado.codigo,
        id,
        naoConsultadas: preparacao.naoConsultadas,
        permissao: "/ajustes/inteligencia-artificial",
      };
    },
  });
}
