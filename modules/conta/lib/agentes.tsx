import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { avisoSemConcluir, Bloco, Botao } from "@app/ui";
import { useRef, useState } from "react";
import { respostaDosAgentes } from "../contrato.ts";

const PODE: Readonly<Record<string, string>> = {
  "tarefas.ler": "ver tarefas",
  "notas.ler": "ver cadernos e notas",
  "agenda.ler": "ver compromissos da Agenda",
  "tarefas.propor": "propor tarefas",
  "clickup.ler": "ver tarefas do ClickUp",
  "externo.propor": "propor mudanças no ClickUp",
};

const quando = (valor: string) =>
  new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(
    new Date(valor),
  );

/** Ajustes: os agentes de fora conectados, o que cada um vê e a revogação (ADR 0125). */
export function AjustesDeAgentes() {
  const cliente = useCliente();
  const consulta = useConsulta("agentesConectados", {
    mudaComDia: false,
    validar: respostaDosAgentes.parse,
  });
  const [escolhido, escolher] = useState<string | null>(null);
  const [ocupado, ocupar] = useState(false);
  const [mensagem, informar] = useState("");
  const pendente = useRef<{ agente: string; operacao: Operacao } | null>(null);

  async function revogar(agente: string) {
    if (ocupado) return;
    if (pendente.current?.agente !== agente) {
      pendente.current = {
        agente,
        operacao: criarOperacao(
          {
            command: "encerrarAgente",
            entity_id: cliente.ids.novo(),
            observed_version: null,
            changes: { client_id: { next: agente } },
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
        informar(recibo.message ?? "Não foi possível revogar o acesso.");
      } else {
        escolher(null);
        informar("Acesso revogado.");
      }
      await consulta.revalidar();
    } catch (causa) {
      informar(avisoSemConcluir("Sem resposta. Confira a conexão e tente novamente.", causa));
    } finally {
      ocupar(false);
    }
  }

  const proibida =
    consulta.erro instanceof FalhaDeDados &&
    ["sem_sessao", "sem_permissao"].includes(consulta.erro.codigo);
  return (
    <Bloco titulo="Agentes conectados" icone="permissao">
      <p>
        O Claude Code e o Codex entram pelo endereço deste serviço terminado em{" "}
        <code>/api/mcp</code>. Eles consultam e propõem o que você marcar; quem confirma é você.
      </p>
      {consulta.erro ? (
        <p role="alert">
          {proibida
            ? "Esta sessão não pode ver os agentes."
            : "Não foi possível carregar os agentes."}
        </p>
      ) : !consulta.dados ? (
        <p role="status">Carregando agentes…</p>
      ) : consulta.dados.agents.length === 0 ? (
        <p>Nenhum agente conectado.</p>
      ) : (
        <ul className="lista">
          {consulta.dados.agents.map((item) => (
            <li key={item.client_id}>
              <strong>{item.name}</strong>
              <p>
                Pode: {item.capabilities.map((nome) => PODE[nome] ?? nome).join(", ") || "nada"}
              </p>
              <p>
                Último uso: {quando(item.last_contact_at)}
                {item.access_expired ? " · acesso vencido" : ""}
              </p>
              {escolhido === item.client_id ? (
                <div>
                  <p>
                    O agente perde o acesso na hora, e o que ele propôs e espera sai. Para voltar,
                    autorize de novo.
                  </p>
                  <Botao disabled={ocupado} onClick={() => void revogar(item.client_id)}>
                    Confirmar revogação
                  </Botao>
                  <Botao variante="texto" disabled={ocupado} onClick={() => escolher(null)}>
                    Cancelar
                  </Botao>
                </div>
              ) : (
                <Botao variante="contorno" onClick={() => escolher(item.client_id)}>
                  Revogar acesso
                </Botao>
              )}
            </li>
          ))}
        </ul>
      )}
      <p role="status">{mensagem}</p>
    </Bloco>
  );
}
