/** O que uma migração não pode fazer: tudo o que o código anterior talvez ainda use. */
import type { Comando, Palavra } from "./sql.ts";

export interface Recusa {
  linha: number;
  motivo: string;
}

const PAPEIS_DO_SERVICO = ["app_service", "app_person", "app_worker"];

const eh = (palavra: Palavra | undefined, texto: string) =>
  palavra !== undefined && !palavra.citada && palavra.texto === texto;

/** A posição em que a sequência de palavras começa, ou -1. */
function achar(comando: Comando, ...sequencia: string[]): number {
  return comando.findIndex((_, i) => sequencia.every((texto, j) => eh(comando[i + j], texto)));
}

/** Lê um nome, com ou sem esquema, pulando `if exists`, `if not exists` e `only`. */
function nomeEm(comando: Comando, inicio: number): { nome: string; fim: number } {
  let i = inicio;
  while (["if", "not", "exists", "only"].some((texto) => eh(comando[i], texto))) i += 1;
  let nome = comando[i]?.texto ?? "";
  while (eh(comando[i + 1], ".")) {
    nome += `.${comando[i + 2]?.texto ?? ""}`;
    i += 2;
  }
  return { nome: nome.replace(/^public\./, ""), fim: i + 1 };
}

/** As ações de um `ALTER TABLE`, separadas pelas vírgulas fora de parênteses. */
function acoes(comando: Comando): Comando[] {
  const partes: Comando[] = [[]];
  let fundo = 0;
  for (const palavra of comando) {
    if (eh(palavra, "(")) fundo += 1;
    if (eh(palavra, ")")) fundo -= 1;
    if (fundo === 0 && eh(palavra, ",")) partes.push([]);
    else partes.at(-1)?.push(palavra);
  }
  return partes.filter((parte) => parte.length);
}

/**
 * `EXECUTE` também dá permissão e liga gatilho. Fora disso, roda um texto montado na hora, que
 * ninguém lê antes.
 */
function executaTexto(comando: Comando, posicao: number): boolean {
  const depois = comando[posicao + 1];
  const tem = (texto: string) => achar(comando, texto) >= 0;
  if (eh(depois, "on")) return !tem("grant") && !tem("revoke");
  if (eh(depois, "function") || eh(depois, "procedure")) return !tem("trigger");
  return true;
}

function julgarAcao(acao: Comando, tabelaNova: boolean): string | null {
  const [verbo, segunda] = acao;
  const semPar = (palavra: Palavra | undefined) =>
    ["constraint", "check", "foreign", "unique", "primary", "exclude"].some((t) => eh(palavra, t));

  if (eh(verbo, "alter")) {
    const resto = acao.slice(eh(segunda, "column") ? 3 : 2);
    if (eh(resto[0], "type") || (eh(resto[0], "set") && eh(resto[1], "data"))) {
      return "troca o tipo de uma coluna";
    }
    if (achar(acao, "set", "not", "null") >= 0) return "passa a exigir valor em uma coluna";
  }
  if (!eh(verbo, "add") || tabelaNova) return null;

  if (semPar(segunda)) {
    const unica = ["unique", "primary", "exclude"].some((t) => achar(acao, t) >= 0);
    if (unica) return "cria unicidade em tabela que já existe";
    if (achar(acao, "not", "valid") < 0) {
      return "cria regra em tabela que já existe sem as duas etapas (NOT VALID, depois VALIDATE)";
    }
    return null;
  }

  const tem = (...sequencia: string[]) => achar(acao, ...sequencia) >= 0;
  const preenchida = tem("default") || tem("generated") || tem("serial") || tem("bigserial");
  if ((tem("not", "null") || tem("primary", "key")) && !preenchida) {
    return "cria coluna obrigatória sem valor padrão";
  }
  // Coluna nova vazia não se repete. Com o mesmo padrão em toda linha, sim.
  if ((tem("unique") || tem("primary", "key")) && tem("default") && !tem("generated")) {
    return "cria unicidade em coluna que nasce com valor repetido";
  }
  return null;
}

export function julgar(comandos: Comando[]): Recusa[] {
  const novas = new Set<string>();
  const comPolitica = new Set<string>();
  for (const comando of comandos) {
    const tabela = achar(comando, "table");
    if (eh(comando[0], "create") && tabela >= 0) novas.add(nomeEm(comando, tabela + 1).nome);
    const politica = achar(comando, "create", "policy");
    if (politica >= 0) comPolitica.add(nomeEm(comando, achar(comando, "on") + 1).nome);
  }

  const recusas: Recusa[] = [];
  const recusar = (palavra: Palavra | undefined, motivo: string) => {
    if (palavra) recusas.push({ linha: palavra.linha, motivo });
  };

  for (const comando of comandos) {
    comando.forEach((palavra, i) => {
      const depois = comando[i + 1];
      if (eh(palavra, "drop")) {
        if (eh(depois, "not") && eh(comando[i + 2], "null")) return;
        if (eh(depois, "policy")) {
          const alvo = nomeEm(comando, achar(comando, "on") + 1).nome;
          if (!comPolitica.has(alvo)) recusar(palavra, "retira uma política sem criar outra");
          return;
        }
        recusar(palavra, "apaga");
      } else if (palavra.corpoEntreAspas) {
        recusar(palavra, "bloco DO escrito entre aspas, que não é conferido");
      } else if (eh(palavra, "execute") && executaTexto(comando, i)) {
        recusar(palavra, "executa SQL montado em texto, que não dá para conferir");
      } else if (eh(palavra, "rename")) recusar(palavra, "renomeia");
      else if (eh(palavra, "delete") && eh(depois, "from")) recusar(palavra, "apaga linhas");
      else if (eh(palavra, "truncate")) {
        const permissaoOuGatilho = ["grant", ",", "before", "after", "or"];
        if (!permissaoOuGatilho.some((texto) => eh(comando[i - 1], texto))) {
          recusar(palavra, "apaga as linhas de uma tabela");
        }
      }
    });

    const alterar = achar(comando, "alter", "table");
    if (alterar >= 0) {
      const { nome, fim } = nomeEm(comando, alterar + 2);
      for (const acao of acoes(comando.slice(fim))) {
        const motivo = julgarAcao(acao, novas.has(nome));
        if (motivo) recusar(acao[0], motivo);
      }
    }

    const indice = achar(comando, "create", "unique", "index");
    if (indice >= 0 && !novas.has(nomeEm(comando, achar(comando, "on") + 1).nome)) {
      recusar(comando[indice], "cria índice único em tabela que já existe");
    }

    if (eh(comando[0], "revoke")) {
      const de = achar(comando, "from");
      if (comando.slice(de + 1).some(({ texto }) => PAPEIS_DO_SERVICO.includes(texto))) {
        recusar(comando[0], "retira permissão de um papel do serviço");
      }
    }
  }
  return recusas;
}
