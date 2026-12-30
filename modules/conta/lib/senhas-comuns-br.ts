/**
 * Senhas comuns no Brasil que a lista do pacote não traz: uma palavra, um nome, um time ou um
 * mês seguido de 123 a 123456, dois dígitos ou um ano, ou a mesma palavra repetida. As palavras
 * foram escritas aqui, à mão, e não copiadas de lista de terceiro. Só no servidor.
 */

const PALAVRAS = [
  "abacaxi",
  "acesso",
  "admin",
  "amizade",
  "amor",
  "atlético",
  "bahia",
  "bemvindo",
  "bola",
  "botafogo",
  "brasil",
  "brasileiro",
  "cachorro",
  "chocolate",
  "coração",
  "corinthians",
  "cruzeiro",
  "curitiba",
  "deus",
  "dinheiro",
  "entrar",
  "escola",
  "esperança",
  "estrela",
  "família",
  "felicidade",
  "flamengo",
  "flor",
  "fluminense",
  "fortaleza",
  "futebol",
  "gatinho",
  "grêmio",
  "internacional",
  "jesus",
  "liberdade",
  "mengão",
  "mengo",
  "minhasenha",
  "mudar",
  "mudarsenha",
  "natal",
  "palmeiras",
  "princesa",
  "recife",
  "riodejaneiro",
  "santos",
  "saopaulo",
  "saudade",
  "senha",
  "sistema",
  "sucesso",
  "teste",
  "timão",
  "trabalho",
  "trocar",
  "trocarsenha",
  "usuario",
  "vasco",
  "verdão",
  "vitória",
];

const NOMES = [
  "adriana",
  "aline",
  "amanda",
  "ana",
  "anaclara",
  "analuiza",
  "andré",
  "antonia",
  "antônio",
  "arthur",
  "beatriz",
  "bernardo",
  "bruna",
  "bruno",
  "camila",
  "carlos",
  "daniel",
  "davi",
  "eduardo",
  "fábio",
  "felipe",
  "fernanda",
  "fernando",
  "francisca",
  "francisco",
  "gabriel",
  "gabriela",
  "guilherme",
  "gustavo",
  "heitor",
  "helena",
  "isabela",
  "jéssica",
  "joão",
  "joãopedro",
  "josé",
  "júlia",
  "juliana",
  "larissa",
  "laura",
  "leonardo",
  "letícia",
  "lucas",
  "luciana",
  "luiz",
  "manoel",
  "manuela",
  "márcia",
  "marcelo",
  "marcos",
  "maria",
  "mariaclara",
  "mariana",
  "mateus",
  "matheus",
  "miguel",
  "patrícia",
  "paulo",
  "pedro",
  "rafael",
  "raimundo",
  "rodrigo",
  "sandra",
  "sofia",
  "valentina",
  "vanessa",
  "vinicius",
];

const TIMES = [
  "américamineiro",
  "athletico",
  "atleticomineiro",
  "avaí",
  "bragantino",
  "ceará",
  "chapecoense",
  "colorado",
  "coritiba",
  "criciúma",
  "cuiabá",
  "figueirense",
  "galo",
  "galodoido",
  "goiás",
  "guarani",
  "joinville",
  "juventude",
  "náutico",
  "palmeirense",
  "flamenguista",
  "corintiano",
  "paysandu",
  "pontepreta",
  "portuguesa",
  "remo",
  "santacruz",
  "saopaulino",
  "sport",
  "tricolor",
  "vascaino",
  "vilanova",
];

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

const MAIS_NOMES = [
  "alessandra",
  "alexandre",
  "alice",
  "andréa",
  "andreia",
  "angela",
  "augusto",
  "bárbara",
  "bianca",
  "caio",
  "carolina",
  "caroline",
  "catarina",
  "cecilia",
  "césar",
  "claudia",
  "claudio",
  "cristiane",
  "cristina",
  "danilo",
  "débora",
  "denise",
  "diego",
  "diogo",
  "douglas",
  "edson",
  "elaine",
  "eliane",
  "emanuel",
  "emilly",
  "enzo",
  "érica",
  "fabiana",
  "fabiano",
  "fátima",
  "flávia",
  "flávio",
  "geovana",
  "giovana",
  "giovanna",
  "henrique",
  "igor",
  "isaac",
  "isabel",
  "isabella",
  "isadora",
  "ivan",
  "jaqueline",
  "jorge",
  "josefa",
  "julio",
  "kaique",
  "karina",
  "katia",
  "kevin",
  "lais",
  "lara",
  "leandro",
  "livia",
  "lorena",
  "lorenzo",
  "luan",
  "luana",
  "lucia",
  "luis",
  "luiza",
  "luzia",
  "marcela",
  "márcio",
  "marina",
  "mário",
  "marta",
  "mauricio",
  "melissa",
  "michele",
  "mônica",
  "murilo",
  "natalia",
  "nathalia",
  "nicolas",
  "nicole",
  "otávio",
  "pâmela",
  "priscila",
  "rafaela",
  "raquel",
  "renan",
  "renata",
  "renato",
  "ricardo",
  "rita",
  "roberta",
  "roberto",
  "rogério",
  "ronaldo",
  "rosana",
  "rosângela",
  "samuel",
  "sebastião",
  "sergio",
  "silvana",
  "silvia",
  "simone",
  "sophia",
  "sueli",
  "talita",
  "tatiana",
  "thais",
  "thiago",
  "tiago",
  "vagner",
  "valéria",
  "vera",
  "victor",
  "vitor",
  "viviane",
  "wagner",
  "wesley",
  "william",
  "yasmin",
  "yuri",
  "anajulia",
  "mariaeduarda",
  "joãovitor",
  "joãogabriel",
  "pedrohenrique",
  "luizhenrique",
  "anabeatriz",
  "mariavitória",
];

const ANOS = Array.from({ length: 2035 - 1950 + 1 }, (_, i) => String(1950 + i));
const DOIS_DIGITOS = Array.from({ length: 100 }, (_, i) => String(i).padStart(2, "0"));
const FINAIS = ["123", "1234", "12345", "123456", ...DOIS_DIGITOS, ...ANOS];

/** Quem tem acento entra com e sem ele. */
const escritas = (base: string) => [base, base.normalize("NFD").replace(/\p{M}/gu, "")];

const BASES: ReadonlySet<string> = new Set(
  [...PALAVRAS, ...NOMES, ...MAIS_NOMES, ...TIMES, ...MESES].flatMap(escritas),
);

/** As trocas de letra por sinal ou número que quem adivinha senha já tenta. */
const TROCAS: Record<string, string> = { "@": "a", "0": "o", "1": "i", "!": "i", "3": "e", $: "s" };
const TROCADOS = /[@01!3$]/g;
const SINAIS_NO_COMECO = /^[^\p{L}\p{N}]*/u;
const SINAIS_NO_FIM = /[^\p{L}\p{N}]*$/u;
const SINAIS = /[^\p{L}\p{N}]/gu;

const semTrocas = (texto: string) => texto.replace(TROCADOS, (sinal) => TROCAS[sinal] ?? sinal);

/** A mesma palavra conhecida, duas vezes ou mais, sem nada no meio. */
function ehRepetida(texto: string): boolean {
  for (let tamanho = 1; tamanho * 2 <= texto.length; tamanho++) {
    const palavra = texto.slice(0, tamanho);
    if (BASES.has(palavra) && palavra.repeat(texto.length / tamanho) === texto) return true;
  }
  return false;
}

const palavraConhecida = (texto: string) => {
  const lido = semTrocas(texto);
  return BASES.has(lido) || ehRepetida(lido);
};
const palavraRepetida = (texto: string) => ehRepetida(semTrocas(texto));

/**
 * Um sinal na ponta da palavra pode ser letra dela ($enha, senh@) ou estar sobrando (!mudar,
 * mudar@): vale o texto com cada quantidade de sinais tirada de cada lado.
 */
function emAlgumCorte(trecho: string, serve: (texto: string) => boolean): boolean {
  const noComeco = SINAIS_NO_COMECO.exec(trecho)?.[0].length ?? 0;
  const noFim = SINAIS_NO_FIM.exec(trecho)?.[0].length ?? 0;
  for (let i = 0; i <= noComeco; i++) {
    for (let j = 0; j <= noFim; j++) {
      if (serve(trecho.slice(i, trecho.length - j))) return true;
    }
  }
  return false;
}

/** Quando os sinais são mais da metade, a palavra no meio deles não faz a senha comum. */
const sinaisSaoMaioria = (senha: string) =>
  (senha.match(SINAIS)?.length ?? 0) * 2 > [...senha].length;

/**
 * `senha` vem em minúsculas. A troca de letras vale só para esta pergunta, e só na palavra: o
 * número fica como está, e a senha guardada é a que a pessoa digitou. A senha inteira tem de
 * ser palavra e número, ou a palavra repetida, com ou sem sinais antes, entre os dois e depois;
 * o que só contém uma palavra comum não entra.
 */
export function ehComumNoBrasil(senha: string): boolean {
  const inteira = senha.normalize("NFC");
  if (sinaisSaoMaioria(inteira)) return false;
  // Depois do número, um sinal só sobra. No fim de uma palavra, pode ser letra dela.
  const comparada = inteira.replace(SINAIS_NO_FIM, "");
  return (
    emAlgumCorte(inteira, palavraRepetida) ||
    FINAIS.some(
      (final) =>
        comparada.endsWith(final) &&
        emAlgumCorte(comparada.slice(0, -final.length), palavraConhecida),
    )
  );
}
