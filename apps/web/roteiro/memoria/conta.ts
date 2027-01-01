import type { Fuso } from "@app/base/tempo";
import { FalhaDeDados, type PortaDeDados, type Recibo } from "@app/cliente/dados";
import { regiaoConhecida } from "@app/conta/dominio";
import { comConfiguracaoSintetica } from "./configuracao.ts";

/** Dados sintéticos da consulta para o roteiro em memória. */
export function comContaSintetica(porta: PortaDeDados, fuso: Fuso | null): PortaDeDados {
  const contaInvalida = new URLSearchParams(location.search).get("contaInvalida");
  let perfil = {
    id: "00000000-0000-4000-8000-000000000001",
    version: 1,
    name: "Clara Sintética",
    preferred_name: null as string | null,
    email: "clara@exemplo.invalid",
    fuso: fuso ?? "America/Sao_Paulo",
    photo_id: null as string | null,
    links: [
      { type: "portfolio", url: null as string | null },
      { type: "linkedin", url: null as string | null },
      { type: "instagram", url: null as string | null },
    ],
  };
  const recibos = new Map<string, Recibo>();
  const daConta = {
    id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a41",
    version: 1,
    fuso: contaInvalida === "fuso" ? ("Fuso/Desconhecido" as Fuso) : (fuso ?? "America/Sao_Paulo"),
    recusados: [] as string[],
  };
  const conhecido = () => regiaoConhecida(daConta.fuso);
  return comConfiguracaoSintetica({
    ...porta,
    consultar(nome, parametros) {
      if (nome === "exemploLento")
        return new Promise((resolve) =>
          setTimeout(() => resolve({ texto: "Chegou depois" }), 5500),
        );
      if (nome === "capaDoPainel") {
        const armazenamento = window.memoria?.armazenamentoDeProva;
        if (armazenamento === "falha")
          return Promise.reject(new FalhaDeDados("sem_resposta", "Sem resposta."));
        return Promise.resolve({
          id: perfil.id,
          version: perfil.version,
          cover: { image_id: null, focus_x: 5000, focus_y: 5000 },
          ...(armazenamento !== "sem_sinal" && {
            photo_available: armazenamento !== "desligado",
          }),
        });
      }
      if (nome === "fusoDaConta")
        return Promise.resolve({
          ...daConta,
          recusados: [...daConta.recusados],
          reconhecido: conhecido() !== null,
        });
      if (nome === "perfilDaConta") {
        if (new URLSearchParams(location.search).has("contaLenta")) return new Promise(() => {});
        if (new URLSearchParams(location.search).has("semConta"))
          return Promise.reject(new FalhaDeDados("sem_resposta", "Sem resposta."));
        if (contaInvalida === "nula") return Promise.resolve(null);
        if (contaInvalida === "ausente")
          return Promise.resolve({ email: perfil.email, fuso: perfil.fuso });
        if (contaInvalida === "vazia") return Promise.resolve({ ...perfil, name: "  " });
        if (contaInvalida === "fuso")
          return Promise.resolve({ ...perfil, fuso: "Fuso/Desconhecido" });
        return Promise.resolve({
          ...structuredClone(perfil),
          email: new URLSearchParams(location.search).has("contaSeparada") ? null : perfil.email,
          fuso: conhecido() ?? "America/Sao_Paulo",
        });
      }
      if (nome !== "minhaConta") return porta.consultar(nome, parametros);
      if (new URLSearchParams(location.search).has("contaLenta")) return new Promise(() => {});
      if (new URLSearchParams(location.search).has("semConta"))
        return Promise.reject(new FalhaDeDados("sem_resposta", "Sem resposta."));
      if (contaInvalida === "nula") return Promise.resolve(null);
      if (contaInvalida === "ausente")
        return Promise.resolve({ email: "clara@exemplo.invalid", fuso: "America/Sao_Paulo" });
      if (contaInvalida === "vazia")
        return Promise.resolve({
          nome: "  ",
          email: "clara@exemplo.invalid",
          fuso: "America/Sao_Paulo",
        });
      if (contaInvalida === "fuso")
        return Promise.resolve({
          nome: "Clara Sintética",
          email: "clara@exemplo.invalid",
          fuso: "Fuso/Desconhecido",
        });
      const separada = new URLSearchParams(location.search).has("contaSeparada");
      return porta.consultar(nome, parametros).then((valor) => {
        const conta = valor as { fuso: string };
        return {
          ...conta,
          nome: perfil.name,
          email: separada ? null : perfil.email,
          emailConfirmado: false,
          trocaEmailPendente: separada,
          fuso: conhecido() ?? "America/Sao_Paulo",
        };
      });
    },
    async enviar(operacao) {
      if (operacao.command === "trocarFuso" || operacao.command === "recusarFuso") {
        const troca = operacao.command === "trocarFuso";
        const campo = troca ? operacao.changes.timezone : operacao.changes.declined_timezone;
        const escolhido = String(campo?.next);
        const conflito = troca && campo?.seen !== daConta.fuso && escolhido !== daConta.fuso;
        if (!conflito) {
          daConta.version++;
          if (troca) daConta.fuso = escolhido as Fuso;
          else if (!daConta.recusados.includes(escolhido)) daConta.recusados.push(escolhido);
        }
        return {
          operation_id: operacao.operation_id,
          result: conflito ? "conflict" : "applied",
          entity_id: daConta.id,
          version: daConta.version,
          code: null,
          message: null,
        };
      }
      if (operacao.command !== "editarPerfil") return porta.enviar(operacao);
      const repetido = recibos.get(operacao.operation_id);
      if (repetido) return repetido;
      const divergente =
        operacao.entity_id !== perfil.id ||
        Object.entries(operacao.changes).some(
          ([campo, mudanca]) =>
            JSON.stringify(perfil[campo as keyof typeof perfil]) !== JSON.stringify(mudanca.seen) &&
            JSON.stringify(perfil[campo as keyof typeof perfil]) !== JSON.stringify(mudanca.next),
        );
      if (divergente) {
        const recusado: Recibo = {
          operation_id: operacao.operation_id,
          entity_id: operacao.entity_id,
          result: "conflict",
          code: "versao_antiga",
          message: "O perfil mudou.",
          version: perfil.version,
        };
        recibos.set(operacao.operation_id, recusado);
        return recusado;
      }
      const name = operacao.changes.name?.next;
      const preferido = operacao.changes.preferred_name?.next;
      const photo = operacao.changes.photo_id?.next;
      const links = operacao.changes.links?.next;
      perfil = {
        ...perfil,
        version: perfil.version + 1,
        ...(typeof name === "string" && { name }),
        ...(preferido === null || typeof preferido === "string"
          ? { preferred_name: preferido }
          : {}),
        ...(photo === null || typeof photo === "string" ? { photo_id: photo } : {}),
        ...(Array.isArray(links) ? { links } : {}),
      };
      const recibo: Recibo = {
        operation_id: operacao.operation_id,
        entity_id: operacao.entity_id,
        result: "applied" as const,
        code: null,
        message: null,
        version: perfil.version,
      };
      recibos.set(operacao.operation_id, recibo);
      return recibo;
    },
  });
}
