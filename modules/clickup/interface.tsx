"use client";

import { fuso as criarFuso, type Fuso } from "@app/base/tempo";
import { criarOperacao, type Operacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Botao, CampoEscolha, Esqueleto, Lista, Selecao } from "@app/ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { respostaCatalogo } from "./contrato.ts";
import "./lib/busca.css";
import "./lib/conexao.css";

const SEM_ACESSO =
  "A sua chave não alcança este espaço. Confira o acesso no ClickUp e busque de novo.";

export { AjudaDaChaveDoClickUp } from "./lib/ajuda-da-chave.tsx";
export {
  AlterarNoClickUp,
  ConfirmarPropostaNoClickUp,
  ConfirmarRetornoNoClickUp,
} from "./lib/alterar.tsx";
export { buscaDoClickUp } from "./lib/busca-tela.tsx";
export { ComentarNoClickUp, CriarNoClickUp } from "./lib/publicar.tsx";

type Catalogo = ReturnType<typeof respostaCatalogo.parse>;
type Item = Catalogo["itens"][number];

/** A casca fornece os dados públicos da conexão, sem dependência do módulo que a apresenta. */
export function ConteudoClickUp({
  conexao,
  revalidarConexao,
  fuso = criarFuso("UTC"),
}: {
  conexao: {
    id: string;
    situacao: string;
    permissoes: readonly { id: string; concedida: boolean }[];
  };
  fuso?: Fuso;
  revalidarConexao?: () => Promise<unknown>;
}) {
  const cliente = useCliente();
  const [catalogo, definirCatalogo] = useState<Catalogo | null>(null);
  const [falha, definirFalha] = useState<string | null>(null);
  const [ocupado, definirOcupado] = useState(false);
  const [pedindoEspacos, definirPedindoEspacos] = useState(false);
  const [buscou, definirBuscou] = useState(false);
  const leituras = useRef({ pedida: 0, mostrada: 0 });
  const pendentes = useRef(new Map<string, Operacao>());
  const titulo = useId();
  const permitida =
    conexao.permissoes.some((p) => p.id === "consultar_tarefas" && p.concedida) &&
    ["conectado", "conectado_em_parte", "atualizacao_atrasada"].includes(conexao.situacao);
  const ler = useCallback(async () => {
    const leitura = ++leituras.current.pedida;
    try {
      const dados = respostaCatalogo.parse(
        await cliente.dados.consultar(
          "catalogoClickUp",
          { conexao: conexao.id },
          { somenteServico: true },
        ),
      );
      // A resposta de uma leitura antiga não passa por cima de outra mais nova já na tela.
      if (leitura < leituras.current.mostrada) return;
      leituras.current.mostrada = leitura;
      definirCatalogo(dados);
      definirFalha(null);
      void revalidarConexao?.();
    } catch {
      if (leitura < leituras.current.mostrada) return;
      definirFalha("Não foi possível carregar os espaços. Tente de novo.");
    }
  }, [cliente.dados, conexao.id, revalidarConexao]);
  useEffect(() => {
    if (!permitida) return;
    void ler();
  }, [permitida, ler]);
  useEffect(() => {
    if (!catalogo?.descobrindo && !catalogo?.cargas.length) return;
    const intervalo = setInterval(() => void ler(), 2500);
    return () => clearInterval(intervalo);
  }, [catalogo?.descobrindo, catalogo?.cargas.length, ler]);

  async function enviar(chave: string, operacao: () => Operacao) {
    const pedido = pendentes.current.get(chave) ?? operacao();
    pendentes.current.set(chave, pedido);
    const recibo = await cliente.dados.enviar(pedido);
    pendentes.current.delete(chave);
    if (recibo.result !== "applied") throw new Error("Não aplicada.");
  }
  async function executar(
    acao: () => Promise<void>,
    falhaDaAcao = "Não foi possível guardar a escolha. Tente de novo.",
  ) {
    if (ocupado) return;
    definirOcupado(true);
    definirFalha(null);
    try {
      await acao();
      await ler();
    } catch {
      // Sem a resposta, o pedido pode ter entrado: a janela lê o que vale antes de dizer que falhou.
      await ler();
      definirFalha(falhaDaAcao);
    } finally {
      definirOcupado(false);
    }
  }
  async function descobrir() {
    if (ocupado) return;
    definirPedindoEspacos(true);
    await executar(async () => {
      await enviar("descoberta", () =>
        criarOperacao(
          {
            command: "descobrirClickUp",
            entity_id: cliente.ids.novo(),
            observed_version: null,
            changes: { connection_id: { next: conexao.id } },
          },
          cliente,
        ),
      );
      definirBuscou(true);
    }, "Não foi possível buscar os espaços. Tente de novo.");
    definirPedindoEspacos(false);
  }
  function escolher(item: Item, selected: boolean) {
    return executar(() =>
      enviar(`escolha:${item.id}`, () =>
        criarOperacao(
          {
            command: "escolherListaClickUp",
            entity_id: item.id,
            observed_version: item.version,
            changes: { selected: { seen: item.selected, next: selected } },
          },
          cliente,
        ),
      ),
    );
  }
  function agrupar(item: Catalogo["situacoes"][number], grupo: string) {
    return executar(() =>
      enviar(`grupo:${item.id}`, () =>
        criarOperacao(
          {
            command: "agruparSituacaoClickUp",
            entity_id: item.id,
            observed_version: item.version,
            changes: { local_group: { seen: item.local_group, next: grupo } },
          },
          cliente,
        ),
      ),
    );
  }
  function carregar(workspaces: Item[]) {
    return executar(async () => {
      for (const workspace of workspaces) {
        if (
          !catalogo?.itens.some(
            (item) =>
              item.workspace_id === workspace.external_id && item.kind === "list" && item.selected,
          )
        )
          continue;
        await enviar(`carga:${workspace.id}`, () =>
          criarOperacao(
            {
              command: "iniciarCargaClickUp",
              entity_id: cliente.ids.novo(),
              observed_version: null,
              changes: {
                connection_id: { next: conexao.id },
                workspace_id: { next: workspace.external_id },
              },
            },
            cliente,
          ),
        );
      }
    });
  }
  if (!permitida) return <p>Permita a consulta de tarefas para escolher espaços e listas.</p>;
  const workspaces = catalogo?.itens.filter((item) => item.kind === "workspace") ?? [];
  const algumaLista =
    catalogo?.itens.some((item) => item.kind === "list" && item.selected) ?? false;
  // A releitura marcada para daqui a pouco não prende os botões: pedir agora a substitui.
  const carregando = Boolean(catalogo?.descobrindo || catalogo?.cargas.some((c) => !c.adiada));
  // Vale desde o clique: até a resposta, a lista na tela ainda é a de antes.
  const buscandoEspacos = pedindoEspacos || Boolean(catalogo?.descobrindo);
  return (
    <section className="conexoes-calendarios clickup-conexao" aria-labelledby={titulo}>
      <h3 id={titulo}>Espaços e listas</h3>
      <p>Escolha onde buscar suas tarefas. A tarefa original fica no ClickUp.</p>
      {falha && <p role="alert">{falha}</p>}
      {!catalogo && !falha && <Esqueleto rotulo="Buscando espaços…" />}
      {catalogo && (
        <>
          {catalogo.perdas > 0 && (
            <p role="status">
              Algumas tarefas não estão mais na seleção ou deixaram de estar atribuídas a você. Seus
              registros próprios continuam guardados.
            </p>
          )}
          {catalogo.esperando && (
            <p role="status">O ClickUp pediu para esperar. Continua sozinho.</p>
          )}
          {catalogo.semResposta && !catalogo.esperando && (
            <p role="status">O ClickUp não respondeu. Tenta de novo sozinho.</p>
          )}
          {buscandoEspacos && !catalogo.esperando && !catalogo.semResposta && (
            <p role="status">Buscando espaços e listas…</p>
          )}
          {!workspaces.length &&
            !buscandoEspacos &&
            !falha &&
            (buscou || catalogo.falhou ? (
              <p role="alert">Não foi possível buscar os espaços. Tente de novo.</p>
            ) : (
              <p>Nenhum espaço carregado nesta conexão.</p>
            ))}
          {catalogo.falhou && workspaces.length > 0 && (
            <p role="alert">A busca dos espaços parou no meio. Busque de novo para completar.</p>
          )}
          {workspaces.map((workspace) => (
            <div key={workspace.id} className="clickup-espaco">
              <h4>{workspace.name}</h4>
              {workspace.sem_acesso && <p role="status">{SEM_ACESSO}</p>}
              <Lista>
                {catalogo.itens
                  .filter(
                    (item) => item.kind === "space" && item.workspace_id === workspace.external_id,
                  )
                  .map((espaco) => (
                    <li key={espaco.id} className="clickup-espaco">
                      <Selecao
                        rotulo={espaco.name}
                        superficie="janela"
                        checked={espaco.selected}
                        disabled={ocupado}
                        onChange={(e) => void escolher(espaco, e.currentTarget.checked)}
                      />
                      {espaco.sem_acesso && <p role="status">{SEM_ACESSO}</p>}
                      <Lista>
                        {catalogo.itens
                          .filter(
                            (item) =>
                              item.kind === "list" &&
                              item.workspace_id === workspace.external_id &&
                              item.space_id === espaco.external_id,
                          )
                          .map((lista) => (
                            <li key={lista.id}>
                              <Selecao
                                rotulo={lista.name}
                                superficie="janela"
                                checked={lista.selected}
                                disabled={ocupado}
                                onChange={(e) => void escolher(lista, e.currentTarget.checked)}
                              />
                            </li>
                          ))}
                      </Lista>
                    </li>
                  ))}
              </Lista>
              {catalogo.situacoes.some((item) => item.workspace_id === workspace.external_id) && (
                <>
                  <h5>Agrupar situações</h5>
                  {catalogo.situacoes
                    .filter((item) => item.workspace_id === workspace.external_id)
                    .map((item) => (
                      <CampoEscolha
                        key={item.id}
                        id={`${titulo}-${item.id}`}
                        rotulo={item.original_status}
                        value={item.local_group}
                        disabled={ocupado}
                        onChange={(evento) => void agrupar(item, evento.currentTarget.value)}
                      >
                        <option value="open">A fazer</option>
                        <option value="in_progress">Em andamento</option>
                        <option value="done">Concluídas</option>
                      </CampoEscolha>
                    ))}
                </>
              )}
              {workspace.loaded_at && (
                <p>
                  Última atualização:{" "}
                  {new Intl.DateTimeFormat("pt-BR", {
                    dateStyle: "short",
                    timeStyle: "short",
                    timeZone: fuso,
                  }).format(new Date(workspace.loaded_at))}
                </p>
              )}
              {catalogo.cargas
                .filter((c) => c.workspace_id === workspace.external_id)
                .map((c) => (
                  <p key={c.workspace_id} role="status">
                    {c.adiada
                      ? "As tarefas serão atualizadas em instantes."
                      : `${c.quantidade} tarefas recebidas. A carga continua em segundo plano.`}
                  </p>
                ))}
            </div>
          ))}
          <div className="clickup-acoes">
            <Botao
              variante="contorno"
              // Com o ClickUp sem responder, quem não quer esperar a fila pode pedir de novo.
              disabled={ocupado || (carregando && !catalogo.semResposta)}
              onClick={() => void descobrir()}
            >
              Atualizar espaços
            </Botao>
            <Botao
              disabled={ocupado || carregando || !algumaLista}
              onClick={() => void carregar(workspaces)}
            >
              {workspaces.some((item) => item.loaded_at)
                ? "Atualizar agora"
                : "Trazer minhas tarefas"}
            </Botao>
          </div>
        </>
      )}
      {falha && (
        <Botao variante="contorno" onClick={() => void ler()}>
          Tentar de novo
        </Botao>
      )}
    </section>
  );
}
