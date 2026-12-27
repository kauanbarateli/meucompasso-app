"use client";

import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { Bloco, Botao } from "@app/ui";
import { useRef, useState } from "react";
import { respostaConexoesDeTranscricao } from "./contrato.ts";

function data(valor: string | null) {
  return valor
    ? `${new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(new Date(valor))} UTC`
    : "Ainda não houve recebimento";
}

export function DispositivosDeTranscricao() {
  const cliente = useCliente();
  const consulta = useConsulta("conexoesDeTranscricao", {
    mudaComDia: false,
    validar: respostaConexoesDeTranscricao.parse,
  });
  const [escolhido, escolher] = useState<string | null>(null);
  const [ocupado, ocupar] = useState(false);
  const [mensagem, informar] = useState("");
  const pendente = useRef<{ aparelho: string; operacao: Operacao } | null>(null);

  async function encerrar(id: string) {
    if (ocupado) return;
    if (pendente.current?.aparelho !== id) {
      pendente.current = {
        aparelho: id,
        operacao: criarOperacao(
          {
            command: "encerrarConexaoDeTranscricao",
            entity_id: cliente.ids.novo(),
            observed_version: null,
            changes: { device_id: { next: id } },
          },
          cliente,
        ),
      };
    }
    ocupar(true);
    informar("");
    try {
      const recibo = await cliente.dados.enviar(pendente.current.operacao);
      pendente.current = null;
      if (recibo.result !== "applied") {
        informar(recibo.message ?? "Não foi possível encerrar a conexão.");
      } else {
        escolher(null);
        informar("Conexão encerrada. As transcrições continuam no Drive.");
      }
      await consulta.revalidar();
    } catch {
      informar("Sem resposta. Confira a conexão e tente novamente.");
    } finally {
      ocupar(false);
    }
  }

  const proibida =
    consulta.erro instanceof FalhaDeDados &&
    ["sem_sessao", "sem_permissao"].includes(consulta.erro.codigo);
  return (
    <Bloco titulo="Dispositivos" icone="permissao">
      {consulta.erro ? (
        <p role="alert">
          {proibida
            ? "Esta sessão não pode ver os dispositivos."
            : "Não foi possível carregar os dispositivos."}
        </p>
      ) : !consulta.dados ? (
        <p role="status">Carregando dispositivos…</p>
      ) : consulta.dados.devices.length === 0 ? (
        <p>Nenhum dispositivo de transcrição conectado.</p>
      ) : (
        <ul>
          {consulta.dados.devices.map((item) => (
            <li key={item.id}>
              <strong>{item.name}</strong>
              <p>
                Timbro · versão {item.app_version} ·{" "}
                {item.access_expired ? "Acesso vencido" : "Conectado"}
              </p>
              <p>Último contato: {data(item.last_contact_at)}</p>
              <p>Último recebimento nesta conta: {data(item.last_received_at)}</p>
              {escolhido === item.id ? (
                <div>
                  <p>Encerrar impede novos envios. As transcrições recebidas continuam no Drive.</p>
                  <Botao disabled={ocupado} onClick={() => void encerrar(item.id)}>
                    Confirmar encerramento
                  </Botao>
                  <Botao variante="texto" disabled={ocupado} onClick={() => escolher(null)}>
                    Cancelar
                  </Botao>
                </div>
              ) : (
                <Botao variante="contorno" onClick={() => escolher(item.id)}>
                  Encerrar conexão
                </Botao>
              )}
            </li>
          ))}
        </ul>
      )}
      {mensagem && <p role="status">{mensagem}</p>}
    </Bloco>
  );
}
