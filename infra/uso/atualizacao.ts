/**
 * A troca de versão do `uso:atualizar`, com o serviço já parado.
 *
 * - **Ameaça:** a versão antiga escrever num banco que a migração já mudou, e estragar o que a
 *   pessoa guardou.
 * - **Motivo:** a migração entra inteira ou nenhuma; só enquanto nenhuma entrou a antiga serve.
 * - **Limite:** um corte no meio (máquina desligada, processo morto) não passa por aqui. Antes de
 *   marcar a nova fica anotado o que o banco tinha: o `subir` e o `atualizar` seguintes perguntam
 *   ao banco qual das duas versões serve (`qualServe`).
 */
export interface EmCurso {
  antiga: string;
  nova: string;
  /** O que o banco tinha aplicado antes de migrar. */
  antes: string;
  copia?: string | undefined;
}

/** As migrações que uma compilação pede e o banco não tem. */
export function faltamMigracoes(pedidas: readonly string[], aplicadas: string): string[] {
  const tem = new Set(aplicadas.split(","));
  return pedidas.filter((nome) => !tem.has(nome));
}

/** O que o banco tem e o código não conhece: o código é mais velho que o banco. */
export function desconhecidasDoCodigo(doCodigo: readonly string[], aplicadas: string): string[] {
  const conhece = new Set(doCodigo);
  return aplicadas.split(",").filter((nome) => nome && !conhece.has(nome));
}

/**
 * O que impede ligar: o código da cópia do repositório, ou a compilação que vai servir, não conhece
 * o que o banco tem. Compilação sem a lista, de antes de ela existir, não responde por si.
 */
export function bancoAFrente({
  aplicadas,
  doCodigo,
  daCompilacao,
}: {
  aplicadas: string;
  doCodigo: readonly string[];
  daCompilacao?: readonly string[] | undefined;
}) {
  for (const [quem, conhecidas] of [
    ["codigo", doCodigo],
    ["compilacao", daCompilacao],
  ] as const) {
    const [primeira, ...outras] = conhecidas ? desconhecidasDoCodigo(conhecidas, aplicadas) : [];
    if (primeira) return { quem, primeira, quantas: outras.length + 1 };
  }
}

/** A recusa, com o comando de quem vai resolver já preenchido. */
export function fraseDoBancoAFrente(
  { quem, primeira, quantas }: NonNullable<ReturnType<typeof bancoAFrente>>,
  { comando, commit }: { comando: "subir" | "atualizar"; commit?: string | undefined },
) {
  const feito =
    comando === "atualizar"
      ? "nada foi compilado, parado nem mudado"
      : "nada foi ligado nem mudado";
  const quais = `${quantas} migração(ões)`;
  if (quem === "compilacao") {
    return `A compilação em uso é mais velha que o banco, que tem ${quais} que ela não conhece, a primeira ${primeira}: ${feito}. Rode \`pnpm uso:atualizar\`, que compila o código de agora.`;
  }
  const voltar = commit ? `: \`git checkout ${commit}\`` : " (git)";
  return `O banco tem ${quais} que este código não conhece, a primeira ${primeira}: o código é mais velho que o banco, e ${feito}. Volte o código à versão que atualizou o banco${voltar}, ou a uma mais nova, rode \`pnpm install --frozen-lockfile\` e depois \`pnpm uso:${comando}\`. Para levar o banco a uma cópia antiga, o caminho está em infra/uso/README.md.`;
}

/** A data está no nome da cópia: `2026-12-27T10-23-50-556Z.dump`. */
export function dataDaCopia(caminho: string): string {
  const [, dia, hora, minuto] = caminho.match(/(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)[^/]*$/) ?? [];
  return dia ? `${dia} ${hora}:${minuto} UTC` : "data desconhecida";
}

export const qualServe = (emCurso: EmCurso, aplicadas: string): "antiga" | "nova" =>
  aplicadas === emCurso.antes ? "antiga" : "nova";

export interface Troca {
  /** Portas e cópia. Devolve o caminho da cópia, se havia banco. */
  copiar(): Promise<string | undefined>;
  /** O que o banco diz que já aplicou. Muda quando uma migração confirma. */
  aplicadas(): Promise<string>;
  migrar(): Promise<void>;
  ligarNova(): Promise<void>;
  voltarAntiga(): Promise<void>;
  /** Anota a atualização em curso. Vem antes de `marcar`. */
  anotar(antes: string, copia: string | undefined): void;
  /** A troca, ou a volta, terminou: a anotação sai. */
  concluir(): void;
  /** Qual compilação o `uso:subir` liga daqui em diante. */
  marcar(versao: "antiga" | "nova"): void;
  comoVoltar(copia: string): string;
  /**
   * Uma atualização anterior migrou e não subiu: o banco já não serve à antiga, e a cópia de
   * antes continua sendo a daquela vez.
   */
  preso?: { copia: string | undefined };
}

const motivoDe = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro));

/** Devolve o caminho da cópia quando a nova fica no ar; senão, lança a frase para a pessoa. */
export async function trocar(troca: Troca): Promise<string | undefined> {
  const { preso } = troca;
  let copia = preso?.copia;
  let antes: string | undefined;
  let falha: unknown;
  /** Presa, a cópia desta tentativa é outra: já tem o banco novo, e a volta não a usa. */
  let desta: string | undefined;

  async function voltar(motivo: unknown): Promise<never> {
    troca.marcar("antiga");
    troca.concluir();
    const frase = "A versão nova não entrou e o banco não mudou";
    try {
      await troca.voltarAntiga();
    } catch (erro) {
      const daAntiga = motivoDe(erro);
      // Uma recusa já traz o comando dela: mandar subir daria a mesma.
      const proximo = daAntiga.includes("pnpm uso:") ? "" : " Rode `pnpm uso:subir`.";
      throw new Error(
        `${frase}, mas a anterior também não subiu: ${daAntiga}${proximo} Motivo da primeira falha: ${motivoDe(motivo)}`,
      );
    }
    throw new Error(`${frase}; a anterior está no ar. Motivo: ${motivoDe(motivo)}`);
  }

  const volta = () =>
    copia
      ? `A cópia de antes da migração, de ${dataDaCopia(copia)}, está em ${copia}\n${
          desta
            ? `A desta tentativa, de ${dataDaCopia(desta)}, já tem o banco novo e está em ${desta}\n`
            : ""
        }Para voltar a ela (o que foi escrito depois dela se perde), siga os dois passos. Se o primeiro bloco parar no meio, o banco de agora continua; o que fazer com as sobras está em infra/uso/README.md.\n${troca.comoVoltar(copia)}`
      : "Não há cópia: não havia banco antes.";

  /** `null` quando o banco não responde: aí ninguém sabe se a migração confirmou. */
  async function mudou(): Promise<boolean | null> {
    if (antes === undefined) return false;
    try {
      return (await troca.aplicadas()) !== antes;
    } catch {
      return null;
    }
  }

  const parado = (comando: "subir" | "atualizar") =>
    new Error(
      `O banco já está na versão nova e o serviço novo não subiu. Ficou parado: a versão anterior não é ligada sobre este banco. Motivo: ${motivoDe(falha)}\nPara tentar de novo a versão nova: pnpm uso:${comando}\n${volta()}`,
    );

  try {
    const agora = await troca.copiar();
    if (!preso) {
      copia = agora;
      antes = await troca.aplicadas();
      troca.anotar(antes, copia);
      troca.marcar("nova");
    } else {
      desta = agora;
    }
    await troca.migrar();
  } catch (erro) {
    falha = erro;
  }
  // Sem as migrações que faltam, nem a nova é ligada sobre um banco que já não é o da antiga.
  // Pode faltar migração ao que foi compilado: só o `atualizar` as põe.
  if (preso && falha) throw parado("atualizar");
  const migrou = preso ? true : await mudou();
  if (migrou === null) {
    throw new Error(
      `Não deu para saber se a migração entrou, e nada foi ligado. Motivo: ${motivoDe(falha)}\nPrimeiro, quando o banco responder, rode pnpm uso:subir: ele pergunta ao banco e liga a versão que serve. Só se quiser voltar à cópia:\n${volta()}`,
    );
  }
  if (falha && !migrou) return voltar(falha);

  // A migração confirmou (ou não havia nenhuma): a nova tem duas chances.
  for (let tentativa = 1; tentativa <= 2; tentativa += 1) {
    try {
      await troca.ligarNova();
      troca.concluir();
      return copia;
    } catch (erro) {
      falha = erro;
      // Sem migração nova, o banco é o mesmo de antes e a antiga serve.
      if (!migrou) return voltar(falha);
    }
  }
  throw parado("subir");
}
