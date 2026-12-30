/**
 * Uso simulado e tempo de banco acordado. O plano diz quando cada consulta chega; o banco
 * fica de pé de cada uma até cinco minutos depois. O mesmo plano serve para projetar, sem
 * rede, e para ser executado contra uma branch (`executar`).
 *
 * O ritmo de uso é suposição, e não medida: está todo em `PERFIL`.
 */

export const MINUTO = 60_000;
export const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** O Neon gratuito suspende depois de cinco minutos sem uso. */
export const JANELA_MS = 5 * MINUTO;
export const CU = 0.25;
export const FRANQUIA_CU_HORAS = 100;
const DIAS_NO_MES = 365 / 12;

export interface Acesso {
  /** Milissegundos desde o começo do plano. */
  em: number;
  pessoa: number | null;
  tipo: "consultar" | "gravar" | "reserva";
}

export const PERFIL = {
  /** Horas do dia entre as quais alguém pode estar com o aplicativo aberto. */
  inicioDoDia: 7,
  fimDoDia: 23,
  horasAberto: 8,
  sessoesPorDia: 4,
  minutosPorSessao: 30,
  /** Com o aplicativo em uso e em segundo plano (arquitetura, "Busca de mudanças"). */
  perguntaEmUsoMin: 5,
  perguntaParadoMin: 60,
  gravaACadaMin: 10,
  /** A reserva da fila, que não depende de haver gente. */
  reservaMin: 30,
};

/** Gerador pequeno e repetível (mulberry32): a mesma semente dá o mesmo plano. */
function sorteador(semente: number) {
  let estado = semente >>> 0;
  return () => {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let x = Math.imul(estado ^ (estado >>> 15), 1 | estado);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function diaDaPessoa(pessoa: number, dia: number, semente: number): Acesso[] {
  // Cada pessoa e dia têm o próprio sorteio: acrescentar gente não muda quem já estava.
  const sorte = sorteador(semente + 7919 * (pessoa + 1) + 104_729 * (dia + 1));
  const entre = (de: number, ate: number) => de + sorte() * (ate - de);
  const inicioDoDia = dia * DIA + PERFIL.inicioDoDia * HORA;
  const aberto = PERFIL.horasAberto * HORA;
  const janela = (PERFIL.fimDoDia - PERFIL.inicioDoDia) * HORA;
  const abre = inicioDoDia + Math.floor(entre(0, janela - aberto));

  const sessao = PERFIL.minutosPorSessao * MINUTO;
  const trecho = aberto / PERFIL.sessoesPorDia;
  const sessoes = Array.from({ length: PERFIL.sessoesPorDia }, (_, n) => {
    const inicio = abre + n * trecho + Math.floor(entre(0, trecho - sessao));
    return { inicio, fim: inicio + sessao };
  });

  const acessos: Acesso[] = [];
  const marcar = (em: number, tipo: Acesso["tipo"]) => acessos.push({ em, pessoa, tipo });
  for (const { inicio, fim } of sessoes) {
    for (let em = inicio; em < fim; em += PERFIL.perguntaEmUsoMin * MINUTO) marcar(em, "consultar");
    const gravar = PERFIL.gravaACadaMin * MINUTO;
    for (let em = inicio + gravar / 2; em < fim; em += gravar) marcar(em, "gravar");
  }
  for (let em = abre; em < abre + aberto; em += PERFIL.perguntaParadoMin * MINUTO) {
    if (!sessoes.some((s) => em >= s.inicio && em < s.fim)) marcar(em, "consultar");
  }
  return acessos;
}

export interface Plano {
  pessoas: number;
  dias: number;
  semente: number;
}

export function planejar({ pessoas, dias, semente }: Plano): Acesso[] {
  const acessos: Acesso[] = [];
  for (let em = 0; em < dias * DIA; em += PERFIL.reservaMin * MINUTO) {
    acessos.push({ em, pessoa: null, tipo: "reserva" });
  }
  for (let dia = 0; dia < dias; dia++) {
    for (let pessoa = 0; pessoa < pessoas; pessoa++) {
      for (const acesso of diaDaPessoa(pessoa, dia, semente)) acessos.push(acesso);
    }
  }
  return acessos.sort((a, b) => a.em - b.em);
}

/** União das janelas de cinco minutos que cada instante abre. */
export function msAcordado(instantes: readonly number[]): number {
  let total = 0;
  let ate = Number.NEGATIVE_INFINITY;
  for (const em of [...instantes].sort((a, b) => a - b)) {
    total += em + JANELA_MS - Math.max(em, ate);
    ate = em + JANELA_MS;
  }
  return total;
}

export function projetar(instantes: readonly number[], dias: number) {
  const horasPorDia = msAcordado(instantes) / HORA / dias;
  const horasPorMes = horasPorDia * DIAS_NO_MES;
  const cuHorasPorMes = horasPorMes * CU;
  return { horasPorDia, horasPorMes, cuHorasPorMes, daFranquia: cuHorasPorMes / FRANQUIA_CU_HORAS };
}

/**
 * A maior quantidade de pessoas que termina o mês dentro da franquia. `null` se nem com
 * `teto` passar.
 */
export function cabemNaFranquia({ dias, semente }: Omit<Plano, "pessoas">, teto = 500) {
  const instantes = planejar({ pessoas: 0, dias, semente }).map((a) => a.em);
  for (let pessoa = 0; pessoa < teto; pessoa++) {
    for (let dia = 0; dia < dias; dia++) {
      for (const { em } of diaDaPessoa(pessoa, dia, semente)) instantes.push(em);
    }
    if (projetar(instantes, dias).daFranquia > 1) return pessoa;
  }
  return null;
}

/** O começo do plano que cabe no teto de computação, em CU-horas. O plano vem em ordem. */
export function ateOTeto(plano: readonly Acesso[], cuHoras: number): Acesso[] {
  if (!(Number.isFinite(cuHoras) && cuHoras > 0)) {
    throw new Error("O teto precisa ser um número de CU-horas maior que zero.");
  }
  const limite = (cuHoras / CU) * HORA;
  let total = 0;
  let ate = Number.NEGATIVE_INFINITY;
  const cabem: Acesso[] = [];
  for (const acesso of plano) {
    total += acesso.em + JANELA_MS - Math.max(acesso.em, ate);
    ate = acesso.em + JANELA_MS;
    if (total > limite + 1) break;
    cabem.push(acesso);
  }
  return cabem;
}

/**
 * Lê o contador de cinco em cinco minutos até ele alcançar o tempo previsto, ou por uma hora.
 * Um número maior que zero pode ainda ser parcial.
 */
export async function acompanharContador<T extends { ativo_s: number | null }>(
  previstoS: number,
  { agora, esperar, ler }: Omit<Executor, "fazer"> & { ler(): Promise<T> },
) {
  const inicio = agora();
  const leituras: (T & { atrasoMin: number })[] = [];
  for (;;) {
    const leitura = await ler();
    const atrasoMin = Math.round((agora() - inicio) / MINUTO);
    leituras.push({ ...leitura, atrasoMin });
    if ((leitura.ativo_s ?? 0) >= previstoS * 0.95 || atrasoMin >= 60) return leituras;
    await esperar(5 * MINUTO);
  }
}

export interface Executor {
  agora(): number;
  esperar(ms: number): Promise<unknown>;
  fazer(acesso: Acesso): Promise<unknown>;
}

/** Cada acesso na hora dele, um de cada vez. Falha conta e o plano segue. */
export async function executar(plano: readonly Acesso[], { agora, esperar, fazer }: Executor) {
  const comeco = agora();
  let feitos = 0;
  let falhas = 0;
  for (const acesso of plano) {
    const falta = comeco + acesso.em - agora();
    if (falta > 0) await esperar(falta);
    try {
      await fazer(acesso);
      feitos++;
    } catch {
      falhas++;
    }
  }
  return { feitos, falhas };
}
