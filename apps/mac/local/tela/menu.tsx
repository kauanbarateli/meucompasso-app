import { lerProduto } from "@app/base/produto";
import { type FormatoDoMenu, PREFERENCIA_INICIAL_DO_MENU } from "@app/conta/dominio";
import { Icone, type LinkNavegacao, MenuLateral } from "@app/ui";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { Assinatura } from "../../../web/telas/assinatura.tsx";
import "./menu.css";

export const titulos = {
  painel: "Painel",
  tarefas: "Tarefas",
  notas: "Notas",
  projetos: "Projetos",
  agenda: "Agenda",
  habitos: "Hábitos",
  estudos: "Estudos",
  biblioteca: "Biblioteca",
  financas: "Finanças",
  ajustes: "Ajustes",
};
export type Area = keyof typeof titulos;

const Link = ({
  destino,
  children,
  onClick,
  ...props
}: ComponentProps<LinkNavegacao> & { "aria-description"?: string | undefined }) => (
  <a
    {...props}
    href={destino}
    title={props["aria-description"] ?? titulos[destino.slice(1) as Area]}
    onClick={(evento) => {
      evento.preventDefault();
      onClick?.();
    }}
  >
    {children}
  </a>
);

export function MenuLocal({
  area,
  formato,
  projetos,
  agenda,
  lembrete,
  estudos,
  biblioteca,
  search,
  notices,
  capture,
  irPara,
}: {
  area: Area;
  projetos: boolean;
  agenda: boolean;
  lembrete?: string | undefined;
  estudos: boolean;
  biblioteca: boolean;
  search: (trigger: HTMLElement) => void;
  notices: { count: number; show: (trigger: HTMLElement) => void };
  capture: (trigger: HTMLElement) => void;
  formato: FormatoDoMenu | undefined;
  irPara: (area: Area) => void;
}) {
  const raiz = useRef<HTMLDivElement>(null);
  const gatilho = useRef<HTMLButtonElement>(null);
  const [aberto, abrir] = useState(false);
  const fixo = formato === "indice";
  const compacto = !fixo && !aberto;
  const { marca, nomeCurto } = lerProduto();
  const assinatura = !formato ? (
    <Icone nome="lista" />
  ) : (
    <Assinatura nome={nomeCurto} compact={!fixo} endereco={fixo ? marca.assinatura : marca.icone} />
  );

  useEffect(() => {
    const menu = raiz.current;
    if (!menu) return;
    function fora(evento: Event) {
      if (evento.target instanceof Node && !menu?.contains(evento.target)) abrir(false);
    }
    function tecla(evento: KeyboardEvent) {
      if (
        evento.altKey ||
        evento.metaKey ||
        evento.ctrlKey ||
        evento.isComposing ||
        evento.defaultPrevented
      )
        return;
      if (aberto && evento.key === "Escape") {
        evento.preventDefault();
        abrir(false);
        gatilho.current?.focus();
        return;
      }
      if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(evento.key)) return;
      evento.preventDefault();
      const links = Array.from(raiz.current?.querySelectorAll("a") ?? []);
      const atual =
        document.activeElement instanceof HTMLAnchorElement
          ? links.indexOf(document.activeElement)
          : -1;
      const volta = evento.key === "ArrowUp" || evento.key === "ArrowLeft";
      const proximo =
        atual === -1
          ? volta
            ? links.length - 1
            : 0
          : (atual + (volta ? -1 : 1) + links.length) % links.length;
      if (!fixo && atual === -1) abrir(true);
      const destino = links[proximo];
      if (destino?.getClientRects().length) destino.focus();
      else
        requestAnimationFrame(() => {
          if (document.activeElement === gatilho.current) destino?.focus();
        });
    }
    menu.addEventListener("keydown", tecla);
    if (aberto) {
      document.addEventListener("pointerdown", fora);
      document.addEventListener("focusin", fora);
    }
    return () => {
      menu.removeEventListener("keydown", tecla);
      document.removeEventListener("pointerdown", fora);
      document.removeEventListener("focusin", fora);
    };
  }, [aberto, fixo]);

  function escolher(destino: Area) {
    abrir(false);
    irPara(destino);
  }

  return (
    <div
      className="menu-local"
      ref={raiz}
      data-formato={formato ?? PREFERENCIA_INICIAL_DO_MENU.format}
      data-aberto={aberto}
    >
      <MenuLateral
        marca={
          fixo ? (
            assinatura
          ) : (
            <button
              type="button"
              ref={gatilho}
              aria-expanded={aberto}
              aria-label={aberto ? "Fechar menu" : "Abrir menu"}
              onClick={(evento) => {
                evento.currentTarget.focus();
                abrir(!aberto);
              }}
            >
              {formato === "borda" && compacto ? "Menu" : assinatura}
              {aberto && <Icone nome="fechar" tamanho={16} />}
            </button>
          )
        }
        busca={
          <>
            <button
              type="button"
              title="Buscar (⌘K)"
              aria-label="Buscar no aplicativo"
              aria-keyshortcuts="Meta+K Control+K"
              onClick={(e) =>
                search(!fixo && aberto ? (gatilho.current ?? e.currentTarget) : e.currentTarget)
              }
            >
              <Icone nome="busca" />
              <span>Buscar</span>
            </button>
            <button
              type="button"
              title="Captura rápida (⌥⇧C)"
              aria-label="Captura rápida"
              aria-keyshortcuts="Alt+Shift+C"
              onClick={(e) =>
                capture(!fixo && aberto ? (gatilho.current ?? e.currentTarget) : e.currentTarget)
              }
            >
              <Icone nome="mais" />
              <span>Capturar</span>
            </button>
            <button
              type="button"
              className="notice-button"
              title="Avisos"
              aria-label={
                notices.count
                  ? `Avisos, ${notices.count} ${notices.count === 1 ? "não visto" : "não vistos"}`
                  : "Avisos"
              }
              onClick={(e) =>
                notices.show(
                  !fixo && aberto ? (gatilho.current ?? e.currentTarget) : e.currentTarget,
                )
              }
            >
              <Icone nome="sino" />
              <span>Avisos</span>
              {notices.count > 0 && (
                <b aria-hidden="true" className="avisos-numero">
                  {Math.min(notices.count, 99)}
                  {notices.count > 99 && "+"}
                </b>
              )}
            </button>
          </>
        }
        navegacao={Link}
        itens={[
          ...(projetos || agenda
            ? [
                {
                  href: "#painel",
                  rotulo: "Painel",
                  icone: "painel" as const,
                  atual: area === "painel",
                  onClick: () => escolher("painel"),
                },
              ]
            : []),
          {
            href: "#tarefas",
            rotulo: "Tarefas",
            icone: "tarefas",
            atual: area === "tarefas",
            onClick: () => escolher("tarefas"),
          },
          {
            href: "#notas",
            rotulo: "Notas",
            icone: "nota",
            atual: area === "notas",
            onClick: () => escolher("notas"),
          },
          ...(projetos
            ? [
                {
                  href: "#projetos",
                  rotulo: "Projetos",
                  icone: "pastas" as const,
                  atual: area === "projetos",
                  onClick: () => escolher("projetos"),
                },
              ]
            : []),
          ...(agenda
            ? [
                {
                  href: "#agenda",
                  rotulo: "Agenda",
                  icone: "calendario" as const,
                  atual: area === "agenda",
                  onClick: () => escolher("agenda"),
                },
              ]
            : []),
          {
            href: "#habitos",
            rotulo: "Hábitos",
            icone: "alvo",
            atual: area === "habitos",
            onClick: () => escolher("habitos"),
          },
          ...(estudos
            ? [
                {
                  href: "#estudos",
                  rotulo: "Estudos",
                  icone: "capelo" as const,
                  atual: area === "estudos",
                  onClick: () => escolher("estudos"),
                },
              ]
            : []),
          ...(biblioteca
            ? [
                {
                  href: "#biblioteca",
                  rotulo: "Biblioteca",
                  icone: "biblioteca" as const,
                  atual: area === "biblioteca",
                  onClick: () => escolher("biblioteca"),
                },
              ]
            : []),
          {
            href: "#financas",
            rotulo: "Finanças",
            icone: "carteira" as const,
            atual: area === "financas",
            onClick: () => escolher("financas"),
          },
        ]}
        conta={
          <Link
            destino="#ajustes"
            aria-description={lembrete}
            className="menu-item"
            aria-current={area === "ajustes" ? "page" : undefined}
            onClick={() => escolher("ajustes")}
          >
            <Icone nome="ajustes" />
            <span>Ajustes</span>
          </Link>
        }
      />
    </div>
  );
}
