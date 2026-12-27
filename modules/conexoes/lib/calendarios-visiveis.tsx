import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Botao, Esqueleto, Lista, Selecao } from "@app/ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { respostaCalendariosDoGoogle } from "../contrato.ts";

type ListaDeCalendarios = ReturnType<typeof respostaCalendariosDoGoogle.parse>;
type Calendario = ListaDeCalendarios[number];

export function CalendariosVisiveis({
  conexao,
  atualizadaEm,
  falhaDaOrigem,
}: {
  conexao: string;
  atualizadaEm: string | null;
  falhaDaOrigem: boolean;
}) {
  const cliente = useCliente();
  const [lista, atualizarLista] = useState<ListaDeCalendarios | null>(null);
  const [falha, avisarFalha] = useState<string | null>(null);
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
            ? "Sem resposta. Confira a conexão com a internet."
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

  async function escolher(calendario: Calendario, visivel: boolean) {
    const { id, version, visible } = calendario;
    if (emCurso.current.has(id)) return;
    emCurso.current.add(id);
    mostrarEscolhas((anteriores) => new Map(anteriores).set(id, visivel));
    avisarFalha(null);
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
        avisarFalha("Não foi possível guardar a escolha. Tente de novo.");
        return;
      }
      const versao = recibo.version;
      atualizarLista(
        (atuais) =>
          atuais?.map((atual) =>
            atual.id === id && atual.version <= versao
              ? { ...atual, visible: visivel, version: versao }
              : atual,
          ) ?? null,
      );
    } catch {
      avisarFalha("Não foi possível guardar a escolha. Tente de novo.");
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
      {falhaDaOrigem && <p role="status">Não foi possível atualizar os calendários do Google.</p>}
      {falhaDaLeitura ? (
        <>
          <p role="status">{falhaDaLeitura}</p>
          <Botao variante="contorno" onClick={() => void lerLista()}>
            Tentar de novo
          </Botao>
        </>
      ) : lista === null ? (
        <Esqueleto rotulo="Carregando calendários…" />
      ) : lista.length ? (
        <>
          {!lista.some(visivel) && <p>Nenhum calendário visível.</p>}
          <Lista>
            {lista.map((calendario) => (
              <li key={calendario.id}>
                <Selecao
                  rotulo={calendario.nome}
                  superficie="janela"
                  checked={visivel(calendario)}
                  aria-disabled={escolhas.has(calendario.id) || undefined}
                  onChange={(evento) => void escolher(calendario, evento.currentTarget.checked)}
                />
              </li>
            ))}
          </Lista>
        </>
      ) : (
        !falhaDaOrigem && <p>Nenhum calendário nesta conta.</p>
      )}
      {falha && <p role="alert">{falha}</p>}
    </section>
  );
}
