/** As faturas de um cartão: ver os itens, pagar e lançar estorno, juros ou ajuste (MC19-03). */
import { formatarCentavos, formatarReais, somar } from "@app/base/dinheiro";
import type { DiaCivil } from "@app/base/tempo";
import { useCliente } from "@app/cliente/interface";
import { Botao, Campo, CampoEscolha, Esqueleto } from "@app/ui";
import { useId, useRef, useState } from "react";
import type { CartaoLido, FaturaLida, FaturasLidas } from "../contrato.ts";
import {
  CATEGORIAS,
  type Categoria,
  faturaDaCompra,
  lerValor,
  partesDoPagamento,
  ROTULOS_DAS_CATEGORIAS,
  ROTULOS_DAS_SITUACOES,
  ROTULOS_DOS_GASTOS,
  ROTULOS_DOS_TIPOS_DE_ITEM,
  somarMeses,
  TAMANHO_DO_NOME,
} from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import type { Desfazivel } from "./janela.tsx";
import { useFaturas } from "./leitura-de-cartao.ts";
import { Moldura } from "./moldura.tsx";
import { Coberto, Quantia } from "./quantia.tsx";
import { dataPorExtenso, nomeDoMes } from "./textos.ts";

const MANUAL = "O registro é manual. Nenhum dinheiro será transferido.";
const VOLTAR = { deleted: { seen: true, next: false } };
const DESFAZER = { undone: { seen: false, next: true } };
const nomeDaFatura = (mes: string) => `Fatura de ${nomeDoMes(mes)} de ${mes.slice(0, 4)}`;
const comoNovos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

/** O que se escreveu no pagamento, com o identificador sorteado ao entrar no passo. */
interface Pagamento {
  id: string;
  /** O que estava na tela ao entrar: é sobre isto que se paga. */
  dados: FaturasLidas;
  valor: string;
  dia: string;
  conta: string;
  lancamento: string;
}
interface Avulso {
  id: string;
  tipo: "estorno" | "juros" | "ajuste";
  descricao: string;
  categoria: Categoria;
  valor: string;
  diminui: boolean;
  mes: string;
  dados: FaturasLidas;
}

/** A primeira com algo a pagar; sem nenhuma, a última. */
const daVez = (faturas: readonly FaturaLida[]) =>
  faturas.find((fatura) => fatura.situacao !== "paga") ?? faturas.at(-1);

export function JanelaDaFatura({
  cartao,
  acionador,
  aoFechar,
  aoMudar,
}: {
  cartao: CartaoLido;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: (desfazivel?: Desfazivel) => void;
}) {
  const base = useId();
  const { ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  const { lido, falhou, reler } = useFaturas(cartao.id);
  const [mes, setMes] = useState<string | null>(null);
  const [pagamento, setPagamento] = useState<Pagamento | null>(null);
  const [avulso, setAvulso] = useState<Avulso | null>(null);
  const [conferido, setConferido] = useState(false);
  const pagamentoGuardado = useRef<Pagamento | null>(null);
  const avulsoGuardado = useRef<Avulso | null>(null);

  const faturas = lido?.faturas ?? [];
  const fatura = faturas.find((f) => f.mes === mes) ?? daVez(faturas);
  const haAPagar = faturas.some((f) => f.aberto === null || f.aberto > 0);

  function voltar() {
    if (pagamento) pagamentoGuardado.current = pagamento;
    if (avulso) avulsoGuardado.current = avulso;
    setPagamento(null);
    setAvulso(null);
    setConferido(false);
  }

  function comecarPagamento(dados: FaturasLidas) {
    if (pagamentoGuardado.current) {
      setPagamento(pagamentoGuardado.current);
      return;
    }
    // Sugere quitar até a fatura que está na tela.
    const ate = somar(
      dados.faturas.filter((f) => !fatura || f.mes <= fatura.mes).map((f) => f.aberto ?? 0),
    );
    const sugerido = ate || (dados.totalAberto ?? 0);
    setConferido(false);
    setPagamento({
      id: ids.novo(),
      dados,
      valor: sugerido ? formatarCentavos(sugerido) : "",
      dia: dados.hoje,
      conta: "",
      lancamento: "",
    });
  }

  function comecarAvulso(dados: FaturasLidas) {
    if (avulsoGuardado.current) {
      setAvulso(avulsoGuardado.current);
      return;
    }
    const atual = faturaDaCompra(dados.hoje as DiaCivil, dados.cartao);
    setConferido(false);
    setAvulso({
      id: ids.novo(),
      dados,
      tipo: "estorno",
      descricao: "",
      categoria: "outros",
      valor: "",
      diminui: false,
      mes: fatura && fatura.situacao !== "paga" ? fatura.mes : atual,
    });
  }

  const centavos = pagamento ? lerValor(pagamento.valor) : null;
  const total = pagamento?.dados.totalAberto ?? null;
  const faltaNoPagamento = pagamento && {
    valor:
      centavos === null
        ? "Digite um valor maior que zero."
        : total !== null && centavos > total
          ? "O valor passa do que está em aberto."
          : undefined,
    dia: !pagamento.dia
      ? "Escolha a data do pagamento."
      : pagamento.dia > pagamento.dados.hoje
        ? "A data do pagamento não pode ser no futuro."
        : undefined,
  };

  async function pagar(fechar: () => void) {
    if (!pagamento) return;
    setConferido(true);
    if (faltaNoPagamento?.valor || faltaNoPagamento?.dia) return;
    const feito = await enviar({
      command: "pagarFatura",
      entity_id: pagamento.id,
      observed_version: null,
      changes: comoNovos({
        card_id: cartao.id,
        amount_cents: centavos,
        paid_on: pagamento.dia,
        account_id: pagamento.lancamento ? null : pagamento.conta || null,
        ledger_id: pagamento.lancamento || null,
        // O total que está na tela: se mudou, o serviço não paga.
        ...(total !== null && { open_cents: total }),
      }),
    });
    if (!feito) return reler();
    aoMudar({
      texto: "Pagamento da fatura registrado.",
      comando: {
        command: "desfazerPagamentoDeFatura",
        entity_id: pagamento.id,
        observed_version: 1,
        changes: DESFAZER,
      },
    });
    fechar();
  }

  const valorDoAvulso = avulso ? lerValor(avulso.valor) : null;
  const faltaNoAvulso = avulso && {
    descricao: avulso.descricao.trim() ? undefined : "Diga do que se trata.",
    valor: valorDoAvulso === null ? "Digite um valor maior que zero." : undefined,
  };

  async function lancar(fechar: () => void) {
    if (!avulso) return;
    setConferido(true);
    if (faltaNoAvulso?.descricao || faltaNoAvulso?.valor || valorDoAvulso === null) return;
    const diminui = avulso.tipo === "ajuste" && avulso.diminui;
    const feito = await enviar({
      command: "lancarNaFatura",
      entity_id: avulso.id,
      observed_version: null,
      changes: comoNovos({
        card_id: cartao.id,
        kind: avulso.tipo,
        description: avulso.descricao.trim(),
        category: avulso.tipo === "juros" ? "juros" : avulso.categoria,
        amount_cents: diminui ? -valorDoAvulso : valorDoAvulso,
        invoice_month: avulso.mes,
      }),
    });
    if (!feito) return;
    aoMudar({
      texto: "Lançamento na fatura registrado.",
      comando: {
        command: "excluirItemDaFatura",
        entity_id: avulso.id,
        observed_version: 1,
        changes: {},
      },
    });
    fechar();
  }

  async function excluir(item: FaturaLida["itens"][number], fechar: () => void) {
    const alvo = item.compra ?? item;
    const comum = { entity_id: alvo.id, observed_version: alvo.version };
    const command = item.compra ? "excluirCompra" : "excluirItemDaFatura";
    if (!(await enviar({ command, ...comum, changes: {} }))) return;
    aoMudar({
      texto: item.compra ? "Compra excluída." : "Lançamento excluído.",
      comando: {
        command: item.compra ? "restaurarCompra" : "restaurarItemDaFatura",
        entity_id: alvo.id,
        observed_version: alvo.version + 1,
        changes: VOLTAR,
      },
    });
    fechar();
  }

  async function desfazer(feito: FaturaLida["pagamentos"][number]) {
    const aplicou = await enviar({
      command: "desfazerPagamentoDeFatura",
      entity_id: feito.id,
      observed_version: feito.version,
      changes: DESFAZER,
    });
    reler();
    if (aplicou) aoMudar();
  }

  const titulo = pagamento
    ? "Pagar fatura"
    : avulso
      ? "Estorno, juros ou ajuste"
      : `Faturas de ${cartao.nome}`;
  let fecharDaMoldura = () => {};
  return (
    <Moldura
      titulo={titulo}
      tituloCoberto="Faturas"
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => {
        if (pagamento) void pagar(fecharDaMoldura);
        else if (avulso) void lancar(fecharDaMoldura);
      }}
      rodape={(fechar, salvo) => {
        fecharDaMoldura = salvo;
        return pagamento || avulso ? (
          <>
            <Botao key="voltar" variante="texto" onClick={voltar}>
              Voltar
            </Botao>
            <Botao key="confirmar" type="submit" variante="principal" carregando={enviando}>
              {pagamento ? "Confirmar pagamento" : "Lançar na fatura"}
            </Botao>
          </>
        ) : (
          <>
            <Botao key="fechar" variante="texto" onClick={fechar}>
              Fechar
            </Botao>
            {lido && (
              <Botao key="lancar" variante="suave" onClick={() => comecarAvulso(lido)}>
                Estorno, juros ou ajuste
              </Botao>
            )}
            {lido && haAPagar && (
              <Botao key="pagar" variante="principal" onClick={() => comecarPagamento(lido)}>
                Pagar fatura
              </Botao>
            )}
          </>
        );
      }}
    >
      <div className="financas-campos">
        {pagamento ? (
          <PassoDoPagamento
            base={base}
            pagamento={pagamento}
            mudar={(mudanca) => setPagamento({ ...pagamento, ...mudanca })}
            centavos={centavos}
            faltas={conferido ? faltaNoPagamento : null}
          />
        ) : avulso ? (
          <PassoDoAvulso
            base={base}
            avulso={avulso}
            dados={avulso.dados}
            mudar={(mudanca) => setAvulso({ ...avulso, ...mudanca })}
            faltas={conferido ? faltaNoAvulso : null}
          />
        ) : falhou ? (
          <div role="alert">
            <p>Não foi possível carregar as faturas.</p>
            <Botao variante="contorno" onClick={reler}>
              Tentar de novo
            </Botao>
          </div>
        ) : !lido ? (
          <Esqueleto rotulo="Carregando as faturas…" />
        ) : !fatura ? (
          <p>Nenhuma compra neste cartão ainda.</p>
        ) : (
          <>
            <CampoEscolha
              id={`${base}-fatura`}
              rotulo="Fatura"
              value={fatura.mes}
              onChange={(evento) => setMes(evento.currentTarget.value)}
            >
              {faturas.map((opcao) => (
                <option key={opcao.mes} value={opcao.mes}>
                  {nomeDaFatura(opcao.mes)}, {ROTULOS_DAS_SITUACOES[opcao.situacao].toLowerCase()}
                </option>
              ))}
            </CampoEscolha>
            {lido.oculto && <Coberto />}
            <p className={`cartoes-situacao cartoes-situacao--${fatura.situacao}`}>
              {ROTULOS_DAS_SITUACOES[fatura.situacao]}
            </p>
            <p>Fechamento em {dataPorExtenso(fatura.fecha)}</p>
            <p>Vencimento em {dataPorExtenso(fatura.vence)}</p>
            <dl className="cartoes-totais">
              <dt>Total</dt>
              <dd>
                <Quantia valor={fatura.total} />
              </dd>
              <dt>Pago</dt>
              <dd>
                <Quantia valor={fatura.pago} />
              </dd>
              <dt>Em aberto</dt>
              <dd>
                <Quantia valor={fatura.aberto} />
              </dd>
            </dl>
            {fatura.credito ? (
              <p>Crédito para a próxima fatura: {formatarReais(fatura.credito)}</p>
            ) : null}
            <ul className="cartoes-itens" aria-label="Itens da fatura">
              {fatura.itens.map((item) => (
                <li key={item.id}>
                  <span>
                    <strong>{item.descricao}</strong>
                    <span className="cartoes-apoio">
                      {item.compra
                        ? `Parcela ${item.parcela} de ${item.parcelas}, compra em ${dataPorExtenso(item.dia)}`
                        : `${ROTULOS_DOS_TIPOS_DE_ITEM[item.tipo]}, lançado em ${dataPorExtenso(item.dia)}`}
                      {` · ${ROTULOS_DOS_GASTOS[item.categoria]}`}
                    </span>
                  </span>
                  <span className="financas-valor">
                    <Quantia valor={item.valor} />
                  </span>
                  <Botao
                    variante="texto"
                    disabled={enviando}
                    aria-label={`Excluir ${item.compra ? "a compra" : "o lançamento"} ${item.descricao}`}
                    onClick={() => void excluir(item, fecharDaMoldura)}
                  >
                    {item.compra ? "Excluir compra" : "Excluir"}
                  </Botao>
                </li>
              ))}
            </ul>
            {fatura.pagamentos.length > 0 && (
              <ul className="cartoes-itens" aria-label="Pagamentos desta fatura">
                {fatura.pagamentos.map((feito) => (
                  <li key={feito.id}>
                    <span>Pagamento em {dataPorExtenso(feito.dia)}</span>
                    <span className="financas-valor">
                      <Quantia valor={feito.valor} />
                    </span>
                    <Botao
                      variante="texto"
                      disabled={enviando}
                      aria-label={`Desfazer o pagamento de ${dataPorExtenso(feito.dia)}`}
                      onClick={() => void desfazer(feito)}
                    >
                      Desfazer
                    </Botao>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {falha && (
          <p role="alert" className="erro">
            {falha}
          </p>
        )}
      </div>
    </Moldura>
  );
}

function PassoDoPagamento({
  base,
  pagamento,
  mudar,
  centavos,
  faltas,
}: {
  base: string;
  pagamento: Pagamento;
  mudar: (mudanca: Partial<Pagamento>) => void;
  centavos: number | null;
  faltas: { valor?: string | undefined; dia?: string | undefined } | null;
}) {
  const { dados } = pagamento;
  const ligado = pagamento.lancamento !== "";
  // A mesma conta do serviço: da fatura mais antiga para a mais nova.
  const abertas = dados.faturas.map((f) => ({
    mes: f.mes,
    aberto: f.aberto ?? 0,
    abertos: f.abertos,
  }));
  const partes = centavos === null || dados.oculto ? null : partesDoPagamento(abertas, centavos);
  const quitadas = partes
    ? abertas.flatMap(({ mes, aberto }) => {
        const desta = partes.filter((parte) => parte.mes === mes);
        if (!desta.length) return [];
        const quita = somar(desta.map((parte) => parte.valor));
        return [{ mes, aberto, quita }];
      })
    : [];
  return (
    <>
      {dados.lancamentos.length > 0 && (
        <CampoEscolha
          id={`${base}-lancamento`}
          rotulo="Lançamento"
          value={pagamento.lancamento}
          onChange={(evento) => {
            const escolhido = dados.lancamentos.find((l) => l.id === evento.currentTarget.value);
            mudar(
              escolhido?.valor
                ? {
                    lancamento: escolhido.id,
                    valor: formatarCentavos(escolhido.valor),
                    dia: escolhido.dia,
                  }
                : { lancamento: "" },
            );
          }}
        >
          <option value="">Criar um lançamento novo</option>
          {dados.lancamentos.map((l) => (
            <option key={l.id} value={l.id}>
              {l.descricao}, {dataPorExtenso(l.dia)}, {formatarReais(l.valor ?? 0)}
            </option>
          ))}
        </CampoEscolha>
      )}
      <Campo
        id={`${base}-valor`}
        rotulo="Valor pago em R$"
        inputMode="decimal"
        autoComplete="off"
        readOnly={ligado}
        value={pagamento.valor}
        erro={faltas?.valor}
        onChange={(evento) => mudar({ valor: evento.currentTarget.value })}
      />
      <Campo
        id={`${base}-dia`}
        rotulo="Data do pagamento"
        type="date"
        max={dados.hoje}
        readOnly={ligado}
        value={pagamento.dia}
        erro={faltas?.dia}
        onChange={(evento) => mudar({ dia: evento.currentTarget.value })}
      />
      {!ligado && dados.contasBancarias.length > 0 && (
        <CampoEscolha
          id={`${base}-conta`}
          rotulo="Sai da conta"
          value={pagamento.conta}
          onChange={(evento) => mudar({ conta: evento.currentTarget.value })}
        >
          <option value="">Sem conta bancária</option>
          {dados.contasBancarias.map((conta) => (
            <option key={conta.id} value={conta.id}>
              {conta.nome}
            </option>
          ))}
        </CampoEscolha>
      )}
      {quitadas.length > 0 && (
        <ul className="cartoes-itens" aria-label="O que este pagamento quita">
          {quitadas.map(({ mes, aberto, quita }) => (
            <li key={mes}>
              <span>
                <strong>{nomeDaFatura(mes)}</strong>
                <span className="cartoes-apoio">
                  {quita >= aberto ? "Fica paga" : `Restam ${formatarReais(aberto - quita)}`}
                </span>
              </span>
              <span className="financas-valor">{formatarReais(quita)}</span>
            </li>
          ))}
        </ul>
      )}
      <p>{MANUAL}</p>
    </>
  );
}

function PassoDoAvulso({
  base,
  avulso,
  dados,
  mudar,
  faltas,
}: {
  base: string;
  avulso: Avulso;
  dados: FaturasLidas;
  mudar: (mudanca: Partial<Avulso>) => void;
  faltas: { descricao?: string | undefined; valor?: string | undefined } | null;
}) {
  const atual = faturaDaCompra(dados.hoje as DiaCivil, dados.cartao);
  const meses = [
    ...new Set([
      ...dados.faturas.map((f) => f.mes),
      atual,
      somarMeses(atual, 1),
      somarMeses(atual, 2),
    ]),
  ].sort();
  return (
    <>
      <CampoEscolha
        id={`${base}-tipo`}
        rotulo="O que é"
        value={avulso.tipo}
        onChange={(evento) => mudar({ tipo: evento.currentTarget.value as Avulso["tipo"] })}
      >
        {(["estorno", "juros", "ajuste"] as const).map((tipo) => (
          <option key={tipo} value={tipo}>
            {ROTULOS_DOS_TIPOS_DE_ITEM[tipo]}
          </option>
        ))}
      </CampoEscolha>
      <Campo
        id={`${base}-descricao`}
        rotulo="Descrição"
        maxLength={TAMANHO_DO_NOME}
        autoComplete="off"
        value={avulso.descricao}
        erro={faltas?.descricao}
        onChange={(evento) => mudar({ descricao: evento.currentTarget.value })}
      />
      {avulso.tipo !== "juros" && (
        <CampoEscolha
          id={`${base}-categoria`}
          rotulo="Categoria"
          value={avulso.categoria}
          onChange={(evento) => mudar({ categoria: evento.currentTarget.value as Categoria })}
        >
          {CATEGORIAS.map((categoria) => (
            <option key={categoria} value={categoria}>
              {ROTULOS_DAS_CATEGORIAS[categoria]}
            </option>
          ))}
        </CampoEscolha>
      )}
      {avulso.tipo === "ajuste" && (
        <CampoEscolha
          id={`${base}-sentido`}
          rotulo="Sentido"
          value={avulso.diminui ? "diminui" : "aumenta"}
          onChange={(evento) => mudar({ diminui: evento.currentTarget.value === "diminui" })}
        >
          <option value="aumenta">Aumenta a fatura</option>
          <option value="diminui">Diminui a fatura</option>
        </CampoEscolha>
      )}
      <Campo
        id={`${base}-valor`}
        rotulo="Valor em R$"
        inputMode="decimal"
        autoComplete="off"
        value={avulso.valor}
        erro={faltas?.valor}
        onChange={(evento) => mudar({ valor: evento.currentTarget.value })}
      />
      <CampoEscolha
        id={`${base}-mes`}
        rotulo="Entra em qual fatura"
        value={avulso.mes}
        onChange={(evento) => mudar({ mes: evento.currentTarget.value })}
      >
        {meses.map((mes) => (
          <option key={mes} value={mes}>
            {nomeDaFatura(mes)}
          </option>
        ))}
      </CampoEscolha>
      <p>Fatura já paga não muda: o lançamento vai para a seguinte.</p>
    </>
  );
}
