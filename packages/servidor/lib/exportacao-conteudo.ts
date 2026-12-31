import { createHash } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import type { Fuso, Instante } from "@app/base/tempo";
import type { ArmazenamentoDeArquivos } from "@app/conectores/armazenamento";
import { sql } from "kysely";
import type { Banco } from "../banco.ts";
import { type FonteDaExportacao, lerPaginasDaParte, nomeDeRegistro } from "../exportacao-dados.ts";
import type { Contexto, LeitorDeConta, LeituraDaCopia } from "../modulo.ts";
import type { FragmentosDeTar } from "./exportacao-fragmentos.ts";
import { leituras, paginaDeArquivo, paginaDeLeitura } from "./exportacao-leitura.ts";

interface AmbienteDoRetrato {
  banco: Banco;
  conta: LeitorDeConta;
  titular: Id;
  agora(): Instante;
}

export function noRetrato<T>(ambiente: AmbienteDoRetrato, ler: (contexto: Contexto) => Promise<T>) {
  return ambiente.banco.comoPessoa(
    ambiente.titular,
    async (banco) => {
      // O retrato é somente leitura: todas as páginas e arquivos precisam do mesmo instante.
      // O volume não tem teto de duração medido; 10 minutos limitam a retenção do retrato.
      await sql`SET LOCAL transaction_timeout = '10min'`.execute(banco);
      const conta = await ambiente.conta.ler(banco, ambiente.titular);
      if (!conta) throw new Error("Conta da exportação ausente.");
      return ler({ banco, titular: ambiente.titular, fuso: conta.fuso, agora: ambiente.agora() });
    },
    { retrato: true },
  );
}

const REGISTROS_POR_PAGINA = 100;

export async function montarRegistros(
  escrita: FragmentosDeTar,
  fonte: FonteDaExportacao,
  ambiente: AmbienteDoRetrato,
  etapa: number,
  vincular: (contexto: Contexto, objetos: readonly string[]) => Promise<ReadonlySet<string>>,
  avisar: (campo: string) => void,
) {
  return noRetrato(ambiente, async (contexto) => {
    const { modulo } = fonte;
    let ordem = 0;
    const titulos = leituras(fonte);
    const paginas = new Map(
      Object.entries(titulos).map(
        ([tipo, leitura]) =>
          [
            tipo,
            {
              pagina: paginaDeLeitura(escrita, leitura, contexto.fuso, 1, avisar),
              vinculos: Object.entries(leitura.campos)
                .filter(([, campo]) => campo.formato === "arquivo-da-copia")
                .map(([nome]) => nome),
            },
          ] as const,
      ),
    );
    const registrarPagina = async (tipo: string, linhas: readonly object[]) => {
      const leitura = paginas.get(tipo);
      if (!leitura && paginas.size) throw new Error(`Tipo da cópia sem rótulos: ${modulo}.${tipo}`);

      const objetos = new Set<string>();
      if (leitura?.vinculos.length) {
        for (const linha of linhas) {
          const campos = linha as Record<string, unknown>;
          for (const campo of leitura.vinculos) {
            const objeto = campos[campo];
            if (typeof objeto === "string") objetos.add(objeto);
          }
        }
      }
      const vinculados = objetos.size ? await vincular(contexto, [...objetos]) : new Set<string>();

      for (const linha of linhas) {
        const nome = `${etapa + 1}-${++ordem}`;
        await escrita.texto(
          `dados/${nome}.json`,
          JSON.stringify({ modulo, tipo, registro: linha }),
        );
        if (!leitura) continue;
        const exibido: Record<string, unknown> = { ...linha };
        for (const campo of leitura.vinculos) {
          const objeto = exibido[campo];
          exibido[campo] = typeof objeto === "string" && vinculados.has(objeto) ? objeto : null;
        }
        await leitura.pagina.adicionar(exibido);
      }
    };

    const retratos: { tipo: string; contagem: number }[] = [];
    if (fonte.modo === "paginado") {
      const parte = fonte.parte;
      const contagem = await lerPaginasDaParte(parte, contexto, REGISTROS_POR_PAGINA, (linhas) =>
        registrarPagina(parte.tipo, linhas),
      );
      retratos.push({ tipo: parte.tipo, contagem });
    } else {
      const dados = await fonte.exportar(contexto);
      if (!dados || typeof dados !== "object" || Array.isArray(dados))
        throw new Error("Formato de exportação inválido.");
      for (const [tipo, valor] of Object.entries(dados)) {
        if (!nomeDeRegistro(tipo)) throw new Error("Tipo de exportação inválido.");
        const linhas = valor == null ? [] : Array.isArray(valor) ? valor : [valor];
        for (let inicio = 0; inicio < linhas.length; inicio += REGISTROS_POR_PAGINA) {
          const pagina = linhas.slice(inicio, inicio + REGISTROS_POR_PAGINA);
          if (pagina.some((linha) => !linha || typeof linha !== "object"))
            throw new Error("Registro de exportação inválido.");
          await registrarPagina(tipo, pagina);
        }
        retratos.push({ tipo, contagem: linhas.length });
      }
    }
    for (const { pagina } of paginas.values()) await pagina.concluir();
    await escrita.texto(
      `retratos/${etapa + 1}.json`,
      JSON.stringify({ modulo, instante: contexto.agora, tipos: retratos }),
    );
    return ordem;
  });
}

export interface VersaoDaCopia {
  id: string;
  version_id: string;
  storage_key: string;
  name: string;
  media_type: string;
  created_at: string;
  size: string;
  sha256: string;
  current: boolean;
}

export const leituraDosArquivos: LeituraDaCopia = {
  titulo: "Arquivos",
  arquivo: "arquivos",
  omitir: ["versao"],
  campos: {
    nome: { rotulo: "Nome" },
    formato: {
      rotulo: "Formato",
      codigos: ["image/png", "image/jpeg", "application/pdf"],
      valores: { "image/png": "Imagem PNG", "image/jpeg": "Imagem JPEG", "application/pdf": "PDF" },
    },
    atual: { rotulo: "Versão atual" },
    versao_criada_em: { rotulo: "Versão enviada em", formato: "instante" },
    disponibilidade: {
      rotulo: "Disponibilidade",
      codigos: ["guardado", "versao_anterior_indisponivel", "excluido_durante_montagem"],
      valores: {
        guardado: "Guardado",
        versao_anterior_indisponivel: "Versão anterior indisponível",
        excluido_durante_montagem: "Excluído durante a montagem",
      },
    },
    arquivos: { rotulo: "Arquivos da versão", formato: "arquivos" },
    retrato: { rotulo: "Conferido em", formato: "instante" },
    id: { rotulo: "Identificador" },
  },
};

const extensoes: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "application/pdf": "pdf",
};

async function copiarArquivo(
  versao: VersaoDaCopia,
  fluxo: ReadableStream<Uint8Array>,
  escrita: FragmentosDeTar,
  limitePorArquivo: number,
) {
  const leitor = fluxo.getReader();
  const tamanho = Number(versao.size);
  const extensao = extensoes[versao.media_type] ?? "bin";
  const nome = versao.name
    .replace(/\.[^.]*$/, "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 36)
    .replace(/^-+|-+$/g, "");
  const base = `arquivos/${nome || "arquivo"}-${versao.version_id}.${extensao}`;
  const hash = createHash("sha256");
  let saldo = new Uint8Array();
  const nomes: string[] = [];
  try {
    if (!Number.isSafeInteger(tamanho) || tamanho < 1)
      throw new Error("Tamanho de arquivo inválido.");
    async function* ler(trecho: number): AsyncGenerator<Uint8Array> {
      while (trecho > 0) {
        if (!saldo.length) {
          const parte = await leitor?.read();
          if (!parte || parte.done) break;
          saldo = Uint8Array.from(parte.value);
        }
        const bloco = saldo.subarray(0, trecho);
        saldo = saldo.subarray(bloco.length);
        trecho -= bloco.length;
        hash.update(bloco);
        yield bloco;
      }
    }
    let faltam = tamanho;
    while (faltam > 0) {
      const bytes = Math.min(faltam, limitePorArquivo);
      const nome = tamanho > limitePorArquivo ? `${base}.${nomes.length + 1}` : base;
      await escrita.entrada(nome, bytes, ler(bytes));
      nomes.push(nome);
      faltam -= bytes;
    }
    if (saldo.length || !(await leitor.read()).done || hash.digest("hex") !== versao.sha256)
      throw new Error("Arquivo diverge da versão guardada.");
    return nomes;
  } finally {
    await leitor.cancel().catch(() => {});
    leitor.releaseLock();
  }
}

export async function montarArquivos(
  escrita: FragmentosDeTar,
  armazenamento: ArmazenamentoDeArquivos,
  situacaoDaVersao: (versao: VersaoDaCopia) => Promise<{
    estado: "guardada" | "removida" | "excluida";
    nomeAtual?: string;
  }>,
  avisar: (campo: string) => void,
  versoes: readonly VersaoDaCopia[],
  fuso: Fuso,
  agora: Date,
  primeiraPagina: number,
  terminou: boolean,
) {
  const pagina = paginaDeLeitura(escrita, leituraDosArquivos, fuso, primeiraPagina, avisar);
  let excluidas = 0;
  for (const versao of versoes) {
    let situacao = await situacaoDaVersao(versao);
    let nomes: string[] = [];
    if (situacao.estado === "guardada") {
      let fluxo: ReadableStream<Uint8Array> | null = null;
      try {
        fluxo = await armazenamento.ler(versao.storage_key);
      } catch (erro) {
        situacao = await situacaoDaVersao(versao);
        if (situacao.estado === "guardada") throw erro;
      }
      if (fluxo) nomes = await copiarArquivo(versao, fluxo, escrita, escrita.limiteDaEntrada);
      else {
        if (situacao.estado === "guardada") situacao = await situacaoDaVersao(versao);
        if (situacao.estado === "guardada") throw new Error("Arquivo ausente no armazenamento.");
      }
    }
    const detalhe = versao.current
      ? paginaDeLeitura(
          escrita,
          {
            ...leituraDosArquivos,
            arquivo: paginaDeArquivo(versao.id),
          },
          fuso,
          1,
          avisar,
        )
      : null;
    if (situacao.estado === "excluida") {
      excluidas++;
      if (detalhe) {
        await detalhe.adicionar({ disponibilidade: "excluido_durante_montagem" });
        await detalhe.concluir();
      }
      continue;
    }
    const registro = {
      id: versao.id,
      versao: versao.version_id,
      nome: versao.name,
      formato: versao.media_type,
      atual: versao.current,
      disponibilidade: nomes.length ? "guardado" : "versao_anterior_indisponivel",
      arquivos: nomes,
      retrato: agora,
    };
    const nome = `arquivo-${versao.version_id}`;
    await escrita.texto(`dados/${nome}.json`, JSON.stringify(registro));
    const legivel = {
      ...registro,
      nome: situacao.nomeAtual ?? registro.nome,
      versao_criada_em: versao.created_at,
    };
    await pagina.adicionar(legivel);
    if (detalhe) {
      await detalhe.adicionar(legivel);
      await detalhe.concluir();
    }
  }
  await pagina.concluir(!terminou);
  return { proximaPagina: pagina.proximaPagina(), excluidas };
}
