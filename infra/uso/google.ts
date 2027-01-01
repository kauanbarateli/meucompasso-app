/**
 * `pnpm uso:google`: as chaves do Google de verdade no ambiente de uso. São pedidas no terminal,
 * guardadas na pasta do ambiente e entregues só ao serviço.
 *
 * - **Ameaça:** o segredo do cliente aparecer no histórico do terminal, num registro, numa
 *   mensagem de erro ou numa cópia levada para fora da pasta.
 * - **Limite:** o arquivo é do usuário (0600). Quem já roda como ele lê o arquivo e o ambiente do
 *   processo do serviço, como com os outros segredos da pasta.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

/**
 * O que o Google de verdade só faz com chave própria, desligada por padrão. A lista é fechada: o
 * arquivo da pasta não põe outra variável no serviço.
 */
export const OPCIONAIS = [
  {
    variavel: "GOOGLE_AGENDA_ESCRITA",
    pergunta: "Criar, alterar e excluir eventos na sua agenda, quando você confirmar?",
    escopo: "https://www.googleapis.com/auth/calendar.events.owned",
  },
  {
    variavel: "GOOGLE_GMAIL_LEITURA",
    pergunta: "Ler o seu Gmail, para pesquisar e abrir mensagens?",
    escopo: "https://www.googleapis.com/auth/gmail.readonly",
  },
  {
    variavel: "GOOGLE_GMAIL_ENVIO",
    pergunta:
      "Atualize antes o app do Mac: o antigo não confirma envio de verdade. Enviar mensagens pelo seu Gmail, quando você confirmar?",
    escopo: "https://www.googleapis.com/auth/gmail.send",
    // Sem ler, um envio que ficou sem resposta não tem como ser conferido.
    depende: "GOOGLE_GMAIL_LEITURA",
  },
  {
    variavel: "GOOGLE_CONTATOS_FOTOS",
    pergunta: "Mostrar a foto de quem participa dos eventos, a partir dos seus contatos?",
    escopo: "https://www.googleapis.com/auth/contacts.readonly",
  },
] as const;

export interface ChavesDoGoogle {
  cliente: string;
  segredo: string;
  /** Variáveis das opções que a pessoa ligou. */
  ligar: string[];
}

const CLIENTE = /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/;
const SEGREDO = /^[A-Za-z0-9_-]{16,200}$/;

const arquivoDoGoogle = (pasta: string) => join(pasta, "google.json");

/** Uma frase para a pessoa. Nunca leva o que ela digitou nem o que o arquivo tem. */
export class RecusaDoGoogle extends Error {}

export function lerChavesDoGoogle(pasta: string): ChavesDoGoogle | null {
  const arquivo = arquivoDoGoogle(pasta);
  if (!existsSync(arquivo)) return null;
  try {
    const { cliente, segredo, ligar } = JSON.parse(readFileSync(arquivo, "utf8"));
    if (CLIENTE.test(cliente) && SEGREDO.test(segredo)) {
      const ligadas = OPCIONAIS.filter(({ variavel }) => ligar?.includes(variavel));
      return { cliente, segredo, ligar: ligadas.map(({ variavel }) => variavel) };
    }
  } catch {
    // A mensagem do leitor de JSON repete um pedaço do conteúdo, que aqui é o segredo.
  }
  throw new RecusaDoGoogle(
    `O arquivo ${arquivo} não pôde ser entendido. Rode \`pnpm uso:google --remover\` e ligue de novo.`,
  );
}

function guardarChavesDoGoogle(pasta: string, chaves: ChavesDoGoogle) {
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const arquivo = arquivoDoGoogle(pasta);
  // Sobra de um comando cortado teria o modo dela, e não o desta gravação.
  rmSync(`${arquivo}.novo`, { force: true });
  writeFileSync(`${arquivo}.novo`, JSON.stringify(chaves), { mode: 0o600 });
  renameSync(`${arquivo}.novo`, arquivo);
}

/** Os endereços de retorno que o serviço manda ao Google, como têm de estar cadastrados lá. */
export const retornosDoGoogle = (origem: string): string[] =>
  ["/api/conexoes/google/retorno", "/api/conexoes/google/seletor/retorno"].map(
    (caminho) => new URL(caminho, origem).href,
  );

/** Uma linha do terminal; `null` quando a pessoa desiste. Escondida, nada do digitado aparece. */
export function perguntarNoTerminal(
  pergunta: string,
  escondido: boolean,
  entrada: NodeJS.ReadableStream = process.stdin,
  saida: NodeJS.WritableStream = process.stdout,
): Promise<string | null> {
  let mudo = false;
  const filtro = new Writable({
    write(parte, _codificacao, pronto) {
      if (!mudo) saida.write(parte);
      pronto();
    },
  });
  const leitor = createInterface({ input: entrada, output: filtro, terminal: true });
  const desistencia = new AbortController();
  leitor.once("SIGINT", () => desistencia.abort());
  leitor.once("close", () => desistencia.abort());
  const resposta = new Promise<string | null>((resolver) => {
    desistencia.signal.addEventListener("abort", () => resolver(null));
    leitor.once("line", (linha) => {
      // O que foi colado junto, depois do primeiro Enter, ainda chega aqui: não vai para a tela.
      mudo = true;
      resolver(linha.trim());
    });
  });
  saida.write(pergunta);
  // A pergunta já saiu; daqui em diante, o que o leitor escreveria é o eco.
  mudo = escondido;
  return resposta.finally(() => {
    if (escondido) saida.write("\n");
    leitor.close();
  });
}

interface Comando {
  pasta: string;
  origem: string;
  argumentos: readonly string[];
  /** Há uma pessoa num terminal para responder. */
  terminal: boolean;
  perguntar(pergunta: string, escondido: boolean): Promise<string | null>;
  dizer(frase: string): void;
}

async function responder({ perguntar }: Comando, pergunta: string, escondido: boolean) {
  const resposta = await perguntar(pergunta, escondido);
  if (resposta === null) throw new RecusaDoGoogle("Cancelado. Nada mudou.");
  return resposta;
}

/** `true` quando as chaves mudaram e o serviço precisa ser religado. */
export async function comandoDoGoogle(comando: Comando): Promise<boolean> {
  const { pasta, origem, argumentos, terminal, dizer } = comando;
  if (argumentos.length === 1 && argumentos[0] === "--remover") {
    const arquivo = arquivoDoGoogle(pasta);
    // A sobra de um comando cortado também tem as chaves, e vai embora de qualquer jeito.
    rmSync(`${arquivo}.novo`, { force: true });
    if (!existsSync(arquivo)) {
      dizer("O Google já é o simulado.");
      return false;
    }
    if (!terminal) throw new RecusaDoGoogle("Rode num terminal: apagar pede a sua confirmação.");
    dizer(
      "Apagar as chaves não retira o acesso no Google: conta sua ainda conectada continua autorizada lá e passa a pedir reconexão aqui. Para retirar, desconecte-a antes em Ajustes, ou use https://myaccount.google.com/permissions",
    );
    const confirma = await responder(comando, "Apagar agora? [s/N] ", false);
    if (!/^s(im)?$/i.test(confirma)) {
      dizer("Nada mudou.");
      return false;
    }
    rmSync(arquivo);
    dizer("Chaves do Google apagadas: volta o simulador.");
    return true;
  }
  if (argumentos.length > 0) {
    throw new RecusaDoGoogle(
      "A chave não vai por argumento: ficaria no histórico do terminal. Rode só `pnpm uso:google`, ou `pnpm uso:google --remover`. Se o segredo foi colado ali, gere outro no Google.",
    );
  }
  if (!terminal) {
    throw new RecusaDoGoogle("Rode num terminal: as chaves são coladas nele, e não vêm de fora.");
  }

  const cliente = await responder(comando, "ID do cliente do Google: ", false);
  if (!CLIENTE.test(cliente)) {
    // Este campo aparece na tela: se o que entrou nele foi o segredo, a pessoa precisa saber.
    if (cliente.split(/\s+/).some((parte) => SEGREDO.test(parte))) {
      throw new RecusaDoGoogle(
        "Isso parece o segredo, e ele ficou na tela. Limpe a janela. Nada mudou.",
      );
    }
    throw new RecusaDoGoogle(
      "Isso não é um ID de cliente: ele termina em .apps.googleusercontent.com. Nada mudou.",
    );
  }
  const segredo = await responder(
    comando,
    "Segredo do cliente (não aparece ao colar; depois, Enter): ",
    true,
  );
  if (!SEGREDO.test(segredo)) {
    throw new RecusaDoGoogle(
      "Isso não tem o formato de um segredo de cliente: copie-o inteiro, sem espaços. Nada mudou.",
    );
  }
  const ligadas: (typeof OPCIONAIS)[number][] = [];
  for (const opcional of OPCIONAIS) {
    if ("depende" in opcional && !ligadas.some((o) => o.variavel === opcional.depende)) continue;
    const resposta = await responder(comando, `${opcional.pergunta} [s/N] `, false);
    if (/^s(im)?$/i.test(resposta)) ligadas.push(opcional);
  }
  guardarChavesDoGoogle(pasta, { cliente, segredo, ligar: ligadas.map((o) => o.variavel) });

  dizer("Chaves guardadas na pasta do ambiente, só para o seu usuário.");
  dizer("No Google, o cliente (tipo Aplicativo da Web) precisa ter estes endereços de retorno:");
  for (const endereco of retornosDoGoogle(origem)) dizer(endereco);
  if (ligadas.length > 0) {
    dizer("Acrescente no Google os escopos do que você ligou:");
    for (const { escopo } of ligadas) dizer(escopo);
    dizer("A permissão nova é pedida na tela, na primeira vez que você usar.");
  }
  dizer(
    "Conta do Google simulado já conectada passa a pedir reconexão, e nada dela vai ao Google. Ela não é uma conta sua: desconecte-a em Ajustes e conecte a verdadeira.",
  );
  return true;
}
