import { identificador } from "@app/base/identificadores";
import { contaComAceite } from "@app/servidor/api";
import { desativadoPelaPessoa, exigirModuloLigado } from "@app/servidor/interruptores";
import {
  type Contexto,
  consultaDeFora,
  type Ler,
  type ModuloNoServidor,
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
  ambiente: AmbienteDaIa | undefined,
  portas?: IntegracaoDePropostas,
  modulos: readonly ModuloNoServidor[] = [],
  desligado?: (modulo: string) => Promise<unknown>,
) {
  const perguntas = registrarPerguntas(modulos);
  const estudosSemAutorizacao = modulos.some(({ id }) => id === "estudos");
  return consultaDeFora({
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.ler",
    entrada: pedidoDaPerguntaLivre,
    async deFora(ler: Ler, pedido, contar) {
      // O registro padrão tem as mesmas portas, sem configurar banco nem fornecedor.
      const configurado = ambiente;
      if (!configurado) return { situacao: "indisponivel" };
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
        agora: configurado.relogio.agora(),
      });
      const naConta = <T>(trabalho: (contexto: Contexto) => Promise<T>) =>
        configurado.banco.comoPessoa(pessoa.titular, async (banco) => {
          await contaComAceite(configurado, banco, pessoa.titular);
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
      const ehHoje =
        pedido.pergunta
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, " ")
          .trim() === "o que falta fazer hoje";
      if (ehHoje) {
        const hoje = await ler((contexto) =>
          perguntarAoRegistro(
            contexto,
            perguntas,
            "hoje",
            async (modulo) =>
              !(await desativadoPelaPessoa(contexto, modulo)) && !(await desligado?.(modulo)),
          ),
        );
        if (hoje.situacao !== "encontrada") {
          await naConta((contexto) => marcarConversaIndisponivel(contexto, id));
          return {
            situacao: "sem_fontes",
            id,
            naoConsultadas: hoje.situacao === "sem_permissao" ? [hoje.fonte] : [],
          };
        }
        const primeira = hoje.registros.find((registro) => !registro.atrasada && registro.hora);
        const hora = primeira?.hora ? ` A primeira às ${primeira.hora.slice(0, 5)}.` : "";
        const texto =
          hoje.total === 0
            ? "Você não tem tarefas em aberto hoje."
            : `Você tem ${hoje.total} ${hoje.total === 1 ? "tarefa em aberto" : "tarefas em aberto"}.${hora}`;
        const gravada = await naConta((contexto) =>
          concluirConversa(contexto, id, {
            texto,
            contagem: hoje.total,
            referencias: hoje.registros
              .slice(0, 100)
              .map(({ id: registro }) => ({ fonte: "pronta:hoje", id: registro })),
          }),
        );
        return { situacao: gravada ? "gravado" : "descartado", id, naoConsultadas: [] };
      }
      const preparacao = await ler(async (contexto) => {
        const fontes = await fontesDisponiveis(configurado, contexto);
        const permissoes = await permissoesDaIa(contexto);
        const disponiveis = [];
        const naoConsultadas: string[] = estudosSemAutorizacao
          ? ["Estudos: ainda não pode ser lido pela IA"]
          : [];
        for (const fonte of fontes) {
          if ("modulo" in fonte.fonte && fonte.fonte.modulo === "arquivos" && !fonte.procurar)
            continue;
          const permissao = permissoes.find((item) => corresponde(item, fonte));
          if (
            !fonte.modulo ||
            !fonte.acesso ||
            !fonte.procurar ||
            contexto.alcanca?.(fonte.acesso) !== true ||
            (await desativadoPelaPessoa(contexto, fonte.modulo)) ||
            (await desligado?.(fonte.modulo)) ||
            !fonteEstaAutorizada(permissao, fonte, configurado.configuracao?.politica)
          ) {
            naoConsultadas.push(fonte.titulo);
          } else disponiveis.push({ fonte: fonte.fonte, registros: [] });
        }
        return { disponiveis, naoConsultadas, consultadasEmParte: [] as string[] };
      });
      let semResultado = false;
      const transcricoes = new Set<ReturnType<typeof identificador>>();
      const consultados = new Set<ReturnType<typeof identificador>>();
      const acoes = portas ? await ler((contexto) => portas.acoesDisponiveis(contexto)) : [];
      let resultado: Awaited<ReturnType<typeof executarIa>>;
      try {
        resultado = await executarIa(configurado, {
          titular: pessoa.titular,
          fuso: pessoa.fuso,
          acesso: pessoa,
          idDoEnvio: id,
          operacao: "pergunta_livre",
          pergunta: pedido.pergunta,
          fonteLiberada: async (modulo) => !(await desligado?.(modulo)),
          fontes: preparacao.disponiveis,
          relatarFonte(titulo, motivo) {
            const lista =
              motivo === "parcial" ? preparacao.consultadasEmParte : preparacao.naoConsultadas;
            const aviso = motivo === "parcial" ? titulo : `${titulo}: não coube na consulta`;
            if (!lista.includes(aviso)) lista.push(aviso);
          },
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
            const resposta = validarRespostaDaPergunta(texto, referencias, null);
            if (!resposta || (!portas && resposta.propostas?.length)) return null;
            for (const { fonte, registro } of lidos) {
              consultados.add(registro);
              if ("modulo" in fonte && (fonte.modulo === "reunioes" || fonte.modulo === "arquivos"))
                transcricoes.add(registro);
            }
            if (!resposta.referencias.length && !resposta.propostas?.length) {
              semResultado = true;
              return {
                texto: preparacao.consultadasEmParte.length
                  ? "Não encontrei resultados nas fontes consultadas em parte."
                  : "Não encontrei resultados nas fontes consultadas.",
                referencias: [],
                contagem: null,
              };
            }
            const prefixo = lidos.length ? "" : "Não encontrei registros nas fontes consultadas. ";
            const aviso = preparacao.consultadasEmParte.length ? " A consulta foi parcial." : "";
            if (prefixo || aviso)
              return {
                ...resposta,
                texto: `${prefixo}${resposta.texto.slice(0, 8000 - prefixo.length - aviso.length)}${aviso}`,
              };
            return resposta;
          },
          async gravar(contexto, resposta) {
            const gravada = await concluirConversa(
              contexto,
              id,
              resposta,
              portas ? { portas, consultados: [...consultados] } : undefined,
              [...transcricoes],
            );
            if (!gravada) throw new Error("Conversa indisponível.");
          },
        });
      } catch {
        resultado = { codigo: "indisponivel", fontes: [] };
      }
      if (
        resultado.codigo === "sem_fontes" &&
        (preparacao.disponiveis.length > 0 || preparacao.consultadasEmParte.length > 0)
      ) {
        const gravada = await naConta((contexto) =>
          concluirConversa(contexto, id, {
            texto: preparacao.consultadasEmParte.length
              ? "Não encontrei resultados nas fontes consultadas em parte."
              : "Não encontrei resultados nas fontes consultadas.",
            referencias: [],
            contagem: null,
          }),
        );
        if (gravada) {
          semResultado = true;
          resultado = { codigo: "gravado", fontes: [] };
        } else resultado = { codigo: "descartado", fontes: [] };
      }
      if (resultado.codigo !== "gravado")
        await naConta((contexto) => marcarConversaIndisponivel(contexto, id));
      contar(resultado.fontes.length);
      return {
        situacao:
          semResultado && resultado.codigo === "gravado"
            ? "sem_resultado"
            : resultado.codigo === "sem_fontes" && preparacao.disponiveis.length > 0
              ? "sem_resultado"
              : resultado.codigo,
        id,
        naoConsultadas: preparacao.naoConsultadas,
        consultadasEmParte: preparacao.consultadasEmParte,
        permissao: "/ajustes/inteligencia-artificial",
      };
    },
  });
}
