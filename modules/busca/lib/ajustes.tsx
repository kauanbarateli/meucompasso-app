/** Ajustes: a lista de atalhos, a troca de combinação e a volta aos de fábrica (UX-01). */
import type { ComandoDeTeclado } from "@app/cliente/comandos";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone, TelaEstado } from "@app/ui";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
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
  const [trocando, setTrocando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  /** Sem resposta, o mesmo pedido sai de novo como a mesma operação. */
  const anterior = useRef<{ conteudo: string; operacao: Operacao } | null>(null);
  /** Quem pediu a gravação e o botão que recebe o foco: os dois podem não ser o mesmo. */
  const quemPediu = useRef<{ origem: Element; destino: Element | null } | null>(null);
  const devolverFoco = useRef(false);

  // O botão fica desabilitado enquanto grava, e o navegador tira o foco dele: a devolução espera
  // a resposta. Quem já foi para outro lugar fica onde está.
  useEffect(() => {
    if (trocando || enviando || !devolverFoco.current || !quemPediu.current) return;
    devolverFoco.current = false;
    const { origem, destino } = quemPediu.current;
    if (document.activeElement === document.body || document.activeElement === origem)
      (destino as HTMLElement | null)?.focus();
  }, [trocando, enviando]);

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
              ? "Trocar atalhos precisa de internet. Valem os de fábrica."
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

  function encerrar() {
    devolverFoco.current = true;
    setTrocando(null);
  }

  function ouvir(evento: KeyboardEvent, comando: ComandoDeTeclado) {
    // Tab sai da escolha, como de qualquer campo.
    if (evento.key === "Tab" && !evento.altKey && !evento.ctrlKey && !evento.metaKey) return;
    if (MODIFICADORAS.test(evento.code)) return;
    // A tecla é da escolha: nem a busca nem outro atalho a usam.
    evento.preventDefault();
    evento.stopPropagation();
    if (evento.key === "Escape") return encerrar();
    const combinacao = combinacaoDe(evento);
    if (!combinacao) return setAviso("Use Control, Option ou Command junto de outra tecla.");
    const nome = nomeDaCombinacao(combinacao, apple);
    const recusa = recusaDaCombinacao(combinacao);
    if (recusa) return setAviso(`${nome} não pode ser usado. ${recusa}`);
    const outro = quemUsa(comandos, escolhas, combinacao, comando.id);
    if (outro)
      return setAviso(`${nome} já é de “${outro.nome}”. Tire de lá primeiro ou escolha outra.`);
    setAviso(null);
    encerrar();
    escolher(comando, combinacao);
  }

  return (
    <Bloco titulo="Atalhos do teclado" icone="lista">
      <p className="atalhos-explicacao">
        {apple ? "⌘K" : "Ctrl+K"} abre a busca, que também executa estes comandos. Os atalhos não
        disparam enquanto você digita.
      </p>
      <ul className="atalhos">
        {comandos.map((comando) => {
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
                  disabled={enviando}
                  aria-label={`Trocar o atalho: ${comando.nome}`}
                  onClick={(evento) => {
                    const botao = evento.currentTarget;
                    quemPediu.current = { origem: botao, destino: botao };
                    setAviso(null);
                    setTrocando(comando.id);
                  }}
                >
                  Trocar
                </Botao>
              )}
              <Botao
                variante="texto"
                disabled={enviando || !combinacao}
                aria-label={`Tirar o atalho: ${comando.nome}`}
                onClick={(evento) => {
                  // Sem atalho, o Tirar continua desabilitado: o foco vai ao Trocar da linha.
                  const botao = evento.currentTarget;
                  quemPediu.current = {
                    origem: botao,
                    destino: botao.closest("li")?.querySelector("button") ?? null,
                  };
                  devolverFoco.current = true;
                  escolher(comando, null);
                }}
              >
                Tirar
              </Botao>
            </li>
          );
        })}
      </ul>
      {aviso && (
        <p role="alert" className="atalhos-aviso">
          <Icone nome="aviso" tamanho={20} />
          <span>{aviso}</span>
        </p>
      )}
      <Botao
        variante="texto"
        disabled={enviando || !Object.keys(escolhas).length}
        onClick={(evento) => {
          // Depois de restaurar não há o que restaurar: o foco vai ao começo da lista.
          const botao = evento.currentTarget;
          quemPediu.current = {
            origem: botao,
            destino: botao.parentElement?.querySelector("li button") ?? null,
          };
          devolverFoco.current = true;
          setAviso(null);
          void gravar({});
        }}
      >
        Restaurar os atalhos de fábrica
      </Botao>
    </Bloco>
  );
}
