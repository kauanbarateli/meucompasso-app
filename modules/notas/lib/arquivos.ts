/**
 * Cadernos e notas em arquivos `.md` numa pasta. O arquivo é a verdade; a cópia deste Mac guarda
 * um índice, que se refaz a partir da pasta, e o texto que ainda não chegou ao disco. Os nomes
 * das consultas e dos comandos são os que a tela já usa. Não há escolha entre versões: o texto
 * que perderia a vez vira um arquivo "(cópia de conflito)".
 */
import { MENSAGENS_DO_RECIBO as MENSAGENS } from "@app/base/recibo";
import {
  type AcessoDaArea,
  type AreaDeFora,
  type ComandoDeFora,
  type ConsultaDeFora,
  type DecisaoDeFora,
  FalhaDaArea,
  type LeituraDaArea,
  type Momento,
  type PedidoDeFora,
  type Validador,
} from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import { type Campos, impressaoDoComando } from "@app/sync/protocolo";
import {
  CODIGOS,
  exclusaoDeCaderno,
  filtroDeNotas,
  LIMITES,
  type NotasExcluidas,
  notaPedida,
  novaNota,
  novaVersaoDaNota,
  novoCaderno,
  organizacaoDaNota,
  restauracaoDeNota,
  semEntrada,
  textoDaNota,
} from "../contrato.ts";
import {
  bytesDoTexto,
  type Documento,
  documentoVazio,
  escreverDocumento,
  LIMITES_DO_DOCUMENTO,
  lerDocumento,
  PROIBIDO,
  primeiraLinha,
} from "../dominio.ts";
import type { Leituras, LinhasDeNotas } from "./linhas.ts";
import {
  type Arquivo,
  campoDoCabecalho,
  comCampos,
  documentoDoMarkdown,
  escreverArquivo,
  lerArquivo,
  markdownDoDocumento,
} from "./markdown.ts";
import {
  type ArquivoDeNota,
  caminhoDe,
  chaveDoCaminho,
  derivarId,
  ehId,
  LIMITE_DO_ARQUIVO,
  lugarDe,
  nomeSeguro,
  numerado,
  type PortaDeNotas,
  SUFIXO_DA_COPIA,
  tituloDoArquivo,
  tituloNoCabecalho,
} from "./pasta.ts";

const NOTA = "nota_em_arquivo";
const CADERNO = "caderno_em_pasta";
const PENDENTE = "nota_pendente";
const PARTE = "nota_pendente_parte";
const RENOME = "caderno_renomeando";
const CRIANDO = "caderno_criando";

/** A ponte recusa mensagem grande: o texto pendente vai aos pedaços, e o índice aos lotes. */
const PEDACO_DO_TEXTO = 200_000;
const LOTE_DO_INDICE = 100;
const TENTATIVAS_DE_NOME = 1_000;

interface CamposDaNota {
  caminho: string;
  soma: string;
  bytes: number;
  titulo: string;
  primeira_linha: string;
  criada: string;
  alterada: string;
  arquivada: boolean;
  somente_leitura: "markdown" | "grande" | null;
  excluida_em: string | null;
  /** Da cópia de conflito: de qual nota saiu, qual envio a escreve e como o app a deixou. */
  copia_de: string | null;
  copia_versao: string | null;
  copia_soma: string | null;
}
type Nota = CamposDaNota & { id: string; versao: number };

interface CamposDoCaderno {
  /** Caminho da subpasta, com `/`. */
  pasta: string;
  nome: string;
  criado: string;
}
type Caderno = CamposDoCaderno & { id: string; versao: number };

/** O que falta para terminar de renomear um caderno. */
interface Renome {
  de: string;
  para: string;
  nome: string;
  criado: string;
  versao: number;
}

interface Indice {
  notas: Map<string, Nota>;
  cadernos: Map<string, Caderno>;
}

type Mudanca = { gravar: RegistroLocal } | { apagar: [tipo: string, id: string] };

interface Escrita {
  id: string;
  /** Um texto separado depois de outra edição ter chegado à mesma nota. */
  origem?: string;
  /** Conflito que a própria tela já pediu para guardar à parte. */
  copia?: { de: string; versao: string | null };
  /** Destino escolhido na retomada, antes de escrever a cópia. */
  reserva?: { caminho: string; id: string };
  caminho: string;
  /** Nula: o arquivo ainda não existe. */
  soma: string | null;
  destino: string;
  texto: string;
}

const registro = (type: string, id: string, version: number, fields: object): RegistroLocal => ({
  type,
  entity_id: id,
  version,
  fields: fields as Campos,
});
const daNota = ({ id, versao, ...campos }: Nota) => registro(NOTA, id, versao, campos);
const doCaderno = ({ id, versao, ...campos }: Caderno) => registro(CADERNO, id, versao, campos);

const aplicado = (version: number | null, mudou = true): DecisaoDeFora => ({
  result: "applied",
  code: null,
  message: null,
  version,
  mudou,
});
const recusado = (code: string, message: string): DecisaoDeFora => ({
  result: "rejected",
  code,
  message,
  version: null,
});
const desatualizado = (version: number): DecisaoDeFora => ({
  result: "conflict",
  code: CODIGOS.versaoAntiga,
  message: MENSAGENS.versao_antiga,
  version,
});
const invalido = () => recusado("invalido", MENSAGENS.invalido);
const naoEncontrado = () => recusado("nao_encontrado", MENSAGENS.nao_encontrado);
const somenteLeitura = () =>
  recusado("somente_leitura", "Esta nota abre só para leitura. Edite o arquivo em outro app.");
const cadernoIndisponivel = () =>
  recusado(CODIGOS.cadernoIndisponivel, "Este caderno não existe mais.");
const notaGrande = () =>
  recusado(CODIGOS.notaGrande, "A nota passou do limite. Divida o texto em mais de uma nota.");
const documentoInvalido = () =>
  recusado(CODIGOS.documentoInvalido, "Não foi possível guardar esta formatação.");

const mudouNaPasta = () =>
  new FalhaDaArea(
    "arquivo_mudou",
    "A pasta mudou enquanto o app gravava. Tente de novo em instantes.",
  );

/** O código de uma falha da porta de arquivos ou da própria área. */
const codigoDe = (erro: unknown) => {
  const codigo = (erro as { codigo?: unknown } | null)?.codigo;
  return typeof codigo === "string" ? codigo : null;
};

/** O arquivo está lá, mas não se lê. */
const ilegivel = (erro: unknown) => ["invalido", "somente_leitura"].includes(codigoDe(erro) ?? "");

const campo = (arquivo: Arquivo, nome: "id" | "criada" | "arquivada" | "titulo") =>
  campoDoCabecalho(arquivo, nome);

const idDoCabecalho = (arquivo: Arquivo) => {
  const valor = campo(arquivo, "id")?.toLowerCase() ?? "";
  return ehId(valor) ? valor : null;
};

function dataValida(valor: string | null): string | null {
  const momento = valor ? Date.parse(valor) : Number.NaN;
  return Number.isNaN(momento) ? null : new Date(momento).toISOString();
}

const arquivada = (arquivo: Arquivo) =>
  !["", "false", "no"].includes((campo(arquivo, "arquivada") ?? "").toLowerCase());

/** A primeira linha de um markdown que o editor não abre, sem os sinais do começo. */
const linhaDoCorpo = (corpo: string) =>
  corpo
    .split("\n")
    .map((linha) => linha.replace(/^[\s#>*+|`-]+/, "").trim())
    .find(Boolean)
    ?.slice(0, LIMITES.titulo) ?? "";

/** O documento de um texto que a tela mandou, ou a recusa que explica por que não entra. */
function documentoDaTela(conteudo: string): { documento: Documento } | DecisaoDeFora {
  const lido = lerDocumento(conteudo);
  if ("documento" in lido) return lido;
  return lido.motivo === "grande" ? notaGrande() : documentoInvalido();
}

const mesmoDocumento = (um: Documento, outro: Documento) => {
  const [a, b] = [markdownDoDocumento(um), markdownDoDocumento(outro)];
  return a !== null && b !== null ? a === b : impressaoDoComando(um) === impressaoDoComando(outro);
};

/** Como documento, ou o corpo inteiro num bloco de código quando só se lê. */
function conteudoDe(arquivo: Arquivo, documento: Documento | null): string {
  if (documento) return escreverDocumento(documento.blocks);
  let corrido = arquivo.corpo;
  for (;;) {
    const limpo = corrido.replace(new RegExp(PROIBIDO.source, "gu"), "");
    const conteudo = escreverDocumento([{ type: "code", text: limpo }]);
    if (bytesDoTexto(conteudo) <= LIMITES_DO_DOCUMENTO.bytes) return conteudo;
    corrido = corrido.slice(0, Math.floor(corrido.length * 0.8));
  }
}

/** Só a forma do que veio, com o `next` de cada campo. */
const proximos = (pedido: PedidoDeFora) =>
  Object.fromEntries(Object.entries(pedido.changes).map(([nome, { next }]) => [nome, next]));

function entradaDe<T>(esquema: Validador<T>, pedido: PedidoDeFora): T | null {
  const lido = esquema.safeParse(proximos(pedido));
  return lido.success ? lido.data : null;
}

const pastaDe = (nota: Nota) => lugarDe(nota.caminho).pasta;
const nomeDe = (nota: Nota) => lugarDe(nota.caminho).nome;

/** "Pai / Filho", como o caderno de uma pasta dentro de outra aparece. */
const nomeDaPasta = (pasta: string) => pasta.split("/").join(" / ");
const ultimaDe = (pasta: string) => pasta.slice(pasta.lastIndexOf("/") + 1);

/** A pasta deixou renomear ou criar? Estas falhas não melhoram tentando de novo. */
const recusou = (erro: unknown) =>
  ["arquivo_mudou", "invalido", "somente_leitura"].includes(codigoDe(erro) ?? "");

function cadernoDaPasta(indice: Indice, pasta: string): Caderno | undefined {
  const chave = chaveDoCaminho(pasta);
  return [...indice.cadernos.values()].find((c) => chaveDoCaminho(c.pasta) === chave);
}

const usados = (indice: Indice, menos?: string) =>
  new Set(
    [...indice.notas.values()].filter((n) => n.id !== menos).map((n) => chaveDoCaminho(n.caminho)),
  );

const idLivre = (indice: Indice, semente: string) => {
  let id = derivarId(semente);
  for (let vez = 2; indice.notas.has(id); vez++) id = derivarId(`${semente}:${vez}`);
  return id;
};

/** O identificador que a pasta dá ao caderno, o mesmo quando o índice é refeito. */
const idDoCaderno = (pasta: string, ocupados: ReadonlySet<string>) => {
  const semente = `caderno:${chaveDoCaminho(pasta)}`;
  let id = derivarId(semente);
  for (let vez = 2; ocupados.has(id); vez++) id = derivarId(`${semente}:${vez}`);
  return id;
};

function emPedacos(texto: string): string[] {
  const pedacos: string[] = [];
  for (let de = 0; de < texto.length; ) {
    let ate = Math.min(de + PEDACO_DO_TEXTO, texto.length);
    // Sem partir ao meio um caractere de dois códigos.
    if (ate < texto.length && /[\uD800-\uDBFF]/.test(texto[ate - 1] as string)) ate -= 1;
    pedacos.push(texto.slice(de, ate));
    de = ate;
  }
  return pedacos.length ? pedacos : [""];
}

const linhas = (indice: Indice, conteudos = new Map<string, string | null>()): LinhasDeNotas => {
  const porPasta = new Map(
    [...indice.cadernos.values()].map((c) => [chaveDoCaminho(c.pasta), c.id]),
  );
  return {
    cadernos: [...indice.cadernos.values()]
      .sort((a, b) => a.criado.localeCompare(b.criado) || a.nome.localeCompare(b.nome, "pt-BR"))
      .map(({ id, versao, nome, criado }) => ({
        id,
        version: versao,
        name: nome,
        created_at: criado,
      })),
    notas: [...indice.notas.values()]
      .filter((n) => n.excluida_em === null)
      .map((n) => ({
        id: n.id,
        version: n.versao,
        title: n.titulo,
        content: conteudos.get(n.id) ?? null,
        first_line: n.primeira_linha,
        notebook_id: porPasta.get(chaveDoCaminho(pastaDe(n))) ?? null,
        archived: n.arquivada,
        created_at: n.criada,
        changed_at: n.alterada,
      })),
    versoes: [],
  };
};

/**
 * O que o índice diz de cada nota, sem abrir a pasta: é o que outra área precisa para mostrar uma
 * nota ligada a ela.
 */
export function notasDoIndice(leitura: LeituraDaArea) {
  return leitura.registros(NOTA).map((registro) => {
    const campos = registro.fields as unknown as CamposDaNota;
    return {
      id: registro.entity_id,
      title: campos.titulo,
      first_line: campos.primeira_linha,
      archived: campos.arquivada,
      changed_at: campos.alterada,
      excluida: campos.excluida_em !== null,
    };
  });
}

export function montarArea(porta: PortaDeNotas, leituras: Leituras): AreaDeFora {
  /** A pasta pode ter mudado desde a última leitura. */
  let sujo = true;
  /** Nada ficou pela metade. */
  let concluido = false;
  let pastaVista: string | null = null;
  /** A cópia que o último conflito de cada nota escreveu, para o texto que ainda vem. */
  const ultimaCopia = new Map<string, string>();
  /** Os títulos do que sumiu da pasta, para a cópia de quem ainda estava escrevendo. */
  const sumidas = new Map<string, string>();
  /** As notas com um texto que a pasta não deixou gravar. */
  const recusadas = new Set<string>();
  /** A soma do que esperava e acabou de entrar: é o texto desta tela, não uma mudança de fora. */
  const entraram = new Set<string>();
  /** O que o Mac não conseguiu ler na última vez, pela chave do caminho. */
  let fechados = new Set<string>();
  const fechar = (caminhos: readonly string[]) => {
    fechados = new Set(caminhos.map(chaveDoCaminho));
  };
  /** Ele mesmo ou uma pasta acima. Por componente: "Pai" não alcança "Pai2". */
  const fechado = (caminho: string) => {
    const partes = chaveDoCaminho(caminho).split("/");
    return partes.some((_, i) => fechados.has(partes.slice(0, i + 1).join("/")));
  };
  let observando = false;
  /** Só no primeiro pedido: quem não abre as Notas não faz o Mac percorrer a pasta. */
  function observar() {
    if (observando) return;
    porta.observar(() => {
      sujo = true;
    });
    observando = true;
  }

  let fila: Promise<unknown> = Promise.resolve();
  /** Um pedido por vez: dois na mesma pasta se atropelariam. */
  function naFila<T>(trabalho: () => Promise<T>): Promise<T> {
    const feito = fila.then(() => {
      observar();
      return trabalho();
    });
    fila = feito.catch(() => undefined);
    return feito;
  }

  const carregar = (acesso: AcessoDaArea): Promise<Indice> =>
    acesso.transacao((escrita) => ({
      notas: new Map(
        escrita
          .registros(NOTA)
          .map((r) => [
            r.entity_id,
            { ...(r.fields as unknown as CamposDaNota), id: r.entity_id, versao: r.version },
          ]),
      ),
      cadernos: new Map(
        escrita
          .registros(CADERNO)
          .map((r) => [
            r.entity_id,
            { ...(r.fields as unknown as CamposDoCaderno), id: r.entity_id, versao: r.version },
          ]),
      ),
    }));

  async function persistir(acesso: AcessoDaArea, mudancas: readonly Mudanca[]) {
    for (let de = 0; de < mudancas.length; de += LOTE_DO_INDICE) {
      await acesso.transacao((escrita) => {
        for (const mudanca of mudancas.slice(de, de + LOTE_DO_INDICE)) {
          if ("gravar" in mudanca) escrita.gravar(mudanca.gravar);
          else escrita.apagar(...mudanca.apagar);
        }
      });
    }
  }

  async function lerOuNulo(caminho: string) {
    try {
      return await porta.ler(caminho);
    } catch (erro) {
      if (codigoDe(erro) === "nao_encontrado") return null;
      throw erro;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Índice

  /** O que o índice diz de um arquivo. Nulo: ele sumiu entre a lista e a leitura. */
  async function ler(
    arquivo: ArquivoDeNota,
    momento: Momento,
    antes: Nota | undefined,
  ): Promise<{ campos: CamposDaNota; id: string | null } | null> {
    const { caminho, soma, bytes, modificado } = arquivo;
    const lugar = lugarDe(caminho);
    // O app grava a nota de novo antes de excluir: a data do arquivo é a da exclusão.
    const noArquivo = modificado > 0 ? new Date(modificado).toISOString() : momento.agora;
    const comum = {
      caminho,
      soma,
      bytes,
      excluida_em: lugar.excluida ? (antes?.excluida_em ?? noArquivo) : null,
      copia_de: antes?.copia_de ?? null,
      copia_versao: antes?.copia_versao ?? null,
      copia_soma: antes?.copia_soma ?? null,
    };
    const semLeitura = (motivo: "markdown" | "grande") => ({
      id: null,
      campos: {
        ...comum,
        titulo: lugar.nome,
        primeira_linha: "",
        criada: antes?.criada ?? momento.agora,
        alterada: momento.agora,
        arquivada: antes?.arquivada ?? false,
        somente_leitura: motivo,
      },
    });
    if (bytes > LIMITE_DO_ARQUIVO) return semLeitura("grande");
    let lido: { texto: string; soma: string; bytes: number } | null;
    try {
      lido = await lerOuNulo(caminho);
    } catch (erro) {
      if (ilegivel(erro)) return semLeitura("markdown");
      throw erro;
    }
    if (!lido) return null;
    const partes = lerArquivo(lido.texto);
    const documento = documentoDoMarkdown(partes.corpo);
    const criada = dataValida(campo(partes, "criada"));
    return {
      id: idDoCabecalho(partes),
      campos: {
        ...comum,
        soma: lido.soma,
        bytes: lido.bytes,
        titulo: tituloDoArquivo(lugar.nome, campo(partes, "titulo")),
        primeira_linha: documento ? primeiraLinha(documento) : linhaDoCorpo(partes.corpo),
        criada: criada ?? antes?.criada ?? momento.agora,
        alterada: antes ? momento.agora : (criada ?? momento.agora),
        arquivada: arquivada(partes),
        somente_leitura: documento ? null : "markdown",
      },
    };
  }

  /** A lista e as pastas. Sem o inventário, um item que não abre derruba a leitura. */
  async function inventariar() {
    if (porta.inventario) return porta.inventario();
    const arquivos = await porta.listar();
    return { arquivos, pastas: await porta.pastas(), inacessiveis: [] };
  }

  /** As pastas do Mac. O que não se lê conta como presente: não foi apagado. */
  async function pastasNoMac(): Promise<string[]> {
    if (!porta.inventario) return porta.pastas();
    const { pastas, inacessiveis } = await porta.inventario();
    fechar(inacessiveis);
    return [...pastas, ...inacessiveis];
  }

  /** Traz o índice para o que a pasta tem. Pasta inacessível falha antes de mexer em nada. */
  async function varrer(acesso: AcessoDaArea, momento: Momento) {
    const visto = await inventariar();
    fechar(visto.inacessiveis);
    const arquivos = visto.arquivos.sort(
      (a, b) =>
        Number(lugarDe(a.caminho).excluida) - Number(lugarDe(b.caminho).excluida) ||
        a.caminho.localeCompare(b.caminho),
    );
    const { pastas } = visto;
    const indice = await carregar(acesso);
    const porCaminho = new Map(
      [...indice.notas.values()].map((n) => [chaveDoCaminho(n.caminho), n]),
    );
    const depois = new Map<string, Nota>();
    const mudancas: Mudanca[] = [];
    const guardar = (nota: Nota) => {
      depois.set(nota.id, nota);
      mudancas.push({ gravar: daNota(nota) });
    };
    const novos: typeof arquivos = [];

    // O que não se lê fica como estava, antes de se procurar quem mudou de lugar.
    for (const nota of indice.notas.values()) {
      if (fechado(nota.caminho)) depois.set(nota.id, nota);
    }
    for (const arquivo of arquivos) {
      const antes = porCaminho.get(chaveDoCaminho(arquivo.caminho));
      if (antes && fechado(antes.caminho)) continue;
      if (!antes || depois.has(antes.id)) {
        novos.push(arquivo);
      } else if (antes.soma === arquivo.soma && antes.caminho === arquivo.caminho) {
        depois.set(antes.id, antes);
      } else {
        const lido = await ler(arquivo, momento, antes);
        if (!lido) depois.set(antes.id, antes);
        else {
          const igual = antes.soma === lido.campos.soma;
          const nosso = entraram.delete(lido.campos.soma);
          guardar({
            ...lido.campos,
            alterada: igual ? antes.alterada : momento.agora,
            id: antes.id,
            versao: antes.versao + (igual || nosso ? 0 : 1),
          });
        }
      }
    }

    const faltando = new Map([...indice.notas].filter(([id]) => !depois.has(id)));
    for (const arquivo of novos) {
      const lido = await ler(arquivo, momento, undefined);
      if (!lido) continue;
      // Movido ou renomeado por fora: é a mesma nota, pelo cabeçalho ou pelo conteúdo.
      const antes =
        (lido.id ? faltando.get(lido.id) : undefined) ??
        [...faltando.values()].find((n) => n.soma === lido.campos.soma);
      if (antes) {
        faltando.delete(antes.id);
        const igual = antes.soma === lido.campos.soma;
        const nosso = entraram.delete(lido.campos.soma);
        guardar({
          ...lido.campos,
          excluida_em: lido.campos.excluida_em && (antes.excluida_em ?? momento.agora),
          criada: antes.criada,
          alterada: igual ? antes.alterada : momento.agora,
          copia_de: antes.copia_de,
          copia_versao: antes.copia_versao,
          copia_soma: antes.copia_soma,
          id: antes.id,
          versao: antes.versao + (igual || nosso ? 0 : 1),
        });
        continue;
      }
      const livre = (id: string) => !depois.has(id) && !faltando.has(id);
      let id = lido.id && livre(lido.id) ? lido.id : derivarId(arquivo.caminho);
      for (let vez = 2; !livre(id); vez++) id = derivarId(`${arquivo.caminho}:${vez}`);
      guardar({ ...lido.campos, id, versao: 1 });
    }

    for (const nota of faltando.values()) {
      sumidas.set(nota.id, nota.titulo);
      mudancas.push({ apagar: [NOTA, nota.id] });
    }

    // Cadernos: um por pasta que está no disco, com ou sem nota.
    const noDisco = new Map(pastas.map((pasta) => [chaveDoCaminho(pasta), pasta]));
    const comCaderno = new Set<string>();
    const ocupados = new Set<string>();
    for (const caderno of indice.cadernos.values()) {
      const chave = chaveDoCaminho(caderno.pasta);
      const pasta = noDisco.get(chave) ?? (fechado(caderno.pasta) ? caderno.pasta : undefined);
      if (pasta === undefined || comCaderno.has(chave)) {
        mudancas.push({ apagar: [CADERNO, caderno.id] });
        continue;
      }
      comCaderno.add(chave);
      ocupados.add(caderno.id);
      // Mudaram só as maiúsculas por fora.
      if (pasta.normalize("NFC") !== caderno.pasta.normalize("NFC")) {
        const versao = caderno.versao + 1;
        mudancas.push({
          gravar: doCaderno({ ...caderno, versao, pasta, nome: nomeDaPasta(pasta) }),
        });
      }
    }
    for (const [chave, pasta] of noDisco) {
      if (comCaderno.has(chave)) continue;
      const id = idDoCaderno(pasta, ocupados);
      ocupados.add(id);
      mudancas.push({
        gravar: doCaderno({
          id,
          versao: 1,
          pasta,
          nome: nomeDaPasta(pasta),
          criado: momento.agora,
        }),
      });
    }
    await persistir(acesso, mudancas);
  }

  // ---------------------------------------------------------------------------------------------
  // Texto pendente

  // As versões antigas usavam o próprio id da nota como lote de pedaços.
  const loteDe = (cabeca: RegistroLocal) => (cabeca.fields.lote as string) ?? cabeca.entity_id;

  async function guardarPendente(acesso: AcessoDaArea, momento: Momento, escrita: Escrita) {
    const { id, texto, ...resto } = escrita;
    const pedacos = emPedacos(texto);
    const { anterior, lote, separado } = await acesso.transacao((banco) => {
      const cabecas = banco.registros(PENDENTE);
      const ocupados = new Set(cabecas.flatMap((c) => [c.entity_id, loteDe(c)]));
      let n = 0;
      const livre = () => {
        let chave = derivarId(`fila:${id}:${n++}`);
        while (ocupados.has(chave)) chave = derivarId(`fila:${id}:${n++}`);
        return chave;
      };
      return { anterior: banco.registro(PENDENTE, id), lote: livre(), separado: livre() };
    });

    // A queda no meio de uma revisão não pode trocar nem um pedaço do texto anterior.
    for (const [n, pedaco] of pedacos.entries()) {
      const parte = derivarId(`parte:${lote}:${n}`);
      const gravar = registro(PARTE, parte, 1, { nota: lote, n, texto: pedaco });
      await persistir(acesso, [{ gravar }]);
    }
    await acesso.transacao((banco) => {
      if (anterior) {
        const antes = anterior.fields;
        const antigo = loteDe(anterior);
        const mudouDeLugar = antes.soma !== null && antes.caminho !== escrita.caminho;
        if (antes.soma !== escrita.soma || mudouDeLugar) {
          // A nova edição já partiu do arquivo de fora. A antiga conserva seus pedaços
          // e ganha uma posição própria na fila, mesmo se a pasta continuar bloqueada.
          banco.gravar(registro(PENDENTE, separado, 1, { ...antes, origem: id, lote: antigo }));
        } else {
          for (const parte of banco.registros(PARTE)) {
            if (parte.fields.nota === antigo) banco.apagar(PARTE, parte.entity_id);
          }
        }
      }
      const campos = { ...resto, lote, partes: pedacos.length, em: momento.agora };
      banco.gravar(registro(PENDENTE, id, 1, campos));
    });
  }

  const semPendente = async (acesso: AcessoDaArea, id: string): Promise<Mudanca[]> =>
    acesso.transacao((banco) => {
      const cabeca = banco.registro(PENDENTE, id);
      if (!cabeca) return [];
      const lote = loteDe(cabeca);
      return [
        { apagar: [PENDENTE, id] } as Mudanca,
        ...banco
          .registros(PARTE)
          .filter((r) => r.fields.nota === lote)
          .map((r): Mudanca => ({ apagar: [PARTE, r.entity_id] })),
      ];
    });

  async function pendentes(acesso: AcessoDaArea) {
    return acesso.transacao((escrita) => {
      const partes = Map.groupBy(escrita.registros(PARTE), (r) => r.fields.nota as string);
      return escrita.registros(PENDENTE).map((cabeca) => {
        const campos = cabeca.fields as unknown as Omit<Escrita, "id" | "texto"> & {
          partes: number;
          em: string;
        };
        const pedacos = (partes.get(loteDe(cabeca)) ?? [])
          .sort((a, b) => Number(a.fields.n) - Number(b.fields.n))
          .slice(0, campos.partes);
        return {
          ...campos,
          id: cabeca.entity_id,
          texto: pedacos.map((r) => r.fields.texto as string).join(""),
          inteiro: pedacos.length === campos.partes,
        };
      });
    });
  }

  /** Cria num nome livre: "Nome", "Nome 2"… */
  async function criarArquivo(
    indice: Indice,
    pasta: string,
    nome: string,
    gravar: (caminho: string) => Promise<string>,
  ) {
    const ocupados = usados(indice);
    for (let vez = 1; vez <= TENTATIVAS_DE_NOME; vez++) {
      const caminho = caminhoDe(pasta, numerado(nome, vez));
      if (ocupados.has(chaveDoCaminho(caminho))) continue;
      try {
        return { caminho, soma: await gravar(caminho) };
      } catch (erro) {
        if (codigoDe(erro) !== "arquivo_mudou") throw erro;
      }
    }
    throw mudouNaPasta();
  }

  /** Move para um nome livre na pasta pedida. */
  async function moverPara(
    indice: Indice,
    nota: { caminho: string; soma: string; id: string },
    pasta: string,
    nome: string,
    excluida: boolean,
  ): Promise<string> {
    const ocupados = usados(indice, nota.id);
    for (let vez = 1; vez <= TENTATIVAS_DE_NOME; vez++) {
      const destino = caminhoDe(pasta, numerado(nome, vez), excluida);
      if (ocupados.has(chaveDoCaminho(destino))) continue;
      try {
        await porta.mover(nota.caminho, destino, nota.soma);
        return destino;
      } catch (erro) {
        if (codigoDe(erro) !== "arquivo_mudou") throw erro;
        // Destino ocupado tenta o próximo; origem mudada não adianta.
        if ((await lerOuNulo(nota.caminho))?.soma !== nota.soma) throw erro;
      }
    }
    throw mudouNaPasta();
  }

  /** Mudar só maiúsculas passa por um nome do meio: o Mac não veria dois arquivos. */
  async function renomear(caminho: string, destino: string, soma: string) {
    if (chaveDoCaminho(caminho) !== chaveDoCaminho(destino)) {
      await porta.mover(caminho, destino, soma);
      return;
    }
    const meio = caminho.replace(/\.md$/i, " (renomeando).md");
    await porta.mover(caminho, meio, soma);
    await porta.mover(meio, destino, soma);
  }

  /** Grava o texto pendente, o arquivo e o nome novo. Quem chama limpa o pendente no índice. */
  async function gravarNota(acesso: AcessoDaArea, momento: Momento, escrita: Escrita) {
    const { caminho, soma, destino, texto } = escrita;
    await guardarPendente(acesso, momento, escrita);
    let nova: string;
    try {
      nova = (await porta.gravar(caminho, texto, soma)).soma;
    } catch (erro) {
      // O texto continua inteiro na fila até a cópia existir. Se a tentativa era de
      // criação, criarArquivo ainda pode escolher outro nome para a mesma escrita.
      concluido = false;
      if (codigoDe(erro) === "arquivo_mudou") sujo = true;
      if (codigoDe(erro) === "somente_leitura") recusadas.add(escrita.id);
      throw erro;
    }
    if (destino === caminho) return { caminho, soma: nova };
    try {
      await renomear(caminho, destino, nova);
      return { caminho: destino, soma: nova };
    } catch (erro) {
      sujo = true;
      if (codigoDe(erro) !== "arquivo_mudou") {
        concluido = false;
        throw erro;
      }
      // Apareceu um arquivo com o nome novo: a nota fica com o antigo.
      return { caminho, soma: nova };
    }
  }

  /**
   * O que uma queda ou uma recusa deixou pela metade, antes de qualquer outro pedido. Falso: um
   * texto espera o arquivo voltar a ser lido ou gravado, sem travar o resto.
   */
  async function concluir(acesso: AcessoDaArea, momento: Momento): Promise<boolean> {
    const porEscrever = await pendentes(acesso);
    if (porEscrever.length && porta.inventario) fechar((await porta.inventario()).inacessiveis);
    let esperando = false;
    for (const pendente of porEscrever) {
      const { id, caminho, destino, inteiro } = pendente;
      if (!inteiro || fechado(caminho) || fechado(destino)) {
        esperando = true;
        continue;
      }
      let entrou: string | null;
      try {
        entrou = await escreverPendente(acesso, momento, pendente);
      } catch (erro) {
        // Recusa só daquele arquivo ou daquela pasta. A falha da pasta inteira para tudo.
        if (codigoDe(erro) !== "somente_leitura") throw erro;
        recusadas.add(id);
        esperando = true;
        continue;
      }
      if (recusadas.delete(id) && entrou) entraram.add(entrou);
      sujo = true;
      await persistir(acesso, await semPendente(acesso, id));
    }
    const { novos, renomes } = await acesso.transacao((escrita) => ({
      novos: escrita.registros(CRIANDO),
      renomes: escrita.registros(RENOME),
    }));
    // O que a pasta recusar sai da fila: não pode travar os pedidos seguintes.
    for (const novo of novos) {
      try {
        await abrirCaderno(acesso, novo.entity_id, novo.fields as unknown as CamposDoCaderno);
      } catch (erro) {
        if (!recusou(erro)) throw erro;
      }
      sujo = true;
    }
    for (const renome of renomes) {
      try {
        await moverCaderno(acesso, renome.entity_id, renome.fields as unknown as Renome);
      } catch (erro) {
        if (!recusou(erro)) throw erro;
      }
      sujo = true;
    }
    return !esperando;
  }

  /** A soma do arquivo da nota que ficou com o texto. Nulo: ele já estava lá ou foi para o lado. */
  async function escreverPendente(
    acesso: AcessoDaArea,
    momento: Momento,
    pendente: Escrita,
  ): Promise<string | null> {
    const { caminho, soma, destino, texto } = pendente;
    if (pendente.origem || pendente.reserva) {
      await guardarAParte(acesso, momento, pendente);
      return null;
    }
    const atual = await lerOuNulo(caminho);
    let escrito: { caminho: string; soma: string } | null = null;
    if (atual?.texto === texto) escrito = { caminho, soma: atual.soma };
    else if (destino !== caminho && (await lerOuNulo(destino))?.texto === texto) {
      // Já tinha trocado de nome.
    } else if ((atual?.soma ?? null) === soma) {
      escrito = { caminho, soma: (await porta.gravar(caminho, texto, soma)).soma };
    } else {
      await guardarAParte(acesso, momento, pendente);
      return null;
    }
    if (pendente.copia) {
      await confirmarCopia(acesso, momento, caminho, texto, pendente.copia);
    }
    if (escrito && destino !== escrito.caminho) {
      try {
        await renomear(escrito.caminho, destino, escrito.soma);
      } catch (erro) {
        if (codigoDe(erro) !== "arquivo_mudou") throw erro;
      }
    }
    return escrito?.soma ?? null;
  }

  /** A confirmação é pelo caminho e pelos bytes. O id no YAML pode ser de outro editor. */
  async function confirmarCopia(
    acesso: AcessoDaArea,
    momento: Momento,
    caminho: string,
    texto: string,
    origem: Escrita["copia"],
  ) {
    await varrer(acesso, momento);
    const indice = await carregar(acesso);
    const chave = chaveDoCaminho(caminho);
    const copia = [...indice.notas.values()].find((n) => chaveDoCaminho(n.caminho) === chave);
    const lido = await lerOuNulo(caminho);
    if (!copia || lido?.texto !== texto || copia.soma !== lido.soma) throw mudouNaPasta();
    if (origem) {
      const marcada = {
        ...copia,
        copia_de: origem.de,
        copia_versao: origem.versao,
        copia_soma: lido.soma,
      };
      await persistir(acesso, [{ gravar: daNota(marcada) }]);
    }
  }

  /** O texto que ficou pendente e perdeu a vez entra num arquivo ao lado. */
  async function guardarAParte(acesso: AcessoDaArea, momento: Momento, pendente: Escrita) {
    const { id, origem, caminho, soma, destino, texto, reserva } = pendente;
    const nova = soma === null && !origem;
    const de = pendente.copia ?? (nova ? undefined : { de: origem ?? id, versao: null });
    const arquivo = lerArquivo(texto);
    const escrever = (chave: string) => escreverArquivo(comCampos(arquivo, { id: chave }));

    // O Mac pode ter escrito o arquivo e perdido a resposta. Se o texto já está
    // no lugar escolhido, basta concluir a confirmação. Nunca substituir o que mudou.
    if (reserva && (await lerOuNulo(reserva.caminho))?.texto === escrever(reserva.id)) {
      return confirmarCopia(acesso, momento, reserva.caminho, escrever(reserva.id), de);
    }
    await varrer(acesso, momento);
    const indice = await carregar(acesso);
    const lugar = lugarDe(nova ? caminho : destino);
    const chave = idLivre(indice, `pendente:${destino}:${texto}`);
    const conteudo = escrever(chave);
    const nome = nova ? lugar.nome : `${nomeSeguro(lugar.nome)}${SUFIXO_DA_COPIA}`;
    const criada = await criarArquivo(indice, lugar.pasta, nome, async (novo) => {
      if (reserva?.caminho !== novo || reserva.id !== chave) {
        await acesso.transacao((banco) => {
          const cabeca = banco.registro(PENDENTE, id);
          if (!cabeca) throw mudouNaPasta();
          const campos = { ...cabeca.fields, reserva: { caminho: novo, id: chave } };
          banco.gravar(registro(PENDENTE, id, 1, campos));
        });
      }
      return (await porta.gravar(novo, conteudo, null)).soma;
    });
    await confirmarCopia(acesso, momento, criada.caminho, conteudo, de);
  }

  /** Antes de cada pedido: a pasta está lá, nada ficou pela metade e o índice está em dia. */
  async function preparar(acesso: AcessoDaArea, momento: Momento) {
    const pasta = await porta.situacao();
    if (pasta.estado === "sem_pasta") {
      throw new FalhaDaArea("sem_pasta", "Escolha a pasta das notas.");
    }
    if (pasta.estado !== "disponivel") {
      throw new FalhaDaArea(
        "pasta_ausente",
        "A pasta das notas não foi encontrada. Reconecte o disco ou escolha a pasta.",
      );
    }
    if (pasta.nome !== pastaVista) {
      pastaVista = pasta.nome;
      sujo = true;
      concluido = false;
    }
    if (!concluido) concluido = await concluir(acesso, momento);
    if (sujo) {
      // Antes de ler: o que mudar durante a leitura marca de novo.
      sujo = false;
      try {
        await varrer(acesso, momento);
      } catch (erro) {
        sujo = true;
        throw erro;
      }
    }
  }

  /**
   * O texto que ainda espera a vez de entrar no arquivo desta nota. É o que a pessoa tem: mostrar
   * ou regravar o do arquivo o perderia.
   */
  async function emEspera(acesso: AcessoDaArea, nota: Nota) {
    return (await pendentes(acesso)).find(
      (p) => p.inteiro && p.id === nota.id && p.caminho === nota.caminho && p.soma === nota.soma,
    );
  }

  /** A nota com o texto que está no arquivo agora, ou com o que espera para entrar nele. */
  async function comArquivo(acesso: AcessoDaArea, momento: Momento, id: string) {
    for (let vez = 0; ; vez++) {
      const indice = await carregar(acesso);
      const nota = indice.notas.get(id);
      if (!nota || nota.somente_leitura) return { indice, nota, texto: null };
      const lido = await lerOuNulo(nota.caminho);
      if (lido?.soma === nota.soma) {
        const espera = await emEspera(acesso, nota);
        if (!espera) return { indice, nota, texto: lido.texto };
        const guardado = campo(lerArquivo(espera.texto), "titulo");
        const titulo = tituloDoArquivo(lugarDe(espera.destino).nome, guardado);
        const comEspera = { ...nota, titulo };
        indice.notas.set(id, comEspera);
        return { indice, nota: comEspera, texto: espera.texto, destino: espera.destino };
      }
      if (vez) throw mudouNaPasta();
      await varrer(acesso, momento);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Cópia de conflito

  /** Um arquivo novo ao lado da nota, com o texto que não pôde entrar nela. */
  async function criarCopia(
    acesso: AcessoDaArea,
    momento: Momento,
    indice: Indice,
    {
      de,
      versao,
      titulo,
      pasta,
      corpo,
    }: { de: string; versao: string | null; titulo: string; pasta: string; corpo: string },
  ): Promise<Nota | DecisaoDeFora> {
    const tituloDaCopia = `${titulo || "Sem título"}${SUFIXO_DA_COPIA}`;
    const id = idLivre(indice, `copia:${de}:${momento.agora}:${corpo}`);
    const noCabecalho = tituloNoCabecalho(tituloDaCopia);
    const texto = escreverArquivo({
      cabecalho: [
        `id: ${id}`,
        `criada: ${momento.agora}`,
        ...(noCabecalho ? [`titulo: ${noCabecalho}`] : []),
      ],
      corpo,
      bom: false,
      crlf: false,
    });
    if (bytesDoTexto(texto) > LIMITE_DO_ARQUIVO) return notaGrande();
    const criado = await criarArquivo(
      indice,
      pasta,
      `${nomeSeguro(titulo)}${SUFIXO_DA_COPIA}`,
      async (caminho) => {
        const copia = { de, versao };
        const escrita = { id, caminho, destino: caminho, soma: null, texto, copia };
        return (await gravarNota(acesso, momento, escrita)).soma;
      },
    );
    const documento = documentoDoMarkdown(corpo) as Documento;
    const copia: Nota = {
      id,
      versao: 1,
      caminho: criado.caminho,
      soma: criado.soma,
      bytes: bytesDoTexto(texto),
      titulo: tituloDoArquivo(lugarDe(criado.caminho).nome, noCabecalho ? tituloDaCopia : null),
      primeira_linha: primeiraLinha(documento),
      criada: momento.agora,
      alterada: momento.agora,
      arquivada: false,
      somente_leitura: null,
      excluida_em: null,
      copia_de: de,
      copia_versao: versao,
      copia_soma: criado.soma,
    };
    await persistir(acesso, [{ gravar: daNota(copia) }, ...(await semPendente(acesso, id))]);
    indice.notas.set(id, copia);
    return copia;
  }

  /** A cópia desta nota que já tem exatamente este corpo: o pedido repetido não faz outra. */
  async function copiaIgual(indice: Indice, de: string, corpo: string) {
    for (const nota of indice.notas.values()) {
      if (nota.copia_de !== de || nota.excluida_em !== null || nota.soma !== nota.copia_soma) {
        continue;
      }
      if (fechado(nota.caminho)) continue;
      const lido = await lerOuNulo(nota.caminho);
      if (lido && lerArquivo(lido.texto).corpo === corpo) return nota;
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------
  // Comandos

  const conflitoGuardado = (copia: Nota, version: number | null): DecisaoDeFora => ({
    result: "conflict",
    code: "guardada_a_parte",
    message: `A nota foi mudada em outro programa. O seu texto foi guardado em "${nomeDe(copia)}".`,
    version,
    mudou: true,
  });

  async function criarNota(acesso: AcessoDaArea, pedido: PedidoDeFora, momento: Momento) {
    const campos = entradaDe(novaNota, pedido);
    if (!campos) return invalido();
    const lido = documentoDaTela(campos.content);
    if (!("documento" in lido)) return lido;
    const { title, notebook_id } = campos;
    if (!title.trim() && documentoVazio(lido.documento)) {
      return recusado(CODIGOS.notaVazia, "Escreva alguma coisa para guardar a nota.");
    }
    const corpo = markdownDoDocumento(lido.documento);
    if (corpo === null) return documentoInvalido();

    const { indice, nota: existente, texto } = await comArquivo(acesso, momento, pedido.entity_id);
    if (existente) {
      // Gravada antes de uma queda que levou o recibo.
      const igual = texto !== null && lerArquivo(texto).corpo === corpo;
      return igual ? aplicado(existente.versao, false) : invalido();
    }
    const caderno = notebook_id ? indice.cadernos.get(notebook_id) : undefined;
    if (notebook_id && !caderno) return cadernoIndisponivel();

    const id = pedido.entity_id;
    const noCabecalho = tituloNoCabecalho(title);
    const arquivo = escreverArquivo({
      cabecalho: [
        `id: ${id}`,
        `criada: ${momento.agora}`,
        ...(noCabecalho ? [`titulo: ${noCabecalho}`] : []),
      ],
      corpo,
      bom: false,
      crlf: false,
    });
    if (bytesDoTexto(arquivo) > LIMITE_DO_ARQUIVO) return notaGrande();
    const criado = await criarArquivo(
      indice,
      caderno?.pasta ?? "",
      nomeSeguro(title),
      async (caminho) =>
        (
          await gravarNota(acesso, momento, {
            id,
            caminho,
            destino: caminho,
            soma: null,
            texto: arquivo,
          })
        ).soma,
    );
    const nota: Nota = {
      id,
      versao: 1,
      caminho: criado.caminho,
      soma: criado.soma,
      bytes: bytesDoTexto(arquivo),
      titulo: tituloDoArquivo(lugarDe(criado.caminho).nome, noCabecalho ? title : null),
      primeira_linha: primeiraLinha(lido.documento),
      criada: momento.agora,
      alterada: momento.agora,
      arquivada: false,
      somente_leitura: null,
      excluida_em: null,
      copia_de: null,
      copia_versao: null,
      copia_soma: null,
    };
    await persistir(acesso, [{ gravar: daNota(nota) }, ...(await semPendente(acesso, id))]);
    return aplicado(1);
  }

  async function salvarNota(acesso: AcessoDaArea, pedido: PedidoDeFora, momento: Momento) {
    const campos = entradaDe(textoDaNota, pedido);
    if (!campos) return invalido();
    let documento: Documento | null = null;
    if (campos.content !== undefined) {
      const lido = documentoDaTela(campos.content);
      if (!("documento" in lido)) return lido;
      documento = lido.documento;
    }
    const corpoPedido = documento && markdownDoDocumento(documento);
    if (documento && corpoPedido === null) return documentoInvalido();
    const achada = await comArquivo(acesso, momento, pedido.entity_id);
    const { indice, nota, texto } = achada;
    // Com texto esperando, nada "já está gravado": o pedido tenta o arquivo de novo.
    const esperando = achada.destino !== undefined;

    if (!nota) {
      // Apagada por fora enquanto se escrevia: o texto não se perde.
      if (corpoPedido === null) return naoEncontrado();
      const repetida = await copiaIgual(indice, pedido.entity_id, corpoPedido);
      if (repetida) return conflitoGuardado(repetida, null);
      const copia = await criarCopia(acesso, momento, indice, {
        de: pedido.entity_id,
        versao: null,
        titulo: campos.title ?? sumidas.get(pedido.entity_id) ?? "",
        pasta: "",
        corpo: corpoPedido,
      });
      if (!("caminho" in copia)) return copia;
      ultimaCopia.set(pedido.entity_id, copia.id);
      return conflitoGuardado(copia, null);
    }
    if (nota.excluida_em !== null) return naoEncontrado();

    const titulo = campos.title ?? nota.titulo;
    const arquivo = texto === null ? null : lerArquivo(texto);
    const atual = arquivo && documentoDoMarkdown(arquivo.corpo);
    const mesmoCorpo = !documento || (atual !== null && mesmoDocumento(documento, atual));
    if (mesmoCorpo && titulo === nota.titulo && !esperando) return aplicado(nota.versao, false);

    if (pedido.observed_version !== nota.versao) {
      if (corpoPedido === null || mesmoCorpo) return desatualizado(nota.versao);
      const repetida = await copiaIgual(indice, nota.id, corpoPedido);
      if (repetida) return conflitoGuardado(repetida, nota.versao);
      const copia = await criarCopia(acesso, momento, indice, {
        de: nota.id,
        versao: null,
        titulo,
        pasta: pastaDe(nota),
        corpo: corpoPedido,
      });
      if (!("caminho" in copia)) return copia;
      ultimaCopia.set(nota.id, copia.id);
      return conflitoGuardado(copia, nota.versao);
    }
    if (!arquivo || !atual) return somenteLeitura();

    // O cabeçalho só ganha o que falta: o que é de outro programa passa como está.
    const guardado = campo(arquivo, "titulo");
    const nosso = guardado !== null && tituloDoArquivo(nomeDe(nota), guardado) === guardado;
    const noCabecalho = campos.title === undefined ? undefined : tituloNoCabecalho(titulo);
    const novo = comCampos(arquivo, {
      ...(campo(arquivo, "id") === null && { id: nota.id }),
      ...(campo(arquivo, "criada") === null && { criada: nota.criada }),
      ...(noCabecalho !== undefined && (noCabecalho !== null || nosso)
        ? { titulo: noCabecalho }
        : {}),
    });
    const conteudo = escreverArquivo({
      ...novo,
      corpo: mesmoCorpo ? arquivo.corpo : (corpoPedido as string),
    });
    if (bytesDoTexto(conteudo) > LIMITE_DO_ARQUIVO) return notaGrande();

    let destino = achada.destino ?? nota.caminho;
    if (titulo !== nota.titulo) {
      const ocupados = usados(indice, nota.id);
      const nome = nomeSeguro(titulo);
      for (let vez = 1; vez <= TENTATIVAS_DE_NOME; vez++) {
        destino = caminhoDe(pastaDe(nota), numerado(nome, vez));
        if (!ocupados.has(chaveDoCaminho(destino))) break;
      }
    }
    if (destino === nota.caminho && conteudo === texto && !esperando) {
      return aplicado(nota.versao, false);
    }
    const escrito = await gravarNota(acesso, momento, {
      id: nota.id,
      caminho: nota.caminho,
      soma: nota.soma,
      destino,
      texto: conteudo,
    });
    const partes = lerArquivo(conteudo);
    const depois: Nota = {
      ...nota,
      versao: nota.versao + 1,
      caminho: escrito.caminho,
      soma: escrito.soma,
      bytes: bytesDoTexto(conteudo),
      titulo: tituloDoArquivo(lugarDe(escrito.caminho).nome, campo(partes, "titulo")),
      primeira_linha: primeiraLinha(documento ?? atual),
      alterada: momento.agora,
    };
    await persistir(acesso, [{ gravar: daNota(depois) }, ...(await semPendente(acesso, nota.id))]);
    return aplicado(depois.versao);
  }

  /** O texto que a tela ainda tinha depois de um conflito: vai para a mesma cópia. */
  async function guardarVersaoDaNota(acesso: AcessoDaArea, pedido: PedidoDeFora, momento: Momento) {
    const campos = entradaDe(novaVersaoDaNota, pedido);
    if (!campos) return invalido();
    const lido = documentoDaTela(campos.content);
    if (!("documento" in lido)) return lido;
    const corpo = markdownDoDocumento(lido.documento);
    if (corpo === null) return documentoInvalido();
    const indice = await carregar(acesso);
    const { note_id, title } = campos;

    const intacta = (n: Nota | undefined) =>
      n &&
      n.excluida_em === null &&
      n.soma === n.copia_soma &&
      !n.somente_leitura &&
      !fechado(n.caminho)
        ? n
        : undefined;
    const copia =
      [...indice.notas.values()].find((n) => n.copia_versao === pedido.entity_id && intacta(n)) ??
      intacta(indice.notas.get(ultimaCopia.get(note_id) ?? ""));

    if (!copia) {
      if (await copiaIgual(indice, note_id, corpo)) return aplicado(1, false);
      const origem = indice.notas.get(note_id);
      const criada = await criarCopia(acesso, momento, indice, {
        de: note_id,
        versao: pedido.entity_id,
        titulo: title,
        pasta: origem ? pastaDe(origem) : "",
        corpo,
      });
      return "caminho" in criada ? aplicado(1) : criada;
    }

    const atual = await lerOuNulo(copia.caminho);
    if (atual?.soma !== copia.soma) {
      sujo = true;
      throw mudouNaPasta();
    }
    const arquivo = lerArquivo(atual.texto);
    const texto = escreverArquivo({ ...arquivo, corpo });
    if (bytesDoTexto(texto) > LIMITE_DO_ARQUIVO) return notaGrande();
    const mudou = arquivo.corpo !== corpo;
    const escrito = mudou
      ? await gravarNota(acesso, momento, {
          id: copia.id,
          caminho: copia.caminho,
          destino: copia.caminho,
          soma: copia.soma,
          texto,
        })
      : { soma: copia.soma };
    const depois: Nota = {
      ...copia,
      versao: copia.versao + (mudou ? 1 : 0),
      soma: escrito.soma,
      copia_soma: escrito.soma,
      copia_versao: pedido.entity_id,
      bytes: bytesDoTexto(texto),
      primeira_linha: primeiraLinha(lido.documento),
      alterada: mudou ? momento.agora : copia.alterada,
    };
    await persistir(acesso, [{ gravar: daNota(depois) }, ...(await semPendente(acesso, copia.id))]);
    return aplicado(1, mudou);
  }

  async function organizarNota(acesso: AcessoDaArea, pedido: PedidoDeFora, momento: Momento) {
    const campos = entradaDe(organizacaoDaNota, pedido);
    if (!campos) return invalido();
    const achada = await comArquivo(acesso, momento, pedido.entity_id);
    const { indice, nota, texto } = achada;
    if (!nota || nota.excluida_em !== null) return naoEncontrado();

    const caderno = campos.notebook_id ? indice.cadernos.get(campos.notebook_id) : undefined;
    if (campos.notebook_id && !caderno) return cadernoIndisponivel();
    const pasta = campos.notebook_id === undefined ? pastaDe(nota) : (caderno?.pasta ?? "");
    const vaiMudar = chaveDoCaminho(pasta) !== chaveDoCaminho(pastaDe(nota));
    const arquivar = campos.archived ?? nota.arquivada;
    if (!vaiMudar && arquivar === nota.arquivada) return aplicado(nota.versao, false);
    if (pedido.observed_version !== nota.versao) return desatualizado(nota.versao);

    let depois = nota;
    if (arquivar !== nota.arquivada) {
      if (texto === null) return somenteLeitura();
      const arquivo = lerArquivo(texto);
      const novo = comCampos(arquivo, {
        ...(campo(arquivo, "id") === null && { id: nota.id }),
        ...(campo(arquivo, "criada") === null && { criada: nota.criada }),
        arquivada: arquivar ? "true" : null,
      });
      const conteudo = escreverArquivo({
        ...novo,
        cabecalho: novo.cabecalho?.length ? novo.cabecalho : null,
      });
      if (bytesDoTexto(conteudo) > LIMITE_DO_ARQUIVO) return notaGrande();
      const escrito = await gravarNota(acesso, momento, {
        id: nota.id,
        caminho: nota.caminho,
        destino: achada.destino ?? nota.caminho,
        soma: nota.soma,
        texto: conteudo,
      });
      depois = {
        ...depois,
        caminho: escrito.caminho,
        soma: escrito.soma,
        bytes: bytesDoTexto(conteudo),
        arquivada: arquivar,
      };
      // O pendente sai antes da mudança de pasta: se ela falhar, o texto já está no arquivo.
      await persistir(acesso, [
        { gravar: daNota({ ...depois, versao: nota.versao + 1, alterada: momento.agora }) },
        ...(await semPendente(acesso, nota.id)),
      ]);
    }
    if (vaiMudar) {
      const caminho = await moverPara(indice, depois, pasta, nomeDe(depois), false);
      depois = {
        ...depois,
        caminho,
        titulo: tituloDoArquivo(
          lugarDe(caminho).nome,
          depois.titulo === nomeDe(nota) ? null : depois.titulo,
        ),
      };
    }
    depois = { ...depois, versao: nota.versao + 1, alterada: momento.agora };
    await persistir(acesso, [{ gravar: daNota(depois) }]);
    return aplicado(depois.versao);
  }

  /**
   * Grava o mesmo texto de novo, para a data do arquivo passar a ser a da exclusão: mover depois
   * não a muda. A nota só de leitura nunca é regravada, e o que a pasta não deixa gravar vai com
   * a data que tem: a da exclusão fica no índice.
   */
  async function datar(nota: Nota) {
    if (nota.somente_leitura) return;
    try {
      const lido = await porta.ler(nota.caminho);
      if (lido.soma !== nota.soma) throw mudouNaPasta();
      await porta.gravar(nota.caminho, lido.texto, lido.soma);
    } catch (erro) {
      if (!["invalido", "somente_leitura"].includes(codigoDe(erro) ?? "")) throw erro;
    }
  }

  /** Excluir move para `.excluidas/`, na mesma pasta. Nada é apagado sozinho. */
  async function excluirNota(acesso: AcessoDaArea, pedido: PedidoDeFora, momento: Momento) {
    const indice = await carregar(acesso);
    const nota = indice.notas.get(pedido.entity_id);
    if (!nota) return naoEncontrado();
    if (nota.excluida_em !== null) return aplicado(nota.versao, false);
    if (pedido.observed_version !== nota.versao) return desatualizado(nota.versao);
    await datar(nota);
    const caminho = await moverPara(indice, nota, pastaDe(nota), nomeDe(nota), true);
    const depois = { ...nota, caminho, excluida_em: momento.agora, versao: nota.versao + 1 };
    await persistir(acesso, [{ gravar: daNota(depois) }]);
    return aplicado(depois.versao);
  }

  async function restaurarNota(acesso: AcessoDaArea, pedido: PedidoDeFora, momento: Momento) {
    if (!entradaDe(restauracaoDeNota, pedido)) return invalido();
    const indice = await carregar(acesso);
    const nota = indice.notas.get(pedido.entity_id);
    if (!nota) return naoEncontrado();
    if (nota.excluida_em === null) return aplicado(nota.versao, false);
    if (pedido.observed_version !== nota.versao) return desatualizado(nota.versao);
    const pasta = pastaDe(nota);
    const caminho = await moverPara(indice, nota, pasta, nomeDe(nota), false);
    const depois = {
      ...nota,
      caminho,
      excluida_em: null,
      titulo: nota.titulo === nomeDe(nota) ? lugarDe(caminho).nome : nota.titulo,
      versao: nota.versao + 1,
      alterada: momento.agora,
    };
    const semCaderno = pasta && !cadernoDaPasta(indice, pasta);
    await persistir(acesso, [
      { gravar: daNota(depois) },
      ...(semCaderno
        ? [
            {
              gravar: doCaderno({
                id: idDoCaderno(pasta, new Set(indice.cadernos.keys())),
                versao: 1,
                pasta,
                nome: nomeDaPasta(pasta),
                criado: momento.agora,
              }),
            },
          ]
        : []),
    ]);
    return aplicado(depois.versao);
  }

  /** O único apagar de verdade, e só do que já estava excluído quando se pediu. */
  async function esvaziarNotasExcluidas(acesso: AcessoDaArea) {
    const indice = await carregar(acesso);
    const mudancas: Mudanca[] = [];
    for (const nota of indice.notas.values()) {
      if (nota.excluida_em === null || fechado(nota.caminho)) continue;
      try {
        await porta.apagar(nota.caminho, nota.soma);
      } catch (erro) {
        // Mudado por fora depois de excluído: fica.
        if (codigoDe(erro) === "arquivo_mudou") {
          sujo = true;
          continue;
        }
        // Bloqueada: fica, e não para as outras.
        if (codigoDe(erro) === "somente_leitura") continue;
        if (codigoDe(erro) !== "nao_encontrado") throw erro;
      }
      mudancas.push({ apagar: [NOTA, nota.id] });
    }
    await persistir(acesso, mudancas);
    return aplicado(null, mudancas.length > 0);
  }

  // ---------------------------------------------------------------------------------------------
  // Cadernos

  /** A primeira pasta livre, no índice e no disco: "Nome", "Nome 2"… */
  async function pastaLivre(
    indice: Indice,
    pai: string,
    nome: string,
    proprio?: Caderno,
  ): Promise<string> {
    const ocupadas = new Set(
      [...(await pastasNoMac()), ...[...indice.cadernos.values()].map((c) => c.pasta)].map(
        chaveDoCaminho,
      ),
    );
    // A pasta que está sendo renomeada não ocupa o próprio nome.
    if (proprio) ocupadas.delete(chaveDoCaminho(proprio.pasta));
    let pasta = "";
    for (let vez = 1; vez <= TENTATIVAS_DE_NOME; vez++) {
      pasta = [...(pai ? [pai] : []), numerado(nome, vez)].join("/");
      if (!ocupadas.has(chaveDoCaminho(pasta))) break;
    }
    return pasta;
  }

  /** Cria a pasta e o caderno dela. Uma queda retoma daqui, com o mesmo identificador. */
  async function abrirCaderno(
    acesso: AcessoDaArea,
    id: string,
    { pasta, nome, criado }: CamposDoCaderno,
  ) {
    try {
      await porta.criarPasta(pasta);
    } catch (erro) {
      // Já criada antes de a confirmação se perder.
      const jaExiste =
        codigoDe(erro) === "arquivo_mudou" &&
        (await pastasNoMac()).some((p) => chaveDoCaminho(p) === chaveDoCaminho(pasta));
      if (!jaExiste) {
        if (recusou(erro)) await persistir(acesso, [{ apagar: [CRIANDO, id] }]);
        throw erro;
      }
    }
    const indice = await carregar(acesso);
    await persistir(acesso, [
      // Uma leitura no meio do caminho pode ter achado a pasta como outro caderno.
      ...[...indice.cadernos.values()]
        .filter((c) => c.id !== id && chaveDoCaminho(c.pasta) === chaveDoCaminho(pasta))
        .map((c): Mudanca => ({ apagar: [CADERNO, c.id] })),
      { gravar: doCaderno({ id, versao: 1, pasta, nome, criado }) },
      { apagar: [CRIANDO, id] },
    ]);
  }

  async function criarCaderno(acesso: AcessoDaArea, pedido: PedidoDeFora, momento: Momento) {
    const campos = entradaDe(novoCaderno, pedido);
    if (!campos) return invalido();
    const indice = await carregar(acesso);
    const existente = indice.cadernos.get(pedido.entity_id);
    if (existente) {
      return existente.nome === campos.name ? aplicado(existente.versao, false) : invalido();
    }
    const novo: CamposDoCaderno = {
      pasta: await pastaLivre(indice, "", nomeSeguro(campos.name, "Caderno")),
      nome: campos.name,
      criado: momento.agora,
    };
    await persistir(acesso, [{ gravar: registro(CRIANDO, pedido.entity_id, 1, novo) }]);
    try {
      await abrirCaderno(acesso, pedido.entity_id, novo);
    } catch (erro) {
      concluido = false;
      throw erro;
    }
    return aplicado(1);
  }

  /** Renomeia a pasta, com tudo o que há nela. Só as maiúsculas passam por um nome do meio. */
  async function renomearPasta(de: string, para: string) {
    const noDisco = new Set((await pastasNoMac()).map((pasta) => pasta.normalize("NFC")));
    const ha = (pasta: string) => noDisco.has(pasta.normalize("NFC")) || fechado(pasta);
    const soMaiusculas = chaveDoCaminho(de) === chaveDoCaminho(para);
    const meio = `${de} (renomeando)`;
    if (ha(de)) {
      if (!soMaiusculas) return porta.renomearPasta(de, ultimaDe(para));
      await porta.renomearPasta(de, ultimaDe(meio));
      return porta.renomearPasta(meio, ultimaDe(para));
    }
    if (soMaiusculas && ha(meio)) return porta.renomearPasta(meio, ultimaDe(para));
    // Sem a pasta antiga e sem a nova, ela saiu por fora.
    if (!ha(para)) throw mudouNaPasta();
  }

  /**
   * Renomeia o caderno e acerta o índice. As excluídas ficam fora da pasta e mudam uma a uma.
   * Uma queda retoma daqui.
   */
  async function moverCaderno(
    acesso: AcessoDaArea,
    id: string,
    { de, para, nome, criado, versao }: Renome,
  ): Promise<number> {
    try {
      await renomearPasta(de, para);
    } catch (erro) {
      if (recusou(erro)) {
        sujo = true;
        await persistir(acesso, [{ apagar: [RENOME, id] }]);
      }
      throw erro;
    }

    const indice = await carregar(acesso);
    const fundo = de.split("/").length;
    /** Onde fica agora o que estava em `pasta`. Nulo: não era deste caderno. */
    const levada = (pasta: string) => {
      const partes = pasta.split("/");
      const raiz = partes.slice(0, fundo).join("/");
      if (chaveDoCaminho(raiz) !== chaveDoCaminho(de)) return null;
      return [para, ...partes.slice(fundo)].join("/");
    };

    for (const nota of [...indice.notas.values()]) {
      const pasta = levada(pastaDe(nota));
      if (pasta === null) continue;
      const excluida = nota.excluida_em !== null;
      let caminho = caminhoDe(pasta, nomeDe(nota), excluida);
      if (excluida) {
        // Sem acesso, fica onde está.
        if (fechado(nota.caminho)) continue;
        // O Mac não separa maiúsculas: a pasta das excluídas é a mesma.
        if (chaveDoCaminho(caminho) === chaveDoCaminho(nota.caminho)) continue;
        try {
          caminho = await moverPara(indice, nota, pasta, nomeDe(nota), true);
        } catch (erro) {
          // Mudada por fora ou bloqueada: fica onde está, e a próxima leitura a encontra.
          const fica = ["arquivo_mudou", "nao_encontrado", "somente_leitura"];
          if (!fica.includes(codigoDe(erro) ?? "")) throw erro;
          sujo = true;
          continue;
        }
      }
      const depois = { ...nota, caminho };
      indice.notas.set(nota.id, depois);
      await persistir(acesso, [{ gravar: daNota(depois) }]);
    }

    const mudancas: Mudanca[] = [];
    for (const caderno of indice.cadernos.values()) {
      if (caderno.id === id) continue;
      const pasta = levada(caderno.pasta);
      // Uma leitura no meio do caminho pode ter achado a pasta nova como outro caderno.
      if (chaveDoCaminho(caderno.pasta) === chaveDoCaminho(para)) {
        mudancas.push({ apagar: [CADERNO, caderno.id] });
      } else if (pasta !== null) {
        const depois = { ...caderno, pasta, nome: nomeDaPasta(pasta), versao: caderno.versao + 1 };
        mudancas.push({ gravar: doCaderno(depois) });
      }
    }
    const nova = Math.max(indice.cadernos.get(id)?.versao ?? 0, versao) + 1;
    await persistir(acesso, [
      ...mudancas,
      { gravar: doCaderno({ id, versao: nova, pasta: para, nome, criado }) },
      { apagar: [RENOME, id] },
    ]);
    return nova;
  }

  async function renomearCaderno(acesso: AcessoDaArea, pedido: PedidoDeFora) {
    const campos = entradaDe(novoCaderno, pedido);
    if (!campos) return invalido();
    const indice = await carregar(acesso);
    const caderno = indice.cadernos.get(pedido.entity_id);
    if (!caderno) return naoEncontrado();

    // A ponte renomeia no mesmo lugar: em "Pai / Filho" muda só a última pasta.
    const pai = caderno.pasta.split("/").slice(0, -1).join("/");
    const prefixo = pai ? `${nomeDaPasta(pai)} / ` : "";
    const ultimo = campos.name.startsWith(prefixo)
      ? campos.name.slice(prefixo.length)
      : campos.name;
    const nome = `${prefixo}${ultimo}`;
    if (caderno.nome === nome) return aplicado(caderno.versao, false);
    if (pedido.observed_version !== caderno.versao) return desatualizado(caderno.versao);

    const pasta = await pastaLivre(indice, pai, nomeSeguro(ultimo, "Caderno"), caderno);
    if (pasta === caderno.pasta) {
      const depois = { ...caderno, nome, versao: caderno.versao + 1 };
      await persistir(acesso, [{ gravar: doCaderno(depois) }]);
      return aplicado(depois.versao);
    }
    const renome: Renome = {
      de: caderno.pasta,
      para: pasta,
      nome,
      criado: caderno.criado,
      versao: caderno.versao,
    };
    await persistir(acesso, [{ gravar: registro(RENOME, caderno.id, 1, renome) }]);
    try {
      return aplicado(await moverCaderno(acesso, caderno.id, renome));
    } catch (erro) {
      concluido = false;
      throw erro;
    }
  }

  /**
   * Tira a pasta do caderno que já não tem notas. Falso: ela ainda tem outra coisa dentro e fica,
   * porque a ponte nunca apaga o que não é nota.
   */
  async function removerPasta(pasta: string): Promise<boolean> {
    try {
      await porta.removerPasta(pasta);
    } catch (erro) {
      if (codigoDe(erro) === "invalido") return false;
      // Já tinha saído.
      const ainda = (await pastasNoMac()).some((p) => chaveDoCaminho(p) === chaveDoCaminho(pasta));
      if (ainda || fechado(pasta)) throw erro;
    }
    return true;
  }

  async function excluirCaderno(acesso: AcessoDaArea, pedido: PedidoDeFora, momento: Momento) {
    const campos = entradaDe(exclusaoDeCaderno, pedido);
    if (!campos) return invalido();
    const indice = await carregar(acesso);
    const caderno = indice.cadernos.get(pedido.entity_id);
    if (!caderno) return aplicado(null, false);
    const destino = campos.notes_to;
    const outro = indice.cadernos.get(destino);
    if (destino !== "quick" && destino !== "trash" && (!outro || outro.id === caderno.id)) {
      return cadernoIndisponivel();
    }
    const chave = chaveDoCaminho(caderno.pasta);
    for (const nota of [...indice.notas.values()]) {
      if (chaveDoCaminho(pastaDe(nota)) !== chave) continue;
      if (nota.excluida_em !== null && fechado(nota.caminho)) continue;
      const excluir = destino === "trash" || nota.excluida_em !== null;
      const saiAgora = excluir && nota.excluida_em === null;
      if (saiAgora) await datar(nota);
      const caminho = await moverPara(indice, nota, outro?.pasta ?? "", nomeDe(nota), excluir);
      const depois = {
        ...nota,
        caminho,
        excluida_em: excluir ? (nota.excluida_em ?? momento.agora) : null,
        versao: nota.versao + (saiAgora ? 1 : 0),
      };
      indice.notas.set(nota.id, depois);
      await persistir(acesso, [{ gravar: daNota(depois) }]);
    }
    const versao = caderno.versao + 1;
    if (!(await removerPasta(caderno.pasta))) {
      await persistir(acesso, [{ gravar: doCaderno({ ...caderno, versao }) }]);
      const conflito: DecisaoDeFora = {
        result: "conflict",
        code: "pasta_mantida",
        message:
          "O caderno continua porque a pasta ainda tem outros arquivos ou pastas. As notas dele já saíram.",
        version: versao,
        mudou: true,
      };
      return conflito;
    }
    await persistir(acesso, [{ apagar: [CADERNO, caderno.id] }]);
    return aplicado(versao);
  }

  // ---------------------------------------------------------------------------------------------
  // Consultas

  /**
   * Como `comArquivo`, mas a nota que não se lê abre só para leitura. Um comando não: falha, e o
   * texto dele espera.
   */
  async function paraMostrar(acesso: AcessoDaArea, momento: Momento, id: string) {
    try {
      return { ...(await comArquivo(acesso, momento, id)), fechada: false };
    } catch (erro) {
      const indice = await carregar(acesso);
      const nota = indice.notas.get(id);
      if (!nota || !(ilegivel(erro) || fechado(nota.caminho))) throw erro;
      return { indice, nota, texto: null, fechada: true };
    }
  }

  async function nota(acesso: AcessoDaArea, momento: Momento, id: string) {
    const { indice, nota: achada, texto, fechada } = await paraMostrar(acesso, momento, id);
    if (!achada || achada.excluida_em !== null) return null;
    let conteudo: string | null = null;
    let motivo = achada.somente_leitura ?? (fechada ? "markdown" : null);
    let lido = texto;
    if (motivo) {
      try {
        lido = (await porta.ler(achada.caminho)).texto;
      } catch (erro) {
        if (!ilegivel(erro) && codigoDe(erro) !== "nao_encontrado") throw erro;
      }
    }
    if (lido !== null) {
      const arquivo = lerArquivo(lido);
      const documento = motivo ? null : documentoDoMarkdown(arquivo.corpo);
      motivo ??= documento ? null : "markdown";
      conteudo = conteudoDe(arquivo, documento);
    }
    const resposta = leituras.nota(linhas(indice, new Map([[id, conteudo]])), { id });
    // Com o caminho, a tela abre o arquivo em outro app: o título pode não ser o nome dele.
    const parada = motivo && { somente_leitura: motivo, caminho: achada.caminho };
    return resposta && { ...resposta, ...parada };
  }

  function excluidas(indice: Indice): NotasExcluidas {
    const todas = [...indice.notas.values()]
      .flatMap((n) => (n.excluida_em === null ? [] : [{ ...n, excluida_em: n.excluida_em }]))
      .sort((a, b) => b.excluida_em.localeCompare(a.excluida_em) || a.id.localeCompare(b.id));
    return {
      items: todas.slice(0, LIMITES.lista).map((n) => ({
        id: n.id,
        version: n.versao,
        title: n.titulo,
        first_line: n.primeira_linha,
        deleted_at: n.excluida_em,
        notebook_name: pastaDe(n)
          ? (cadernoDaPasta(indice, pastaDe(n))?.nome ?? nomeDaPasta(pastaDe(n)))
          : null,
        notebook_deleted: false,
      })),
      mais: todas.length > LIMITES.lista,
    };
  }

  function consulta<T>(
    entrada: Validador<T>,
    responder: (acesso: AcessoDaArea, entrada: T, momento: Momento) => Promise<unknown>,
  ): ConsultaDeFora {
    return {
      entrada,
      responder: (acesso, lida, momento) =>
        naFila(async () => {
          await preparar(acesso, momento);
          return responder(acesso, lida as T, momento);
        }),
    };
  }

  function comando(
    tipo: string,
    executar: (
      acesso: AcessoDaArea,
      pedido: PedidoDeFora,
      momento: Momento,
    ) => Promise<DecisaoDeFora>,
  ): ComandoDeFora {
    return {
      tipo,
      executar: (acesso, pedido, momento) =>
        naFila(async () => {
          await preparar(acesso, momento);
          try {
            return await executar(acesso, pedido, momento);
          } catch (erro) {
            const codigo = codigoDe(erro);
            if (codigo !== "arquivo_mudou" && codigo !== "nao_encontrado") throw erro;
            // A pasta mudou no meio: o reenvio encontra o índice em dia.
            sujo = true;
            throw mudouNaPasta();
          }
        }),
    };
  }

  return {
    consultas: {
      cadernos: consulta(semEntrada, async (acesso) =>
        leituras.cadernos(linhas(await carregar(acesso))),
      ),
      notas: consulta(filtroDeNotas, async (acesso, filtro) =>
        leituras.notas(linhas(await carregar(acesso)), filtro as Record<string, string>),
      ),
      nota: consulta(notaPedida, (acesso, { id }, momento) => nota(acesso, momento, id)),
      notasExcluidas: consulta(semEntrada, async (acesso) => excluidas(await carregar(acesso))),
      versoesDaNota: consulta(notaPedida, async (acesso, { id }, momento) => {
        const lida = (await nota(acesso, momento, id)) as { content: string | null } | null;
        const indice = await carregar(acesso);
        return leituras.versoesDaNota(linhas(indice, new Map([[id, lida?.content ?? null]])), {
          id,
        });
      }),
      sobrasDeVersoes: consulta(semEntrada, async () => ({ items: [] })),
    },
    comandos: {
      criarNota: comando("nota", criarNota),
      salvarNota: comando("nota", salvarNota),
      organizarNota: comando("nota", organizarNota),
      excluirNota: comando("nota", excluirNota),
      // Desfazer a criação também só move: o arquivo fica em Excluídas.
      desfazerCriacaoDeNota: comando("nota", excluirNota),
      restaurarNota: comando("nota", restaurarNota),
      esvaziarNotasExcluidas: comando("nota", esvaziarNotasExcluidas),
      criarCaderno: comando("caderno", criarCaderno),
      renomearCaderno: comando("caderno", renomearCaderno),
      excluirCaderno: comando("caderno", excluirCaderno),
      guardarVersaoDaNota: comando("versao_de_nota", guardarVersaoDaNota),
    },
  };
}
