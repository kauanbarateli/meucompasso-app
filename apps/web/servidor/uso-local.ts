/**
 * O ambiente de uso (`infra/uso`): a versão de produção servida só nesta máquina, com os
 * simuladores ligados.
 *
 * - **Ameaça:** um serviço publicado aceitar login, e-mail ou arquivo de mentira.
 * - **Limite:** precisa de `USO_LOCAL=1`, de um endereço desta máquina e de um banco desta
 *   máquina, os três. Faltando um, a variável não faz nada, e a compilação de produção a recusa.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MensagemDeEmail, ProvedorDeEmail } from "@app/conectores/email";
import { bancoEmCasa, emCasa } from "./casa.ts";

type Ambiente = Readonly<Record<string, string | undefined>>;

const tudoEmCasa = (ambiente: Ambiente, origem: string | undefined) =>
  emCasa(origem) && bancoEmCasa(ambiente.BANCO_SERVICO_URL);

export function usoLocal(ambiente: Ambiente = process.env, origem = ambiente.APP_ORIGEM): boolean {
  return ambiente.USO_LOCAL === "1" && tudoEmCasa(ambiente, origem);
}

/**
 * Se o que o serviço manda por e-mail chega a algum lugar: publicado, ainda não há provedor, e
 * nenhuma tela ou resposta promete mensagem. `EMAIL_SIMULADO` liga o provedor de faz de conta no
 * roteiro de navegador, com a mesma trava e a mesma recusa dos arquivos simulados.
 */
export const enviaEmail = (ambiente: Ambiente = process.env): boolean =>
  ambiente.NODE_ENV !== "production" ||
  usoLocal(ambiente) ||
  (ambiente.EMAIL_SIMULADO === "1" && tudoEmCasa(ambiente, ambiente.APP_ORIGEM));

/**
 * O armazenamento de mentira, sozinho: o roteiro de navegador precisa dele sem e-mail nem Cofre.
 * A mesma trava do ambiente de uso, e a mesma recusa na compilação de produção.
 */
export function arquivosSimulados(ambiente: Ambiente, origem: string | undefined): boolean {
  return (
    usoLocal(ambiente, origem) ||
    (ambiente.ARQUIVOS_SIMULADOS === "1" && tudoEmCasa(ambiente, origem))
  );
}

/** Troca de uma vez, para quem lê nunca achar metade, e só o dono lê. */
function gravar(caminho: string, conteudo: Uint8Array | string) {
  const novo = `${caminho}.novo`;
  writeFileSync(novo, conteudo, { mode: 0o600 });
  renameSync(novo, caminho);
}

/** Os arquivos do Drive simulado em disco: parar e subir não os perde. */
export function objetosNoDisco(pasta: string) {
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const caminho = (chave: string) => {
    if (!/^[A-Za-z0-9_-]+$/.test(chave)) throw new Error("Chave inválida.");
    return join(pasta, chave);
  };
  const ler = (chave: string): Uint8Array | undefined => {
    try {
      return new Uint8Array(readFileSync(caminho(chave)));
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw erro;
    }
  };
  return {
    get: ler,
    has: (chave: string) => ler(chave) !== undefined,
    set: (chave: string, bytes: Uint8Array) => gravar(caminho(chave), bytes),
    delete: (chave: string) => rmSync(caminho(chave), { force: true }),
  };
}

/** Quantas mensagens ficam na caixa: as mais antigas saem. */
const GUARDADAS = 100;

export interface EmailGuardado {
  quando: string;
  para: string;
  assunto: string;
  texto: string;
  link?: string;
  codigo?: string;
}

/** A mais nova primeiro. Sem caixa ainda, vazia. */
export function lerCaixa(pasta: string): EmailGuardado[] {
  try {
    return JSON.parse(readFileSync(join(pasta, "caixa.json"), "utf8")) as EmailGuardado[];
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw erro;
  }
}

/** O link de uma mensagem vale como senha: o arquivo só o dono lê. */
export function guardarEmail(
  mensagem: MensagemDeEmail,
  ambiente: Ambiente = process.env,
  agora = new Date(),
) {
  if (!ambiente.USO_PASTA) return;
  const { para, assunto, texto } = mensagem;
  const nova: EmailGuardado = {
    quando: agora.toISOString(),
    para,
    assunto,
    texto,
    ...("link" in mensagem && { link: mensagem.link }),
    ...("codigo" in mensagem && { codigo: mensagem.codigo }),
  };
  mkdirSync(ambiente.USO_PASTA, { recursive: true, mode: 0o700 });
  gravar(
    join(ambiente.USO_PASTA, "caixa.json"),
    JSON.stringify([nova, ...lerCaixa(ambiente.USO_PASTA)].slice(0, GUARDADAS)),
  );
}

/** O provedor de e-mail desta máquina: o mesmo simulador, que além disso guarda em disco. */
export function comCaixaEmDisco(provedor: ProvedorDeEmail): ProvedorDeEmail {
  return {
    async enviar(mensagem, envio): Promise<void> {
      await provedor.enviar(mensagem, envio);
      guardarEmail(mensagem);
    },
  };
}
