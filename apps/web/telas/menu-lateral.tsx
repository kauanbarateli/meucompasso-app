"use client";

import { lerProduto } from "@app/base/produto";
import { BotaoCapturar } from "@app/captura/interface";
import { useCliente } from "@app/cliente/interface";
import {
  destinosDoGrupo,
  type FormatoDoMenu,
  type GrupoDoMenu,
  gruposDoMenu,
} from "@app/conta/dominio";
import type { TelaRegistrada } from "@app/painel/interface";
import { Icone, useCliqueAntesDaCarga } from "@app/ui";
import { trocarPagina } from "@app/ui/movimento";
import {
  Component,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Assinatura } from "./assinatura.tsx";
import { type Destino, useMenu } from "./menu-estado.tsx";
import { resumos } from "./menu-resumos.tsx";
import "./menu-lateral.css";

const grupos = { meu_dia: "Meu dia", trabalho: "Trabalho", pessoal: "Pessoal" };
const pequeno = "(max-width: 1000px)";
function observar(mudar: () => void) {
  const consulta = matchMedia(pequeno);
  consulta.addEventListener("change", mudar);
  return () => consulta.removeEventListener("change", mudar);
}
const normalizar = (texto: string) =>
  texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

// Abrir o painel não muda o formato. Só ao fixar o Índice entra o nome.
function MarcaDoMenu({ formato }: { formato: FormatoDoMenu }) {
  const { nome, marca } = lerProduto();
  const compact = formato !== "indice";
  const source = compact ? marca.icone : marca.assinatura;
  return <Assinatura nome={nome} endereco={source} compact={compact} />;
}

// O contador vai apenas no destino visível, protegido mesmo quando a leitura falha.
export function telasDaEstrutura(telas: readonly TelaRegistrada[]) {
  return telas.map(({ Contador: _contador, ...tela }) => tela);
}
class Complemento extends Component<{ children: ReactNode }, { falhou: boolean }> {
  override state = { falhou: false };
  static getDerivedStateFromError() {
    return { falhou: true };
  }
  override render() {
    return this.state.falhou ? null : this.props.children;
  }
}

export function MenuDaCasca() {
  const { escolha, destinos, mudar, ocupado, pronto, avisoDoMenu, dispensar } = useMenu();
  const { navegacao } = useCliente();
  const { endereco } = navegacao;
  const estreito = useSyncExternalStore(
    observar,
    () => matchMedia(pequeno).matches,
    () => false,
  );
  const [aberto, abrir] = useState(false);
  const [termo, buscar] = useState("");
  const anterior = useRef<FormatoDoMenu>("capsula");
  const raiz = useRef<HTMLDivElement>(null);
  const filtro = useRef<HTMLInputElement>(null);
  const gatilho = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(gatilho, "menu-lateral");
  const atraso = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ultimaPagina = useRef(endereco);
  const formato = escolha.format;
  const fixo = formato === "indice" && !estreito;
  const completo = aberto || fixo;
  const consulta = normalizar(termo);
  const disponiveis = destinos.filter((d) => normalizar(d.titulo).includes(consulta));
  const atalhos = escolha.menu_shortcuts.flatMap((id) => destinos.filter((d) => d.id === id));
  const fechar = useCallback((voltar: boolean) => {
    abrir(false);
    buscar("");
    if (voltar) requestAnimationFrame(() => gatilho.current?.focus({ preventScroll: true }));
  }, []);
  const cancelarEspera = useCallback(() => {
    if (atraso.current !== null) clearTimeout(atraso.current);
    atraso.current = null;
  }, []);
  const mostrar = useCallback(
    (teclado: boolean) => {
      cancelarEspera();
      abrir(true);
      if (!teclado) return;
      requestAnimationFrame(() => {
        const atual = document.activeElement;
        // Quem já desceu para um destino não volta ao filtro.
        if (atual instanceof HTMLAnchorElement && raiz.current?.contains(atual)) return;
        filtro.current?.focus({ preventScroll: true });
      });
    },
    [cancelarEspera],
  );
  useEffect(() => cancelarEspera, [cancelarEspera]);
  useEffect(() => {
    if (ultimaPagina.current !== endereco || fixo) fechar(false);
    ultimaPagina.current = endereco;
  }, [endereco, fixo, fechar]);
  useEffect(() => {
    const menu = raiz.current?.closest("aside");
    if (!menu) return;
    const fora = (evento: Event) => {
      if (
        evento.target instanceof Node &&
        !menu.contains(evento.target) &&
        !document.querySelector("dialog[open]")
      )
        fechar(false);
    };
    const tecla = (evento: KeyboardEvent) => {
      if (
        evento.defaultPrevented ||
        evento.isComposing ||
        evento.ctrlKey ||
        evento.metaKey ||
        evento.altKey ||
        evento.shiftKey ||
        document.querySelector("dialog[open]")
      )
        return;
      if (evento.key === "Escape" && (aberto || menu.contains(document.activeElement))) {
        evento.preventDefault();
        if (aberto) fechar(true);
        else {
          buscar("");
          filtro.current?.focus();
        }
        return;
      }
      if (!menu.contains(document.activeElement)) return;
      const links = Array.from(menu.querySelectorAll<HTMLAnchorElement>(".navegador nav a")).filter(
        (a) => a.getClientRects().length,
      );
      const pos =
        document.activeElement instanceof HTMLAnchorElement
          ? links.indexOf(document.activeElement)
          : -1;
      if (evento.key === "Enter" && document.activeElement === filtro.current) {
        evento.preventDefault();
        links[0]?.click();
      } else if (["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(evento.key)) {
        const horizontal = evento.key === "ArrowLeft" || evento.key === "ArrowRight";
        if (horizontal && (!estreito || completo)) return;
        const delta = evento.key === "ArrowDown" || evento.key === "ArrowRight" ? 1 : -1;
        evento.preventDefault();
        if (!completo && pos < 0) {
          mostrar(true);
          return;
        }
        if (links.length)
          links[
            pos === -1
              ? delta === 1
                ? 0
                : links.length - 1
              : (pos + delta + links.length) % links.length
          ]?.focus();
      }
    };
    document.addEventListener("keydown", tecla);
    if (aberto) {
      document.addEventListener("pointerdown", fora);
      document.addEventListener("focusin", fora);
    }
    return () => {
      document.removeEventListener("keydown", tecla);
      document.removeEventListener("pointerdown", fora);
      document.removeEventListener("focusin", fora);
    };
  }, [aberto, completo, estreito, fechar, mostrar]);

  function recolher(id: GrupoDoMenu) {
    const lista = escolha.collapsed_groups;
    void mudar(
      {
        collapsed_groups: lista.includes(id) ? lista.filter((g) => g !== id) : [...lista, id],
      },
      "menu",
    );
  }
  async function fixar() {
    if (!fixo) anterior.current = formato;
    if (await mudar({ format: fixo ? anterior.current : "indice" }, "menu")) {
      fechar(fixo);
      if (!fixo) filtro.current?.focus();
    } else if (document.activeElement === document.body) {
      gatilho.current?.focus({ preventScroll: true });
    }
  }
  function link({ id, titulo, icone, endereco: destino, Contador }: Destino) {
    const ativo =
      endereco === destino ||
      (id === "painel" && endereco === "/primeiro-acesso") ||
      (id === "ajustes" && endereco.startsWith("/ajustes/"));
    const Resumo =
      id === "agenda" || id === "projetos" || id === "habitos" || id === "biblioteca"
        ? resumos[id]
        : undefined;
    return (
      <a
        key={id}
        href={destino}
        aria-label={Resumo ? titulo : undefined}
        aria-current={ativo ? "page" : undefined}
        onClick={(evento) => {
          if (evento.button || evento.metaKey || evento.ctrlKey || evento.altKey || evento.shiftKey)
            return;
          evento.preventDefault();
          fechar(aberto && destino === endereco);
          if (destino !== endereco) {
            if (destino === "/cofre" || endereco === "/cofre") navegacao.irPara(destino);
            else trocarPagina(evento.detail, () => navegacao.irPara(destino));
          }
        }}
      >
        <Icone nome={icone} tamanho={completo ? 18 : 20} />
        <span>{titulo}</span>
        <Complemento>
          {Contador && <Contador />}
          {completo && escolha.summaries && Resumo && <Resumo />}
        </Complemento>
      </a>
    );
  }
  const titulo = formato === "indice" ? "Índice" : "Menu";
  const captura =
    destinos.some((d) => d.id === "capturas") && !["/cofre", "/primeiro-acesso"].includes(endereco);
  return (
    <div
      className="navegador"
      ref={raiz}
      data-formato={formato}
      data-painel={aberto}
      data-completo={completo}
    >
      <div className="navegador-topo">
        <button
          type="button"
          className="navegador-abrir"
          ref={gatilho}
          {...antesDaCarga}
          aria-label={aberto ? "Fechar menu" : fixo ? "Recolher menu" : "Abrir menu"}
          aria-expanded={completo}
          aria-controls="menu-destinos"
          onPointerEnter={(e) => {
            if (formato === "borda" && !estreito && !aberto && e.pointerType === "mouse") {
              cancelarEspera();
              atraso.current = setTimeout(() => mostrar(false), 220);
            }
          }}
          onPointerLeave={cancelarEspera}
          onClick={() => {
            if (fixo) void fixar();
            else if (aberto) fechar(true);
            else mostrar(true);
          }}
        >
          <MarcaDoMenu formato={formato} />
          <span className="navegador-legenda">{titulo}</span>
        </button>
        {completo && (
          <>
            {!estreito && (
              <button
                type="button"
                className="navegador-fixar"
                disabled={!pronto || ocupado}
                onClick={fixar}
                aria-label={fixo ? "Desafixar menu" : "Fixar menu"}
                title={fixo ? "Recolher menu" : "Fixar como Índice"}
              >
                <Icone nome={fixo ? "voltar" : "marcador"} tamanho={18} />
              </button>
            )}
            {!fixo && (
              <button
                type="button"
                className="navegador-fechar"
                onClick={() => fechar(true)}
                aria-label="Fechar painel"
              >
                <Icone nome="fechar" tamanho={18} />
              </button>
            )}
          </>
        )}
      </div>
      {completo && (
        <label className="navegador-filtro">
          <Icone nome="busca" tamanho={16} />
          <input
            ref={filtro}
            type="text"
            aria-label="Ir para uma área"
            placeholder="Ir para…"
            value={termo}
            onChange={(e) => buscar(e.currentTarget.value)}
          />
        </label>
      )}
      <nav id="menu-destinos" aria-label="Navegação principal">
        {completo ? (
          <>
            {gruposDoMenu.map((id) => {
              const itens = destinosDoGrupo[id].flatMap((chave) =>
                disponiveis.filter((d) => d.id === chave),
              );
              if (!itens.length) return null;
              const visivel = !!consulta || !escolha.collapsed_groups.includes(id);
              return (
                <div key={id} className="navegador-grupo">
                  <button
                    type="button"
                    aria-expanded={visivel}
                    aria-controls={`menu-${id}`}
                    onClick={() => recolher(id)}
                    disabled={!!consulta || ocupado || !pronto}
                  >
                    {grupos[id]}
                    <Icone nome="avancar" tamanho={14} />
                  </button>
                  <div hidden={!visivel} id={`menu-${id}`}>
                    {visivel && itens.map(link)}
                  </div>
                </div>
              );
            })}
            <div className="navegador-extras">
              {disponiveis.filter((d) => d.id === "capturas" || d.id === "ajustes").map(link)}
            </div>
            {!disponiveis.length && <p role="status">Nenhuma área encontrada.</p>}
          </>
        ) : (
          formato === "capsula" && atalhos.map(link)
        )}
      </nav>
      {!completo && formato === "capsula" && captura && (
        <div className="navegador-captura">
          <BotaoCapturar />
        </div>
      )}
      {avisoDoMenu && (
        <div className="navegador-aviso">
          <p role="alert">{avisoDoMenu}</p>
          <button
            type="button"
            aria-label="Fechar aviso do menu"
            onClick={() => {
              dispensar();
              gatilho.current?.focus({ preventScroll: true });
            }}
          >
            <Icone nome="fechar" tamanho={18} />
          </button>
        </div>
      )}
    </div>
  );
}
