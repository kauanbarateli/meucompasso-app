/**
 * A trava de alvo. Nenhum comando tem ambiente padrão: o nome é escrito duas vezes, e os
 * endereços e os segredos precisam ter a impressão anotada em `infra/ambientes`. A conferência
 * acontece antes de qualquer conexão, e nada do que foi conferido aparece.
 *
 * `node infra/publicacao/alvo.ts --impressao` mostra a impressão de `BANCO_MIGRADOR_URL`.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface Ambiente {
  nome: string;
  origem: string;
  /** O endereço de quem envia os e-mails da conta. É público, e não entra na busca de segredos. */
  remetente?: string;
  /** Há provedor de verdade neste ambiente: a publicação exige `EMAIL_SEGREDO`. */
  enviaEmail?: boolean;
  regiao: string;
  /** `null` enquanto o banco não existe: nada é publicado nele. */
  impressaoDoBanco: string | null;
  /** Um resumo por segredo sorteado; `null` enquanto não foram sorteados. */
  impressoesDosSegredos?: Record<string, string> | null;
  /** O identificador do projeto, que não é segredo. Sem ele não se publica na Vercel. */
  projetoNaVercel?: string | null;
  /** Só recebe versão que já foi ao ar e passou na conferência neste outro ambiente. */
  depoisDe?: string;
}

export interface Alvo {
  ambiente: Ambiente;
  /** Endereço de quem migra. Só o passo de migração o usa. */
  migrador: string;
  /** Tudo o que o serviço publicado recebe. */
  servico: Record<string, string>;
}

/** O que o projeto sorteia para cada ambiente, e anota pela impressão. */
export const SEGREDOS_SORTEADOS = [
  "SESSAO_SEGREDO",
  "RECIBO_CHAVE",
  "CRON_SECRET",
  "SAUDE_SEGREDO",
];
/** Exigido só onde há envio de verdade. Vai como `número:segredo`, e a impressão é do atual. */
export const SEGREDO_DO_EMAIL = "EMAIL_SEGREDO";
/**
 * Cifra o que as conexões guardam, como a chave do ClickUp: sem ele, publicado, ninguém conecta.
 * Vai como `número:base64`, a primeira é a atual, e a impressão é dela (ADR 0034).
 */
export const SEGREDO_DAS_CONEXOES = "CONEXOES_CHAVES";
const CHAVES_DAS_CONEXOES =
  /^[1-9]\d{0,5}:([A-Za-z0-9+/]{43}=)(,[1-9]\d{0,5}:[A-Za-z0-9+/]{43}=)*$/;
/**
 * Configuração que não é sorteada e que o serviço recebe quando quem publica a tem. Sem ela o
 * serviço sobe e fica fechado para contas novas (`cadastroAberto`).
 */
export const CONFIGURACAO_DO_SERVICO = [
  "RESPONSAVEL_PELOS_DADOS",
  "CONTATO_PARA_DADOS",
  "CADASTRO_ABERTO",
  "CADASTRO_SO_PARA",
  "CABECALHO_DE_REDE",
  "AGENDADOR",
  "BUSCA_DE_CAPAS",
  "OPEN_LIBRARY_CONTATO",
];
/**
 * O armazenamento dos arquivos vai inteiro ou não vai: sem ele o serviço sobe e os arquivos ficam
 * indisponíveis. O endereço, a região e o nome do bucket não são segredo; as duas credenciais são.
 */
export const ENDERECO_DO_ARMAZENAMENTO = [
  "ARMAZENAMENTO_ORIGEM",
  "ARMAZENAMENTO_REGIAO",
  "ARMAZENAMENTO_BUCKET",
];
export const CREDENCIAIS_DO_ARMAZENAMENTO = [
  "ARMAZENAMENTO_CHAVE",
  "ARMAZENAMENTO_SEGREDO",
  "ARMAZENAMENTO_REMOCAO_CHAVE",
  "ARMAZENAMENTO_REMOCAO_SEGREDO",
];
/** 32 bytes sorteados, na escrita mais curta: base64url. */
export const BYTES_DO_SEGREDO = 32;
const TAMANHO_MINIMO = 43;

/** Servidor, porta e base, sem usuário nem senha. A conexão compartilhada do Neon conta como a direta. */
export function impressaoDoBanco(endereco: string): string {
  if (!URL.canParse(endereco)) return "endereço inválido";
  const { hostname, port, pathname } = new URL(endereco);
  const servidor = hostname.toLowerCase().replace(/^([^.]+)-pooler\./, "$1.");
  return createHash("sha256")
    .update(`${servidor}:${port || 5432}${pathname}`)
    .digest("hex");
}

/**
 * O nome e o ambiente entram no resumo: a impressão anotada em um ambiente não serve ao outro,
 * nem a de um segredo a outro. O prefixo diz que aquilo é resumo, e não o segredo.
 */
export const impressaoDoSegredo = (nome: string, ambiente: string, valor: string): string =>
  `sha256:${createHash("sha256").update(`${nome}:${ambiente}:${valor}`).digest("hex")}`;

export function carregarAmbientes(pasta: string): Map<string, Ambiente> {
  const ambientes = new Map<string, Ambiente>();
  const impressoes = new Set<string>();
  const dosSegredos = new Set<string>();
  const projetos = new Set<string>();
  for (const arquivo of readdirSync(pasta).filter((nome) => nome.endsWith(".json"))) {
    const ambiente: Ambiente = JSON.parse(readFileSync(join(pasta, arquivo), "utf8"));
    const { impressaoDoBanco: impressao } = ambiente;
    if (impressao && impressoes.has(impressao)) {
      throw new Error("Recusado: dois ambientes apontam para o mesmo banco.");
    }
    if (impressao) impressoes.add(impressao);
    const { projetoNaVercel: projeto } = ambiente;
    if (projeto && projetos.has(projeto)) {
      throw new Error("Recusado: dois ambientes publicam no mesmo projeto da Vercel.");
    }
    if (projeto) projetos.add(projeto);
    // O nome e o ambiente entram no resumo: duas impressões iguais são cópia de uma na outra.
    for (const dele of Object.values(ambiente.impressoesDosSegredos ?? {})) {
      if (dosSegredos.has(dele)) {
        throw new Error("Recusado: há a mesma impressão de segredo em dois lugares.");
      }
      dosSegredos.add(dele);
    }
    ambientes.set(ambiente.nome, ambiente);
  }
  return ambientes;
}

/** O valor não entra em mensagem nenhuma. */
function conferirSegredo({
  nome,
  valor,
  ambiente,
  ambientes,
}: {
  nome: string;
  valor: string;
  ambiente: Ambiente;
  ambientes: Map<string, Ambiente>;
}) {
  if (valor.length < TAMANHO_MINIMO) {
    throw new Error(`Recusado: ${nome} é curto demais. Sorteie com infra/publicacao/sortear.ts.`);
  }
  const anotada = ambiente.impressoesDosSegredos?.[nome];
  if (!anotada) {
    throw new Error(
      `Recusado: ${ambiente.nome} ainda não tem a impressão de ${nome} em infra/ambientes.`,
    );
  }
  // Antes de comparar com o esperado: o mesmo valor anotado nos dois também não passa.
  for (const outro of ambientes.values()) {
    if (outro.nome === ambiente.nome) continue;
    const dele = Object.entries(outro.impressoesDosSegredos ?? {}).some(
      ([outroNome, impressao]) => impressaoDoSegredo(outroNome, outro.nome, valor) === impressao,
    );
    if (dele) throw new Error(`Recusado: ${nome} é um segredo de ${outro.nome}.`);
  }
  if (impressaoDoSegredo(nome, ambiente.nome, valor) !== anotada) {
    throw new Error(`Recusado: ${nome} não é o de ${ambiente.nome}: a impressão não bate.`);
  }
}

export function travar({
  pedido,
  ambientes,
  variaveis,
}: {
  pedido: { alvo?: string | undefined; confirmar?: string | undefined };
  ambientes: Map<string, Ambiente>;
  variaveis: NodeJS.ProcessEnv;
}): Alvo {
  const nomes = [...ambientes.keys()].sort().join(" ou ");
  const ambiente = ambientes.get(pedido.alvo ?? "");
  if (!ambiente) throw new Error(`Recusado: escreva --alvo ${nomes}. Não há alvo padrão.`);
  if (pedido.confirmar !== ambiente.nome) {
    throw new Error(`Recusado: confirme escrevendo --confirmar ${ambiente.nome}.`);
  }
  if (!ambiente.impressaoDoBanco) {
    throw new Error(`Recusado: ${ambiente.nome} ainda não tem banco em infra/ambientes.`);
  }

  const exigir = (nome: string): string => {
    const valor = variaveis[nome];
    if (!valor) throw new Error(`Recusado: falta a variável de ambiente ${nome}.`);
    // Espaço ou quebra de linha copiados junto mudam o segredo sem ninguém ver.
    if (valor !== valor.trim()) {
      throw new Error(`Recusado: ${nome} tem espaço ou quebra de linha nas pontas.`);
    }
    return valor;
  };
  // Produção aberta sem a lista seria cadastro para qualquer pessoa.
  if (
    ambiente.nome === "producao" &&
    variaveis.CADASTRO_ABERTO === "sim" &&
    !variaveis.CADASTRO_SO_PARA
  ) {
    throw new Error("Recusado: a produção não abre o cadastro sem CADASTRO_SO_PARA.");
  }
  const migrador = exigir("BANCO_MIGRADOR_URL");
  const endereco = exigir("BANCO_SERVICO_URL");
  const segredos = Object.fromEntries(SEGREDOS_SORTEADOS.map((nome) => [nome, exigir(nome)]));
  const servico: Record<string, string> = { BANCO_SERVICO_URL: endereco, ...segredos };

  const enderecos = {
    BANCO_MIGRADOR_URL: migrador,
    BANCO_SERVICO_URL: endereco,
  };
  for (const [nome, endereco] of Object.entries(enderecos)) {
    if (impressaoDoBanco(endereco) !== ambiente.impressaoDoBanco) {
      throw new Error(`Recusado: alvo ${ambiente.nome}, impressão não bate em ${nome}.`);
    }
  }
  if (/^[^.]+-pooler\./.test(new URL(migrador).hostname)) {
    throw new Error("Recusado: a migração usa a conexão direta, e não a compartilhada.");
  }
  for (const [nome, valor] of Object.entries(segredos)) {
    conferirSegredo({ nome, valor, ambiente, ambientes });
  }
  const chaves = exigir(SEGREDO_DAS_CONEXOES);
  const [, chaveAtual] = CHAVES_DAS_CONEXOES.exec(chaves) ?? [];
  if (!chaveAtual) {
    throw new Error(`Recusado: ${SEGREDO_DAS_CONEXOES} não está como número:base64.`);
  }
  conferirSegredo({ nome: SEGREDO_DAS_CONEXOES, valor: chaveAtual, ambiente, ambientes });
  servico[SEGREDO_DAS_CONEXOES] = chaves;
  for (const nome of CONFIGURACAO_DO_SERVICO) {
    // O fluxo entrega vazio o que não foi gravado: aí a variável não vai.
    if (variaveis[nome]) servico[nome] = exigir(nome);
  }
  // Uma sem a outra subiria com a busca de capas desligada, sem ninguém saber (ADR 0147).
  if (servico.BUSCA_DE_CAPAS || servico.OPEN_LIBRARY_CONTATO) {
    exigir("BUSCA_DE_CAPAS");
    exigir("OPEN_LIBRARY_CONTATO");
  }
  const armazenamento = [...ENDERECO_DO_ARMAZENAMENTO, ...CREDENCIAIS_DO_ARMAZENAMENTO];
  if (armazenamento.some((nome) => variaveis[nome])) {
    for (const nome of armazenamento) servico[nome] = exigir(nome);
  }
  if (ambiente.enviaEmail) {
    const valor = exigir(SEGREDO_DO_EMAIL);
    const [, doAtual] = /^[1-9]\d?:([^,\s]+)(,[1-9]\d?:[^,\s]+)*$/.exec(valor) ?? [];
    if (!doAtual) throw new Error(`Recusado: ${SEGREDO_DO_EMAIL} não está como número:segredo.`);
    conferirSegredo({ nome: SEGREDO_DO_EMAIL, valor: doAtual, ambiente, ambientes });
    servico[SEGREDO_DO_EMAIL] = valor;
  }
  const publicos = {
    APP_ORIGEM: ambiente.origem,
    ...(ambiente.remetente && { EMAIL_REMETENTE: ambiente.remetente }),
  };
  return { ambiente, migrador, servico: { ...servico, ...publicos } };
}

if (import.meta.main && process.argv[2] === "--impressao") {
  const endereco = process.env.BANCO_MIGRADOR_URL;
  if (!endereco) throw new Error("Falta a variável de ambiente BANCO_MIGRADOR_URL.");
  console.log(impressaoDoBanco(endereco));
}
