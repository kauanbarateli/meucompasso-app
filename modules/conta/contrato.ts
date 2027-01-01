/** O que o cadastro e a consulta aceitam. A regra da senha é do domínio: aqui só o tamanho. */
import { z } from "zod";
import {
  cenasDoTopo,
  destinosDoMenu,
  enderecoDoAtalho,
  escolhasDoTopo,
  formatosDoMenu,
  gruposDoMenu,
  MAXIMO_DE_ATALHOS_DO_MENU,
  regiaoConhecida,
  tiposDeAtalho,
} from "./dominio.ts";

export const LIMITES = { nome: 100, email: 254, senhaLida: 1024 } as const;

export const RECUPERACAO_SEGUNDOS = 60 * 60;
const emailDaConta = z
  .string()
  .trim()
  .pipe(z.email().max(LIMITES.email))
  .refine((email) => !email.toLowerCase().endsWith("@separada.invalid"));
const senhaDigitada = z
  .string()
  .max(LIMITES.senhaLida)
  .refine((senha) => !senha.includes("\u0000"));
const tokenDeRecuperacao = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const trocarEmail = z.strictObject({
  email: emailDaConta,
  senhaAtual: senhaDigitada.min(1),
});
export const confirmarEmail = z.union([
  z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
  z.strictObject({ codigo: z.string().regex(/^\d{6}$/) }),
]);
export const pedirRecuperacao = z.object({ email: emailDaConta });
export const conferirRecuperacao = z.object({ token: tokenDeRecuperacao });
export const novaSenha = conferirRecuperacao.extend({ senha: senhaDigitada });
export const trocaDeSenha = z.object({ senhaAtual: senhaDigitada.min(1), senha: senhaDigitada });

export const semEntrada = z.object({});

const semNulo = (valor: string) => !valor.includes("\u0000");

export const cadastro = z.object({
  nome: z
    .string()
    .trim()
    .min(1)
    .refine((nome) => semNulo(nome) && [...nome].length <= LIMITES.nome),
  email: emailDaConta,
  senha: senhaDigitada,
  /** A versão de cada texto que a pessoa leu na tela e marcou. */
  aceite: z.record(z.string().max(40), z.number().int().positive()),
  fuso: z.string().transform((nome, contexto) => {
    const lida = regiaoConhecida(nome);
    if (lida) return lida;
    contexto.addIssue({ code: "custom" });
    return z.NEVER;
  }),
});

export type Cadastro = z.infer<typeof cadastro>;
export const cadastroPorDisputa = cadastro
  .omit({ email: true })
  .extend({ token: tokenDeRecuperacao });

/** Só entra região que o sistema conhece, gravada como ele a escreve. */
const regiao = z
  .string()
  .max(64)
  .transform((nome, contexto) => {
    const lida = regiaoConhecida(nome);
    if (lida) return lida;
    contexto.addIssue({ code: "custom" });
    return z.NEVER;
  });

export const trocaDeFuso = z.object({ timezone: regiao });
export const recusaDeFuso = z.object({ declined_timezone: regiao });

export const respostaFusoDaConta = z
  .object({
    id: z.string(),
    version: z.number().int().positive(),
    fuso: z.string().min(1),
    reconhecido: z.boolean(),
    recusados: z.array(z.string()),
  })
  .nullable();

/** A resposta da própria conta é validada antes de chegar à interface. */
export const respostaMinhaConta = z.object({
  // Vazio só no app local, antes de a pessoa escrever o nome: o serviço sempre tem um.
  nome: z
    .string()
    .refine(
      (nome) =>
        nome === "" ||
        (nome.trim().length > 0 && semNulo(nome) && [...nome].length <= LIMITES.nome),
    ),
  email: z.email().max(LIMITES.email).nullable(),
  emailConfirmado: z.boolean(),
  trocaEmailPendente: z.boolean(),
  fuso: z.string().min(1),
  aparencia: z.object({
    theme: z.enum(["sistema", "claro", "grafite"]),
    transparency: z.boolean(),
    reduce_motion: z.boolean(),
    version: z.number().int().positive(),
  }),
});

/** Formato compartilhado pelas duas cascas e pela persistência da conta. */
export const aparencia = z
  .object({
    tema: z.enum(["sistema", "claro", "grafite"]),
    transparencia: z.boolean(),
    reduzirMovimento: z.boolean(),
  })
  .strict();

/** Os nomes da resposta e do comando são os do formato de rede. */
export const aparenciaDoServico = z.object({
  theme: z.enum(["sistema", "claro", "grafite"]),
  transparency: z.boolean(),
  reduce_motion: z.boolean(),
});
export const respostaAparencia = aparenciaDoServico.extend({
  version: z.number().int().positive(),
});

const semRepetir = (itens: readonly string[]) => new Set(itens).size === itens.length;

/** A preferência de menu nos nomes de rede: a resposta, o comando e a cópia do Mac (ADR 0142). */
export const preferenciaDoMenuDoServico = z.strictObject({
  format: z.enum(formatosDoMenu),
  menu_shortcuts: z.array(z.enum(destinosDoMenu)).max(MAXIMO_DE_ATALHOS_DO_MENU).refine(semRepetir),
  collapsed_groups: z.array(z.enum(gruposDoMenu)).refine(semRepetir),
  summaries: z.boolean(),
});
export const respostaDaPreferenciaDoMenu = preferenciaDoMenuDoServico.extend({
  id: z.uuid(),
  version: z.number().int().positive(),
});
export type PreferenciaDoMenuNaTela = z.infer<typeof respostaDaPreferenciaDoMenu>;
/** Só o que desenha o menu, sem conta nem versão: o que o Mac guarda para a primeira pintura. */
export type DesenhoDoMenu = z.infer<typeof preferenciaDoMenuDoServico>;

const nomeDoPerfil = z
  .string()
  .trim()
  .min(1)
  .refine(
    (nome) => nome.isWellFormed() && !/[\p{Cc}]/u.test(nome) && [...nome].length <= LIMITES.nome,
  );
const linkDoPerfil = z
  .strictObject({
    type: z.enum(tiposDeAtalho),
    url: z.string().max(2048).nullable(),
  })
  .superRefine((link, contexto) => {
    if (link.url !== null && enderecoDoAtalho(link.url, link.type) !== link.url) {
      contexto.addIssue({
        code: "custom",
        message: "Informe um endereço HTTPS válido para este atalho.",
      });
    }
  });
export const atalhosDoPerfil = z
  .array(linkDoPerfil)
  .length(3)
  .refine((links) => new Set(links.map((link) => link.type)).size === 3);
export const alteracaoDoPerfil = z
  .strictObject({
    name: nomeDoPerfil.optional(),
    preferred_name: nomeDoPerfil.nullable().optional(),
    photo_id: z.uuid().nullable().optional(),
    links: atalhosDoPerfil.optional(),
  })
  .refine((dados) => Object.keys(dados).length > 0);

/** Resposta da própria conta, usada por todas as superfícies do perfil. */
export const respostaDoPerfil = z.strictObject({
  id: z.uuid(),
  version: z.number().int().positive(),
  // Vazio só no app local, antes de a pessoa escrever o nome.
  name: nomeDoPerfil.or(z.literal("")),
  preferred_name: nomeDoPerfil.nullable(),
  email: z.email().max(LIMITES.email).nullable(),
  fuso: z.string().min(1),
  photo_id: z.uuid().nullable(),
  links: atalhosDoPerfil,
});
export type PerfilDaConta = z.infer<typeof respostaDoPerfil>;

/** Identificador privado e foco normalizado em décimos de milésimo. */
export const capaDoPainel = z.strictObject({
  image_id: z.uuid().nullable(),
  focus_x: z.number().int().min(0).max(10000),
  focus_y: z.number().int().min(0).max(10000),
});
export const alteracaoDaCapa = z.strictObject({ cover: capaDoPainel });
/** A escolha da imagem do topo (ADR 0143). */
export const alteracaoDaEscolhaDaCapa = z.strictObject({ choice: z.enum(escolhasDoTopo) });
/** Apagar a foto é ação própria: trocar de imagem não a apaga. */
export const apagamentoDaFotoDaCapa = z.strictObject({ photo_id: z.null() });

/** A resposta de antes da escolha, e a da miniatura que o Mac guarda: só a imagem que aparece. */
export const respostaDaCapaDeAntes = z.strictObject({
  id: z.uuid(),
  version: z.number().int().positive(),
  cover: capaDoPainel,
});

/**
 * `cover` é o que aparece; `photo`, a foto guardada, em uso ou não; `photo_available` diz se a foto
 * própria pode ser oferecida. O serviço de antes responde só `cover`, e o resto se deduz dele.
 */
export const respostaDaCapa = respostaDaCapaDeAntes
  .extend({
    choice: z.enum(escolhasDoTopo).optional(),
    scene: z.enum(cenasDoTopo).optional(),
    photo: capaDoPainel.extend({ image_id: z.uuid() }).nullable().optional(),
    photo_available: z.boolean().optional(),
  })
  .transform(({ choice, scene, photo, photo_available, ...resto }) => {
    const { image_id, focus_x, focus_y } = resto.cover;
    const foto = photo !== undefined ? photo : image_id ? { image_id, focus_x, focus_y } : null;
    return {
      ...resto,
      choice: scene ?? choice ?? (foto ? ("foto_propria" as const) : ("gravura_1" as const)),
      photo: foto,
      photo_available: photo_available ?? foto !== null,
    };
  });

/** Os agentes de fora conectados (MC26-01). */
export const respostaDosAgentes = z.strictObject({
  agents: z.array(
    z.strictObject({
      id: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      client_id: z.string(),
      name: z.string(),
      created_at: z.string(),
      last_contact_at: z.string(),
      access_expired: z.boolean(),
      capabilities: z.array(z.string()),
    }),
  ),
});
export type AgenteNaTela = z.infer<typeof respostaDosAgentes>["agents"][number];

/** Os aparelhos com o app instalado, o atual primeiro (MS-60). */
export const respostaDosAparelhos = z.strictObject({
  devices: z.array(
    z.strictObject({
      id: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      client_id: z.string(),
      name: z.string(),
      app_version: z.string(),
      created_at: z.string(),
      last_contact_at: z.string(),
      access_expired: z.boolean(),
      current: z.boolean(),
    }),
  ),
});
export type AparelhoNaTela = z.infer<typeof respostaDosAparelhos>["devices"][number];

/** Progresso pertence à conta e usa os mesmos identificadores em todas as cascas. */
export const etapaDoOnboarding = z.enum([
  "boas_vindas",
  "perfil",
  "painel",
  "cofre",
  "contas",
  "revisao",
]);
const etapasDoOnboarding = z
  .array(etapaDoOnboarding)
  .max(6)
  .refine((etapas) => new Set(etapas).size === etapas.length);
export const mudancaDoOnboarding = z
  .strictObject({
    current_step: etapaDoOnboarding.optional(),
    completed_steps: etapasDoOnboarding.optional(),
    skipped_steps: etapasDoOnboarding.optional(),
    // Concluir não se desfaz.
    finished: z.literal(true).optional(),
    resume_seen: z.literal(true).optional(),
  })
  .refine((campos) => Object.keys(campos).length > 0);

/** O que a consulta `onboarding` devolve; nulo quando a conta ainda não tem registro. */
export const respostaDoOnboarding = z.strictObject({
  id: z.uuid(),
  version: z.number().int().positive(),
  current_step: etapaDoOnboarding,
  completed_steps: etapasDoOnboarding,
  skipped_steps: etapasDoOnboarding,
  finished: z.boolean(),
  /** UTC com milissegundos; nulo enquanto a conclusão espera na fila do Mac. */
  finished_at: z.iso.datetime().nullable(),
  resume_seen: z.boolean(),
});
export type OnboardingNaTela = z.infer<typeof respostaDoOnboarding>;
