"use client";

import { criarOperacao, FalhaDeDados, type Operacao, type Recibo } from "@app/cliente/dados";
import {
  substituirEndereco,
  useCliente,
  useConsulta,
  useHistoricoDoDialogo,
  useProtegerRascunho,
} from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  BarraDeProgresso,
  Bloco,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  Lista,
  Radio,
  TelaEstado,
} from "@app/ui";
import {
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { type ConsultaDoDrive, type ItemDoDrive, idDoDrive, nomeDoDrive } from "./contrato.ts";
import { type EntradaDaArvore, verificarDestino } from "./dominio.ts";
import { type PortaDeArquivos, useEnvios } from "./lib/envios.ts";
import {
  ContextoDeEnviosNoMac,
  type PortaNativaDeArquivos,
  useEnviosNativosCompartilhados,
  useEnviosNoMac,
} from "./lib/envios-no-mac.ts";
import { PesquisaGmail } from "./lib/pesquisa-gmail.tsx";
import "./lib/drive.css";

export type { PortaDeArquivos } from "./lib/envios.ts";
export type { PortaNativaDeArquivos } from "./lib/envios-no-mac.ts";

export function ProvedorDeEnviosNoMac({
  arquivos,
  children,
}: {
  arquivos: PortaNativaDeArquivos;
  children: ReactNode;
}) {
  const consulta = useConsulta<ConsultaDoDrive>("drive", { mudaComDia: false });
  const envios = useEnviosNoMac(arquivos, () => void consulta.revalidar());
  return <ContextoDeEnviosNoMac.Provider value={envios}>{children}</ContextoDeEnviosNoMac.Provider>;
}

export type LugarDoDrive = string | null;
interface NavegacaoDoDrive {
  lugar: LugarDoDrive;
  endereco(lugar: LugarDoDrive): string;
  irPara(lugar: LugarDoDrive): void;
}

type DialogoAtual =
  | { tipo: "nova" }
  | { tipo: "esvaziar" }
  | { tipo: "nomeDoEnvio"; chave: string; nome: string }
  | { tipo: "renomear" | "mover" | "excluir"; item: ItemDoDrive };

type Mudancas = Record<string, { seen?: unknown; next: unknown }>;
const inteiro = new Intl.NumberFormat("pt-BR");
const TIPOS: Readonly<Record<string, string>> = {
  "application/pdf": "PDF",
  "image/jpeg": "Imagem JPEG",
  "image/png": "Imagem PNG",
};

function trilha(itens: ItemDoDrive[], id: string | null) {
  const resultado: ItemDoDrive[] = [];
  const porId = new Map(itens.map((item) => [item.id, item]));
  let proximo = id;
  while (proximo !== null) {
    const item = porId.get(proximo);
    if (!item) break;
    resultado.unshift(item);
    proximo = item.parent_id;
  }
  return resultado;
}

function cor(id: string) {
  return Number.parseInt(id.slice(-2), 16) % 3;
}

function LinkDoDrive({
  navegacao,
  destino,
  children,
  className,
}: {
  navegacao: NavegacaoDoDrive;
  destino: LugarDoDrive;
  children: React.ReactNode;
  className?: string;
}) {
  function abrir(evento: MouseEvent<HTMLAnchorElement>) {
    if (evento.button !== 0 || evento.metaKey || evento.ctrlKey || evento.altKey || evento.shiftKey)
      return;
    evento.preventDefault();
    navegacao.irPara(destino);
  }
  return (
    <a className={className} href={navegacao.endereco(destino)} onClick={abrir}>
      {children}
    </a>
  );
}

/** O que quem monta acrescenta ao menu de um arquivo. */
export interface AcaoNoArquivo {
  rotulo: string;
  abrir(item: ItemDoDrive, acionador: HTMLElement): void;
}

function Acoes({
  item,
  abrir,
  selecionar,
  extra,
}: {
  item: ItemDoDrive;
  abrir(): void;
  selecionar(acao: "mover" | "renomear" | "excluir", acionador: HTMLElement): void;
  extra?: AcaoNoArquivo | undefined;
}) {
  const detalhes = useRef<HTMLDetailsElement>(null);
  function escolher(acao: () => void) {
    if (detalhes.current) detalhes.current.open = false;
    detalhes.current?.querySelector("summary")?.focus();
    acao();
  }
  function abrirAcao(acao: "mover" | "renomear" | "excluir") {
    const resumo = detalhes.current?.querySelector("summary");
    if (resumo) escolher(() => selecionar(acao, resumo));
  }
  return (
    <details
      className="drive-acoes"
      ref={detalhes}
      onKeyDown={(evento) => {
        if (evento.key === "Escape") escolher(() => {});
      }}
    >
      <summary aria-label={`Ações de ${item.name}`}>
        <Icone nome="acoes" tamanho={16} />
      </summary>
      <div className="drive-acoes-opcoes">
        {item.origin !== "timbro" && (
          <Botao variante="texto" onClick={() => escolher(abrir)}>
            Abrir
          </Botao>
        )}
        {extra && item.kind === "file" && (
          <Botao
            variante="texto"
            onClick={() => {
              const resumo = detalhes.current?.querySelector("summary");
              if (resumo) escolher(() => extra.abrir(item, resumo));
            }}
          >
            {extra.rotulo}
          </Botao>
        )}
        <Botao variante="texto" onClick={() => abrirAcao("mover")}>
          Mover
        </Botao>
        <Botao variante="texto" onClick={() => abrirAcao("renomear")}>
          Renomear
        </Botao>
        <Botao variante="texto" onClick={() => abrirAcao("excluir")}>
          Excluir
        </Botao>
      </div>
    </details>
  );
}

function FormularioDoDrive({
  atual,
  acionador,
  aoFechar,
  salvar,
  itens,
  focoAlternativo,
}: {
  atual: DialogoAtual;
  acionador: HTMLElement;
  aoFechar(): void;
  salvar(atual: DialogoAtual, valor: string): Promise<ItemDoDrive | undefined>;
  itens: ItemDoDrive[];
  focoAlternativo: RefObject<HTMLHeadingElement | null>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const enviando = useRef(false);
  const original = useRef(atual.tipo === "renomear" ? atual.item : null);
  const nomeInicial = original.current?.name ?? (atual.tipo === "nomeDoEnvio" ? atual.nome : "");
  const nomeEmEdicao = useRef(nomeInicial);
  const [nome, definirNome] = useState(nomeInicial);
  const campoNome = useRef<HTMLInputElement>(null);
  const continuar = useRef<HTMLButtonElement>(null);
  const [confirmarDescarte, definirConfirmarDescarte] = useState(false);
  const [ocupado, definirOcupado] = useState(false);
  const [erro, definirErro] = useState<string | null>(null);
  const temNomeAlterado = () =>
    original.current !== null && original.current.name !== nomeEmEdicao.current;
  useProtegerRascunho(
    original.current !== null
      ? original.current.name !== nome
      : atual.tipo === "nova" && nome.length > 0,
  );

  function pedirDescarte() {
    if (!enviando.current && temNomeAlterado()) definirConfirmarDescarte(true);
  }

  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef: ref,
    segurar: () => enviando.current || temNomeAlterado(),
    aoImpedirVolta: pedirDescarte,
    aoFechar,
  });
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  useEffect(() => {
    if (confirmarDescarte) continuar.current?.focus();
  }, [confirmarDescarte]);

  function editarNome(valor: string) {
    nomeEmEdicao.current = valor;
    definirNome(valor);
  }

  function pedirFechamento() {
    if (temNomeAlterado()) pedirDescarte();
    else fechar();
  }

  function descartar() {
    if (original.current) editarNome(original.current.name);
    definirConfirmarDescarte(false);
    fechar();
  }
  const titulos = {
    nova: "Nova pasta",
    renomear: "Renomear",
    mover: "Mover",
    excluir: "Excluir",
    esvaziar: "Esvaziar lixeira",
    nomeDoEnvio: "Escolher outro nome",
  };
  const alvo = "item" in atual ? atual.item : null;
  const titulo = titulos[atual.tipo];
  async function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando.current) return;
    const valor = new FormData(evento.currentTarget).get("valor");
    enviando.current = true;
    definirOcupado(true);
    definirErro(null);
    try {
      const destino = original.current
        ? { tipo: "renomear" as const, item: original.current }
        : atual;
      const salvo = await salvar(destino, typeof valor === "string" ? valor : "");
      if (salvo) {
        original.current = salvo;
        editarNome(salvo.name);
      }
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível concluir a ação.");
      return;
    } finally {
      enviando.current = false;
      definirOcupado(false);
    }
    fechar();
  }
  function opcoesDeDestino(pasta: ItemDoDrive | null) {
    if (!alvo) return null;
    const arvore: EntradaDaArvore[] = itens;
    const id = pasta?.id ?? null;
    const problema = verificarDestino(arvore, { ...alvo, parent_id: id });
    const razoes = {
      ciclo: "dentro do próprio caminho",
      destino_invalido: "pasta indisponível",
      profundidade: "limite de níveis",
      pasta_cheia: "pasta cheia",
      nome_repetido: "nome repetido",
    };
    const filhas = itens.filter(
      (item) => item.kind === "folder" && item.trash_id === null && item.parent_id === id,
    );
    return (
      <li key={id ?? "raiz"}>
        <Radio
          rotulo={`${pasta?.name ?? "Drive"}${problema ? ` — ${razoes[problema]}` : ""}`}
          superficie="janela"
          name="valor"
          value={id ?? ""}
          disabled={problema !== null}
          defaultChecked={id === alvo.parent_id && problema === null}
          required
        />
        {filhas.length > 0 && <ul>{filhas.map(opcoesDeDestino)}</ul>}
      </li>
    );
  }
  return (
    <Dialogo
      ref={ref}
      aria-label={titulo}
      acionador={acionador}
      focoAlternativoRef={focoAlternativo}
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechamento();
      }}
      onClose={finalizar}
    >
      <form onSubmit={confirmar}>
        <DialogoCabecalho>
          <h2>{titulo}</h2>
        </DialogoCabecalho>
        {confirmarDescarte ? (
          <>
            <DialogoCorpo>
              <h3>Descartar alterações?</h3>
            </DialogoCorpo>
            <DialogoRodape>
              <Botao
                ref={continuar}
                variante="contorno"
                onClick={() => {
                  definirConfirmarDescarte(false);
                  requestAnimationFrame(() => campoNome.current?.focus());
                }}
              >
                Continuar editando
              </Botao>
              <Botao onClick={descartar}>Descartar</Botao>
            </DialogoRodape>
          </>
        ) : (
          <>
            <DialogoCorpo>
              {(atual.tipo === "nova" ||
                atual.tipo === "renomear" ||
                atual.tipo === "nomeDoEnvio") && (
                <Campo
                  ref={campoNome}
                  id="drive-nome"
                  rotulo="Nome"
                  name="valor"
                  value={nome}
                  readOnly={ocupado}
                  onChange={(evento) => editarNome(evento.currentTarget.value)}
                  required
                  maxLength={255}
                />
              )}
              {atual.tipo === "mover" && (
                <fieldset className="drive-destino" disabled={ocupado}>
                  <legend>Pasta de destino</legend>
                  <ul>{opcoesDeDestino(null)}</ul>
                </fieldset>
              )}
              {atual.tipo === "excluir" && <p>Enviar “{alvo?.name}” para a lixeira?</p>}
              {atual.tipo === "esvaziar" && (
                <p>Excluir definitivamente todos os itens da lixeira?</p>
              )}
              {erro && <p role="alert">{erro}</p>}
            </DialogoCorpo>
            <DialogoRodape>
              <Botao variante="contorno" disabled={ocupado} onClick={pedirFechamento}>
                Cancelar
              </Botao>
              <Botao type="submit" carregando={ocupado}>
                {atual.tipo === "nova" ? "Criar pasta" : titulo}
              </Botao>
            </DialogoRodape>
          </>
        )}
      </form>
    </Dialogo>
  );
}

export function TelaDoDrive({
  arquivos,
  navegacao,
  fuso,
  offline = false,
  abrirTranscricao,
  acaoNoArquivo,
  googleDrive,
  autorizarEnvioGmail,
}: {
  arquivos: PortaDeArquivos | PortaNativaDeArquivos;
  navegacao: NavegacaoDoDrive;
  fuso: string;
  offline?: boolean;
  abrirTranscricao?: (id: string) => void;
  acaoNoArquivo?: AcaoNoArquivo | undefined;
  googleDrive?: ReactNode;
  autorizarEnvioGmail?: ((conexao: string) => Promise<void>) | undefined;
}) {
  const [compondo, setCompondo] = useState(false);
  if (offline && !compondo)
    return (
      <TelaEstado
        titulo="Drive"
        descricao={avisoSemServico("Conecte-se à internet para acessar o Drive no Mac.")}
        icone="offline"
      />
    );
  return (
    <DriveOnline
      arquivos={arquivos}
      navegacao={navegacao}
      fuso={fuso}
      abrirTranscricao={abrirTranscricao}
      acaoNoArquivo={acaoNoArquivo}
      googleDrive={googleDrive}
      autorizarEnvioGmail={autorizarEnvioGmail}
      compondo={compondo}
      aoCompor={setCompondo}
    />
  );
}

function DriveOnline({
  arquivos,
  navegacao,
  fuso,
  abrirTranscricao,
  acaoNoArquivo,
  googleDrive,
  autorizarEnvioGmail,
  compondo,
  aoCompor,
}: {
  arquivos: PortaDeArquivos | PortaNativaDeArquivos;
  navegacao: NavegacaoDoDrive;
  fuso: string;
  abrirTranscricao?: ((id: string) => void) | undefined;
  acaoNoArquivo?: AcaoNoArquivo | undefined;
  googleDrive?: ReactNode;
  autorizarEnvioGmail?: ((conexao: string) => Promise<void>) | undefined;
  compondo: boolean;
  aoCompor: (aberta: boolean) => void;
}) {
  const cliente = useCliente();
  const navegacaoAtual = useRef(cliente.navegacao);
  navegacaoAtual.current = cliente.navegacao;
  const consulta = useConsulta<ConsultaDoDrive>("drive", { mudaComDia: false });
  const ultimo = useRef<ConsultaDoDrive | undefined>(undefined);
  if (consulta.dados) ultimo.current = consulta.dados;
  const dadosDoDrive = consulta.dados ?? (compondo ? ultimo.current : undefined);
  const [janela, definirJanela] = useState<{
    abertura: number;
    atual: DialogoAtual;
    acionador: HTMLElement;
  } | null>(null);
  const ultimaAbertura = useRef(0);
  const [erro, definirErro] = useState<string | null>(null);
  const [desfazer, definirDesfazer] = useState<ItemDoDrive | null>(null);
  const [arquivoInicial, definirArquivoInicial] = useState<string | null>(null);
  useEffect(() => {
    function lerDestino() {
      const url = new URL(window.location.href);
      const id = idDoDrive.safeParse(url.searchParams.get("arquivo")).data;
      if (!id) return;
      url.searchParams.delete("arquivo");
      substituirEndereco(navegacaoAtual.current, url);
      definirArquivoInicial(id);
    }
    lerDestino();
    window.addEventListener("popstate", lerDestino);
    return () => window.removeEventListener("popstate", lerDestino);
  }, []);
  useEffect(() => {
    if (!arquivoInicial || !dadosDoDrive) return;
    const item = dadosDoDrive.items.find(
      (atual) => atual.id === arquivoInicial && !atual.trash_id && atual.kind === "file",
    );
    definirArquivoInicial(null);
    if (!item) {
      definirErro("Este arquivo não está disponível.");
      return;
    }
    if (item.origin === "timbro" && abrirTranscricao) abrirTranscricao(item.id);
    else void arquivos.abrir(item.id).catch(() => definirErro("Não foi possível abrir o arquivo."));
  }, [arquivoInicial, dadosDoDrive, arquivos, abrirTranscricao]);
  const titulo = useRef<HTMLHeadingElement>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const registrosDeEnvio = useRef(new Map<string, Operacao>());
  const retorno = useRef<HTMLInputElement>(null);
  const retomar = useRef<ItemDoDrive | null>(null);
  const itens = dadosDoDrive?.items ?? [];
  const lixeira = navegacao.lugar === "lixeira";
  const pasta = lixeira ? null : navegacao.lugar;
  const caminho = trilha(itens, pasta);
  const data = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: fuso,
  });

  async function comando(
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Mudancas = {},
  ) {
    const operacao = criarOperacao({ command, entity_id, observed_version, changes }, cliente);
    return enviarComando(operacao);
  }

  async function enviarComando(operacao: Operacao, aoReceber?: (recibo: Recibo) => void) {
    const recibo = await cliente.dados.enviar(operacao);
    aoReceber?.(recibo);
    if (recibo.result === "conflict") {
      await consulta.revalidar();
      throw new FalhaDeDados(
        "conflito_de_recibo",
        "Este item mudou. Confira a lista e tente de novo.",
      );
    }
    if (recibo.result === "rejected" && recibo.code === "nome_repetido")
      throw new FalhaDeDados(
        "nome_repetido",
        recibo.message ?? "Já existe um item com este nome na pasta.",
      );
    if (recibo.result !== "applied")
      throw new FalhaDeDados(
        recibo.code ?? "invalido",
        recibo.message ?? "Não foi possível concluir a ação.",
      );
    await consulta.revalidar();
    return recibo;
  }

  const nativa = "modo" in arquivos ? arquivos : null;
  const enviosWeb = useEnvios(
    "modo" in arquivos ? null : arquivos,
    () => cliente.ids.novo(),
    async (id, name, parent_id) => {
      const operacao =
        registrosDeEnvio.current.get(id) ??
        criarOperacao(
          {
            command: "registrarEnvioDoDrive",
            entity_id: id,
            observed_version: null,
            changes: { name: { next: name }, parent_id: { next: parent_id } },
          },
          cliente,
        );
      registrosDeEnvio.current.set(id, operacao);
      await enviarComando(operacao, () => registrosDeEnvio.current.delete(id));
    },
    async (id) => {
      const registro = consulta.ler()?.items.find((item) => item.id === id);
      await comando("excluirItemDoDrive", id, registro?.version ?? 1);
    },
    () => void consulta.revalidar(),
  );
  const compartilhados = useEnviosNativosCompartilhados();
  const locais = useEnviosNoMac(compartilhados ? null : nativa, () => void consulta.revalidar());
  const enviosMac = compartilhados ?? locais;
  const envios = nativa ? enviosMac : enviosWeb;

  function escolherNoMac(pasta: string | null, item?: string) {
    definirErro(null);
    void enviosMac.escolher(pasta, item).catch((falha) => {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível escolher o arquivo.");
    });
  }

  function modal(atual: DialogoAtual, acionador: HTMLElement) {
    definirJanela({ abertura: ++ultimaAbertura.current, atual, acionador });
  }

  async function salvar(dialogo: DialogoAtual, valor: string) {
    switch (dialogo.tipo) {
      case "nomeDoEnvio": {
        const novo = nomeDoDrive.safeParse(valor);
        if (!novo.success || novo.data === nomeDoDrive.safeParse(dialogo.nome).data)
          throw new Error("Escolha outro nome válido para este arquivo.");
        envios.tentarDeNovo(dialogo.chave, novo.data);
        break;
      }
      case "nova":
        await comando("criarPasta", cliente.ids.novo(), null, {
          name: { next: valor },
          parent_id: { next: pasta },
        });
        break;
      case "esvaziar": {
        const excluido = itens.find((item) => item.trash_id !== null);
        if (excluido) await comando("esvaziarLixeiraDoDrive", excluido.id, excluido.version);
        break;
      }
      case "renomear": {
        const nome = nomeDoDrive.safeParse(valor);
        if (!nome.success) throw new Error("Escolha um nome válido.");
        const recibo = await comando("editarItemDoDrive", dialogo.item.id, dialogo.item.version, {
          name: { seen: dialogo.item.name, next: nome.data },
        });
        return {
          ...dialogo.item,
          name: nome.data,
          version: recibo.version ?? dialogo.item.version + 1,
        };
      }
      case "mover":
        await comando("editarItemDoDrive", dialogo.item.id, dialogo.item.version, {
          parent_id: { seen: dialogo.item.parent_id, next: valor || null },
        });
        break;
      case "excluir":
        await comando("excluirItemDoDrive", dialogo.item.id, dialogo.item.version);
        definirDesfazer({ ...dialogo.item, version: dialogo.item.version + 1 });
        break;
    }
  }

  async function restaurar(item: ItemDoDrive) {
    definirErro(null);
    try {
      await comando("editarItemDoDrive", item.id, item.version, {
        trashed: { seen: true, next: false },
      });
      if (desfazer?.id === item.id) definirDesfazer(null);
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível restaurar o item.");
    }
  }

  async function abrir(item: ItemDoDrive) {
    definirErro(null);
    if (item.kind === "folder") {
      navegacao.irPara(item.id);
      return;
    }
    if (item.origin === "timbro" && abrirTranscricao) {
      abrirTranscricao(item.id);
      return;
    }
    try {
      await arquivos.abrir(item.id);
    } catch (falha) {
      definirErro(falha instanceof Error ? falha.message : "Não foi possível abrir o arquivo.");
    }
  }

  if (!dadosDoDrive && consulta.erro) {
    const semPermissao =
      consulta.erro instanceof FalhaDeDados &&
      ["sem_permissao", "sem_sessao"].includes(consulta.erro.codigo);
    return (
      <TelaEstado
        titulo="Drive"
        icone={semPermissao ? "permissao" : "erro"}
        descricao={
          semPermissao
            ? "Este acesso não permite consultar o Drive."
            : "Não foi possível carregar o Drive."
        }
      >
        {!semPermissao && <Botao onClick={consulta.tentarDeNovo}>Tentar de novo</Botao>}
      </TelaEstado>
    );
  }
  if (!dadosDoDrive)
    return (
      <div className="drive">
        <header className="drive-cabecalho">
          <div>
            <h1>{lixeira ? "Lixeira" : "Drive"}</h1>
            <p className="drive-reserva-de-uso" aria-hidden="true">
              0 bytes usados, 0 bytes na lixeira · {lixeira ? "Voltar ao Drive" : "Lixeira"}
            </p>
          </div>
          <AcaoDoCabecalho />
          {!lixeira && (
            <div className="drive-botoes">
              <Botao variante="contorno" disabled>
                Nova pasta
              </Botao>
              <Botao disabled>
                <Icone nome="mais" tamanho={16} />
                Adicionar arquivo
              </Botao>
            </div>
          )}
        </header>
        <p role="status">Carregando arquivos…</p>
      </div>
    );

  const aqui = itens.filter((item) => item.parent_id === pasta && item.trash_id === null);
  const pastas = aqui.filter((item) => item.kind === "folder");
  const prontos = aqui.filter((item) => item.kind === "file" && item.status === "ready");
  const visiveis = envios.envios.filter((envio) => envio.pasta === pasta);
  const interrompidos = aqui.filter(
    (item) => item.status === "pending" && !visiveis.some((envio) => envio.item === item.id),
  );
  const excluidos = itens.filter((item) => item.trash_id !== null);
  const envioDisponivel = dadosDoDrive.uploads_available !== false;
  const pastaIndisponivel =
    pasta !== null &&
    !caminho.some((item) => item.id === pasta && item.kind === "folder" && item.trash_id === null);

  return (
    <section className="drive">
      <header className="drive-cabecalho">
        <div>
          <h1 tabIndex={-1} ref={titulo}>
            {lixeira ? "Lixeira" : "Drive"}
          </h1>
          <p>
            {inteiro.format(dadosDoDrive.total_bytes)} bytes usados,{" "}
            {inteiro.format(dadosDoDrive.trash_bytes)} bytes na lixeira
            {" · "}
            <LinkDoDrive navegacao={navegacao} destino={lixeira ? null : "lixeira"}>
              {lixeira ? "Voltar ao Drive" : "Lixeira"}
            </LinkDoDrive>
          </p>
        </div>
        <AcaoDoCabecalho />
        {!lixeira && !pastaIndisponivel && (
          <div className="drive-botoes">
            <Botao
              variante="contorno"
              onClick={(evento) => modal({ tipo: "nova" }, evento.currentTarget)}
            >
              Nova pasta
            </Botao>
            <Botao
              disabled={!envioDisponivel}
              onClick={() => (nativa ? escolherNoMac(pasta) : entrada.current?.click())}
            >
              <Icone nome="mais" tamanho={16} />
              Adicionar arquivo
            </Botao>
            {!nativa && (
              <>
                <input
                  ref={entrada}
                  type="file"
                  hidden
                  multiple
                  aria-label="Adicionar arquivo"
                  onChange={(evento) => {
                    for (const arquivo of evento.currentTarget.files ?? [])
                      enviosWeb.adicionar(arquivo, pasta);
                    evento.currentTarget.value = "";
                  }}
                />
                <input
                  ref={retorno}
                  type="file"
                  hidden
                  aria-label="Selecionar arquivo para tentar de novo"
                  onChange={(evento) => {
                    const arquivo = evento.currentTarget.files?.[0];
                    const item = retomar.current;
                    if (arquivo && item) enviosWeb.adicionar(arquivo, item.parent_id, item.id);
                    evento.currentTarget.value = "";
                  }}
                />
              </>
            )}
          </div>
        )}
      </header>
      {(!lixeira || compondo) && (
        <PesquisaGmail autorizarEnvio={autorizarEnvioGmail} aoCompor={aoCompor} />
      )}
      {consulta.erro && (
        <p role="status">
          Não foi possível atualizar o Drive.{" "}
          <Botao variante="texto" onClick={consulta.tentarDeNovo}>
            Tentar de novo
          </Botao>
        </p>
      )}
      {!lixeira && pasta && !pastaIndisponivel && (
        <nav className="drive-caminho" aria-label="Caminho da pasta">
          <LinkDoDrive navegacao={navegacao} destino={null}>
            Drive
          </LinkDoDrive>
          {caminho.map((item) => (
            <span key={item.id}>
              <Icone nome="avancar" tamanho={16} />
              <LinkDoDrive navegacao={navegacao} destino={item.id}>
                {item.name}
              </LinkDoDrive>
            </span>
          ))}
        </nav>
      )}
      {!lixeira && !envioDisponivel && (
        <p className="drive-recado">Arquivos ainda não estão disponíveis.</p>
      )}
      {erro && (
        <p className="drive-recado" role="alert">
          {erro}
        </p>
      )}
      {desfazer && (
        <div className="drive-recado">
          <span role="status">Item enviado para a lixeira.</span>
          <Botao variante="texto" onClick={() => void restaurar(desfazer)}>
            Desfazer
          </Botao>
        </div>
      )}
      {lixeira ? (
        excluidos.length ? (
          <Bloco
            titulo="Itens excluídos"
            icone="arquivos"
            acao={
              <Botao
                variante="contorno"
                onClick={(evento) => modal({ tipo: "esvaziar" }, evento.currentTarget)}
              >
                Esvaziar lixeira
              </Botao>
            }
          >
            <Lista className="drive-lixeira">
              {excluidos.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{item.name}</strong>
                    {item.expires_at && (
                      <span>Exclusão definitiva em {data.format(new Date(item.expires_at))}</span>
                    )}
                  </div>
                  <Botao
                    variante="contorno"
                    aria-label={`Restaurar ${item.name}`}
                    onClick={() => void restaurar(item)}
                  >
                    Restaurar
                  </Botao>
                </li>
              ))}
            </Lista>
          </Bloco>
        ) : (
          <p>A lixeira está vazia.</p>
        )
      ) : pastaIndisponivel ? (
        <p>
          Esta pasta não está disponível.{" "}
          <LinkDoDrive navegacao={navegacao} destino={null}>
            Voltar ao Drive
          </LinkDoDrive>
        </p>
      ) : (
        <>
          {!aqui.length && !visiveis.length && <p>Esta pasta está vazia.</p>}
          {pastas.length > 0 && (
            <Bloco titulo="Minhas pastas" icone="pastas">
              <Lista className="drive-pastas">
                {pastas.map((item) => (
                  <li key={item.id} data-cor={cor(item.id)}>
                    <LinkDoDrive className="drive-pasta" navegacao={navegacao} destino={item.id}>
                      <span>
                        <Icone nome="pasta" tamanho={20} />
                        <Icone nome="abrir" tamanho={16} />
                      </span>
                      <strong>{item.name}</strong>
                    </LinkDoDrive>
                    <Acoes
                      extra={acaoNoArquivo}
                      item={item}
                      abrir={() => void abrir(item)}
                      selecionar={(tipo, acionador) => modal({ tipo, item }, acionador)}
                    />
                  </li>
                ))}
              </Lista>
            </Bloco>
          )}
          {(prontos.length > 0 || visiveis.length > 0 || interrompidos.length > 0) && (
            <Bloco titulo="Arquivos" icone="arquivos">
              {(visiveis.length > 0 || interrompidos.length > 0) && (
                <Lista className="drive-envios" aria-label="Envios">
                  {visiveis.map((envio) => (
                    <li key={envio.chave}>
                      <strong>{envio.nome}</strong>
                      <span role={envio.falha ? "alert" : undefined}>
                        {envio.falha ?? envio.mensagem ?? `${envio.progresso}%`}
                      </span>
                      {!envio.falha && (
                        <BarraDeProgresso
                          valor={envio.progresso}
                          total={100}
                          aria-label={`Envio de ${envio.nome}`}
                        />
                      )}
                      {envio.nomeRepetido ? (
                        <Botao
                          variante="texto"
                          onClick={(evento) =>
                            modal(
                              { tipo: "nomeDoEnvio", chave: envio.chave, nome: envio.nome },
                              evento.currentTarget,
                            )
                          }
                        >
                          Escolher outro nome
                        </Botao>
                      ) : envio.podeTentarDeNovo ? (
                        <Botao variante="texto" onClick={() => envios.tentarDeNovo(envio.chave)}>
                          Tentar de novo
                        </Botao>
                      ) : null}
                      <Botao variante="texto" onClick={() => envios.cancelar(envio.chave)}>
                        Cancelar
                      </Botao>
                    </li>
                  ))}
                  {interrompidos.map((item) => (
                    <li key={item.id}>
                      <strong>{item.name}</strong>
                      <span>Envio interrompido</span>
                      <Botao
                        variante="texto"
                        disabled={!envioDisponivel}
                        onClick={() => {
                          if (nativa) return escolherNoMac(item.parent_id, item.id);
                          retomar.current = item;
                          retorno.current?.click();
                        }}
                      >
                        Tentar de novo
                      </Botao>
                      <Botao
                        variante="texto"
                        onClick={(evento) => modal({ tipo: "excluir", item }, evento.currentTarget)}
                      >
                        Cancelar
                      </Botao>
                    </li>
                  ))}
                </Lista>
              )}
              {prontos.length > 0 && (
                <table className="drive-arquivos">
                  <thead>
                    <tr>
                      <th scope="col">Arquivo</th>
                      <th scope="col">Tipo</th>
                      <th scope="col">Origem</th>
                      <th scope="col">Modificado</th>
                      <th scope="col">
                        <span className="drive-sr">Ações</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {prontos.map((item) => (
                      <tr key={item.id}>
                        <th scope="row">
                          {item.origin === "timbro" && !abrirTranscricao ? (
                            <span className="drive-nome">
                              <span className="drive-tipo-icone" data-cor={cor(item.id)}>
                                <Icone nome="arquivo" tamanho={19} />
                              </span>
                              <span>
                                {item.name}
                                <span className="drive-leitura-pendente">
                                  Leitura ainda não disponível
                                </span>
                              </span>
                            </span>
                          ) : (
                            <Botao
                              variante="texto"
                              className="drive-nome"
                              onClick={() => void abrir(item)}
                            >
                              <span className="drive-tipo-icone" data-cor={cor(item.id)}>
                                <Icone nome="arquivo" tamanho={19} />
                              </span>
                              {item.name}
                            </Botao>
                          )}
                        </th>
                        <td>
                          {item.origin === "timbro"
                            ? "Transcrição"
                            : (TIPOS[item.media_type ?? ""] ?? "Arquivo")}
                        </td>
                        <td>
                          {item.origin === "timbro"
                            ? "Timbro"
                            : item.origin === "upload"
                              ? "Enviado por você"
                              : item.origin}
                        </td>
                        <td>
                          <time dateTime={new Date(item.modified_at).toISOString()}>
                            {data.format(new Date(item.modified_at))}
                          </time>
                        </td>
                        <td>
                          <Acoes
                            extra={acaoNoArquivo}
                            item={item}
                            abrir={() => void abrir(item)}
                            selecionar={(tipo, acionador) => modal({ tipo, item }, acionador)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Bloco>
          )}
        </>
      )}
      {!lixeira && !pasta && googleDrive}
      {janela && (
        <FormularioDoDrive
          key={janela.abertura}
          atual={janela.atual}
          acionador={janela.acionador}
          aoFechar={() =>
            definirJanela((anterior) => (anterior?.abertura === janela.abertura ? null : anterior))
          }
          salvar={salvar}
          itens={itens}
          focoAlternativo={titulo}
        />
      )}
    </section>
  );
}
