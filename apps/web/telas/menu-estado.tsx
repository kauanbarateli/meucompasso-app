"use client";

import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import {
  type DestinoDoMenu,
  destinosDoMenu,
  destinosVisiveis,
  PREFERENCIA_INICIAL_DO_MENU,
} from "@app/conta/dominio";
import { usePreferenciaDoMenu } from "@app/conta/interface";
import { type TelaRegistrada, useAreas } from "@app/painel/interface";
import { createContext, type ReactNode, useContext, useRef, useState } from "react";

type Escolha = typeof PREFERENCIA_INICIAL_DO_MENU;
export type Destino = Pick<TelaRegistrada, "endereco" | "titulo" | "icone" | "Contador"> & {
  id: DestinoDoMenu;
};

function useEscolha(telas: readonly TelaRegistrada[]) {
  const cliente = useCliente();
  const consulta = usePreferenciaDoMenu();
  const { foraDoMenu } = useAreas();
  const [previa, mostrar] = useState<Escolha | null>(null);
  const [aviso, avisar] = useState("");
  const [origem, definirOrigem] = useState<"menu" | "ajustes">("ajustes");
  const gravando = useRef(false);
  const pendente = useRef<{ chave: string; operacao: Operacao } | null>(null);
  const escolha: Escolha = previa ?? consulta.dados ?? PREFERENCIA_INICIAL_DO_MENU;
  const destinos: Destino[] = [];
  for (const id of destinosVisiveis(destinosDoMenu, foraDoMenu)) {
    if (id === "ajustes")
      destinos.push({ id, titulo: "Ajustes", endereco: "/ajustes", icone: "ajustes" });
    else {
      const tela = telas.find((t) => t.id === id);
      if (tela && !foraDoMenu.has(tela.modulo ?? tela.id)) destinos.push({ ...tela, id });
    }
  }

  async function mudar(campos: Partial<Escolha>, de: "menu" | "ajustes" = "ajustes") {
    const atual = consulta.dados;
    if (!atual || gravando.current) return false;
    const changes: Operacao["changes"] = {};
    for (const campo of Object.keys(campos) as (keyof Escolha)[]) {
      const seen = atual[campo],
        next = campos[campo];
      if (JSON.stringify(seen) !== JSON.stringify(next)) changes[campo] = { seen, next };
    }
    if (!Object.keys(changes).length) return true;
    const chave = JSON.stringify([atual.id, atual.version, changes]);
    if (pendente.current?.chave !== chave) {
      pendente.current = {
        chave,
        operacao: criarOperacao(
          {
            command: "mudarPreferenciaDoMenu",
            entity_id: atual.id,
            observed_version: atual.version,
            changes,
          },
          cliente,
        ),
      };
    }
    gravando.current = true;
    definirOrigem(de);
    avisar("");
    const proxima = { ...atual, ...campos };
    mostrar(proxima);
    try {
      let versao = atual.version + 1;
      try {
        const recibo = await cliente.dados.enviar(pendente.current.operacao);
        pendente.current = null;
        if (recibo.result !== "applied") {
          await consulta.revalidar();
          avisar(
            recibo.result === "conflict"
              ? "O menu mudou em outro aparelho. Confira a escolha da conta."
              : (recibo.message ?? "Não foi possível salvar o menu."),
          );
          return false;
        }
        versao = recibo.version ?? versao;
      } catch (erro) {
        if (!(erro instanceof FalhaGuardadaNaFila)) throw erro;
        pendente.current = null;
      }
      // A cópia do Mac já guarda a fila. A releitura traz também campos alterados em outro aparelho.
      consulta.alterar(() => ({
        ...proxima,
        menu_shortcuts: [...proxima.menu_shortcuts],
        collapsed_groups: [...proxima.collapsed_groups],
        version: versao,
      }));
      await consulta.revalidar();
      return true;
    } catch (erro) {
      avisar(
        erro instanceof FalhaDeDados && erro.codigo === "sem_permissao"
          ? "Você não tem permissão para alterar o menu."
          : "Não foi possível salvar o menu. Confira a conexão e tente de novo.",
      );
      return false;
    } finally {
      gravando.current = false;
      mostrar(null);
    }
  }
  return {
    escolha,
    destinos,
    mudar,
    aviso: origem === "ajustes" ? aviso : "",
    avisoDoMenu: origem === "menu" ? aviso : "",
    dispensar: () => avisar(""),
    ocupado: !!previa,
    pronto: !!consulta.dados,
    erro: consulta.erro,
    tentar: consulta.tentarDeNovo,
  };
}

const Contexto = createContext<ReturnType<typeof useEscolha> | null>(null);
export function ProvedorDoMenu({
  telas,
  children,
}: {
  telas: readonly TelaRegistrada[];
  children: ReactNode;
}) {
  const valor = useEscolha(telas);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useMenu() {
  const contexto = useContext(Contexto);
  if (!contexto) throw new Error("Falta o provedor do menu.");
  return contexto;
}
