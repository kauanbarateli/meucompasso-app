/**
 * Lê o SQL só o bastante para julgar uma migração: comandos, palavras e a linha de cada uma.
 * Comentário e texto entre aspas não viram palavra. O corpo de um bloco `DO` é código, porque
 * roda durante a migração; o de uma função só roda depois. Um `DO` com o corpo entre aspas
 * simples também roda, e não é lido: fica marcado, para ser recusado.
 */
export interface Palavra {
  /** Palavra solta em minúsculas; nome entre aspas como foi escrito. */
  texto: string;
  /** Nome entre aspas nunca é palavra reservada. */
  citada: boolean;
  linha: number;
  /** O corpo de um `DO` escrito como texto, que não é lido. */
  corpoEntreAspas?: boolean;
}

export type Comando = Palavra[];

const TRECHOS =
  /(--[^\n]*)|(\/\*)|([eE]'(?:[^'\\]|\\.|'')*')|('(?:[^']|'')*')|("(?:[^"]|"")*")|(\$(?:[A-Za-z_]\w*)?\$)|([A-Za-z_À-ɏ][\w$À-ɏ]*)|(\n)|([(),;.])|(\S)/y;

export function lerComandos(sql: string, primeiraLinha = 1): Comando[] {
  const comandos: Comando[] = [];
  let atual: Comando = [];
  let linha = primeiraLinha;
  let posicao = 0;

  const contar = (trecho: string) => trecho.split("\n").length - 1;
  const fechar = () => {
    if (atual.length) comandos.push(atual);
    atual = [];
  };

  while (posicao < sql.length) {
    TRECHOS.lastIndex = posicao;
    const achado = TRECHOS.exec(sql);
    if (!achado) {
      posicao += 1;
      continue;
    }
    posicao = TRECHOS.lastIndex;
    const [trecho, , bloco, comEscape, texto, nome, cifrao, palavra, quebra, sinal] = achado;

    if (quebra) linha += 1;
    else if (bloco) {
      // Comentário de bloco se aninha no Postgres.
      let fundo = 1;
      while (fundo && posicao < sql.length) {
        const par = sql.slice(posicao, posicao + 2);
        if (par === "/*" || par === "*/") {
          fundo += par === "/*" ? 1 : -1;
          posicao += 2;
        } else {
          if (sql[posicao] === "\n") linha += 1;
          posicao += 1;
        }
      }
    } else if (comEscape || texto) {
      // `DO LANGUAGE 'plpgsql' $$…$$` tem o nome da linguagem entre aspas, e não o corpo.
      if (atual[0]?.texto === "do" && atual.at(-1)?.texto !== "language") {
        atual.push({ texto: "", citada: true, linha, corpoEntreAspas: true });
      }
      linha += contar(trecho);
    } else if (nome) {
      atual.push({ texto: nome.slice(1, -1).replaceAll('""', '"'), citada: true, linha });
    } else if (cifrao) {
      const fim = sql.indexOf(cifrao, posicao);
      const corpo = sql.slice(posicao, fim === -1 ? sql.length : fim);
      if (atual[0]?.texto === "do") {
        fechar();
        comandos.push(...lerComandos(corpo, linha));
      }
      linha += contar(corpo);
      posicao = fim === -1 ? sql.length : fim + cifrao.length;
    } else if (palavra) atual.push({ texto: palavra.toLowerCase(), citada: false, linha });
    else if (sinal === ";") fechar();
    else if (sinal) atual.push({ texto: sinal, citada: false, linha });
  }
  fechar();
  return comandos;
}
