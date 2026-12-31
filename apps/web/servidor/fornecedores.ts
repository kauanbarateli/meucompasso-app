/**
 * A lista única de quem recebe dado pessoal e de quem está previsto para a publicação.
 */
export interface Fornecedor {
  /** O que o inventário cita em `recebe`. */
  id: string;
  nome: string;
  papel: string;
  /** País do processamento. */
  pais: string;
  dados: string;
  situacao: "previsto" | "em uso";
  /** Pastas de `packages/conectores` que falam com ele. */
  conectores: readonly string[];
  /** Endereços que a política de segurança de conteúdo libera para ele. */
  enderecos: readonly string[];
}

/**
 * O país de cada um é o que a documentação oficial dele diz (lida em 28/12/2026). Onde ela não
 * diz, o texto diz que não diz.
 */
export const FORNECEDORES: readonly Fornecedor[] = [
  {
    id: "hospedagem",
    nome: "Vercel",
    papel: "Hospedagem do site e do serviço",
    // Funções em `gru1`, no `vercel.json`. Fonte em docs/operacao/primeira-publicacao.md.
    pais: "Brasil (São Paulo) para as funções do serviço. O restante da rede da Vercel fica em vários países, e ela informa que as instalações principais de processamento ficam nos Estados Unidos",
    dados:
      "Tudo o que passa entre o seu navegador e o serviço, inclusive o endereço de rede, que ela também usa para limitar tentativas de senha, e o navegador, e os registros de funcionamento.",
    situacao: "em uso",
    conectores: [],
    enderecos: [],
  },
  {
    id: "banco",
    nome: "Neon",
    papel: "Banco de dados",
    // A região é a escolhida ao criar o banco. Fonte em docs/operacao/primeira-publicacao.md.
    pais: "Brasil (São Paulo), a região escolhida para o banco. A Neon não diz de quais países a equipe dela pode acessar",
    dados: "o que o serviço guarda, listado acima, menos o conteúdo dos arquivos enviados.",
    situacao: "em uso",
    conectores: [],
    enderecos: [],
  },
  {
    id: "armazenamento",
    nome: "Neon: armazenamento de arquivos",
    papel: "Guardar e entregar as fotos, as capas e os arquivos que você envia",
    pais: "Estados Unidos (Virgínia do Norte). A Neon não diz de quais países a equipe dela pode acessar",
    dados:
      "o conteúdo dos arquivos, guardado num endereço interno sem nome nem sentido, e os dados da conexão de quem envia ou baixa, inclusive o endereço de rede e o navegador.",
    situacao: "em uso",
    conectores: [],
    enderecos: [],
  },
  {
    id: "open-library",
    nome: "Open Library (Internet Archive, organização sem fins lucrativos dos Estados Unidos)",
    papel: "procurar e mostrar capas de livros",
    pais: "ela não informa nas páginas que consultamos",
    dados:
      "o título, o autor ou o ISBN do livro procurado e o número da capa a mostrar, enviados pelo nosso servidor, com o nome do serviço e o e-mail de contato de quem o opera, sem o seu nome, e-mail, conta ou endereço de rede.",
    situacao: "em uso",
    conectores: ["open-library"],
    enderecos: [],
  },
  {
    id: "google",
    nome: "Google",
    papel:
      "Autorizar o acesso, consultar calendários e eventos, criar, alterar ou excluir eventos quando você pedir e entregar os arquivos que você escolher",
    // Fonte em docs/operacao/primeira-publicacao.md.
    pais: "o Google informa que mantém servidores no mundo todo, e não diz em quais países ficam os dados",
    dados:
      "Os dados da autorização e os códigos de acesso usados para consultar calendários, eventos e os arquivos do Drive que você escolheu, inclusive para baixar os que você mandar copiar, e para renovar ou encerrar o acesso. Também recebe os dados que você confirmar para criar, alterar ou excluir eventos, como título, horário, local e descrição, e sua escolha sobre avisar os convidados.",
    situacao: "previsto",
    conectores: ["google"],
    enderecos: [],
  },
  {
    id: "clickup",
    nome: "ClickUp",
    papel:
      "Autorizar e ler tarefas e, quando você confirmar, criar ou alterar tarefas, comentar e delegar",
    // Fonte em docs/operacao/primeira-publicacao.md. Endereço aqui contaria como liberado.
    pais: "o ClickUp informa que pode guardar e processar nos Estados Unidos e em outros países, sem dizer quais guardam os seus dados",
    dados:
      "Os dados da autorização e os códigos de acesso usados para ler os espaços, as listas e as tarefas, renovar ou encerrar o acesso. Também recebe os dados que você confirmar para criar ou alterar tarefas, publicar comentários ou mudar responsáveis, como descrição, prazo, campos escolhidos e texto do comentário.",
    situacao: "em uso",
    conectores: ["clickup"],
    enderecos: [],
  },
];

/** As diretivas que aceitam endereço: nelas, o que não for palavra reservada é endereço. */
const ACEITAM_ENDERECO = new Set([
  "base-uri",
  "child-src",
  "connect-src",
  "default-src",
  "fenced-frame-src",
  "font-src",
  "form-action",
  "frame-ancestors",
  "frame-src",
  "img-src",
  "manifest-src",
  "media-src",
  "navigate-to",
  "object-src",
  "prefetch-src",
  "report-uri",
  "script-src",
  "script-src-attr",
  "script-src-elem",
  "style-src",
  "style-src-attr",
  "style-src-elem",
  "worker-src",
]);
/** As que sabidamente não aceitam. O que não está em lista nenhuma é reconhecido pelo formato. */
const SEM_ENDERECO = new Set([
  "block-all-mixed-content",
  "plugin-types",
  "report-to",
  "require-sri-for",
  "require-trusted-types-for",
  "trusted-types",
  "upgrade-insecure-requests",
]);
/**
 * O começo de uma diretiva: nome com hífen e o valor, no início de um texto, depois de `;`, de
 * `,` (que abre outra política) ou do nome do cabeçalho.
 */
const DIRETIVA =
  /(?:^|[;,"'`\n]|content-security-policy(?:-report-only)?:)[ \t]*([a-z]+(?:-[a-z]+)+)[ \t]+([^;,"`\n]*)/gim;
const EM_CASA = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Só para diretiva desconhecida: domínio, com ou sem curinga, ou endereço numérico. */
const NOME_DE_MAQUINA =
  /^(\*\.)?([a-z0-9-]+\.)+([a-z]{2,}|\*)$|^(\d{1,3}\.){3}\d{1,3}$|^\[[0-9a-f:.]+\]$/i;
/** Palavra reservada vem entre aspas; o que é montado na hora não dá para ler no código. */
const RESERVADO = /^('|\$\{)/;
/** Esquemas que não saem do navegador: não há máquina do outro lado. */
const SEM_REDE = /^(data|blob|mediastream|filesystem):/i;
/** Base inventada: o que resolver para ela não saiu da própria origem. */
const BASE = "https://base-interna/";

/**
 * O endereço externo de um item de diretiva, ou nulo se ele não sai da própria origem. Quem
 * diz a máquina é o mesmo resolvedor de endereços do navegador, e não o formato escrito.
 */
function externo(
  item: string,
  conhecida: boolean,
  emCasa: ReadonlySet<string>,
  emRelatos = false,
): string | null {
  if (!item || RESERVADO.test(item) || SEM_REDE.test(item)) return null;
  // Um esquema inteiro, ou `*`, libera qualquer lugar ou outro aplicativo: também tem dono.
  if (item === "*" || /^[a-z][a-z0-9+.-]*:$/i.test(item)) return item;
  // Começando por barra ou por esquema, é uma referência; o resto é máquina, como na política.
  // Em `report-uri` todo item é um endereço, que o navegador resolve contra a página.
  const referencia = emRelatos || /^([/\\]|[a-z][a-z0-9+.-]*:[/\\])/i.test(item);
  const semCuringa = item.replace(/:\*(?=$|[/\\])/, "");
  let url: URL;
  try {
    url = new URL(referencia ? semCuringa : `//${semCuringa}`, BASE);
  } catch {
    return conhecida ? item : null;
  }
  const host = url.hostname;
  if (host === new URL(BASE).hostname || emCasa.has(host)) return null;
  // Na diretiva desconhecida: com esquema ou porta escritos, uma palavra só também é endereço.
  const pareceEndereco = referencia || url.port !== "" || semCuringa !== item;
  return conhecida || pareceEndereco || NOME_DE_MAQUINA.test(host) ? host || item : null;
}

/**
 * O que as diretivas escritas num texto liberam para fora. `daPessoa`: itens escritos
 * exatamente assim não contam.
 */
function nasDiretivas(
  texto: string,
  emCasa: ReadonlySet<string>,
  daPessoa: ReadonlySet<string> = new Set(),
): string[] {
  return [...texto.matchAll(DIRETIVA)].flatMap(([, escrito, valor]) => {
    const nome = (escrito as string).toLowerCase();
    if (SEM_ENDERECO.has(nome)) return [];
    const conhecida = ACEITAM_ENDERECO.has(nome);
    return (valor as string)
      .split(/\s+/)
      .flatMap((item) =>
        daPessoa.has(item) ? [] : (externo(item, conhecida, emCasa, nome === "report-uri") ?? []),
      );
  });
}

/**
 * O que o cabeçalho de uma resposta libera e não é de fornecedor. `daPessoa`: a origem inteira
 * do retorno daquele pedido (ou o esquema do aplicativo dela), e só escrita assim. No que sai
 * de verdade, nem o computador da pessoa entra sem ser esse retorno.
 */
export function foraDaLista(
  politica: string,
  fornecedores: readonly Fornecedor[],
  daPessoa: readonly string[] = [],
): string[] {
  const liberados = new Set(fornecedores.flatMap((f) => f.enderecos));
  const achados = nasDiretivas(
    `content-security-policy: ${politica}`,
    new Set(),
    new Set(daPessoa),
  );
  return [...new Set(achados)].filter((endereco) => !liberados.has(endereco));
}

/** Conectores e endereços externos que não pertencem a nenhum fornecedor da lista. */
export function semFornecedor(
  { conectores, textos }: { conectores: readonly string[]; textos: readonly string[] },
  fornecedores: readonly Fornecedor[],
): string[] {
  const enderecos = textos.flatMap((texto) => [
    ...nasDiretivas(texto, EM_CASA),
    // Endereço escrito inteiro fora de uma diretiva, no mesmo arquivo.
    ...[...texto.matchAll(/(?:https?|wss?):\/\/([*a-z0-9][a-z0-9.*-]*\.[a-z]{2,})/gi)].map(
      (achado) => achado[1] as string,
    ),
  ]);
  const declarados = (campo: "conectores" | "enderecos") =>
    new Set(fornecedores.flatMap((fornecedor) => fornecedor[campo]));
  const [pastas, hosts] = [declarados("conectores"), declarados("enderecos")];
  return [
    ...conectores.filter((nome) => !pastas.has(nome)).map((nome) => `conector ${nome}`),
    ...[...new Set(enderecos)].filter((host) => !hosts.has(host)).map((host) => `endereço ${host}`),
  ];
}
