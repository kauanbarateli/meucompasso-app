/**
 * A troca de versão do `uso:atualizar`, com o serviço já parado.
 *
 * - **Ameaça:** a versão antiga escrever num banco que a migração já mudou, e estragar o que a
 *   pessoa guardou.
 * - **Motivo:** a migração entra inteira ou nenhuma; só enquanto nenhuma entrou a antiga serve.
 * - **Limite:** um corte no meio (máquina desligada, processo morto) não passa por aqui. A versão
 *   nova é marcada antes de migrar, para o `uso:subir` seguinte não ligar a antiga.
 */
export interface Troca {
  /** Portas e cópia. Devolve o caminho da cópia, se havia banco. */
  copiar(): Promise<string | undefined>;
  /** O que o banco diz que já aplicou. Muda quando uma migração confirma. */
  aplicadas(): Promise<string>;
  migrar(): Promise<void>;
  ligarNova(): Promise<void>;
  voltarAntiga(): Promise<void>;
  /** Qual compilação o `uso:subir` liga daqui em diante. */
  marcar(versao: "antiga" | "nova"): void;
  comoVoltar(copia: string): string;
}

const motivoDe = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro));

/** Devolve o caminho da cópia quando a nova fica no ar; senão, lança a frase para a pessoa. */
export async function trocar(troca: Troca): Promise<string | undefined> {
  let copia: string | undefined;
  let antes: string | undefined;
  let falha: unknown;

  async function voltar(motivo: unknown): Promise<never> {
    troca.marcar("antiga");
    const frase = "A versão nova não entrou e o banco não mudou";
    try {
      await troca.voltarAntiga();
    } catch (erro) {
      throw new Error(
        `${frase}, mas a anterior também não subiu: ${motivoDe(erro)} Rode \`pnpm uso:subir\`. Motivo da primeira falha: ${motivoDe(motivo)}`,
      );
    }
    throw new Error(`${frase}; a anterior está no ar. Motivo: ${motivoDe(motivo)}`);
  }

  const volta = () =>
    copia
      ? `A cópia de antes está em ${copia}\nPara voltar a ela (o que foi escrito depois dela se perde), volte antes o código para a versão anterior (git), rode pnpm install --frozen-lockfile e siga, na ordem:\n${troca.comoVoltar(copia)}`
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

  try {
    copia = await troca.copiar();
    antes = await troca.aplicadas();
    troca.marcar("nova");
    await troca.migrar();
  } catch (erro) {
    falha = erro;
  }
  const migrou = await mudou();
  if (migrou === null) {
    throw new Error(
      `Não deu para saber se a migração entrou, e nada foi ligado. Motivo: ${motivoDe(falha)}\n${volta()}`,
    );
  }
  if (falha && !migrou) return voltar(falha);

  // A migração confirmou (ou não havia nenhuma): a nova tem duas chances.
  for (let tentativa = 1; tentativa <= 2; tentativa += 1) {
    try {
      await troca.ligarNova();
      return copia;
    } catch (erro) {
      falha = erro;
      // Sem migração nova, o banco é o mesmo de antes e a antiga serve.
      if (!migrou) return voltar(falha);
    }
  }
  throw new Error(
    `O banco já está na versão nova e o serviço novo não subiu, nas duas tentativas. Ficou parado: a versão anterior não é ligada sobre este banco. Motivo: ${motivoDe(falha)}\nPara tentar de novo a versão nova: pnpm uso:subir\n${volta()}`,
  );
}
