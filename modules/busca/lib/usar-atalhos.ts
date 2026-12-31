/** Os atalhos que valem para a conta, e o disparo de cada um pelo teclado. */
import {
  alvoDoComando,
  type ComandoDeTeclado,
  ehNavegacao,
  pedirComando,
} from "@app/cliente/comandos";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { useEffect, useMemo, useRef, useState } from "react";
import { respostaDosAtalhos } from "../contrato.ts";
import { atalhosValendo, combinacaoDe, type Escolhas, lerEscolhas } from "../dominio.ts";

/**
 * ⌘ e os nomes do Mac, ou Ctrl nos outros. Só depois de montar: o servidor não sabe qual é o
 * aparelho, e o primeiro desenho tem de ser igual ao dele.
 */
export function useAparelhoApple() {
  const [apple, setApple] = useState<boolean | null>(null);
  useEffect(() => setApple(/Mac|iPhone|iPad/.test(navigator.userAgent)), []);
  return apple;
}

const SEM_TROCAS: Escolhas = {};

/** As trocas gravadas. Sem resposta (sem internet, por exemplo), valem as de fábrica. */
export function useTrocasDeAtalho() {
  const consulta = useConsulta("atalhos", {
    mudaComDia: false,
    validar: (valor) => respostaDosAtalhos.parse(valor),
  });
  const texto = consulta.dados?.combos;
  const escolhas = useMemo(() => (texto && lerEscolhas(texto)) || SEM_TROCAS, [texto]);
  return { ...consulta, escolhas };
}

const escrevendo = (alvo: EventTarget | null) =>
  alvo instanceof HTMLElement &&
  (alvo.isContentEditable ||
    alvo.matches(
      "textarea, select, input:not([type=checkbox], [type=radio], [type=button], [type=submit])",
    ));

/** Nada dispara enquanto se digita, nem com uma janela aberta, nem em tecla que alguém já usou. */
export function useDisparoDosAtalhos(
  comandos: readonly ComandoDeTeclado[],
  atalhos: ReadonlyMap<string, string | null>,
) {
  const { navegacao } = useCliente();
  const atual = useRef({ comandos, atalhos, navegacao });
  atual.current = { comandos, atalhos, navegacao };

  useEffect(() => {
    const executar = (comando: ComandoDeTeclado) => {
      const foco = document.activeElement;
      // Sem tela para ir e sem nada que atenda, a tecla segue o caminho dela.
      if (!ehNavegacao(comando.id) && !comando.tela && !alvoDoComando(comando, foco)) return false;
      pedirComando(comando, (tela) => atual.current.navegacao.irPara(tela), foco);
      return true;
    };
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.defaultPrevented || evento.repeat || evento.isComposing) return;
      const combinacao = combinacaoDe(evento);
      if (!combinacao || escrevendo(evento.target)) return;
      if (document.querySelector("dialog[open]")) return;
      const comando = atual.current.comandos.find(
        ({ id }) => atual.current.atalhos.get(id) === combinacao,
      );
      if (comando && executar(comando)) evento.preventDefault();
    };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, []);
}

export const useAtalhosValendo = (comandos: readonly ComandoDeTeclado[], escolhas: Escolhas) =>
  useMemo(() => atalhosValendo(comandos, escolhas), [comandos, escolhas]);

export interface ItemDoMenu {
  id: string;
  name: string;
  shortcut: string | null;
}

/**
 * No Mac: entrega ao menu o que a tela oferece, com as combinações que valem, e executa o que for
 * escolhido nele. Com uma janela aberta nada roda; pelo teclado, também não num campo.
 */
export function useMenuDeComandos(
  comandos: readonly ComandoDeTeclado[],
  atalhos: ReadonlyMap<string, string | null>,
  publicar: ((itens: readonly ItemDoMenu[]) => void) | undefined,
) {
  const { navegacao } = useCliente();
  const atual = useRef({ comandos, navegacao });
  atual.current = { comandos, navegacao };

  useEffect(() => {
    publicar?.(
      comandos.slice(0, 60).map(({ id, nome }) => ({
        id,
        name: nome.slice(0, 80),
        shortcut: atalhos.get(id) ?? null,
      })),
    );
  }, [comandos, atalhos, publicar]);

  useEffect(() => {
    if (!publicar) return;
    const aoEscolher = (evento: Event) => {
      const { id, keyboard } = (evento as CustomEvent<{ id: string; keyboard: boolean }>).detail;
      const comando = atual.current.comandos.find((um) => um.id === id);
      if (!comando || document.querySelector("dialog[open]")) return;
      if (keyboard && escrevendo(document.activeElement)) return;
      pedirComando(comando, (tela) => atual.current.navegacao.irPara(tela), document.activeElement);
    };
    window.addEventListener("casca:comando", aoEscolher);
    return () => {
      window.removeEventListener("casca:comando", aoEscolher);
      publicar([]);
    };
  }, [publicar]);
}
