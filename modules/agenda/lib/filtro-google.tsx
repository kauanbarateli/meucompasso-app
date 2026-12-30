import { lerProduto } from "@app/base/produto";
import type { Fuso } from "@app/base/tempo";
import { criarOperacao, type Operacao } from "@app/cliente/dados";
import { useCliente, useRevalidar } from "@app/cliente/interface";
import { Botao, Selecao } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import type { estadoGoogleDaAgenda } from "../contrato.ts";

import { filtrosIguais } from "./mascara-filtro.ts";
import { GOOGLE_SEM_INTERNET, useAgendaNoMac } from "./no-mac.tsx";

type Estado = z.infer<typeof estadoGoogleDaAgenda>;

export function FiltroGoogle({
  estado,
  fuso,
  reler,
  aoFiltrar,
  aoConfirmar,
  aoCancelar,
}: {
  estado: Estado;
  fuso: Fuso;
  reler: () => void;
  aoFiltrar: (filtro: Estado["filter"]) => void;
  aoConfirmar: (filtro: Estado["filter"], versao: number) => void;
  aoCancelar: () => void;
}) {
  const cliente = useCliente();
  const revalidar = useRevalidar();
  const [aberto, abrir] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [escolha, setEscolha] = useState<Estado["filter"] | null>(null);
  useEffect(() => {
    if (escolha && filtrosIguais(escolha, estado.filter))
      setEscolha((atual) => (atual && filtrosIguais(atual, escolha) ? null : atual));
  }, [escolha, estado.filter]);
  const filtro = escolha ?? estado.filter;
  const [aviso, setAviso] = useState<string | null>(null);
  const pendente = useRef<Operacao | null>(null);
  const { semInternet } = useAgendaNoMac();
  if (!estado.accounts.length) return null;
  const formato = new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: fuso,
    hourCycle: "h23",
  });
  const datas = estado.accounts
    .filter((conta) => conta.status === "active")
    .map((conta) => conta.updated_at);
  const maisAntiga = datas.length && datas.every(Boolean) ? [...datas].sort()[0] : null;

  async function enviar(operacao: Operacao) {
    if (ocupado) return;
    setOcupado(true);
    setAviso(null);
    try {
      const recibo = await cliente.dados.enviar(operacao);
      pendente.current = null;
      if (recibo.result !== "applied") {
        aoCancelar();
        setEscolha(null);
        setAviso("Não foi possível guardar o filtro. Confira e tente de novo.");
      } else {
        aoConfirmar(
          operacao.changes.filter?.next as Estado["filter"],
          recibo.version ?? estado.version + 1,
        );
      }
      revalidar(["agendaDoPainel", "agendaDoSeuDia"]);
      reler();
    } catch {
      pendente.current = operacao;
      setAviso("Não foi possível confirmar o filtro. Tente novamente.");
    } finally {
      setOcupado(false);
    }
  }

  function mudar(proprios: boolean, ocultas: string[]) {
    if (ocupado || pendente.current) return;
    ocultas = ocultas.filter((id) => estado.accounts.some((conta) => conta.id === id));
    const escolhido = { own_visible: proprios, hidden_connections: ocultas };
    setEscolha(escolhido);
    aoFiltrar(escolhido);
    void enviar(
      criarOperacao(
        {
          command: "alterarPreferenciaGoogle",
          entity_id: cliente.dados.conta,
          observed_version: estado.version,
          changes: {
            filter: {
              seen: estado.filter,
              next: escolhido,
            },
          },
        },
        cliente,
      ),
    );
  }

  async function atualizar(id: string) {
    if (ocupado) return;
    setOcupado(true);
    setAviso(null);
    try {
      await cliente.dados.consultar("eventosDoGoogle", { conexao: id, atualizar: "true" });
      setAviso("Atualização solicitada.");
      reler();
      window.setTimeout(reler, 2_000);
    } catch {
      setAviso("Não foi possível solicitar a atualização.");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="agenda-filtro-google">
      <Botao variante="contorno" aria-expanded={aberto} onClick={() => abrir(!aberto)}>
        Contas
      </Botao>
      {maisAntiga && <span>Atualizado às {formato.format(new Date(maisAntiga))}</span>}
      {estado.accounts.map((conta) =>
        conta.status === "needs_reconnect" ? (
          <p role="status" key={conta.id}>
            {conta.label}: precisa reconectar
            {/* O Google grava "expired" também quando a pessoa retira o acesso por lá. */}
            {conta.reason === "expired"
              ? " porque o acesso venceu ou foi retirado"
              : conta.reason === "revoked"
                ? " porque a autorização foi revogada"
                : ""}
            .{" "}
            <Botao variante="texto" onClick={() => cliente.navegacao.irPara("/ajustes/conexoes")}>
              Reconectar
            </Botao>
          </p>
        ) : conta.delayed_since ? (
          <p role="status" key={conta.id}>
            {conta.label} sem atualizar desde {formato.format(new Date(conta.delayed_since))}. O app
            tenta de novo sozinho.
          </p>
        ) : null,
      )}
      {aberto && (
        <fieldset
          className="agenda-filtro-lista"
          disabled={semInternet || ocupado || Boolean(pendente.current)}
        >
          <legend>Contas exibidas</legend>
          {semInternet && <p>{GOOGLE_SEM_INTERNET}</p>}
          <Selecao
            rotulo={lerProduto().nome}
            checked={filtro.own_visible}
            onChange={(e) => mudar(e.currentTarget.checked, filtro.hidden_connections)}
          />
          {estado.accounts.map((conta) => (
            <div key={conta.id} className="agenda-filtro-conta">
              <Selecao
                rotulo={conta.label}
                checked={!filtro.hidden_connections.includes(conta.id)}
                onChange={(e) =>
                  mudar(
                    filtro.own_visible,
                    e.currentTarget.checked
                      ? filtro.hidden_connections.filter((id) => id !== conta.id)
                      : [...filtro.hidden_connections, conta.id],
                  )
                }
              />
              <span>
                {conta.updated_at
                  ? `Atualizado às ${formato.format(new Date(conta.updated_at))}`
                  : "Ainda sem atualização"}
              </span>
              {conta.status === "active" && (
                <Botao variante="texto" onClick={() => void atualizar(conta.id)}>
                  Atualizar agora
                </Botao>
              )}
            </div>
          ))}
        </fieldset>
      )}
      {aviso && (
        <p role="status">
          {aviso}{" "}
          {pendente.current && (
            <Botao
              variante="texto"
              onClick={() => pendente.current && void enviar(pendente.current)}
            >
              Tentar novamente
            </Botao>
          )}
        </p>
      )}
    </div>
  );
}
