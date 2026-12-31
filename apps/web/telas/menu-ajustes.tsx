"use client";

import {
  type DestinoDoMenu,
  formatosDoMenu,
  MAXIMO_DE_ATALHOS_DO_MENU,
  PREFERENCIA_INICIAL_DO_MENU,
} from "@app/conta/dominio";
import type { SecaoDeAjustes } from "@app/painel/interface";
import { Bloco, Grupo, Icone, Radio, Selecao } from "@app/ui";
import { useState } from "react";
import { useMenu } from "./menu-estado.tsx";

const opcoes = {
  indice: ["Índice", "Áreas em grupos"],
  capsula: ["Cápsula", "Atalhos à vista"],
  veleiro: ["Veleiro", "Botão flutuante"],
  borda: ["Borda", "Aba na lateral"],
} as const;

function AjustesDoMenu() {
  const { escolha, mudar, aviso, ocupado, pronto, erro, tentar, destinos } = useMenu();
  const [edicao, editar] = useState<DestinoDoMenu[] | null>(null);
  const atalhos = edicao ?? escolha.menu_shortcuts;
  const visiveis = atalhos.flatMap((id) => destinos.filter((d) => d.id === id));
  const limite = atalhos.length >= MAXIMO_DE_ATALHOS_DO_MENU;
  const ocultos = atalhos.length - visiveis.length;
  function mover(id: DestinoDoMenu, indice: number) {
    const vizinho = visiveis[indice];
    if (!vizinho) return;
    editar(atalhos.map((d) => (d === id ? vizinho.id : d === vizinho.id ? id : d)));
  }
  async function concluir() {
    if (ocupado) return;
    if (edicao === null) editar([...atalhos]);
    else if (await mudar({ menu_shortcuts: edicao })) editar(null);
  }
  return (
    <Bloco titulo="Menu lateral" icone="lista" className="menu-ajustes">
      {!pronto ? (
        erro ? (
          <div role="alert">
            Não foi possível ler o menu.{" "}
            <button type="button" onClick={() => void tentar()}>
              Tentar de novo
            </button>
          </div>
        ) : (
          <p role="status">Lendo sua escolha…</p>
        )
      ) : (
        <>
          <Grupo aria-busy={ocupado}>
            <legend>Como você quer navegar?</legend>
            <div className="menu-opcoes">
              {formatosDoMenu.map((formato) => {
                const [nome, descricao] = opcoes[formato];
                return (
                  <Radio
                    key={formato}
                    name="formato-do-menu"
                    aria-label={nome}
                    checked={escolha.format === formato}
                    aria-disabled={ocupado}
                    onChange={() => void mudar({ format: formato })}
                    rotulo={
                      <>
                        <span className="menu-amostra" data-tipo={formato} aria-hidden="true">
                          <i>
                            <b />
                            <b />
                            <b />
                          </i>
                          <span>
                            <b />
                            <b />
                            <b />
                          </span>
                        </span>
                        <strong>{nome}</strong>
                        <small>{descricao}</small>
                      </>
                    }
                  />
                );
              })}
            </div>
          </Grupo>
          <div className="menu-atalhos-titulo">
            <strong>Seus atalhos</strong>
            <button type="button" aria-disabled={ocupado} onClick={concluir}>
              {edicao ? "Concluir" : "Editar"}
            </button>
          </div>
          <p>Escolha até cinco. Os três primeiros aparecem na barra da Cápsula no celular.</p>
          {ocultos > 0 && (
            <p>
              {ocultos === 1
                ? "Um atalho está reservado para uma área oculta."
                : `${ocultos} atalhos estão reservados para áreas ocultas.`}{" "}
              Você pode reativá-las em Áreas.
            </p>
          )}
          <ol aria-label="Ordem dos atalhos">
            {visiveis.map(({ id, titulo, icone }, i) => (
              <li key={id}>
                <Icone nome={icone} tamanho={16} />
                <span>{titulo}</span>
                {edicao && (
                  <>
                    <button
                      type="button"
                      aria-label={`Subir ${titulo}`}
                      aria-disabled={i === 0}
                      onClick={() => mover(id, i - 1)}
                    >
                      <Icone nome="voltar" tamanho={16} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Descer ${titulo}`}
                      aria-disabled={i === visiveis.length - 1}
                      onClick={() => mover(id, i + 1)}
                    >
                      <Icone nome="avancar" tamanho={16} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remover ${titulo}`}
                      onClick={() => editar(atalhos.filter((d) => d !== id))}
                    >
                      <Icone nome="menos" tamanho={16} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ol>
          {!visiveis.length && <p>Nenhum atalho visível. O menu completo continua disponível.</p>}
          {edicao && (
            <div className="menu-disponiveis">
              <p role="status">
                {atalhos.length} de 5 atalhos{limite ? ". Remova um para escolher outro." : "."}
              </p>
              {destinos
                .filter((d) => !atalhos.includes(d.id))
                .map(({ id, titulo }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={limite}
                    aria-label={`Adicionar ${titulo}`}
                    onClick={() => editar([...atalhos, id])}
                  >
                    <Icone nome="mais" tamanho={14} />
                    {titulo}
                  </button>
                ))}
              <button type="button" onClick={() => editar(null)}>
                Cancelar edição
              </button>
            </div>
          )}
          <div className="menu-resumos">
            <Selecao
              rotulo="Resumos no menu"
              checked={escolha.summaries}
              aria-disabled={ocupado}
              onChange={(e) => void mudar({ summaries: e.currentTarget.checked })}
            />
          </div>
          <p>Próximo horário, leitura e avanço em projetos e hábitos.</p>
          <button
            type="button"
            aria-disabled={ocupado}
            onClick={async () => {
              if (await mudar(PREFERENCIA_INICIAL_DO_MENU)) editar(null);
            }}
          >
            Restaurar padrão
          </button>
          <span role="status">{aviso}</span>
        </>
      )}
    </Bloco>
  );
}

export const menuSection: SecaoDeAjustes = {
  id: "menu",
  titulo: "Menu lateral",
  modulo: "conta",
  endereco: "/ajustes/menu",
  icone: "painel",
  lugar: { coluna: "estreita", ordem: 2 },
  precisaDeInternet: false,
  Secao: AjustesDoMenu,
};
