"use client";

import { criarOperacao, type Operacao } from "@app/cliente/dados";
import { useCliente, useMemoriaDaConta } from "@app/cliente/interface";
import { Bloco, Botao, Campo, Selecao } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { respostaSugestoesDaReuniao, type SugestoesDaReuniao } from "../contrato.ts";
import "./sugestoes.css";

type Sugestao = SugestoesDaReuniao["items"][number];
type Comando = Parameters<typeof criarOperacao>[0];
interface Ajuste {
  titulo: string;
  prazo: string;
  hora: string;
}

const SITUACAO = {
  provisional: "identidade provisória",
  suggested: "identidade sugerida",
  confirmed: "identidade confirmada",
} as const;

const diaEMes = (dia: string, ano: number) => {
  const data = dia.slice(5).split("-").reverse().join("/");
  return Number(dia.slice(0, 4)) === ano ? data : `${data}/${dia.slice(0, 4)}`;
};
const quando = (prazo: string, hora: string, ano: number) =>
  prazo ? `Para ${diaEMes(prazo, ano)}${hora ? ` às ${hora}` : ""}` : "Sem prazo";
const ajusteDe = (item: Sugestao): Ajuste => ({
  titulo: item.titulo,
  prazo: item.prazo ?? "",
  hora: item.hora ?? "",
});

/** Cada pedido guarda a própria operação: repetir depois de uma resposta perdida não duplica. */
function useEnvio(guardados?: Map<string, Operacao>) {
  const cliente = useCliente();
  const locais = useRef(new Map<string, Operacao>());
  const pendentes = guardados ?? locais.current;
  return async (comando: Comando) => {
    const chave = `${comando.command}:${comando.entity_id}:${JSON.stringify(comando.changes)}`;
    const operacao = pendentes.get(chave) ?? criarOperacao(comando, cliente);
    pendentes.set(chave, operacao);
    const recibo = await cliente.dados.enviar(operacao);
    pendentes.delete(chave);
    return recibo;
  };
}

export function Sugestoes({
  id,
  revisao,
  atualizarTranscricao,
  irParaFala,
  tempos,
}: {
  id: string;
  revisao: number;
  atualizarTranscricao(): void;
  irParaFala(id: string): void;
  tempos: ReadonlyMap<string, string>;
}) {
  const cliente = useCliente();
  const [rascunho, publicar] = useMemoriaDaConta(
    `reunioes:sugestoes:${id}`,
    () => ({
      escolhidas: new Set<string>(),
      ajustes: {} as Record<string, Ajuste>,
      pendentes: new Map<string, Operacao>(),
    }),
    (valor) =>
      valor.escolhidas.size > 0 ||
      Object.keys(valor.ajustes).length > 0 ||
      valor.pendentes.size > 0,
  );
  const enviar = useEnvio(rascunho.pendentes);
  const [dados, definir] = useState<SugestoesDaReuniao | null>(null);
  const [erro, avisar] = useState("");
  const [mensagem, informar] = useState("");
  const [ocupado, ocupar] = useState(false);
  const [tentativa, reler] = useState(0);
  const { escolhidas, ajustes } = rascunho;
  const escolher = (mudar: (antes: ReadonlySet<string>) => Set<string>) => {
    rascunho.escolhidas = mudar(rascunho.escolhidas);
    publicar();
  };
  const ajustar = (mudar: (antes: Readonly<Record<string, Ajuste>>) => Record<string, Ajuste>) => {
    rascunho.ajustes = mudar(rascunho.ajustes);
    publicar();
  };
  useEffect(() => {
    void tentativa;
    let cancelado = false;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    async function carregar() {
      try {
        let resposta = respostaSugestoesDaReuniao.parse(
          await cliente.dados.consultar("sugestoesDaReuniao", { id }),
        );
        // O custo exige ler a transcrição inteira: só se pede quando dá para procurar.
        if (!["gerando", "executando"].includes(resposta.status) && resposta.revision === revisao)
          resposta = respostaSugestoesDaReuniao.parse(
            await cliente.dados.consultar("sugestoesDaReuniao", { id, estimate: "1" }),
          );
        if (cancelado) return;
        definir(resposta);
        avisar("");
        if (["gerando", "executando"].includes(resposta.status))
          prazo = setTimeout(() => void carregar(), 2000);
      } catch {
        if (!cancelado) avisar("Não foi possível carregar as sugestões. Confira sua conexão.");
      }
    }
    void carregar();
    return () => {
      cancelado = true;
      if (prazo) clearTimeout(prazo);
    };
  }, [cliente.dados, id, revisao, tentativa]);

  /** Um comando por sugestão: cada tarefa nasce de uma escolha própria. */
  async function executar(comandos: readonly Comando[]) {
    if (ocupado || !comandos.length) return;
    ocupar(true);
    informar("");
    const recusas: string[] = [];
    try {
      for (const comando of comandos) {
        const enviado = rascunho.ajustes[comando.entity_id];
        const recibo = await enviar(comando);
        if (recibo.result !== "applied")
          recusas.push(recibo.message ?? "A sugestão mudou. Confira novamente.");
        else {
          escolher((atual) => new Set([...atual].filter((tarefa) => tarefa !== comando.entity_id)));
          ajustar((atual) => {
            const restantes = { ...atual };
            if (restantes[comando.entity_id] === enviado) delete restantes[comando.entity_id];
            return restantes;
          });
        }
      }
      if (recusas.length) informar(recusas[0] as string);
    } catch {
      informar("Sem resposta. Confira a conexão e tente novamente.");
    } finally {
      ocupar(false);
      reler((n) => n + 1);
    }
  }

  const aceite = (item: Sugestao): Comando => {
    const ajuste = ajustes[item.tarefa] ?? ajusteDe(item);
    return {
      command: "aceitarSugestao",
      entity_id: item.tarefa,
      observed_version: item.version,
      changes: {
        status: { seen: item.situacao, next: "aceita" },
        title: { seen: item.titulo, next: ajuste.titulo.trim() },
        due_on: { seen: item.prazo, next: ajuste.prazo || null },
        due_time: { seen: item.hora, next: (ajuste.prazo && ajuste.hora) || null },
      },
    };
  };
  const recusa = (item: Sugestao): Comando => ({
    command: "recusarSugestao",
    entity_id: item.tarefa,
    observed_version: item.version,
    changes: { status: { seen: item.situacao, next: "recusada" } },
  });

  const gerando = dados && ["gerando", "executando"].includes(dados.status);
  const permitido = dados?.availability === "disponivel";
  const marcadas = dados?.items.filter((item) => escolhidas.has(item.tarefa)) ?? [];
  const custo =
    dados?.estimated_cents === null || dados?.estimated_cents === undefined
      ? null
      : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
          dados.estimated_cents / 100,
        );
  const verFala = (fala: string) => (
    <Botao variante="texto" onClick={() => irParaFala(fala)}>
      Ver fala {tempos.get(fala) ?? "na transcrição"}
    </Botao>
  );

  if (dados && dados.revision !== revisao)
    return (
      <Bloco titulo="Tarefas sugeridas" icone="lista">
        <p role="status">
          A transcrição mudou. Atualize a leitura para ver as sugestões desta revisão.
        </p>
        <Botao variante="contorno" onClick={atualizarTranscricao}>
          Atualizar transcrição
        </Botao>
      </Bloco>
    );

  return (
    <Bloco titulo="Tarefas sugeridas" icone="lista">
      {!dados && !erro && <p role="status">Carregando sugestões…</p>}
      {erro && <p role="alert">{erro}</p>}
      {mensagem && <p role="alert">{mensagem}</p>}
      {erro && (
        <Botao variante="contorno" onClick={() => reler((n) => n + 1)}>
          Tentar novamente
        </Botao>
      )}
      {dados && (
        <>
          {gerando && <p role="status">Procurando tarefas…</p>}
          {dados.status === "vazio" && <p>Nada vira tarefa sem você escolher.</p>}
          {dados.status === "falhou" && (
            <p role="status">Não foi possível procurar tarefas. Tente de novo.</p>
          )}
          {dados.status === "desatualizado" && (
            <p role="status">A transcrição mudou. Procure de novo para ver as sugestões.</p>
          )}
          {dados.status === "pronto" && !dados.items.length && (
            <p>
              {dados.sent_all
                ? "Nenhuma tarefa nova encontrada nesta reunião."
                : "Só as suas falas foram lidas, e não há tarefa nova nelas."}
            </p>
          )}
          {dados.items.length > 0 && (
            <ul className="sugestoes">
              {dados.items.map((item) => {
                const ajuste = ajustes[item.tarefa];
                const lido = ajuste ?? ajusteDe(item);
                const mudar = (parte: Partial<Ajuste>) =>
                  ajustar((atual) => ({ ...atual, [item.tarefa]: { ...lido, ...parte } }));
                return (
                  <li key={item.tarefa} className="sugestao">
                    <Selecao
                      rotulo={lido.titulo || "Sem título"}
                      checked={escolhidas.has(item.tarefa)}
                      disabled={ocupado || !lido.titulo.trim()}
                      onChange={(evento) => {
                        const marcada = evento.currentTarget.checked;
                        escolher((atual) => {
                          const novas = new Set(atual);
                          if (marcada) novas.add(item.tarefa);
                          else novas.delete(item.tarefa);
                          return novas;
                        });
                      }}
                    />
                    <p>
                      {quando(
                        lido.prazo,
                        lido.hora,
                        new Date(cliente.relogio.agora()).getUTCFullYear(),
                      )}
                    </p>
                    <p>
                      Quem disse: {item.falante.rotulo} ({SITUACAO[item.falante.situacao]})
                    </p>
                    <blockquote>{item.trecho}</blockquote>
                    {item.situacao === "desfeita" && <p>Este cadastro foi desfeito.</p>}
                    {ajuste && (
                      <div className="sugestao-campos">
                        <Campo
                          id={`titulo-${item.tarefa}`}
                          rotulo="Título"
                          maxLength={200}
                          value={ajuste.titulo}
                          onChange={(evento) => mudar({ titulo: evento.currentTarget.value })}
                        />
                        <Campo
                          id={`prazo-${item.tarefa}`}
                          rotulo="Prazo"
                          type="date"
                          value={ajuste.prazo}
                          onChange={(evento) => mudar({ prazo: evento.currentTarget.value })}
                        />
                        <Campo
                          id={`hora-${item.tarefa}`}
                          rotulo="Hora"
                          type="time"
                          disabled={!ajuste.prazo}
                          value={ajuste.hora}
                          onChange={(evento) => mudar({ hora: evento.currentTarget.value })}
                        />
                      </div>
                    )}
                    <div className="sugestao-acoes">
                      {verFala(item.fala)}
                      {!ajuste && (
                        <Botao variante="texto" disabled={ocupado} onClick={() => mudar({})}>
                          Editar
                        </Botao>
                      )}
                      {item.situacao === "aberta" && (
                        <Botao
                          variante="texto"
                          disabled={ocupado}
                          onClick={() => void executar([recusa(item)])}
                        >
                          Recusar
                        </Botao>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {dados.items.length > 0 && (
            <Botao
              disabled={ocupado || !marcadas.length}
              onClick={() => void executar(marcadas.map(aceite))}
            >
              Cadastrar selecionadas ({marcadas.length})
            </Botao>
          )}
          {dados.cadastradas.length > 0 && (
            <>
              <h3>Cadastradas desta reunião</h3>
              <ul className="sugestoes">
                {dados.cadastradas.map((item) => (
                  <li key={item.tarefa} className="sugestao">
                    <p>{item.titulo ?? "Tarefa excluída"}</p>
                    {item.mudou && <p role="status">A fala mudou desde o cadastro.</p>}
                    {item.fala && verFala(item.fala)}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!permitido && !gerando && (
            <p>
              {dados.availability === "teto_atingido"
                ? "O limite mensal da inteligência artificial foi atingido. Você ainda pode criar a tarefa pela própria fala, na transcrição."
                : "Sem autorização da inteligência artificial, crie a tarefa pela própria fala, na transcrição."}
            </p>
          )}
          {permitido && !gerando && custo && <p>Custo previsto: até {custo}.</p>}
          {permitido && !gerando && (
            <Botao
              variante="contorno"
              disabled={ocupado || dados.estimated_cents === null}
              onClick={() =>
                void executar([
                  {
                    command: "procurarTarefasNaReuniao",
                    entity_id: id,
                    observed_version: null,
                    changes: {
                      revision: { next: dados.revision },
                      search_version: { next: dados.version },
                      estimated_cents: { next: dados.estimated_cents },
                    },
                  },
                ])
              }
            >
              {dados.status === "vazio" ? "Procurar tarefas" : "Procurar de novo"}
            </Botao>
          )}
        </>
      )}
    </Bloco>
  );
}

/** Sem IA: a pessoa parte de uma fala, escreve a tarefa e ela fica ligada à reunião. */
export function TarefaDaFala({
  transcricao,
  revisao,
  fala,
  texto,
}: {
  transcricao: string;
  revisao: number;
  fala: string;
  texto: string;
}) {
  const cliente = useCliente();
  const [rascunho, publicar] = useMemoriaDaConta(
    `reunioes:fala:${transcricao}:${fala}`,
    () => ({
      ajuste: null as Ajuste | null,
      identificador: null as string | null,
      pendentes: new Map<string, Operacao>(),
    }),
    (valor) =>
      valor.ajuste !== null &&
      (valor.ajuste.titulo !== texto.slice(0, 200).toWellFormed() ||
        valor.ajuste.prazo !== "" ||
        valor.ajuste.hora !== "" ||
        valor.pendentes.size > 0),
  );
  const enviar = useEnvio(rascunho.pendentes);
  const ajuste = rascunho.ajuste;
  const ajustar = (valor: Ajuste | null) => {
    rascunho.ajuste = valor;
    publicar();
  };
  const [mensagem, informar] = useState("");
  const [ocupado, ocupar] = useState(false);
  const formulario = useRef<HTMLFormElement>(null);
  const aberto = ajuste !== null;
  useEffect(() => {
    if (aberto) formulario.current?.querySelector("input")?.focus();
  }, [aberto]);

  async function criar() {
    if (!ajuste || ocupado || !ajuste.titulo.trim()) return;
    rascunho.identificador ??= cliente.ids.novo();
    ocupar(true);
    informar("");
    try {
      const recibo = await enviar({
        command: "criarTarefaDaFala",
        entity_id: rascunho.identificador,
        observed_version: null,
        changes: {
          transcript: { next: transcricao },
          revision: { next: revisao },
          utterance: { next: fala },
          title: { next: ajuste.titulo.trim() },
          due_on: { next: ajuste.prazo || null },
          due_time: { next: (ajuste.prazo && ajuste.hora) || null },
        },
      });
      if (recibo.result !== "applied") {
        informar(recibo.message ?? "Não foi possível criar a tarefa.");
        return;
      }
      if (rascunho.ajuste === ajuste) {
        rascunho.identificador = null;
        rascunho.pendentes.clear();
        ajustar(null);
      }
      informar("Tarefa criada.");
    } catch {
      informar("Sem resposta. Confira a conexão e tente novamente.");
    } finally {
      ocupar(false);
    }
  }

  return (
    <div className="tarefa-da-fala">
      {mensagem && <p role="status">{mensagem}</p>}
      {!ajuste ? (
        <Botao
          variante="texto"
          onClick={() => {
            informar("");
            ajustar({ titulo: texto.slice(0, 200).toWellFormed(), prazo: "", hora: "" });
          }}
        >
          Criar tarefa desta fala
        </Botao>
      ) : (
        <form
          ref={formulario}
          className="sugestao-campos"
          onSubmit={(evento) => {
            evento.preventDefault();
            void criar();
          }}
        >
          <Campo
            id={`titulo-da-fala-${fala}`}
            rotulo="Título da tarefa"
            maxLength={200}
            value={ajuste.titulo}
            onChange={(evento) => {
              rascunho.identificador = null;
              ajustar({ ...ajuste, titulo: evento.currentTarget.value });
            }}
          />
          <Campo
            id={`prazo-da-fala-${fala}`}
            rotulo="Prazo"
            type="date"
            value={ajuste.prazo}
            onChange={(evento) => {
              rascunho.identificador = null;
              ajustar({ ...ajuste, prazo: evento.currentTarget.value });
            }}
          />
          <Campo
            id={`hora-da-fala-${fala}`}
            rotulo="Hora"
            type="time"
            disabled={!ajuste.prazo}
            value={ajuste.hora}
            onChange={(evento) => {
              rascunho.identificador = null;
              ajustar({ ...ajuste, hora: evento.currentTarget.value });
            }}
          />
          <div className="sugestao-acoes">
            <Botao type="submit" carregando={ocupado} disabled={!ajuste.titulo.trim()}>
              Criar tarefa
            </Botao>
            <Botao
              variante="texto"
              onClick={() => {
                rascunho.identificador = null;
                rascunho.pendentes.clear();
                ajustar(null);
              }}
            >
              Cancelar
            </Botao>
          </div>
        </form>
      )}
    </div>
  );
}
