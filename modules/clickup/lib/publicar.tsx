"use client";

import { fuso, instanteDaParede } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao, type Recibo } from "@app/cliente/dados";
import {
  useCliente,
  useJanelaAberta,
  useJanelaComRascunho,
  useMemoriaDaConta,
} from "@app/cliente/interface";
import {
  AreaDeTexto,
  avisoSemConcluir,
  avisoSemServico,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  PerguntaDeDescarte,
  Selecao,
} from "@app/ui";
import { ConfirmacaoDeOperacao } from "@app/ui/confirmacao";
import {
  type FormEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { respostaDaOperacao } from "../contrato.ts";
import {
  type CampoEnviado,
  comPessoasMudadas,
  formatada,
  mudancasDe,
  type Operacional,
  pessoasNovas,
  resumoDosAvisados,
  resumoDosCampos,
  situacaoDe,
} from "./apresentacao.ts";
import "@app/ui/confirmacao.css";
import "./alterar.css";

const destinos = z.object({
  fuso: z.string(),
  listas: z.array(z.object({ id: z.uuid(), conta: z.string(), destino: z.string() })),
});
const configuracao = z
  .object({
    conta: z.string(),
    destino: z.string(),
    campos: z.array(
      z.object({
        id: z.string(),
        nome: z.string(),
        tipo: z.string(),
        obrigatorio: z.boolean(),
        opcoes: z.array(
          z.object({
            id: z.string(),
            nome: z.string(),
            ordem: z.number().int().nonnegative().nullable(),
          }),
        ),
      }),
    ),
    membros: z.array(z.object({ id: z.string(), nome: z.string() })),
    acompanhantes: z.array(z.string()).nullable(),
    responsaveisDaLista: z.array(z.string()).nullable(),
  })
  .nullable();
const anotacao = z
  .object({
    id: z.uuid(),
    version: z.number().int().positive(),
    text: z.string(),
    fuso: z.string(),
  })
  .nullable();
type Configuracao = NonNullable<z.infer<typeof configuracao>>;
export function CriarNoClickUp() {
  const janela = useJanelaAberta<true>();
  const botao = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Botao ref={botao} variante="contorno" onClick={() => janela.abrir(true)}>
        Criar no ClickUp
      </Botao>
      {janela.montar((_, fechar) => (
        <Janela botao={botao} aoFechar={fechar} />
      ))}
    </>
  );
}

export function ComentarNoClickUp({
  tarefa,
}: {
  tarefa: { id: string; source?: { id: string; url?: string | null | undefined } | undefined };
}) {
  const janela = useJanelaAberta<{ id: string; url: string | null | undefined }>();
  const botao = useRef<HTMLButtonElement>(null);
  if (tarefa.source?.id !== "clickup" && !janela.aberta) return null;
  const url = tarefa.source?.url;
  return (
    <>
      <Botao ref={botao} variante="contorno" onClick={() => janela.abrir({ id: tarefa.id, url })}>
        Comentário e anotação
      </Botao>
      {janela.montar((aberto, fechar) => (
        <Janela tarefa={aberto.id} url={aberto.url} botao={botao} aoFechar={fechar} />
      ))}
    </>
  );
}

/** Envio que não foi aceito, com o que o serviço disse dele. */
class NaoAplicado extends Error {
  readonly recibo: Recibo;
  constructor(recibo: Recibo) {
    super("Não aplicado");
    this.recibo = recibo;
  }
}

function Janela({
  tarefa,
  url,
  botao,
  aoFechar,
}: {
  tarefa?: string;
  url?: string | null | undefined;
  botao: RefObject<HTMLButtonElement | null>;
  aoFechar(): void;
}) {
  const endereco = url && URL.canParse(url) ? new URL(url) : null;
  const origem =
    endereco?.protocol === "https:" &&
    endereco.hostname === "app.clickup.com" &&
    !endereco.username &&
    !endereco.password
      ? endereco.href
      : "https://app.clickup.com/";
  const cliente = useCliente();
  const contaInicial = useRef(cliente.dados.conta);
  const dialogo = useRef<HTMLDialogElement>(null);
  const confirmacao = useRef<HTMLDialogElement>(null);
  const emCurso = useRef(false);
  const pendentes = useRef(new Map<string, Operacao>());
  const id = useId();
  const [fusoDaConta, definirFuso] = useState("UTC");
  const [erro, definirErro] = useState<string | null>(null);
  const [ocupado, definirOcupado] = useState(false);
  const [listas, definirListas] = useState<z.infer<typeof destinos>["listas"] | null>(null);
  const [rascunho, avisarMemoria] = useMemoriaDaConta(
    `clickup-publicar:${tarefa ?? "criar"}`,
    () => ({
      texto: "",
      titulo: "",
      prazo: "",
      lista: "",
      avisar: false,
      selecionados: [] as string[],
      valores: {} as Record<string, string>,
      nota: "",
      notaOriginal: "",
    }),
    () => false,
  );
  const [lista, definirLista] = useState(rascunho.lista);
  const [config, definirConfig] = useState<Configuracao | null>(null);
  const [texto, definirTexto] = useState(rascunho.texto);
  const [titulo, definirTitulo] = useState(rascunho.titulo);
  const [prazo, definirPrazo] = useState(rascunho.prazo);
  const [avisar, definirAvisar] = useState(rascunho.avisar);
  const [pessoas, definirPessoas] = useState<{
    responsaveis: string[] | null;
    acompanhantes: string[] | null;
    conta?: string | undefined;
  } | null>(null);
  const [selecionados, definirSelecionados] = useState<string[]>(() => rascunho.selecionados);
  const [valores, definirValores] = useState<Record<string, string>>(() => rascunho.valores);
  const [nota, definirNota] = useState<z.infer<typeof anotacao>>(null);
  const [notaTexto, definirNotaTexto] = useState(rascunho.nota);
  /** O texto que o serviço confirmou ter guardado nesta janela. */
  const [guardado, definirGuardado] = useState<string | null>(null);
  /** A anotação que está no serviço quando ela mudou em outro lugar. */
  const [outra, definirOutra] = useState<z.infer<typeof anotacao>>(null);
  const [pendenciaPronta, definirPendenciaPronta] = useState(false);
  const [operacaoId, definirOperacaoId] = useState<string | null>(null);
  const [operacao, definirOperacao] = useState<Operacional | null>(null);
  /** O serviço apaga o conteúdo quando a ação termina: o desfecho mostra o último lido. */
  const [conteudoLido, definirConteudoLido] = useState<Operacional["content"]>(null);
  /** Uma ação anterior ainda em aberto. A janela avisa e a pessoa decide se quer vê-la. */
  const [pendente, definirPendente] = useState<string | null>(null);
  const veioDoPendente = useRef(false);
  /** Os nomes novos que a pessoa já olhou. */
  const [olhadas, definirOlhadas] = useState<string | null>(null);
  const [aviso, definirAviso] = useState<string | null>(null);
  const [falhaDeLeitura, definirFalhaDeLeitura] = useState(false);
  const [tentativa, definirTentativa] = useState(0);
  const notaLida = useRef(false);
  const confirmando = useRef(false);
  /** A confirmação fechou a janela toda: nada mais a segura. */
  const encerrada = useRef(false);
  const dadosAtuais = useRef(rascunho);
  const limparRascunho = () => {
    Object.assign(rascunho, {
      texto: "",
      titulo: "",
      prazo: "",
      lista: "",
      avisar: false,
      selecionados: [],
      valores: {},
      nota: "",
      notaOriginal: "",
    });
    avisarMemoria();
  };
  const listaAnterior = useRef(rascunho.lista);
  const protecao = useJanelaComRascunho({
    dialogoRef: dialogo,
    mudou: () => {
      const atual = dadosAtuais.current;
      return (
        !confirmando.current &&
        (atual.texto !== "" ||
          atual.titulo !== "" ||
          atual.prazo !== "" ||
          atual.lista !== "" ||
          atual.avisar ||
          atual.selecionados.length > 0 ||
          Object.values(atual.valores).some((v) => v !== "") ||
          atual.nota !== atual.notaOriginal)
      );
    },
    ocupado: () => !encerrada.current && (emCurso.current || confirmando.current),
    aoFechar,
  });
  const consultar = useCallback(
    (nome: string, parametros?: Record<string, string>) =>
      cliente.dados.consultar(nome, parametros, { somenteServico: true }),
    [cliente.dados],
  );
  const falha = useCallback(
    (erro?: unknown) =>
      definirErro(
        erro instanceof FalhaDeDados && erro.codigo === "sem_internet"
          ? avisoSemServico(
              "Sem internet. Conecte-se para continuar; seu texto continua aqui.",
              undefined,
              "Seu texto continua aqui.",
            )
          : // A recusa do serviço diz o motivo, e não é falta de conexão.
            erro instanceof NaoAplicado && erro.recibo.message
            ? erro.recibo.message
            : avisoSemConcluir(
                "Não foi possível falar com o serviço. Confira a conexão e tente de novo; seu texto continua aqui.",
                erro,
                "Seu texto continua aqui.",
              ),
      ),
    [],
  );

  useEffect(() => {
    if (!operacao && dialogo.current && !dialogo.current.open) dialogo.current.showModal();
  }, [operacao]);
  const falhaAoLer = useCallback(
    (erro?: unknown) => {
      definirFalhaDeLeitura(true);
      falha(erro);
    },
    [falha],
  );
  function tentarDeNovo() {
    definirFalhaDeLeitura(false);
    definirErro(null);
    definirTentativa((vez) => vez + 1);
  }
  useEffect(() => {
    void tentativa;
    if (tarefa) {
      if (notaLida.current) return;
      void consultar("anotacaoClickUp", { tarefa })
        .then((dados) => {
          if (notaLida.current) return;
          const lida = anotacao.parse(dados);
          notaLida.current = lida !== null;
          definirNota(lida);
          if (lida) definirFuso(lida.fuso);
          const editada = dadosAtuais.current.nota !== dadosAtuais.current.notaOriginal;
          dadosAtuais.current.notaOriginal = lida?.text ?? "";
          if (!editada) {
            dadosAtuais.current.nota = lida?.text ?? "";
            definirNotaTexto(dadosAtuais.current.nota);
          }
        })
        .catch(falhaAoLer);
    } else
      void consultar("destinosCriacaoClickUp")
        .then((dados) => {
          const lido = destinos.parse(dados);
          definirListas(lido.listas);
          definirFuso(lido.fuso);
        })
        .catch(falhaAoLer);
  }, [consultar, tarefa, falhaAoLer, tentativa]);
  useEffect(() => {
    void tentativa;
    if (!tarefa) return;
    let ativa = true;
    void consultar("pessoasComentarioClickUp", { tarefa })
      .then((dados) => {
        const lida = z
          .object({
            conta: z.string().optional(),
            responsaveis: z.array(z.string()).nullable(),
            acompanhantes: z.array(z.string()).nullable(),
          })
          .parse(dados);
        if (ativa) definirPessoas(lida);
      })
      .catch((erro) => {
        if (ativa) falhaAoLer(erro);
      });
    return () => {
      ativa = false;
    };
  }, [consultar, tarefa, falhaAoLer, tentativa]);
  useEffect(() => {
    void tentativa;
    const alvo = tarefa ?? lista;
    definirPendenciaPronta(false);
    definirPendente(null);
    if (!alvo) return;
    let ativa = true;
    void consultar("pendentePublicacaoClickUp", { tipo: tarefa ? "comentario" : "criacao", alvo })
      .then((dados) => {
        const lido = z.object({ operacao: z.uuid().nullable() }).parse(dados);
        if (ativa && lido.operacao) definirPendente(lido.operacao);
        if (ativa && !lido.operacao) definirPendenciaPronta(true);
      })
      .catch((erro) => {
        if (ativa) falhaAoLer(erro);
      });
    return () => {
      ativa = false;
    };
  }, [consultar, tarefa, lista, falhaAoLer, tentativa]);
  useEffect(() => {
    void lista;
    definirConfig(null);
    if (listaAnterior.current === lista) return;
    listaAnterior.current = lista;
    dadosAtuais.current.selecionados = [];
    dadosAtuais.current.valores = {};
    definirSelecionados([]);
    definirValores({});
  }, [lista]);
  useEffect(() => {
    void tentativa;
    if (!lista) return;
    let ativa = true;
    void consultar("configuracaoCriacaoClickUp", { lista })
      .then((dados) => {
        if (ativa) definirConfig(configuracao.parse(dados));
      })
      .catch((erro) => {
        if (ativa) falhaAoLer(erro);
      });
    return () => {
      ativa = false;
    };
  }, [consultar, lista, falhaAoLer, tentativa]);
  const lerOperacao = useCallback(
    async (chave: string) => {
      const atual = respostaDaOperacao.parse(await consultar("detalheDaOperacao", { id: chave }));
      definirOperacao(atual);
      if (atual.content) definirConteudoLido(atual.content);
      return atual;
    },
    [consultar],
  );
  useEffect(() => {
    if (operacaoId) void lerOperacao(operacaoId).catch(falha);
  }, [operacaoId, lerOperacao, falha]);
  useEffect(() => {
    if (
      !operacaoId ||
      !operacao ||
      !(operacao.checking || ["confirmed", "executing", "uncertain"].includes(operacao.status))
    )
      return;
    const temporizador = setInterval(() => void lerOperacao(operacaoId).catch(() => {}), 2000);
    return () => clearInterval(temporizador);
  }, [operacaoId, operacao, lerOperacao]);
  useEffect(() => {
    if (operacao && operacao.status !== "canceled" && !confirmacao.current?.open)
      confirmacao.current?.showModal();
  }, [operacao]);
  const voltarAoFormulario = useCallback(
    (recado: string | null, repor: boolean) => {
      const valorDe = (campo: string) =>
        conteudoLido?.changes.find((mudanca) => mudanca.field === campo)?.after ?? "";
      // Nada saiu: o texto volta, sem passar por cima do que já está escrito.
      if (repor) {
        definirTexto((atual) => {
          const proximo = atual || valorDe(tarefa ? "comentario" : "descricao");
          dadosAtuais.current.texto = proximo;
          return proximo;
        });
        definirTitulo((atual) => {
          const proximo = atual || valorDe("titulo");
          dadosAtuais.current.titulo = proximo;
          return proximo;
        });
      }
      veioDoPendente.current = false;
      definirOperacaoId(null);
      definirOperacao(null);
      definirConteudoLido(null);
      definirAviso(recado);
      definirTentativa((vez) => vez + 1);
    },
    [conteudoLido, tarefa],
  );
  useEffect(() => {
    if (operacao?.status === "canceled")
      voltarAoFormulario("Cancelado. Nada foi enviado ao ClickUp.", true);
  }, [operacao, voltarAoFormulario]);

  async function executar(comando: Parameters<typeof criarOperacao>[0], preservar = false) {
    if (cliente.dados.conta !== contaInicial.current) throw new Error("A conta mudou.");
    const anterior = preservar ? pendentes.current.get(comando.command) : undefined;
    const repetido =
      anterior && JSON.stringify(anterior.changes) === JSON.stringify(comando.changes)
        ? anterior
        : undefined;
    const pedido = repetido ?? criarOperacao(comando, cliente);
    if (preservar) pendentes.current.set(comando.command, pedido);
    const recibo = await cliente.dados.enviar(pedido);
    if (preservar) pendentes.current.delete(comando.command);
    if (recibo.result !== "applied") throw new NaoAplicado(recibo);
    return pedido;
  }
  async function salvarNota(base = nota) {
    if (!tarefa || !base || emCurso.current) return;
    emCurso.current = true;
    definirOcupado(true);
    definirErro(null);
    const enviado = notaTexto;
    try {
      await executar(
        {
          command: "salvarAnotacaoClickUp",
          entity_id: tarefa,
          observed_version: base.version,
          changes: { text: { seen: base.text, next: enviado } },
        },
        true,
      );
      definirNota(anotacao.parse(await consultar("anotacaoClickUp", { tarefa })));
      dadosAtuais.current.notaOriginal = enviado;
      definirGuardado(enviado);
    } catch (erro) {
      if (erro instanceof NaoAplicado && erro.recibo.result === "conflict") {
        try {
          definirOutra(anotacao.parse(await consultar("anotacaoClickUp", { tarefa })));
        } catch (falhou) {
          falha(falhou);
        }
      } else falha(erro);
    } finally {
      emCurso.current = false;
      definirOcupado(false);
    }
  }
  async function revisar(evento: FormEvent) {
    evento.preventDefault();
    if (emCurso.current || !pendenciaPronta) return;
    if (!texto.trim() && tarefa) return definirErro("Escreva o comentário.");
    if (!tarefa && (!config || !titulo.trim()))
      return definirErro("Escolha a lista e escreva o título.");
    const obrigatorios = config?.campos.filter((campo) => campo.obrigatorio) ?? [];
    if (tarefa && !pessoas) return definirErro("Aguarde a leitura de quem pode ser avisado.");
    const tipos = [
      "short_text",
      "text",
      "number",
      "drop_down",
      "labels",
      "date",
      "checkbox",
      "currency",
      "url",
      "email",
      "phone",
    ];
    const naoSuportado = obrigatorios.find(
      (campo) =>
        !tipos.includes(campo.tipo) ||
        (campo.tipo === "drop_down" &&
          (!campo.opcoes.length || campo.opcoes.some((o) => o.ordem === null))) ||
        (campo.tipo === "labels" && !campo.opcoes.length),
    );
    if (naoSuportado)
      return definirErro(
        `O campo obrigatório “${naoSuportado.nome}” precisa ser preenchido no ClickUp. Abra a lista no ClickUp para criar a tarefa.`,
      );
    const convertidos: CampoEnviado[] = [];
    for (const campo of obrigatorios) {
      const valor = valores[campo.id] ?? "";
      if (!valor.trim()) return definirErro(`Preencha o campo obrigatório “${campo.nome}”.`);
      let convertido: string | number | boolean | string[] = valor;
      let rotulo: string | string[] | undefined;
      if (campo.tipo === "number" || campo.tipo === "currency") {
        const decimal = valor.replace(",", ".");
        if (
          !/^-?\d+(?:\.\d+)?$/.test(decimal) ||
          !Number.isFinite(Number(decimal)) ||
          (campo.tipo === "currency" &&
            (!/^-?\d+(?:\.\d{1,2})?$/.test(decimal) ||
              !Number.isSafeInteger(Math.round(Number(decimal) * 100))))
        )
          return definirErro(`Confira o valor de “${campo.nome}”.`);
        convertido =
          campo.tipo === "currency" ? Math.round(Number(decimal) * 100) / 100 : Number(decimal);
      } else if (campo.tipo === "checkbox") {
        if (!["true", "false"].includes(valor))
          return definirErro(`Escolha uma opção em “${campo.nome}”.`);
        convertido = valor === "true";
      } else if (campo.tipo === "date") {
        const momento = instanteDaParede(valor, fuso(fusoDaConta));
        if (!momento) return definirErro(`Confira a data de “${campo.nome}”.`);
        convertido = Date.parse(momento);
      } else if (campo.tipo === "drop_down") {
        const opcao = campo.opcoes.find((o) => o.id === valor);
        if (!opcao || opcao.ordem === null)
          return definirErro(`Escolha uma opção em “${campo.nome}”.`);
        convertido = opcao.id;
        rotulo = opcao.nome;
      } else if (campo.tipo === "labels") {
        const escolhidas = JSON.parse(valor) as string[];
        if (!escolhidas.length || escolhidas.some((v) => !campo.opcoes.some((o) => o.id === v)))
          return definirErro(`Escolha etiquetas em “${campo.nome}”.`);
        convertido = escolhidas;
        // Um nome por identificador, na mesma ordem: nome com vírgula não se confunde.
        rotulo = escolhidas.map((id) => campo.opcoes.find((o) => o.id === id)?.nome ?? id);
      } else if (
        campo.tipo === "url" &&
        (!URL.canParse(valor) || !["https:", "http:"].includes(new URL(valor).protocol))
      )
        return definirErro(`Confira o endereço de “${campo.nome}”.`);
      else if (campo.tipo === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor))
        return definirErro(`Confira o e-mail de “${campo.nome}”.`);
      convertidos.push({
        id: campo.id,
        value: convertido,
        name: campo.nome,
        ...(rotulo !== undefined && { label: rotulo }),
      });
    }
    emCurso.current = true;
    definirOcupado(true);
    definirErro(null);
    try {
      const nomeDoComando = tarefa ? "proporComentarioClickUp" : "proporCriacaoClickUp";
      definirAviso(null);
      const changes: Record<string, { next: unknown }> = tarefa
        ? {
            task_id: { next: tarefa },
            text: { next: texto },
            notify_all: { next: avisar },
            responsaveis_avisados: { next: pessoas?.responsaveis ?? null },
            acompanhantes_avisados: { next: pessoas?.acompanhantes ?? null },
          }
        : {
            list_id: { next: lista },
            title: { next: titulo },
            description: { next: texto },
            assignees: {
              next:
                config?.membros
                  .filter((m) => selecionados.includes(m.id))
                  .map((m) => ({ id: m.id, name: m.nome })) ?? [],
            },
            due_on: { next: prazo || null },
            acompanhantes_avisados: { next: config?.acompanhantes ?? null },
            responsaveis_da_lista: { next: config?.responsaveisDaLista ?? null },
            fields: { next: convertidos },
          };
      const anterior = pendentes.current.get(nomeDoComando);
      const igual =
        anterior && JSON.stringify(anterior.changes) === JSON.stringify(changes)
          ? anterior
          : undefined;
      // A proposta antiga pode ter chegado sem a resposta voltar: sai, e nada dela é enviado.
      if (anterior && !igual)
        await executar({
          command: "cancelarOperacao",
          entity_id: anterior.entity_id,
          observed_version: 1,
          changes: { status: { seen: "proposed", next: "canceled" } },
        }).catch(() => {});
      const entity = igual?.entity_id ?? cliente.ids.novo();
      const proposta = await executar(
        {
          command: nomeDoComando,
          entity_id: entity,
          observed_version: null,
          changes,
        },
        true,
      );
      definirOperacaoId(proposta.entity_id);
    } catch (erro) {
      falha(erro);
    } finally {
      emCurso.current = false;
      definirOcupado(false);
    }
  }
  async function agir(command: string, changes: Record<string, { seen?: unknown; next: unknown }>) {
    if (!operacao || emCurso.current) return;
    emCurso.current = true;
    definirOcupado(true);
    definirErro(null);
    try {
      await executar({
        command,
        entity_id: operacao.id,
        observed_version: operacao.version,
        changes,
      });
    } catch (erro) {
      falha(erro);
    } finally {
      await lerOperacao(operacao.id).catch(() => {});
      emCurso.current = false;
      definirOcupado(false);
    }
  }
  if (cliente.dados.conta !== contaInicial.current)
    return <p role="alert">A conta mudou. Feche esta janela e abra novamente.</p>;
  confirmando.current = Boolean(operacao && operacao.status !== "canceled");
  const telaDeConfirmacao =
    operacao && operacao.status !== "canceled"
      ? (() => {
          const conteudo = operacao.content ?? conteudoLido;
          const situacao = situacaoDe(operacao, {
            ocupado,
            fuso: fuso(fusoDaConta),
            confirmar: () =>
              void agir("confirmarOperacao", {
                status: { seen: "proposed", next: "confirmed" },
                seal: { seen: operacao.seal, next: operacao.seal },
                expired: { seen: false, next: false },
              }),
            cancelar: () =>
              void agir("cancelarOperacao", { status: { seen: "proposed", next: "canceled" } }),
            conferirDeNovo: () => {
              const novas = pessoasNovas(operacao);
              if (novas) definirOlhadas(novas);
              // O serviço relê na origem antes de a confirmação voltar a valer.
              void agir("conferirOperacaoDeNovo", {
                expired: { seen: operacao.expired, next: false },
              });
            },
            encerrar: () =>
              void agir("encerrarOperacao", { status: { seen: "manual_review", next: "done" } }),
            repropor: () =>
              void agir("reproporOperacao", {
                status: { seen: "manual_review", next: "proposed" },
              }),
            corrigir: () => voltarAoFormulario(null, true),
          });
          return (
            <div className="clickup-alterar">
              <ConfirmacaoDeOperacao
                ref={confirmacao}
                focoAlternativoRef={botao}
                titulo={tarefa ? "Comentário no ClickUp" : "Criar tarefa no ClickUp"}
                servico={{
                  nome: "ClickUp",
                  artigo: "o",
                  item: tarefa ? "o comentário" : "a tarefa",
                }}
                origem={conteudo ? { texto: conteudo.destination, tom: "clickup" } : undefined}
                objeto={conteudo?.title}
                conta={conteudo?.account}
                destino={conteudo?.destination}
                erro={erro}
                mudancas={(conteudo ? mudancasDe(conteudo, fuso(fusoDaConta)) : [])
                  .filter((m) => m.campo !== "responsaveis")
                  .map((m) => {
                    const formatar = (formato: (bruto: string) => string) => formatada(m, formato);
                    if (m.campo === "rotulos")
                      return {
                        ...formatar(
                          (bruto) => (JSON.parse(bruto) as string[]).join(", ") || "Nenhum",
                        ),
                        campo: "Responsáveis",
                      };
                    if (m.campo === "notificar")
                      return {
                        ...formatar((bruto) => (bruto === "true" ? "Sim" : "Não")),
                        campo: "Avisar todos os participantes",
                      };
                    if (m.campo === "comentario") return { ...m, campo: "Comentário" };
                    if (m.campo === "titulo") return { ...m, campo: "Título" };
                    if (m.campo === "avisados")
                      return {
                        ...formatar(resumoDosAvisados),
                        campo: "Pessoas que podem ser avisadas",
                      };
                    if (m.campo === "campos")
                      return {
                        ...formatar((bruto) =>
                          resumoDosCampos(bruto, config?.campos ?? [], fusoDaConta),
                        ),
                        campo: "Campos obrigatórios",
                      };
                    return m;
                  })}
                consequencia={conteudo?.consequence}
                irreversivel
                linkConferencia={{ href: origem, texto: "Conferir no ClickUp" }}
                situacao={comPessoasMudadas(situacao, operacao, olhadas)}
                aoFechar={() => {
                  if (veioDoPendente.current) voltarAoFormulario(null, false);
                  else {
                    encerrada.current = true;
                    limparRascunho();
                    // Sai pelo histórico: desmontada sem voltar, a entrada sobra e o próximo
                    // voltar fecha o detalhe da tarefa junto.
                    protecao.salvo();
                  }
                }}
              />
            </div>
          );
        })()
      : null;
  return (
    <>
      <Dialogo
        ref={dialogo}
        className="clickup-janela"
        inert={confirmando.current}
        aria-label={tarefa ? "Comentário e anotação" : "Criar no ClickUp"}
        focoAlternativoRef={botao}
        onCancel={(e) => {
          e.preventDefault();
          protecao.fechar();
        }}
        onClose={() => {
          limparRascunho();
          protecao.finalizar();
        }}
      >
        <DialogoCabecalho>
          <h2>{tarefa ? "Comentário e anotação" : "Criar no ClickUp"}</h2>
        </DialogoCabecalho>
        {protecao.perguntando && (
          <DialogoCorpo>
            <PerguntaDeDescarte
              continuarRef={protecao.continuarRef}
              continuar={protecao.continuar}
              descartar={protecao.descartar}
            />
          </DialogoCorpo>
        )}
        <DialogoCorpo hidden={protecao.perguntando}>
          {erro && <p role="alert">{erro}</p>}
          {falhaDeLeitura && (
            <Botao variante="contorno" onClick={tentarDeNovo}>
              Tentar de novo
            </Botao>
          )}
          {aviso && <p role="status">{aviso}</p>}
          {pendente && (
            <div className="clickup-aviso" role="status">
              <p>
                {tarefa
                  ? "Há um comentário pendente nesta tarefa. Resolva-o antes de publicar outro."
                  : "Há uma criação pendente nesta lista. Resolva-a antes de criar outra tarefa nela."}
              </p>
              <Botao
                variante="contorno"
                onClick={() => {
                  veioDoPendente.current = true;
                  definirAviso(null);
                  definirOperacaoId(pendente);
                }}
              >
                {tarefa ? "Ver o comentário pendente" : "Ver a criação pendente"}
              </Botao>
            </div>
          )}
          {tarefa && (
            <section>
              <h3>Anotação particular</h3>
              <p>Fica somente aqui; não é enviada ao ClickUp.</p>
              {nota ? (
                <>
                  <AreaDeTexto
                    id={`${id}-nota`}
                    rotulo="Sua anotação"
                    maxLength={50_000}
                    value={notaTexto}
                    onChange={(e) => {
                      dadosAtuais.current.nota = e.currentTarget.value;
                      avisarMemoria();
                      definirNotaTexto(e.currentTarget.value);
                    }}
                  />
                  <Botao
                    variante="contorno"
                    disabled={ocupado || outra !== null}
                    onClick={() => void salvarNota()}
                  >
                    Guardar anotação
                  </Botao>
                  {guardado === notaTexto && <p role="status">Anotação guardada.</p>}
                  {outra && (
                    <div className="clickup-aviso">
                      <p role="alert">
                        A anotação mudou em outro lugar. Nada se perde até você escolher.
                      </p>
                      <div className="clickup-lados">
                        <section aria-label="A que está guardada">
                          <h4>A que está guardada</h4>
                          <p>{outra.text || "Vazia"}</p>
                        </section>
                        <section aria-label="A sua">
                          <h4>A sua</h4>
                          <p>{notaTexto || "Vazia"}</p>
                        </section>
                      </div>
                      <div className="clickup-acoes">
                        <Botao
                          variante="contorno"
                          onClick={() => {
                            definirNota(outra);
                            dadosAtuais.current.nota = dadosAtuais.current.notaOriginal =
                              outra.text;
                            definirNotaTexto(outra.text);
                            definirGuardado(null);
                            definirOutra(null);
                          }}
                        >
                          Ficar com a guardada
                        </Botao>
                        <Botao
                          variante="contorno"
                          onClick={() => {
                            definirNota(outra);
                            definirOutra(null);
                            void salvarNota(outra);
                          }}
                        >
                          Guardar a minha
                        </Botao>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <Esqueleto rotulo="Buscando anotação…" />
              )}
            </section>
          )}
          {!tarefa && !listas && <Esqueleto rotulo="Buscando listas…" />}
          {!tarefa && listas?.length === 0 && (
            <p>Nenhuma lista disponível. Confira a conexão no ClickUp.</p>
          )}
          <form id={`${id}-form`} onSubmit={(e) => void revisar(e)}>
            {tarefa ? (
              <>
                <h3>Comentário publicado no ClickUp</h3>
                {pessoas?.conta && <p>Sai pela conta {pessoas.conta}.</p>}
              </>
            ) : (
              <>
                <CampoEscolha
                  id={`${id}-lista`}
                  rotulo="Conta, espaço e lista"
                  value={lista}
                  onChange={(e) => {
                    dadosAtuais.current.lista = e.currentTarget.value;
                    avisarMemoria();
                    definirLista(e.currentTarget.value);
                  }}
                >
                  <option value="">Escolha a lista</option>
                  {listas?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.conta} · {item.destino}
                    </option>
                  ))}
                </CampoEscolha>
                <Campo
                  id={`${id}-titulo`}
                  rotulo="Título"
                  maxLength={200}
                  value={titulo}
                  onChange={(e) => {
                    dadosAtuais.current.titulo = e.currentTarget.value;
                    avisarMemoria();
                    definirTitulo(e.currentTarget.value);
                  }}
                />
                <Campo
                  id={`${id}-prazo`}
                  rotulo="Prazo"
                  type="date"
                  value={prazo}
                  onChange={(e) => {
                    dadosAtuais.current.prazo = e.currentTarget.value;
                    avisarMemoria();
                    definirPrazo(e.currentTarget.value);
                  }}
                />
                {config && (
                  <>
                    <fieldset className="clickup-grupo">
                      <legend>Responsáveis</legend>
                      {config.membros.map((m) => (
                        <Selecao
                          key={m.id}
                          rotulo={m.nome}
                          superficie="janela"
                          checked={selecionados.includes(m.id)}
                          onChange={(e) =>
                            (() => {
                              const proximo = e.currentTarget.checked
                                ? [...dadosAtuais.current.selecionados, m.id]
                                : dadosAtuais.current.selecionados.filter((v) => v !== m.id);
                              dadosAtuais.current.selecionados = proximo;
                              avisarMemoria();
                              definirSelecionados(proximo);
                            })()
                          }
                        />
                      ))}
                    </fieldset>
                    {config.campos
                      .filter((c) => c.obrigatorio)
                      .map((c) => {
                        const atual = valores[c.id] ?? "";
                        const alterar = (valor: string) => {
                          const proximo = { ...dadosAtuais.current.valores, [c.id]: valor };
                          dadosAtuais.current.valores = proximo;
                          avisarMemoria();
                          definirValores(proximo);
                        };
                        if (
                          (c.tipo === "drop_down" &&
                            (!c.opcoes.length || c.opcoes.some((o) => o.ordem === null))) ||
                          (c.tipo === "labels" && !c.opcoes.length)
                        )
                          return (
                            <p key={c.id}>
                              A origem não informou as opções do campo obrigatório “{c.nome}”.{" "}
                              <a href="https://app.clickup.com/" target="_blank" rel="noreferrer">
                                Abrir no ClickUp
                              </a>
                            </p>
                          );
                        if (c.tipo === "drop_down" || c.tipo === "checkbox")
                          return (
                            <CampoEscolha
                              key={c.id}
                              id={`${id}-${c.id}`}
                              rotulo={`${c.nome} (obrigatório)`}
                              value={atual}
                              onChange={(e) => alterar(e.currentTarget.value)}
                            >
                              <option value="">Escolha</option>
                              {c.tipo === "checkbox" ? (
                                <>
                                  <option value="true">Sim</option>
                                  <option value="false">Não</option>
                                </>
                              ) : (
                                c.opcoes.map((o) => (
                                  <option key={o.id} value={o.id}>
                                    {o.nome}
                                  </option>
                                ))
                              )}
                            </CampoEscolha>
                          );
                        if (c.tipo === "labels") {
                          const escolhidas = atual ? (JSON.parse(atual) as string[]) : [];
                          return (
                            <fieldset className="clickup-grupo" key={c.id}>
                              <legend>{c.nome} (obrigatório)</legend>
                              {c.opcoes.map((o) => (
                                <Selecao
                                  key={o.id}
                                  rotulo={o.nome}
                                  superficie="janela"
                                  checked={escolhidas.includes(o.id)}
                                  onChange={(e) =>
                                    alterar(
                                      JSON.stringify(
                                        e.currentTarget.checked
                                          ? [...escolhidas, o.id]
                                          : escolhidas.filter((v) => v !== o.id),
                                      ),
                                    )
                                  }
                                />
                              ))}
                            </fieldset>
                          );
                        }
                        if (
                          ![
                            "short_text",
                            "text",
                            "number",
                            "date",
                            "currency",
                            "url",
                            "email",
                            "phone",
                          ].includes(c.tipo)
                        )
                          return (
                            <p key={c.id}>
                              O campo obrigatório “{c.nome}” precisa ser preenchido no ClickUp.{" "}
                              <a href="https://app.clickup.com/" target="_blank" rel="noreferrer">
                                Abrir no ClickUp
                              </a>
                            </p>
                          );
                        return (
                          <Campo
                            key={c.id}
                            id={`${id}-${c.id}`}
                            rotulo={`${c.nome} (obrigatório)`}
                            type={
                              c.tipo === "date"
                                ? "date"
                                : c.tipo === "url"
                                  ? "url"
                                  : c.tipo === "email"
                                    ? "email"
                                    : c.tipo === "phone"
                                      ? "tel"
                                      : "text"
                            }
                            value={atual}
                            onChange={(e) => alterar(e.currentTarget.value)}
                          />
                        );
                      })}
                  </>
                )}
              </>
            )}
            <AreaDeTexto
              id={`${id}-texto`}
              rotulo={tarefa ? "Comentário" : "Descrição"}
              maxLength={50_000}
              rows={6}
              value={texto}
              onChange={(e) => {
                dadosAtuais.current.texto = e.currentTarget.value;
                avisarMemoria();
                definirTexto(e.currentTarget.value);
              }}
            />
            {tarefa && (
              <Selecao
                rotulo="Avisar todos os participantes no ClickUp"
                superficie="janela"
                checked={avisar}
                onChange={(e) => {
                  dadosAtuais.current.avisar = e.currentTarget.checked;
                  avisarMemoria();
                  definirAvisar(e.currentTarget.checked);
                }}
              />
            )}
          </form>
        </DialogoCorpo>
        <DialogoRodape hidden={protecao.perguntando}>
          <Botao variante="texto" onClick={protecao.fechar}>
            Voltar
          </Botao>
          <Botao type="submit" form={`${id}-form`} carregando={ocupado} disabled={!pendenciaPronta}>
            Revisar
          </Botao>
        </DialogoRodape>
      </Dialogo>
      {telaDeConfirmacao}
    </>
  );
}
