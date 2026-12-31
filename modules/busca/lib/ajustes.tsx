/** Ajustes: a lista de atalhos, a troca de combinação e a volta aos de fábrica (UX-01). */
import type { ComandoDeTeclado } from "@app/cliente/comandos";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { avisoSemServico, Bloco, Botao, Esqueleto, Icone, TelaEstado } from "@app/ui";
import { type KeyboardEvent, useRef, useState } from "react";
import {
  combinacaoDe,
  type Escolhas,
  escolhasEscritas,
  nomeDaCombinacao,
  quemUsa,
  recusaDaCombinacao,
} from "../dominio.ts";
import { useAparelhoApple, useAtalhosValendo, useTrocasDeAtalho } from "./usar-atalhos.ts";

const MODIFICADORAS = /^(Shift|Control|Alt|Meta)(Left|Right)$/;

export function AjustesDeAtalhos({ comandos }: { comandos: readonly ComandoDeTeclado[] }) {
  const { dados: porta, ids, relogio } = useCliente();
  const { dados, erro, tentarDeNovo, revalidar, escolhas } = useTrocasDeAtalho();
  const atalhos = useAtalhosValendo(comandos, escolhas);
  const apple = useAparelhoApple() === true;
  /** O comando cuja combinação nova se espera. */
  const [todos, setTodos] = useState(false);
  const [trocando, setTrocando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  /** Sem resposta, o mesmo pedido sai de novo como a mesma operação. */
  const anterior = useRef<{ conteudo: string; operacao: Operacao } | null>(null);
  if (!dados) {
    if (!erro) return <Esqueleto rotulo="Carregando atalhos…" />;
    const codigo = erro instanceof FalhaDeDados ? erro.codigo : null;
    return (
      <TelaEstado
        titulo="Atalhos do teclado"
        descricao={
          codigo === "sem_permissao"
            ? "Você não tem permissão para mudar os atalhos."
            : codigo === "sem_resposta"
              ? avisoSemServico(
                  "Trocar atalhos precisa de internet. Valem os de fábrica.",
                  undefined,
                  "Valem os de fábrica.",
                )
              : "Não foi possível carregar os atalhos."
        }
        icone={codigo === "sem_resposta" ? "offline" : "erro"}
      >
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      </TelaEstado>
    );
  }

  async function gravar(novas: Escolhas) {
    if (!dados) return;
    const changes = { combos: { seen: dados.combos, next: escolhasEscritas(novas) } };
    const conteudo = JSON.stringify([dados.version, changes]);
    const operacao =
      anterior.current?.conteudo === conteudo
        ? anterior.current.operacao
        : criarOperacao(
            {
              command: "salvarAtalhos",
              entity_id: porta.conta as ReturnType<typeof ids.novo>,
              observed_version: dados.version,
              changes,
            },
            { ids, relogio },
          );
    anterior.current = { conteudo, operacao };
    setEnviando(true);
    try {
      const recibo = await porta.enviar(operacao);
      anterior.current = null;
      if (recibo.result !== "applied")
        setAviso(recibo.message ?? "Isto mudou em outro lugar. Confira e tente de novo.");
      await revalidar();
    } catch (falha) {
      setAviso(
        falha instanceof FalhaDeDados ? falha.message : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      setEnviando(false);
    }
  }

  /** A escolha igual à de fábrica sai da lista: volta a acompanhar a fábrica. */
  function escolher(comando: ComandoDeTeclado, combinacao: string | null) {
    const novas = { ...escolhas };
    if (combinacao === (comando.atalho ?? null)) delete novas[comando.id];
    else novas[comando.id] = combinacao;
    void gravar(novas);
  }

  function ouvir(evento: KeyboardEvent, comando: ComandoDeTeclado) {
    // Tab sai da escolha, como de qualquer campo.
    if (evento.key === "Tab" && !evento.altKey && !evento.ctrlKey && !evento.metaKey) return;
    if (MODIFICADORAS.test(evento.code)) return;
    // A tecla é da escolha: nem a busca nem outro atalho a usam.
    evento.preventDefault();
    evento.stopPropagation();
    if (evento.key === "Escape") return setTrocando(null);
    const combinacao = combinacaoDe(evento);
    if (!combinacao) return setAviso("Use Control, Option ou Command junto de outra tecla.");
    const nome = nomeDaCombinacao(combinacao, apple);
    const recusa = recusaDaCombinacao(combinacao);
    if (recusa) return setAviso(`${nome} não pode ser usado. ${recusa}`);
    const outro = quemUsa(comandos, escolhas, combinacao, comando.id);
    if (outro)
      return setAviso(`${nome} já é de “${outro.nome}”. Tire de lá primeiro ou escolha outra.`);
    setAviso(null);
    setTrocando(null);
    escolher(comando, combinacao);
  }

  // Enquanto grava, os botões usam `aria-disabled`: com `disabled` o navegador tiraria o foco. O
  // que fica sem ter o que fazer manda o foco adiante no próprio clique.
  return (
    <Bloco titulo="Atalhos do teclado" icone="lista">
      <p className="atalhos-explicacao">
        {apple ? "⌘K" : "Ctrl+K"} abre a busca, que também executa estes comandos. Os atalhos não
        disparam enquanto você digita.
      </p>
      <ul className="atalhos">
        {comandos
          .filter((comando) => todos || atalhos.get(comando.id))
          .map((comando) => {
            const combinacao = atalhos.get(comando.id) ?? null;
            return (
              <li key={comando.id} className="atalhos-linha">
                <span className="atalhos-nome">{comando.nome}</span>
                {combinacao ? (
                  <kbd>{nomeDaCombinacao(combinacao, apple)}</kbd>
                ) : (
                  <span className="atalhos-sem">Sem atalho</span>
                )}
                {trocando === comando.id ? (
                  <Botao
                    variante="contorno"
                    autoFocus
                    onKeyDown={(evento) => ouvir(evento, comando)}
                    onBlur={() => setTrocando(null)}
                  >
                    Aperte a combinação (Esc desiste)
                  </Botao>
                ) : (
                  <Botao
                    variante="contorno"
                    aria-disabled={enviando}
                    aria-label={`Trocar o atalho: ${comando.nome}`}
                    onClick={(evento) => {
                      // O Safari não foca o botão clicado, e é ele que ouve a combinação.
                      evento.currentTarget.focus();
                      setAviso(null);
                      setTrocando(comando.id);
                    }}
                  >
                    Trocar
                  </Botao>
                )}
                <Botao
                  variante="texto"
                  disabled={!combinacao}
                  aria-disabled={enviando}
                  aria-label={`Tirar o atalho: ${comando.nome}`}
                  onClick={(evento) => {
                    // Sem atalho não há o que tirar: o foco vai ao Trocar da linha.
                    evento.currentTarget.closest("li")?.querySelector("button")?.focus();
                    setTodos(true);
                    escolher(comando, null);
                  }}
                >
                  Tirar
                </Botao>
              </li>
            );
          })}
      </ul>
      {comandos.some((comando) => !atalhos.get(comando.id)) && (
        <Botao variante="texto" aria-expanded={todos} onClick={() => setTodos(!todos)}>
          {todos ? "Mostrar só atalhos ativos" : "Configurar comandos sem atalho"}
        </Botao>
      )}
      {aviso && (
        <p role="alert" className="atalhos-aviso">
          <Icone nome="aviso" tamanho={20} />
          <span>{aviso}</span>
        </p>
      )}
      <Botao
        variante="texto"
        disabled={!Object.keys(escolhas).length}
        aria-disabled={enviando}
        onClick={(evento) => {
          // Depois de restaurar não há o que restaurar: o foco vai ao começo da lista.
          evento.currentTarget.parentElement
            ?.querySelector<HTMLButtonElement>("li button")
            ?.focus();
          setAviso(null);
          void gravar({});
        }}
      >
        Restaurar os atalhos de fábrica
      </Botao>
      {comandos.some((comando) => comando.id === "projetos.novo") && (
        <>
          <h3>Ações da pasta</h3>
          <dl className="atalhos-pasta">
            <div>
              <dt>Passar para a próxima ação</dt>
              <dd>Tab</dd>
            </div>
            <div>
              <dt>Acionar o botão em foco</dt>
              <dd>Enter ou Espaço</dd>
            </div>
            <div>
              <dt>Fechar o menu</dt>
              <dd>Esc</dd>
            </div>
          </dl>
        </>
      )}
    </Bloco>
  );
}
