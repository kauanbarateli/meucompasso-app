/**
 * As combinações de teclas (UX-01, ADR 0110): como se escrevem, quais o sistema e os navegadores
 * já usam e quando duas se chocam. Valem iguais no serviço e na tela.
 */

/** O que as regras precisam saber de um comando. */
export interface ComAtalho {
  id: string;
  /** A combinação de fábrica. */
  atalho?: string;
}

/** A ordem dos modificadores é fixa: a mesma combinação tem um texto só. */
const MODIFICADORES = ["Ctrl", "Alt", "Shift", "Meta"] as const;
const LETRAS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letra) => `Key${letra}`);
const NUMEROS = [..."0123456789"].map((numero) => `Digit${numero}`);
const SETAS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const SINAIS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backslash: "\\",
  Backquote: "`",
};
const OUTRAS = ["Enter", "Space", "Tab", "Backspace", "Delete", "Escape", "Home", "End"];
const FUNCOES = Array.from({ length: 12 }, (_, i) => `F${i + 1}`);
const TECLAS = new Set([
  ...LETRAS,
  ...NUMEROS,
  ...SETAS,
  ...Object.keys(SINAIS),
  ...OUTRAS,
  ...FUNCOES,
]);

export interface TeclaApertada {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/**
 * A combinação da tecla apertada, ou nulo se não for uma. Sem Control, Option ou Command ela é
 * digitação, ou é das setas e do Shift de quem seleciona itens.
 */
export function combinacaoDe(tecla: TeclaApertada): string | null {
  if (!TECLAS.has(tecla.code)) return null;
  if (!(tecla.ctrlKey || tecla.altKey || tecla.metaKey)) return null;
  const apertados = [tecla.ctrlKey, tecla.altKey, tecla.shiftKey, tecla.metaKey];
  return [...MODIFICADORES.filter((_, i) => apertados[i]), tecla.code].join("+");
}

/** Command no Mac e Control nos outros fazem o mesmo papel: reserva-se nos dois. */
const nosDois = (resto: readonly string[]) =>
  resto.flatMap((um) => {
    const partes = um.split("+");
    const tecla = partes.pop() as string;
    const shift = partes.includes("Shift") ? ["Shift"] : [];
    const alt = partes.includes("Alt") ? ["Alt"] : [];
    return [
      [...alt, ...shift, "Meta", tecla].join("+"),
      ["Ctrl", ...alt, ...shift, tecla].join("+"),
    ];
  });

/** O que o macOS e os navegadores já usam, com o motivo que a pessoa lê. */
const RESERVADAS: readonly (readonly [string, readonly string[]])[] = [
  ["Abre a busca daqui.", nosDois(["KeyK"])],
  [
    "O sistema usa para copiar, colar, desfazer e selecionar.",
    nosDois(["KeyA", "KeyC", "KeyV", "KeyX", "KeyZ", "Shift+KeyZ", "Shift+KeyV"]),
  ],
  [
    "O navegador usa para janelas e abas.",
    nosDois([
      ...["KeyT", "KeyN", "KeyW", "KeyQ", "Tab", "Shift+Tab"],
      ...["Shift+KeyT", "Shift+KeyN", "Shift+KeyW", "Shift+KeyQ", "Shift+KeyA"],
      ...NUMEROS,
    ]),
  ],
  [
    "O navegador usa para a página.",
    nosDois([
      ...["KeyR", "KeyL", "KeyP", "KeyS", "KeyF", "KeyG", "KeyO", "KeyD", "KeyH", "KeyJ"],
      ...["KeyB", "KeyE", "KeyU", "KeyY", "KeyI", "Shift+KeyR", "Shift+KeyG", "Shift+KeyB"],
      ...["Shift+KeyD", "Shift+KeyO", "Shift+KeyP", "Shift+KeyM", "Shift+Delete"],
      ...["Comma", "Period", "Minus", "Equal", "Shift+Equal", "BracketLeft", "BracketRight"],
      ...["Shift+BracketLeft", "Shift+BracketRight", "Enter", "Shift+Enter"],
    ]),
  ],
  [
    "Abre as ferramentas do navegador.",
    [
      ...nosDois(["Alt+KeyI", "Alt+KeyJ", "Alt+KeyC", "Alt+KeyU", "Shift+KeyI", "Shift+KeyJ"]),
      "Ctrl+Shift+KeyC",
      "Shift+Meta+KeyC",
      "F12",
    ],
  ],
  [
    "O macOS usa para esconder, minimizar, travar e trocar de janela.",
    [
      "Meta+KeyH",
      "Alt+Meta+KeyH",
      "Meta+KeyM",
      "Alt+Meta+KeyM",
      "Meta+Space",
      "Alt+Meta+Space",
      "Ctrl+Space",
      "Meta+Backquote",
      "Ctrl+Meta+KeyQ",
      "Ctrl+Meta+KeyF",
      "Ctrl+Meta+Space",
      "Alt+Meta+KeyD",
      "Alt+Meta+Escape",
    ],
  ],
  [
    "O macOS usa para capturar a tela.",
    ["Shift+Meta+Digit3", "Shift+Meta+Digit4", "Shift+Meta+Digit5", "Shift+Meta+Digit6"],
  ],
  [
    "O macOS usa para as mesas e o Mission Control.",
    SETAS.flatMap((seta) => [`Ctrl+${seta}`, `Ctrl+Shift+${seta}`]),
  ],
  [
    "O navegador usa para voltar, avançar e andar pelo texto.",
    SETAS.flatMap((seta) => [`Alt+${seta}`, `Meta+${seta}`, `Shift+Meta+${seta}`]),
  ],
  [
    "O navegador usa para os menus no Windows e no Linux.",
    ["Alt+KeyF", "Alt+KeyE", "Alt+KeyD", "Alt+Home", "Alt+F4", "Alt+Tab", "Alt+Space"],
  ],
];

const PORQUE = new Map(
  RESERVADAS.flatMap(([porque, lista]) => lista.map((um) => [um, porque] as const)),
);

/** Por que esta combinação não serve, ou nulo se serve. */
export function recusaDaCombinacao(combinacao: string): string | null {
  const partes = combinacao.split("+");
  const code = partes.pop() as string;
  const escritas = combinacaoDe({
    code,
    ctrlKey: partes.includes("Ctrl"),
    altKey: partes.includes("Alt"),
    shiftKey: partes.includes("Shift"),
    metaKey: partes.includes("Meta"),
  });
  if (escritas !== combinacao) return "Use Control, Option ou Command junto de outra tecla.";
  if (code === "Escape") return "Esc fecha o que está aberto.";
  return PORQUE.get(combinacao) ?? null;
}

/** O que a pessoa escolheu por comando. Nulo é sem atalho; ausente é o de fábrica. */
export type Escolhas = Readonly<Record<string, string | null>>;

/**
 * A combinação que vale para cada comando. Se a de fábrica de um foi escolhida para outro, vale
 * a escolha.
 */
export function atalhosValendo(comandos: readonly ComAtalho[], escolhas: Escolhas) {
  const tomadas = new Set(Object.values(escolhas));
  return new Map(
    comandos.map(({ id, atalho }) => {
      const escolhida = Object.hasOwn(escolhas, id) ? escolhas[id] : undefined;
      if (escolhida !== undefined) return [id, escolhida] as const;
      return [id, atalho && !tomadas.has(atalho) ? atalho : null] as const;
    }),
  );
}

/** O outro comando que já usa a combinação. */
export function quemUsa<Comando extends ComAtalho>(
  comandos: readonly Comando[],
  escolhas: Escolhas,
  combinacao: string,
  menos: string,
) {
  const valendo = atalhosValendo(comandos, escolhas);
  return comandos.find(({ id }) => id !== menos && valendo.get(id) === combinacao) ?? null;
}

const NO_MAC: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" };
const FORA: Record<string, string> = { Ctrl: "Ctrl", Alt: "Alt", Shift: "Shift", Meta: "Win" };
const NOMES: Record<string, string> = {
  ...SINAIS,
  Enter: "Enter",
  Space: "Espaço",
  Tab: "Tab",
  Backspace: "Apagar",
  Delete: "Delete",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

export const nomeDaTecla = (code: string) => NOMES[code] ?? code.replace(/^(Key|Digit)/, "");

/** Como a pessoa lê: `⌥⇧T` no Mac, `Alt+Shift+T` nos outros. */
export function nomeDaCombinacao(combinacao: string, apple: boolean) {
  const partes = combinacao.split("+");
  const tecla = nomeDaTecla(partes.pop() as string);
  return apple
    ? `${partes.map((um) => NO_MAC[um]).join("")}${tecla}`
    : [...partes.map((um) => FORA[um]), tecla].join("+");
}

/** Quantas trocas uma conta guarda, com folga para os comandos de todos os módulos. */
const LIMITE_DE_TROCAS = 60;
const FORMATO_DO_COMANDO = /^[a-z]{1,30}\.[a-z0-9_-]{1,40}$/;

/** O texto gravado. Em ordem, para a mesma escolha ser sempre o mesmo texto. */
export const escolhasEscritas = (escolhas: Escolhas) =>
  JSON.stringify(Object.fromEntries(Object.entries(escolhas).sort(([a], [b]) => (a < b ? -1 : 1))));

/** As escolhas de um texto, ou nulo se ele não serve: formato, combinação reservada ou repetida. */
export function lerEscolhas(texto: string): Escolhas | null {
  let lido: unknown;
  try {
    lido = JSON.parse(texto);
  } catch {
    return null;
  }
  if (!lido || typeof lido !== "object" || Array.isArray(lido)) return null;
  const pares = Object.entries(lido);
  if (pares.length > LIMITE_DE_TROCAS) return null;
  const usadas = new Set<string>();
  for (const [comando, combinacao] of pares) {
    if (!FORMATO_DO_COMANDO.test(comando)) return null;
    if (combinacao === null) continue;
    if (typeof combinacao !== "string" || recusaDaCombinacao(combinacao)) return null;
    if (usadas.has(combinacao)) return null;
    usadas.add(combinacao);
  }
  return Object.fromEntries(pares) as Escolhas;
}

/** O que se precisa saber de uma tela registrada para oferecer "Ir para". */
export interface TelaDeDestino {
  id: string;
  modulo?: string;
  titulo: string;
  endereco: string;
  icone?: string;
}

const NUMERO_DA_TELA: Record<string, string> = {
  painel: "Alt+Shift+Digit1",
  tarefas: "Alt+Shift+Digit2",
  notas: "Alt+Shift+Digit3",
  projetos: "Alt+Shift+Digit4",
};

/**
 * Os comandos que esta casca oferece agora: os que os módulos declararam, menos os de área
 * desativada e os de tela que ela não tem, mais um para ir a cada tela e um para ver os atalhos.
 */
export function comandosDaCasca<Comando extends ComAtalho & { modulo?: string; tela?: string }>(
  declarados: readonly Comando[],
  telas: readonly TelaDeDestino[],
  desativadas: ReadonlySet<string>,
) {
  const ligadas = telas.filter((tela) => !desativadas.has(tela.modulo ?? tela.id));
  const enderecos = new Set(ligadas.map((tela) => tela.endereco));
  return [
    ...declarados.filter(
      ({ modulo, tela }) => !(modulo && desativadas.has(modulo)) && (!tela || enderecos.has(tela)),
    ),
    ...ligadas.map(({ id, titulo, endereco, icone }) => {
      const atalho = NUMERO_DA_TELA[id];
      return {
        id: `ir.${id}`,
        nome: `Ir para ${titulo}`,
        tela: endereco,
        ...(icone && { icone }),
        ...(atalho && { atalho }),
      };
    }),
    { id: "ir.atalhos", nome: "Ver os atalhos de teclado", tela: "/ajustes/atalhos" },
  ];
}
