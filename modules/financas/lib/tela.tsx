/** A tela Finanças: por enquanto, a lista das contas a pagar do mês. */
import { formatarReais } from "@app/base/dinheiro";
import { useCliente } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone, TelaEstado } from "@app/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { type MesLido, respostaDoMes } from "../contrato.ts";
import { somarMeses } from "../dominio.ts";
import { useDesfazer } from "./desfazer.tsx";
import { JanelaDaConta } from "./janela.tsx";
import { motivoDaFalha, semInternet } from "./leitura-da-tela.ts";
import { Linhas } from "./linha.tsx";
import { mesComAno, nomeDoMes } from "./textos.ts";

/** Nulo: o mês de hoje, que quem sabe é o serviço, pelo fuso da conta. */
function useMes(mes: string | null) {
  const { dados: porta } = useCliente();
  const [estado, setEstado] = useState<{ dados?: MesLido; erro?: unknown }>({});
  const [volta, setVolta] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a volta pede a mesma leitura de novo.
  useEffect(() => {
    let vale = true;
    porta
      .consultar("contasDoMes", mes ? { mes } : {})
      .then((valor) => {
        if (vale) setEstado({ dados: respostaDoMes.parse(valor) });
      })
      .catch((erro: unknown) => {
        if (vale) setEstado(({ dados }) => ({ ...(dados && { dados }), erro }));
      });
    return () => {
      vale = false;
    };
  }, [porta, mes, volta]);
  const recarregar = useCallback(() => setVolta((atual) => atual + 1), []);
  return { ...estado, recarregar };
}

export function TelaFinancas() {
  const [mes, setMes] = useState<string | null>(null);
  const { dados, erro, recarregar } = useMes(mes);
  const [janela, setJanela] = useState<{ id: string | null; acionador: HTMLElement } | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const { guardar, aviso } = useDesfazer(recarregar);
  const abrir = (id: string | null, acionador: HTMLElement) => setJanela({ id, acionador });

  // Quem vem da Central traz a conta no endereço, que sai dali assim que ela abre.
  useEffect(() => {
    const url = new URL(location.href);
    const id = url.searchParams.get("conta");
    if (!id || !titulo.current) return;
    url.searchParams.delete("conta");
    history.replaceState(history.state, "", url);
    setJanela({ id, acionador: titulo.current });
  }, []);

  // Sem internet, nenhum valor guardado aparece.
  const mostrar = dados && !semInternet(erro) ? dados : null;

  return (
    <section className="financas">
      <header className="financas-cabecalho">
        <div>
          <h1 ref={titulo} tabIndex={-1}>
            Finanças
          </h1>
          {mostrar && <p>{mesComAno(mostrar.mes)}</p>}
        </div>
        <Botao variante="principal" onClick={(evento) => abrir(null, evento.currentTarget)}>
          <Icone nome="mais" tamanho={16} />
          Nova conta
        </Botao>
      </header>
      {aviso}
      {mostrar ? (
        <Bloco
          titulo={`Contas de ${nomeDoMes(mostrar.mes)}`}
          icone="calendar-days"
          className="financas-do-mes"
          acao={
            <>
              <Botao variante="suave" onClick={() => setMes(somarMeses(mostrar.mes, -1))}>
                Mês anterior
              </Botao>
              <Botao variante="suave" onClick={() => setMes(somarMeses(mostrar.mes, 1))}>
                Mês seguinte
              </Botao>
            </>
          }
        >
          {erro ? (
            <p role="status">Não foi possível atualizar. O que está aqui pode ter mudado.</p>
          ) : null}
          {mostrar.vencidas.length > 0 && (
            <>
              <h4>Vencidas de outros meses</h4>
              <Linhas
                contas={mostrar.vencidas}
                hoje={mostrar.hoje}
                abrir={abrir}
                rotulo="Vencidas de outros meses"
              />
              <p className="financas-total">
                <span>Total vencido</span>
                <strong>{formatarReais(mostrar.vencidasAPagar)}</strong>
              </p>
              <h4>Do mês</h4>
            </>
          )}
          {mostrar.contas.length ? (
            <Linhas
              contas={mostrar.contas}
              hoje={mostrar.hoje}
              abrir={abrir}
              rotulo={`Contas de ${nomeDoMes(mostrar.mes)}`}
            />
          ) : (
            <p>Nenhuma conta a pagar neste mês.</p>
          )}
          <p className="financas-total">
            <span>Total a pagar</span>
            <strong>{formatarReais(mostrar.aPagar)}</strong>
          </p>
        </Bloco>
      ) : erro ? (
        <TelaEstado titulo="Contas a pagar" descricao={motivoDaFalha(erro)} icone="erro">
          <Botao variante="contorno" onClick={recarregar}>
            Tentar de novo
          </Botao>
        </TelaEstado>
      ) : (
        <Esqueleto rotulo="Carregando as contas a pagar…" />
      )}
      {janela && (
        <JanelaDaConta
          key={janela.id ?? "nova"}
          id={janela.id}
          acionador={janela.acionador}
          aoFechar={() => setJanela(null)}
          aoMudar={(desfazivel) => {
            guardar(desfazivel ?? null);
            recarregar();
          }}
        />
      )}
    </section>
  );
}
