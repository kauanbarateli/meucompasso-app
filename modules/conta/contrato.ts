/** O que o cadastro e a consulta aceitam. A regra da senha é do domínio: aqui só o tamanho. */
import { z } from "zod";
import { regiaoConhecida } from "./dominio.ts";

export const LIMITES = { nome: 100, email: 254, senhaLida: 1024 } as const;

export const RECUPERACAO_SEGUNDOS = 60 * 60;
const emailDaConta = z.string().trim().pipe(z.email().max(LIMITES.email));
const senhaDigitada = z
  .string()
  .max(LIMITES.senhaLida)
  .refine((senha) => !senha.includes("\u0000"));
const tokenDeRecuperacao = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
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
  nome: z
    .string()
    .refine((nome) => nome.trim().length > 0 && semNulo(nome) && [...nome].length <= LIMITES.nome),
  email: z.email().max(LIMITES.email),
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
