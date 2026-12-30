/** A tela Finanças: o resumo, as contas a pagar do mês e os lançamentos. */
import type { Fuso } from "@app/base/tempo";
import { useCliente, useDiaDeHoje, useEsquecer, useJanelaAberta } from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  Bloco,
  Botao,
  Esqueleto,
  Icone,
  TelaEstado,
  useCliqueAntesDaCarga,
} from "@app/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type ExtratoLido,
  type MesLido,
  type PrevisaoLida,
  respostaDaPrevisao,
  respostaDoExtrato,
  respostaDoMes,
} from "../contrato.ts";
import { somarMeses } from "../dominio.ts";
import { type AbrirDoCartao, Cartoes } from "./cartoes.tsx";
import { useDesfazer } from "./desfazer.tsx";
import { Gastos } from "./gastos.tsx";
import type { Desfazivel } from "./janela.tsx";
import { JanelaDaConta } from "./janela.tsx";
import { JanelaDaFatura } from "./janela-da-fatura.tsx";
import { JanelaDeBanco } from "./janela-de-banco.tsx";
import { JanelaDeExtrato } from "./janela-de-extrato.tsx";
import { JanelaDeLancamento } from "./janela-de-lancamento.tsx";
import { JanelaDaMeta, JanelaDoAporte } from "./janela-de-meta.tsx";
import { JanelaDeLimites } from "./janela-de-orcamento.tsx";
import { JanelaDaCompra, JanelaDoCartao } from "./janelas-do-cartao.tsx";
import { ContasBancarias, Lancamentos, Resumo } from "./lancamentos.tsx";
import { motivoDaFalha, semInternet } from "./leitura-da-tela.ts";
import { useCartoes } from "./leitura-de-cartao.ts";
import { Linhas } from "./linha.tsx";
import { type AbertaDaMeta, Metas } from "./metas.tsx";
import { type AbertaDoOrcamento, Orcamento } from "./orcamento.tsx";
import { Coberto, Quantia } from "./quantia.tsx";
import { Previsao } from "./receber.tsx";
import { contaEmOutroMes, mesComAno, nomeDoMes } from "./textos.ts";
import { cobrirExtrato, cobrirMes, cobrirPrevisao } from "./valores.tsx";

interface Lido {
  mes: MesLido;
  extrato: ExtratoLido;
  previsao: PrevisaoLida;
}

/** Nulo: o mês de hoje, que quem sabe é o serviço, pelo fuso da conta. */
function useMes(mes: string | null) {
  const { dados: porta, navegacao } = useCliente();
  const [estado, setEstado] = useState<{ dados?: Lido; erro?: unknown }>({});
  const [volta, setVolta] = useState(0);
  const hoje = useDiaDeHoje((estado.dados?.mes.fuso ?? null) as Fuso | null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a volta pede a mesma leitura de novo.
  useEffect(() => {
    let vale = true;
    const pedido = mes ? { mes } : {};
    Promise.all([
      porta.consultar("contasDoMes", pedido),
      porta.consultar("extratoDoMes", pedido),
      porta.consultar("previsaoDoMes", pedido),
    ])
      .then(([contas, extrato, previsao]) => {
        if (!vale) return;
        setEstado({
          dados: {
            mes: respostaDoMes.parse(contas),
            extrato: respostaDoExtrato.parse(extrato),
            previsao: respostaDaPrevisao.parse(previsao),
          },
        });
      })
      .catch((erro: unknown) => {
        if (vale) setEstado(({ dados }) => ({ ...(dados && { dados }), erro }));
      });
    return () => {
      vale = false;
    };
  }, [porta, mes, volta]);
  const recarregar = useCallback(() => setVolta((atual) => atual + 1), []);
  // Na virada do dia, relê. A primeira vez que o dia se sabe é a leitura que acabou de chegar.
  const diaLido = useRef(hoje);
  useEffect(() => {
    if (diaLido.current && hoje && diaLido.current !== hoje) recarregar();
    diaLido.current = hoje;
  }, [hoje, recarregar]);
  // Voltar à janela ou retomar o app relê, como na Agenda e em Tarefas.
  useEffect(() => {
    const parar = navegacao.observarRetomada?.(recarregar);
    window.addEventListener("focus", recarregar);
    return () => {
      parar?.();
      window.removeEventListener("focus", recarregar);
    };
  }, [navegacao.observarRetomada, recarregar]);
  /** Tira da tela os números que acabaram de ser ocultados. */
  const cobrir = useCallback(
    () =>
      setEstado(({ dados }) =>
        dados
          ? {
              dados: {
                mes: cobrirMes(dados.mes),
                extrato: cobrirExtrato(dados.extrato),
                previsao: cobrirPrevisao(dados.previsao),
              },
            }
          : {},
      ),
    [],
  );
  return { ...estado, hoje, recarregar, cobrir };
}

type Janela = { acionador: HTMLElement } & (
  | { de: "conta"; id: string | null; sentido?: "receber" }
  | { de: "lancamento"; id: string | null; transferencia: boolean }
  | { de: "banco"; id: string | null }
  | { de: "extrato" }
  | AbrirDoCartao
);

const OPCOES = [
  ["Conta a pagar", { de: "conta", id: null }],
  ["Valor a receber", { de: "conta", id: null, sentido: "receber" }],
  ["Lançamento", { de: "lancamento", id: null, transferencia: false }],
  ["Transferência", { de: "lancamento", id: null, transferencia: true }],
  ["Cartão", { de: "cartao", cartao: null }],
  ["Compra no cartão", { de: "compra", cartao: null }],
] as const;

function OpcaoDeCriar({ rotulo, aoEscolher }: { rotulo: string; aoEscolher: () => void }) {
  const botao = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(botao, `financas-criar:${rotulo}`);
  return (
    <Botao ref={botao} {...antesDaCarga} variante="texto" onClick={aoEscolher}>
      {rotulo}
    </Botao>
  );
}

/** Uma ação de criar, com as opções escritas. */
function Criar({ escolher }: { escolher: (janela: Janela) => void }) {
  const caixa = useRef<HTMLDetailsElement>(null);
  const acionador = useRef<HTMLElement>(null);
  const fechar = () => caixa.current?.removeAttribute("open");
  return (
    <details
      ref={caixa}
      className="financas-criar"
      onKeyDown={(evento) => {
        if (evento.key !== "Escape") return;
        fechar();
        acionador.current?.focus();
      }}
    >
      <summary
        ref={acionador}
        className="botao botao--principal botao-icone"
        aria-label="Outras opções de criação"
      >
        <Icone nome="detalhe" tamanho={16} />
      </summary>
      <div className="financas-criar-opcoes">
        {OPCOES.map(([rotulo, janela]) => (
          <OpcaoDeCriar
            key={rotulo}
            rotulo={rotulo}
            aoEscolher={() => {
              fechar();
              // A janela devolve o foco para quem fica à vista.
              if (acionador.current) escolher({ ...janela, acionador: acionador.current });
            }}
          />
        ))}
      </div>
    </details>
  );
}

export function TelaFinancas() {
  const novaConta = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(novaConta, "financas-nova-conta");
  const [mes, setMes] = useState<string | null>(null);
  const [contaSalva, setContaSalva] = useState<ReturnType<typeof contaEmOutroMes>>(null);
  const { dados, erro, hoje, recarregar, cobrir } = useMes(mes);
  const cartoes = useCartoes(dados?.extrato);
  const janela = useJanelaAberta<Janela>();
  const janelaDoOrcamento = useJanelaAberta<AbertaDoOrcamento>();
  const janelaDaMeta = useJanelaAberta<AbertaDaMeta>();
  const [orcamentoCoberto, definirOrcamentoCoberto] = useState(false);
  const [metasCobertas, definirMetasCobertas] = useState(false);
  const abrirJanela = janela.abrir;
  const [buscado, definirBuscado] = useState<{ id: string; mes: string } | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const { guardar, aviso } = useDesfazer(recarregar);
  const esquecer = useEsquecer();
  const abrirConta = (id: string | null, acionador: HTMLElement) =>
    abrirJanela({ de: "conta", id, acionador });

  // Quem vem da Central traz a conta no endereço, que sai dali assim que ela abre.
  useEffect(() => {
    const url = new URL(location.href);
    const id = url.searchParams.get("conta");
    if (!id || !titulo.current) return;
    url.searchParams.delete("conta");
    history.replaceState(history.state, "", url);
    abrirJanela({ de: "conta", id, acionador: titulo.current });
  }, [abrirJanela]);

  useEffect(() => {
    function lerDestino() {
      const url = new URL(location.href);
      const id = url.searchParams.get("lancamento");
      const periodo = url.searchParams.get("mes");
      if (
        !id ||
        !periodo ||
        !/^[0-9a-f-]{36}$/.test(id) ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)
      )
        return;
      url.searchParams.delete("lancamento");
      url.searchParams.delete("mes");
      history.replaceState(history.state, "", url);
      setMes(periodo);
      definirBuscado({ id, mes: periodo });
    }
    lerDestino();
    window.addEventListener("popstate", lerDestino);
    return () => window.removeEventListener("popstate", lerDestino);
  }, []);
  useEffect(() => {
    if (!buscado || !dados || dados.mes.mes !== buscado.mes || !titulo.current) return;
    const lancamento = dados.extrato.lancamentos.find((item) => item.id === buscado.id);
    if (lancamento)
      abrirJanela({
        de: "lancamento",
        id: lancamento.id,
        transferencia: lancamento.tipo === "transferencia",
        acionador: titulo.current,
      });
    definirBuscado(null);
  }, [abrirJanela, buscado, dados]);

  function mudouOculto(oculto: boolean) {
    if (oculto) cobrir();
    // O Painel também guarda números, e mostrar faz um pedido novo.
    void esquecer(["contasDoPainel", "orcamentoDoMes"]);
    recarregar();
  }

  /** Limite, meta ou aporte gravado: guarda o desfazer, se houver, e relê. */
  function mudouOsPlanos(desfazivel?: Desfazivel) {
    guardar(desfazivel ?? null);
    recarregar();
  }

  // Sem internet, nenhum valor guardado aparece.
  const mostrar = dados && !semInternet(erro) ? dados : null;
  // Uma releitura que falha não fecha a janela que está aberta, nem leva o que se escreveu.
  const contas = dados?.extrato.contasBancarias ?? [];

  return (
    <section className="financas">
      <header className="financas-cabecalho">
        <div>
          <h1 ref={titulo} tabIndex={-1}>
            Finanças
          </h1>
          <p aria-hidden={!mostrar || undefined}>
            {mostrar ? mesComAno(mostrar.mes.mes) : "\u00a0"}
          </p>
        </div>
        <div className="financas-cabecalho-acoes">
          <AcaoDoCabecalho />
          <Botao
            ref={novaConta}
            {...antesDaCarga}
            variante="principal"
            onClick={(e) => abrirConta(null, e.currentTarget)}
          >
            <Icone nome="mais" tamanho={16} /> Nova conta
          </Botao>
          <Criar escolher={abrirJanela} />
        </div>
      </header>
      {aviso}
      {contaSalva && (
        <div role="status">
          {contaSalva.texto}{" "}
          <Botao
            variante="texto"
            onClick={() => {
              setMes(contaSalva.mes);
              setContaSalva(null);
            }}
          >
            Ver mês
          </Botao>
        </div>
      )}
      {mostrar ? (
        <>
          {erro ? (
            <p role="status">Não foi possível atualizar. O que está aqui pode ter mudado.</p>
          ) : null}
          <Resumo
            extrato={mostrar.extrato}
            aPagar={mostrar.mes.aPagar}
            cartoes={cartoes.lido}
            cartoesFalharam={cartoes.falhou}
            aoMudar={mudouOculto}
          />
          <div className="financas-acompanhamento">
            <div className="financas-coluna">
              <Gastos extrato={mostrar.extrato} />
              <Lancamentos
                extrato={mostrar.extrato}
                importar={(acionador) => abrirJanela({ de: "extrato", acionador })}
                novo={(acionador) =>
                  abrirJanela({ de: "lancamento", id: null, transferencia: false, acionador })
                }
                abrir={(lancamento, acionador) =>
                  abrirJanela({
                    de: "lancamento",
                    id: lancamento.id,
                    transferencia: lancamento.tipo === "transferencia",
                    acionador,
                  })
                }
              />
            </div>
            <div className="financas-coluna">
              <Orcamento
                mes={mostrar.mes.mes}
                extrato={mostrar.extrato}
                abrirJanela={janelaDoOrcamento.abrir}
                aoCobrir={definirOrcamentoCoberto}
              />
              <Metas
                extrato={mostrar.extrato}
                abrirJanela={janelaDaMeta.abrir}
                aoCobrir={definirMetasCobertas}
              />
              <ContasDoMes dados={mostrar.mes} abrir={abrirConta} irPara={setMes} />
            </div>
          </div>
          <Previsao dados={mostrar.previsao} abrir={abrirConta} />
          <Cartoes
            {...cartoes}
            abrir={(aberta, acionador) => abrirJanela({ ...aberta, acionador })}
          />
          <ContasBancarias
            extrato={mostrar.extrato}
            adicionarBanco={(acionador) => abrirJanela({ de: "banco", id: null, acionador })}
            editarBanco={(id, acionador) => abrirJanela({ de: "banco", id, acionador })}
          />
        </>
      ) : erro ? (
        <TelaEstado titulo="Finanças" descricao={motivoDaFalha(erro)} icone="erro">
          <Botao variante="contorno" onClick={recarregar}>
            Tentar de novo
          </Botao>
        </TelaEstado>
      ) : (
        <Esqueleto rotulo="Carregando as finanças…" />
      )}
      {janelaDoOrcamento.montar((aberta, fechar) => (
        <JanelaDeLimites
          mes={aberta.mes}
          orcamento={aberta.orcamento}
          copiar={aberta.copiar}
          coberto={!mostrar || Boolean(dados?.extrato.oculto) || orcamentoCoberto}
          acionador={aberta.acionador}
          aoFechar={fechar}
          aoMudar={mudouOsPlanos}
        />
      ))}
      {janelaDaMeta.montar((aberta, fechar) =>
        aberta.de === "meta" ? (
          <JanelaDaMeta
            meta={aberta.meta}
            coberto={!mostrar || Boolean(dados?.extrato.oculto) || metasCobertas}
            acionador={aberta.acionador}
            aoFechar={fechar}
            aoMudar={mudouOsPlanos}
          />
        ) : (
          <JanelaDoAporte
            meta={aberta.meta}
            hoje={aberta.hoje}
            coberto={!mostrar || Boolean(dados?.extrato.oculto) || metasCobertas}
            acionador={aberta.acionador}
            aoFechar={fechar}
            aoMudar={mudouOsPlanos}
          />
        ),
      )}
      {janela.montar((aberta, fechar) => (
        <>
          {aberta.de === "conta" && (
            <JanelaDaConta
              id={aberta.id}
              mesDeReferencia={dados?.mes.mes}
              aoSalvarConta={(vencimento) =>
                setContaSalva(contaEmOutroMes(vencimento, dados?.mes.mes))
              }
              {...(aberta.sentido && { sentido: aberta.sentido })}
              acionador={aberta.acionador}
              aoFechar={fechar}
              reler={recarregar}
              aoMudar={(desfazivel) => {
                guardar(desfazivel ?? null);
                recarregar();
              }}
            />
          )}
          {aberta.de === "lancamento" && dados && (
            <JanelaDeLancamento
              lancamento={dados.extrato.lancamentos.find(({ id }) => id === aberta.id) ?? null}
              transferencia={aberta.transferencia}
              contas={contas}
              hoje={hoje ?? dados.extrato.hoje}
              acionador={aberta.acionador}
              aoFechar={fechar}
              aoMudar={(desfazivel) => {
                guardar(desfazivel ?? null);
                recarregar();
              }}
            />
          )}
          {aberta.de === "extrato" && dados && (
            <JanelaDeExtrato
              mes={dados.mes.mes}
              contas={contas}
              oculto={dados.extrato.oculto}
              aoMudar={recarregar}
              acionador={aberta.acionador}
              aoFechar={fechar}
            />
          )}
          {aberta.de === "banco" && (
            <JanelaDeBanco
              conta={contas.find(({ id }) => id === aberta.id) ?? null}
              acionador={aberta.acionador}
              aoFechar={fechar}
              aoMudar={recarregar}
            />
          )}
          {aberta.de === "cartao" && (
            <JanelaDoCartao
              cartao={aberta.cartao}
              acionador={aberta.acionador}
              aoFechar={fechar}
              aoMudar={recarregar}
            />
          )}
          {aberta.de === "compra" && (
            <JanelaDaCompra
              cartao={aberta.cartao}
              acionador={aberta.acionador}
              aoFechar={fechar}
              aoMudar={recarregar}
            />
          )}
          {aberta.de === "faturas" && (
            <JanelaDaFatura
              cartao={aberta.cartao}
              acionador={aberta.acionador}
              aoFechar={fechar}
              aoMudar={mudouOsPlanos}
            />
          )}
        </>
      ))}
    </section>
  );
}

function ContasDoMes({
  dados,
  abrir,
  irPara,
}: {
  dados: MesLido;
  abrir: (id: string | null, acionador: HTMLElement) => void;
  irPara: (mes: string) => void;
}) {
  const rotulo = `Contas de ${nomeDoMes(dados.mes)}`;
  return (
    <Bloco
      titulo={rotulo}
      icone="calendar-days"
      className="financas-do-mes"
      acao={
        <>
          <Botao
            variante="suave"
            className="botao-icone"
            aria-label="Mês anterior"
            onClick={() => irPara(somarMeses(dados.mes, -1))}
          >
            <Icone nome="avancar" tamanho={18} className="financas-mes-anterior" />
          </Botao>
          <Botao
            variante="suave"
            className="botao-icone"
            aria-label="Mês seguinte"
            onClick={() => irPara(somarMeses(dados.mes, 1))}
          >
            <Icone nome="avancar" tamanho={18} />
          </Botao>
          <Botao
            variante="suave"
            className="botao-icone"
            aria-label="Adicionar conta a pagar"
            onClick={(e) => abrir(null, e.currentTarget)}
          >
            <Icone nome="mais" tamanho={18} />
          </Botao>
        </>
      }
    >
      {dados.oculto ? (
        <Coberto />
      ) : (
        <>
          {dados.vencidas.length > 0 && (
            <>
              <h4>Vencidas de outros meses</h4>
              <Linhas
                contas={dados.vencidas}
                hoje={dados.hoje}
                abrir={abrir}
                rotulo="Vencidas de outros meses"
              />
              <p className="financas-total">
                <span>Total vencido</span>
                <strong>
                  <Quantia valor={dados.vencidasAPagar} />
                </strong>
              </p>
              <h4>Do mês</h4>
            </>
          )}
          {dados.contas.length ? (
            <Linhas contas={dados.contas} hoje={dados.hoje} abrir={abrir} rotulo={rotulo} />
          ) : (
            <p>Nenhuma conta a pagar neste mês.</p>
          )}
          <p className="financas-total">
            <span>Total a pagar</span>
            <strong>
              <Quantia valor={dados.aPagar} />
            </strong>
          </p>
        </>
      )}
    </Bloco>
  );
}
