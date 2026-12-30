/** Como os perfis do Painel vão para a conta e voltam dela. */
import { mudancaDoPainel } from "../contrato.ts";
import type { BlocoNoPerfil, PerfilDoPainel } from "../dominio.ts";

export type EstadoDosPerfis = { selecionado: string; perfis: PerfilDoPainel[] };

export function escreverPerfis(estado: EstadoDosPerfis): string {
  const blocos = (items: readonly BlocoNoPerfil[]) =>
    items.map(({ id, visivel, tamanho }) => ({ id, visible: visivel, size: tamanho }));
  return JSON.stringify({
    selected: estado.selecionado,
    profiles: estado.perfis.map((perfil) => ({
      id: perfil.id,
      name: perfil.nome,
      blocks: blocos(perfil.blocos),
      defaults: blocos(perfil.padrao),
    })),
  });
}
export function lerPerfis(texto: string): EstadoDosPerfis {
  if (!mudancaDoPainel.safeParse({ state: texto }).success) throw new Error("Perfis inválidos.");
  const lido = JSON.parse(texto) as {
    selected: string;
    profiles: {
      id: string;
      name: string;
      blocks: { id: string; visible: boolean; size: "larga" | "estreita" }[];
      defaults: { id: string; visible: boolean; size: "larga" | "estreita" }[];
    }[];
  };
  const blocos = (items: (typeof lido.profiles)[number]["blocks"]) =>
    items.map(({ id, visible, size }) => ({ id, visivel: visible, tamanho: size }));
  if (!lido.profiles.length || !lido.profiles.some((perfil) => perfil.id === lido.selected))
    throw new Error("Perfis inválidos.");
  return {
    selecionado: lido.selected,
    perfis: lido.profiles.map((perfil) => ({
      id: perfil.id,
      nome: perfil.name,
      blocos: blocos(perfil.blocks),
      padrao: blocos(perfil.defaults),
    })),
  };
}
