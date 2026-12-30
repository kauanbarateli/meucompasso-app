import { z } from "zod";

const bloco = z.strictObject({
  id: z.string().min(1).max(100),
  visible: z.boolean(),
  size: z.enum(["larga", "estreita"]),
});
const perfil = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(80),
  blocks: z.array(bloco).max(200),
  defaults: z.array(bloco).max(200),
});
const estado = z
  .strictObject({
    selected: z.uuid(),
    profiles: z.array(perfil).min(1).max(50),
  })
  .superRefine((valor, contexto) => {
    const ids = valor.profiles.map((item) => item.id);
    if (new Set(ids).size !== ids.length || !ids.includes(valor.selected))
      contexto.addIssue({ code: "custom", message: "Seleção ou perfis inválidos." });
    for (const item of valor.profiles)
      for (const blocos of [item.blocks, item.defaults]) {
        if (new Set(blocos.map((item) => item.id)).size !== blocos.length)
          contexto.addIssue({ code: "custom", message: "Bloco repetido." });
      }
  });

export const mudancaDoPainel = z.strictObject({
  state: z
    .string()
    .max(100_000)
    .refine((texto) => {
      try {
        return estado.safeParse(JSON.parse(texto)).success;
      } catch {
        return false;
      }
    }),
});
export const consultaDoPainel = z.strictObject({});
