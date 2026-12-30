// A chave não pode sobrar em forma nenhuma: o que se guarda e se imprime passa por aqui
// antes de virar JSON, porque depois as aspas dela já estão escapadas. Ela só vai no cabeçalho
// do pedido e o modelo nunca a recebe: outras codificações não são perseguidas.
const RETIRADO = "[retirado]";

const semEspacos = (texto: string) => texto.replace(/\s+/g, "");
const letra = (_: string, hex: string) => String.fromCharCode(Number.parseInt(hex, 16));
const brancos: Record<string, string> = { n: "\n", r: "\r", t: "\t" };

/** Desfaz escapes, URL e base64, com e sem os espaços e quebras de linha. */
function revela(texto: string, chave: string, fundo = 0, vistos = new Set<string>()): boolean {
  const juntos = semEspacos(texto);
  if (texto.includes(chave) || juntos.includes(semEspacos(chave))) return true;
  if (fundo === 4) return false;
  return [texto, juntos]
    .flatMap((base) => [
      base
        .replace(/\\u([0-9a-f]{4})/gi, letra)
        .replace(/\\([nrt])/g, (_, c) => brancos[c] ?? "")
        .replace(/\\(["\\/])/g, "$1"),
      base.replace(/%([0-9a-f]{2})/gi, letra),
      // Tirados os espaços, o base64 pode grudar na palavra anterior: tenta os quatro cortes.
      ...(base.match(/[A-Za-z0-9+/_-]{8,}={0,2}/g) ?? []).flatMap((parte) =>
        [0, 1, 2, 3].map((corte) => Buffer.from(parte.slice(corte), "base64").toString("utf8")),
      ),
    ])
    .some((outro) => {
      if (outro === texto || vistos.has(outro)) return false;
      vistos.add(outro);
      return revela(outro, chave, fundo + 1, vistos);
    });
}

/** Achou a chave, sai o campo inteiro: um recorte pode deixar pedaços dela. */
function percorrer(valor: unknown, chaves: string[]): unknown {
  if (typeof valor === "string")
    return chaves.some((chave) => revela(valor, chave)) ? RETIRADO : valor;
  if (Array.isArray(valor)) return valor.map((item) => percorrer(item, chaves));
  if (valor && typeof valor === "object")
    return Object.fromEntries(
      Object.entries(valor).map(([nome, item]) => [
        percorrer(nome, chaves),
        percorrer(item, chaves),
      ]),
    );
  return valor;
}

/** Devolve o mesmo valor com as chaves retiradas de cada texto. */
export function ocultar<T>(valor: T, chaves: (string | undefined)[]): T {
  return percorrer(
    valor,
    chaves.filter((c): c is string => Boolean(c)),
  ) as T;
}
