import { createHmac } from "node:crypto";
import { isIP } from "node:net";

/** A chave recebida é só a do dia. O endereço bruto não sai desta porta. */
export function origemDeRede(
  cabecalhos: Headers,
  nome: string | undefined,
  chaveDoDia: string | Uint8Array,
  dia: string,
): string | null {
  const campo = nome?.trim() ?? "";
  if (
    !/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(campo) ||
    chaveDoDia.length === 0 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(dia)
  ) {
    return null;
  }
  const valor = cabecalhos.get(campo)?.trim();
  if (!valor) return null;
  const tipo = isIP(valor);
  if (!tipo) return null;
  let rede = valor;
  if (tipo === 6) {
    const canonico = new URL(`http://[${valor}]/`).hostname.slice(1, -1);
    const [inicio = "", fim = ""] = canonico.split("::");
    const antes = inicio ? inicio.split(":") : [];
    const depois = fim ? fim.split(":") : [];
    const grupos = canonico.includes("::")
      ? [...antes, ...Array<string>(8 - antes.length - depois.length).fill("0"), ...depois]
      : antes;
    const inteiros = grupos.map((grupo) => Number.parseInt(grupo, 16));
    if (inteiros.slice(0, 5).every((grupo) => grupo === 0) && inteiros[5] === 0xffff) {
      const alto = inteiros[6] ?? 0;
      const baixo = inteiros[7] ?? 0;
      rede = `${alto >> 8}.${alto & 255}.${baixo >> 8}.${baixo & 255}`;
    } else {
      rede = inteiros
        .slice(0, 4)
        .map((grupo) => grupo.toString(16).padStart(4, "0"))
        .join(":");
    }
  }
  return createHmac("sha256", chaveDoDia).update(`rede/v1\0${dia}\0${rede}`).digest("base64url");
}

/** Vincula o desafio sem origem à chave apagável do dia, sem inventar uma rede. */
export function resumoDaOrigemDesconhecida(chaveDoDia: string | Uint8Array, dia: string): string {
  return createHmac("sha256", chaveDoDia).update(`desafio-sem-rede/v1\0${dia}`).digest("base64url");
}
