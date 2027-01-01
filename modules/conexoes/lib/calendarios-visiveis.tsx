import type { Fuso } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { avisoSemServico, Botao, Esqueleto, Lista, Selecao } from "@app/ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { respostaCalendariosDoGoogle } from "../contrato.ts";

type ListaDeCalendarios = ReturnType<typeof respostaCalendariosDoGoogle.parse>;
type Calendario = ListaDeCalendarios[number];

function revelarAlerta(alerta: HTMLParagraphElement | null) {
  if (!alerta) return;
  const linha = alerta.closest("li");
  if (!linha) return;
  const foco = document.activeElement;
  // Um clique pode não focar a caixa. Quem já foi para outro calendário mantém a posição.
  if (foco?.closest(".conexoes-calendarios") && !linha.contains(foco)) return;
  linha.scrollIntoView({ block: "nearest", inline: "nearest" });
  alerta.focus({ preventScroll: true });
}

export function CalendariosVisiveis({
  conexao,
  fuso,
  atualizadaEm,
  falhaDaOrigem,
}: {
  conexao: string;
  fuso: Fuso;
  atualizadaEm: string | null;
  falhaDaOrigem: boolean;
}) {
  const cliente = useCliente();
  const [lista, atualizarLista] = useState<ListaDeCalendarios | null>(null);
  const [falhas, avisarFalhas] = useState<ReadonlySet<string>>(new Set());
  const [falhaDaLeitura, avisarFalhaDaLeitura] = useState<string | null>(null);
  const ultimaLeitura = useRef(0);
  const [escolhas, mostrarEscolhas] = useState<ReadonlyMap<string, boolean>>(new Map());
  const emCurso = useRef(new Set<string>());
  const semRecibo = useRef(new Map<string, Operacao>());
  const titulo = useId();

  const lerLista = useCallback(async () => {
    const leitura = ++ultimaLeitura.current;
    avisarFalhaDaLeitura(null);
    try {
      const resposta = await cliente.dados.consultar("calendariosDoGoogle", { conexao });
      const dados = respostaCalendariosDoGoogle.parse(resposta);
      if (leitura !== ultimaLeitura.current) return;
      atualizarLista((atuais) => {
        const porId = new Map(atuais?.map((calendario) => [calendario.id, calendario]));
        return dados.map((calendario) => {
          const salvo = porId.get(calendario.id);
          return salvo && salvo.version > calendario.version
            ? { ...calendario, visible: salvo.visible, version: salvo.version }
            : calendario;
        });
      });
    } catch (erro) {
      if (leitura === ultimaLeitura.current)
        avisarFalhaDaLeitura(
          erro instanceof FalhaDeDados && erro.codigo === "sem_resposta"
            ? avisoSemServico("Sem resposta. Confira a conexão com a internet.")
            : "Não foi possível carregar os calendários.",
        );
    }
  }, [cliente.dados, conexao]);

  useEffect(() => {
    if (!atualizadaEm && !falhaDaOrigem) return;
    void lerLista();
    return () => {
      ultimaLeitura.current += 1;
    };
  }, [atualizadaEm, falhaDaOrigem, lerLista]);

  useEffect(() => {
    if (!lista?.some((item) => item.visible && (item.carregando || item.atrasadaDesde))) return;
    const timer = setTimeout(() => void lerLista(), 15_000);
    return () => clearTimeout(timer);
  }, [lista, lerLista]);

  function marcarFalha(id: string, falhou: boolean) {
    avisarFalhas((atuais) => {
      if (atuais.has(id) === falhou) return atuais;
      const novas = new Set(atuais);
      if (falhou) novas.add(id);
      else novas.delete(id);
      return novas;
    });
  }

  async function escolher(calendario: Calendario, visivel: boolean) {
    const { id, version, visible } = calendario;
    if (emCurso.current.has(id)) return;
    emCurso.current.add(id);
    mostrarEscolhas((anteriores) => new Map(anteriores).set(id, visivel));
    marcarFalha(id, false);
    try {
      const anterior = semRecibo.current.get(id);
      const operacao =
        anterior &&
        anterior.observed_version === version &&
        anterior.changes.visible?.next === visivel
          ? anterior
          : criarOperacao(
              {
                command: "escolherCalendarioDoGoogle",
                entity_id: id,
                observed_version: version,
                changes: { visible: { seen: visible, next: visivel } },
              },
              cliente,
            );
      semRecibo.current.set(id, operacao);
      const recibo = await cliente.dados.enviar(operacao);
      semRecibo.current.delete(id);
      if (recibo.result !== "applied" || recibo.version === null) {
        marcarFalha(id, true);
        return;
      }
      const versao = recibo.version;
      atualizarLista(
        (atuais) =>
          atuais?.map((atual) =>
            atual.id === id && atual.version <= versao
              ? {
                  ...atual,
                  visible: visivel,
                  version: versao,
                  carregando: visivel,
                  atrasadaDesde: null,
                }
              : atual,
          ) ?? null,
      );
    } catch {
      marcarFalha(id, true);
    } finally {
      emCurso.current.delete(id);
      mostrarEscolhas((anteriores) => {
        const atuais = new Map(anteriores);
        atuais.delete(id);
        return atuais;
      });
    }
  }

  const visivel = (calendario: Calendario) => escolhas.get(calendario.id) ?? calendario.visible;
  return (
    <section className="conexoes-calendarios" aria-labelledby={titulo}>
      <h3 id={titulo}>Calendários visíveis</h3>
      {falhaDaOrigem && (
        <p role="status">
          Não foi possível atualizar os calendários do Google. O app tenta de novo sozinho.
        </p>
      )}
      {falhaDaLeitura ? (
        <>
          <p role="status">{falhaDaLeitura}</p>
          <Botao variante="contorno" onClick={() => void lerLista()}>
            Tentar de novo
          </Botao>
        </>
      ) : lista === null ? (
        <Esqueleto rotulo="Buscando calendários…" />
      ) : lista.length ? (
        <>
          {!lista.some(visivel) && <p>Nenhum calendário visível.</p>}
          <Lista>
            {lista.map((calendario) => {
              const alertaId = falhas.has(calendario.id)
                ? `${titulo}-falha-${calendario.id}`
                : undefined;
              return (
                <li key={calendario.id}>
                  <Selecao
                    rotulo={calendario.nome}
                    superficie="janela"
                    checked={visivel(calendario)}
                    aria-disabled={escolhas.has(calendario.id) || undefined}
                    aria-describedby={alertaId}
                    onChange={(evento) => void escolher(calendario, evento.currentTarget.checked)}
                  />
                  {visivel(calendario) && calendario.atrasadaDesde ? (
                    <p role="status">
                      A agenda está atrasada desde{" "}
                      {new Intl.DateTimeFormat("pt-BR", {
                        dateStyle: "short",
                        timeStyle: "short",
                        timeZone: fuso,
                      }).format(new Date(calendario.atrasadaDesde))}
                      . O app tenta de novo sozinho.
                    </p>
                  ) : visivel(calendario) &&
                    (calendario.carregando ||
                      (escolhas.get(calendario.id) && !calendario.visible)) ? (
                    <p role="status">Carregando a agenda</p>
                  ) : null}
                  {alertaId && (
                    <p
                      className="conexoes-falha-de-escolha"
                      id={alertaId}
                      ref={revelarAlerta}
                      role="alert"
                      tabIndex={-1}
                    >
                      Não foi possível guardar a escolha. Tente de novo.
                    </p>
                  )}
                </li>
              );
            })}
          </Lista>
        </>
      ) : (
        !falhaDaOrigem && <p>Nenhum calendário nesta conta.</p>
      )}
    </section>
  );
}
