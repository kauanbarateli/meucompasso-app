import type { IModule } from "dependency-cruiser";
import { CODIGO, ler } from "./arquivos.ts";
import { LOCALIZADOS, type Usos, usosDe } from "./sintaxe.ts";

const DOMINIO = /^modules\/[^/]+\/dominio\.ts$/;
const BASE = /^packages\/base\/(?!tests\/)/;
/** Onde `process` e variáveis de ambiente valem. Arquivo de código na raiz é configuração. */
const COM_AMBIENTE =
  /^(apps\/web|packages\/servidor|config|infra)\/|(^|\/)tests\/|\.(test|spec)\.[cm]?[jt]sx?$|^[^/]+$/;
const EM_VEZ_DE_LOCALIZADO =
  "use Intl.NumberFormat para número e Intl.DateTimeFormat com timeZone para data";

/** `dominio.ts` e tudo o que ele alcança no repositório: é ali que a regra pura vive. */
function alcancadosPorDominios(modulos: IModule[], codigo: Set<string>): string[] {
  const porArquivo = new Map(modulos.map((modulo) => [modulo.source, modulo]));
  const fila = [...codigo].filter((arquivo) => DOMINIO.test(arquivo));
  const vistos = new Set(fila);
  for (const arquivo of fila) {
    for (const { resolved } of porArquivo.get(arquivo)?.dependencies ?? []) {
      // Só arquivo do repositório: fica de fora a biblioteca e o que não resolveu.
      if (codigo.has(resolved) && !vistos.has(resolved)) {
        vistos.add(resolved);
        fila.push(resolved);
      }
    }
  }
  return fila;
}

export function conferirSintaxe(raiz: string, arquivos: string[], modulos: IModule[]) {
  const lidos = new Map<string, Usos>();
  const usos = (arquivo: string) => {
    const achado = lidos.get(arquivo) ?? usosDe(arquivo, ler(raiz, arquivo));
    lidos.set(arquivo, achado);
    return achado;
  };
  const codigo = arquivos.filter((arquivo) => CODIGO.test(arquivo));
  const violar = (regra: string, arquivo: string, alvos: string[]) =>
    alvos.map((alvo) => ({
      regra,
      arquivo,
      alvo,
      ...(LOCALIZADOS.test(alvo) && { detalhe: EM_VEZ_DE_LOCALIZADO }),
    }));

  return [
    ...codigo
      .filter((arquivo) => BASE.test(arquivo))
      .flatMap((arquivo) =>
        violar("base-impura", arquivo, [...usos(arquivo).impuros, ...usos(arquivo).fusos]),
      ),
    ...alcancadosPorDominios(modulos, new Set(codigo)).flatMap((arquivo) =>
      violar("dominio-puro", arquivo, usos(arquivo).impuros),
    ),
    ...codigo
      .filter((arquivo) => !COM_AMBIENTE.test(arquivo))
      .flatMap((arquivo) => violar("segredos-fora-do-lugar", arquivo, usos(arquivo).ambiente)),
  ];
}
