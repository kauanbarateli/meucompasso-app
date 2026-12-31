import type {
  Contexto,
  DadosDaConta,
  LeituraDaCopia,
  ModuloNoServidor,
  ParteDosDadosDaConta,
} from "./modulo.ts";

export type FonteDaExportacao =
  | {
      modulo: string;
      modo: "legado";
      leitura?: Readonly<Record<string, LeituraDaCopia>>;
      exportar: NonNullable<DadosDaConta["exportar"]>;
    }
  | { modulo: string; modo: "paginado"; parte: ParteDosDadosDaConta };

export const nomeDeRegistro = (valor: string) => /^[a-z][a-z0-9_-]{0,63}$/i.test(valor);

export function rotulosDosModulos(modulos: readonly ModuloNoServidor[]) {
  return Object.fromEntries(
    modulos.flatMap(({ rotulosDeCapacidade = {} }) =>
      Object.entries(rotulosDeCapacidade).filter(([codigo, rotulo]) =>
        rotuloValido(codigo, rotulo),
      ),
    ),
  );
}

const rotuloValido = (codigo: string, rotulo: string | undefined) =>
  Boolean(rotulo?.trim() && rotulo.trim() !== codigo);

export function conferirRotulosDeCapacidade(modulos: readonly ModuloNoServidor[]) {
  const vistos = new Set<string>();
  for (const modulo of modulos) {
    const declarados = modulo.rotulosDeCapacidade ?? {};
    for (const { capacidade } of [
      ...Object.values(modulo.comandos),
      ...Object.values(modulo.consultas),
    ])
      if (capacidade && !Object.hasOwn(declarados, capacidade))
        throw new Error(`Capacidade sem rótulo na cópia: ${capacidade}`);
    for (const [codigo, rotulo] of Object.entries(declarados)) {
      if (!rotuloValido(codigo, rotulo) || vistos.has(codigo))
        throw new Error(`Rótulo de capacidade inválido ou repetido: ${codigo}`);
      vistos.add(codigo);
    }
  }
  return rotulosDosModulos(modulos);
}

export function conferirRotulos(leitura: LeituraDaCopia) {
  for (const [nome, campo] of Object.entries(leitura.campos)) {
    if (campo.valores && !campo.codigos)
      throw new Error(`Campo com valores precisa declarar códigos: ${leitura.arquivo}.${nome}`);
    for (const codigo of Object.keys(campo.valores ?? {}))
      if (!campo.codigos?.includes(codigo))
        throw new Error(`Valor fora dos códigos da cópia: ${leitura.arquivo}.${nome}.${codigo}`);
    for (const codigo of campo.codigos ?? []) {
      const rotulo =
        campo.valores && Object.hasOwn(campo.valores, codigo) ? campo.valores[codigo] : undefined;
      if (!rotuloValido(codigo, rotulo))
        throw new Error(`Código sem rótulo na cópia: ${leitura.arquivo}.${nome}.${codigo}`);
    }
  }
}

/** O mesmo registro de módulos alimenta a API, a conferência e o trabalho de exportação. */
export function fontesDaExportacao(modulos: readonly ModuloNoServidor[]): FonteDaExportacao[] {
  const fontes: FonteDaExportacao[] = [];
  const ids = new Set<string>();
  for (const { id: modulo, dadosDaConta, finalidadesDeArquivo, inventario } of modulos) {
    if (!nomeDeRegistro(modulo) || ids.has(modulo))
      throw new Error(`Módulo inválido ou repetido na exportação: ${modulo}`);
    ids.add(modulo);
    if (dadosDaConta?.soNoAplicativo === true) {
      if (!dadosDaConta.motivoDaExclusao?.trim())
        throw new Error(`Módulo só no aplicativo sem motivo para a exclusão: ${modulo}`);
      // O pacote enumera a guarda de arquivos independentemente das fontes de registros.
      if (Object.keys(finalidadesDeArquivo ?? {}).length > 0)
        throw new Error(
          `Módulo só no aplicativo declara finalidade de arquivo na guarda comum: ${modulo}`,
        );
      continue;
    }
    const substitutas = dadosDaConta?.partes;
    const adicionais = dadosDaConta?.partesAdicionais;
    if (substitutas && adicionais)
      throw new Error(`Módulo mistura partes substitutas e adicionais: ${modulo}`);
    if (!substitutas) {
      const exportar = dadosDaConta?.exportar;
      if (typeof exportar !== "function") throw new Error(`Módulo sem exportação: ${modulo}`);
      const leitura = dadosDaConta?.leitura;
      if (inventario.length && !leitura) throw new Error(`Módulo sem rótulos da cópia: ${modulo}`);
      fontes.push({
        modulo,
        modo: "legado",
        ...(leitura && { leitura }),
        exportar: (contexto) => exportar.call(dadosDaConta, contexto),
      });
    }
    const partes = substitutas ?? adicionais;
    if (!partes) continue;
    if (!partes.length) throw new Error(`Módulo sem partes de exportação: ${modulo}`);
    const tipos = new Set<string>();
    for (const parte of partes) {
      if (
        !nomeDeRegistro(parte.tipo) ||
        tipos.has(parte.tipo) ||
        typeof parte.contar !== "function" ||
        typeof parte.ler !== "function" ||
        (inventario.length > 0 && !parte.leitura)
      ) {
        throw new Error(`Parte de exportação inválida ou repetida: ${modulo}`);
      }
      tipos.add(parte.tipo);
      fontes.push({ modulo, modo: "paginado", parte });
    }
  }
  return fontes;
}

/** Só o chamador publica o arquivo, depois de esta conferência terminar. */
export async function lerPaginasDaParte(
  parte: ParteDosDadosDaConta,
  contexto: Contexto,
  limite: number,
  escrever: (linhas: readonly object[]) => Promise<void> | void,
): Promise<number> {
  const esperado = await parte.contar(contexto);
  if (!Number.isSafeInteger(esperado) || esperado < 0) throw new Error("Contagem inválida.");
  let contagem = 0;
  let depois: string | null = null;
  do {
    const pagina = await parte.ler(contexto, depois, limite);
    contagem += pagina.linhas.length;
    if (contagem > esperado || pagina.linhas.length > limite)
      throw new Error("Contagem divergente na exportação.");
    if (pagina.depois !== null && (pagina.depois === depois || !pagina.linhas.length))
      throw new Error("A leitura da exportação não avançou.");
    if (pagina.linhas.length) await escrever(pagina.linhas);
    depois = pagina.depois;
  } while (depois !== null);
  if (contagem !== esperado) throw new Error("Contagem divergente na exportação.");
  return contagem;
}
