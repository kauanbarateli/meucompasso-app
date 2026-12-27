import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { Ajv2020 } from "ajv/dist/2020.js";
import { lerJson } from "./arquivos.ts";

const REGISTRO = "contracts/publicado.json";
/** Onde o que já foi publicado vive. Compara-se com as que existirem no clone. */
const PUBLICADAS = ["origin/main", "main", "construcao"];

type Registro = Record<string, string>;

function canonico(valor: unknown): string {
  if (Array.isArray(valor)) return `[${valor.map(canonico).join(",")}]`;
  if (valor === null || typeof valor !== "object") return JSON.stringify(valor);
  const pares = Object.entries(valor)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([chave, item]) => `${JSON.stringify(chave)}:${canonico(item)}`);
  return `{${pares.join(",")}}`;
}

/** O resumo ignora espaço e ordem das chaves: só o conteúdo publicado conta. */
export const resumoDe = (exemplo: unknown) =>
  createHash("sha256").update(canonico(exemplo)).digest("hex");

/** O registro como está em cada branch publicada. Sem Git, ou sem a branch, não há o que ler. */
function registrosPublicados(raiz: string): Registro[] {
  const git = (...argumentos: string[]) => {
    const saida = spawnSync("git", ["-C", raiz, ...argumentos], { encoding: "utf8" });
    return saida.status === 0 ? saida.stdout : null;
  };
  // Raiz dentro de outro repositório, como os exemplos, não tem histórico próprio.
  if (git("rev-parse", "--show-prefix")?.trim() !== "") return [];
  return PUBLICADAS.flatMap((branch) => {
    const texto = git("show", `${branch}:${REGISTRO}`);
    return texto === null ? [] : [JSON.parse(texto) as Registro];
  });
}

/**
 * Cada versão guarda `<tipo>.schema.json` e `<tipo>.<caso>.exemplo.json`. O registro em
 * `contracts/publicado.json` guarda o resumo de cada exemplo publicado: ele não muda nem
 * some, e o esquema precisa continuar aceitando-o. Mudança que o quebra pede versão nova.
 */
export function conferirContratos(raiz: string, arquivos: string[]) {
  const violacoes = new Map<string, { regra: string; arquivo: string; alvo: string }>();
  const recusar = (arquivo: string, alvo: string) =>
    violacoes.set(`${arquivo} ${alvo}`, { regra: "contrato-incompativel", arquivo, alvo });

  const contratos = arquivos.filter(
    (arquivo) => arquivo.startsWith("contracts/") && arquivo !== REGISTRO,
  );
  const esquemas = contratos.filter((arquivo) => arquivo.endsWith(".schema.json"));
  const exemplos = contratos.filter((arquivo) => arquivo.endsWith(".exemplo.json"));
  const tipoDe = (arquivo: string) => arquivo.replace(/(\/[^/.]+)\.[^/]*$/, "$1");

  for (const arquivo of contratos) {
    if (!/^contracts\/[^/]+\/v\d+\//.test(arquivo)) recusar(arquivo, "fora de uma pasta de versão");
  }
  for (const esquema of esquemas) {
    if (!exemplos.some((exemplo) => tipoDe(exemplo) === tipoDe(esquema))) {
      recusar(esquema, "esquema sem exemplo");
    }
  }

  const registro = lerJson<Registro>(raiz, REGISTRO, {});
  for (const anterior of registrosPublicados(raiz)) {
    for (const [exemplo, resumo] of Object.entries(anterior)) {
      if (registro[exemplo] !== resumo) recusar(REGISTRO, `registro reescrito: ${exemplo}`);
    }
  }
  for (const nome of Object.keys(registro)) {
    if (!exemplos.includes(`contracts/${nome}`)) {
      recusar(`contracts/${nome}`, "exemplo publicado sumiu");
    }
  }

  for (const exemplo of exemplos) {
    const conteudo = lerJson<unknown>(raiz, exemplo, null);
    const publicado = registro[exemplo.slice("contracts/".length)];
    if (publicado === undefined) {
      recusar(exemplo, `falta no registro de publicados: ${resumoDe(conteudo)}`);
    } else if (publicado !== resumoDe(conteudo)) {
      recusar(exemplo, "exemplo publicado mudou");
    }

    const esquema = `${tipoDe(exemplo)}.schema.json`;
    if (!esquemas.includes(esquema)) {
      recusar(exemplo, "exemplo sem esquema");
      continue;
    }
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const valido = ajv.compile(lerJson<object>(raiz, esquema, {}));
    if (!valido(conteudo)) recusar(exemplo, ajv.errorsText(valido.errors));
  }
  return [...violacoes.values()];
}
