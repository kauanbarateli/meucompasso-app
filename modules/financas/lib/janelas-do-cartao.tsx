/** O cadastro do cartão e a compra, com as parcelas e os vencimentos antes de salvar. */
import { dividirEmParcelas, formatarReais } from "@app/base/dinheiro";
import type { DiaCivil } from "@app/base/tempo";
import { useCliente } from "@app/cliente/interface";
import { Botao, Campo, CampoEscolha, Esqueleto } from "@app/ui";
import { useId, useState } from "react";
import type { CartaoLido } from "../contrato.ts";
import {
  CATEGORIAS,
  type Categoria,
  datasDaFatura,
  faturaDaCompra,
  lerValor,
  PARCELAS_NO_MAXIMO,
  ROTULOS_DAS_CATEGORIAS,
  somarMeses,
  TAMANHO_DO_NOME,
  TAMANHO_DO_NOME_DO_CARTAO,
} from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import { useCartoes, useFaturas } from "./leitura-de-cartao.ts";
import { Moldura } from "./moldura.tsx";
import { dataPorExtenso } from "./textos.ts";

const DIAS = Array.from({ length: 31 }, (_, posicao) => posicao + 1);
const comoNovos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

export function JanelaDoCartao({
  cartao: atual,
  acionador,
  aoFechar,
  aoMudar,
}: {
  /** Nulo: cartão novo. */
  cartao: CartaoLido | null;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const base = useId();
  // O que estava na tela ao abrir: uma releitura por trás não muda o que se compara ao salvar.
  const [cartao] = useState(atual);
  const { ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  // Um por janela aberta: salvar de novo depois de uma resposta perdida não cria outro.
  const [novoId] = useState(() => ids.novo());
  const [nome, setNome] = useState(cartao?.nome ?? "");
  const [fechamento, setFechamento] = useState(String(cartao?.fechamento ?? ""));
  const [vencimento, setVencimento] = useState(String(cartao?.vencimento ?? ""));
  const [conferido, setConferido] = useState(false);
  const faltas = {
    nome: nome.trim() ? undefined : "Diga o nome do cartão.",
    fechamento: fechamento ? undefined : "Escolha o dia do fechamento.",
    vencimento: vencimento ? undefined : "Escolha o dia do vencimento.",
  };

  async function salvar(fechar: () => void) {
    setConferido(true);
    if (faltas.nome || faltas.fechamento || faltas.vencimento) return;
    const novo = {
      name: nome.trim(),
      closing_day: Number(fechamento),
      due_day: Number(vencimento),
    };
    let comando: Parameters<typeof enviar>[0];
    if (!cartao) {
      comando = {
        command: "criarCartao",
        entity_id: novoId,
        observed_version: null,
        changes: comoNovos(novo),
      };
    } else {
      const antes: Record<string, unknown> = {
        name: cartao.nome,
        closing_day: cartao.fechamento,
        due_day: cartao.vencimento,
      };
      const changes = Object.fromEntries(
        Object.entries(novo)
          .filter(([campo, next]) => antes[campo] !== next)
          .map(([campo, next]) => [campo, { seen: antes[campo], next }]),
      );
      if (!Object.keys(changes).length) return fecharSemMudanca();
      comando = {
        command: "editarCartao",
        entity_id: cartao.id,
        observed_version: cartao.version,
        changes,
      };
    }
    if (!(await enviar(comando))) return;
    aoMudar();
    fechar();
  }

  const dia = (
    campo: "fechamento" | "vencimento",
    rotulo: string,
    valor: string,
    mudar: (valor: string) => void,
  ) => (
    <CampoEscolha
      id={`${base}-${campo}`}
      rotulo={rotulo}
      value={valor}
      erro={conferido ? faltas[campo] : undefined}
      onChange={(evento) => mudar(evento.currentTarget.value)}
    >
      <option value="">Escolher</option>
      {DIAS.map((opcao) => (
        <option key={opcao} value={opcao}>
          Dia {opcao}
        </option>
      ))}
    </CampoEscolha>
  );

  let fecharDaMoldura = () => {};
  let fecharSemMudanca = () => {};
  return (
    <Moldura
      titulo={cartao ? "Editar cartão" : "Adicionar cartão"}
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => void salvar(fecharDaMoldura)}
      rodape={(fechar, salvo) => {
        fecharDaMoldura = salvo;
        fecharSemMudanca = fechar;
        return (
          <>
            <Botao variante="texto" onClick={fechar}>
              Cancelar
            </Botao>
            <Botao type="submit" variante="principal" carregando={enviando}>
              Salvar
            </Botao>
          </>
        );
      }}
    >
      <div className="financas-campos">
        <Campo
          id={`${base}-nome`}
          rotulo="Nome do cartão"
          maxLength={TAMANHO_DO_NOME_DO_CARTAO}
          autoComplete="off"
          value={nome}
          erro={conferido ? faltas.nome : undefined}
          onChange={(evento) => setNome(evento.currentTarget.value)}
        />
        {dia("fechamento", "Dia do fechamento", fechamento, setFechamento)}
        {dia("vencimento", "Dia do vencimento", vencimento, setVencimento)}
        <p>Em mês mais curto, vale o último dia.</p>
        {cartao && <p>A mudança vale para as faturas que ainda não fecharam.</p>}
        {falha && (
          <p role="alert" className="erro">
            {falha}
          </p>
        )}
      </div>
    </Moldura>
  );
}

export function JanelaDaCompra({
  cartao: escolhidoAoAbrir,
  acionador,
  aoFechar,
  aoMudar,
}: {
  cartao: string | null;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const base = useId();
  const { ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  const [novoId] = useState(() => ids.novo());
  const { lido, falhou, reler } = useCartoes();
  const [escolhido, setEscolhido] = useState(escolhidoAoAbrir ?? "");
  const [descricao, setDescricao] = useState("");
  const [categoria, setCategoria] = useState<Categoria>("outros");
  const [valor, setValor] = useState("");
  const [parcelas, setParcelas] = useState("1");
  const [dia, setDia] = useState<string | null>(null);
  const [conferido, setConferido] = useState(false);

  const cartao = lido?.cartoes.find(({ id }) => id === escolhido) ?? lido?.cartoes[0];
  // As faturas que já existem têm as datas delas: a prévia mostra essas.
  const { lido: faturas } = useFaturas(cartao?.id);
  const compradoEm = dia ?? lido?.hoje ?? "";
  const centavos = lerValor(valor);
  const quantas = Number(parcelas);
  const quantasValem = Number.isInteger(quantas) && quantas >= 1 && quantas <= PARCELAS_NO_MAXIMO;
  const faltas = {
    descricao: descricao.trim() ? undefined : "Diga o que foi comprado.",
    valor: centavos === null ? "Digite um valor maior que zero." : undefined,
    parcelas: !quantasValem
      ? `De 1 a ${PARCELAS_NO_MAXIMO} parcelas.`
      : centavos !== null && centavos < quantas
        ? "Cada parcela precisa de pelo menos um centavo."
        : undefined,
    dia: compradoEm ? undefined : "Escolha o dia da compra.",
  };

  const previa =
    cartao && centavos !== null && compradoEm && !faltas.parcelas
      ? dividirEmParcelas(centavos, quantas).map((parte, posicao) => {
          const mes = somarMeses(faturaDaCompra(compradoEm as DiaCivil, cartao), posicao);
          const existente = faturas?.faturas.find((fatura) => fatura.mes === mes);
          return {
            numero: posicao + 1,
            valor: parte,
            vence: existente?.vence ?? datasDaFatura(mes, cartao).vence,
          };
        })
      : [];

  async function salvar(fechar: () => void) {
    setConferido(true);
    if (!cartao || Object.values(faltas).some(Boolean)) return;
    const feito = await enviar({
      command: "criarCompra",
      entity_id: novoId,
      observed_version: null,
      changes: comoNovos({
        card_id: cartao.id,
        description: descricao.trim(),
        category: categoria,
        amount_cents: centavos,
        installments: quantas,
        bought_on: compradoEm,
      }),
    });
    if (!feito) return;
    aoMudar();
    fechar();
  }

  let fecharDaMoldura = () => {};
  return (
    <Moldura
      titulo="Compra no cartão"
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => void salvar(fecharDaMoldura)}
      rodape={(fechar, salvo) => {
        fecharDaMoldura = salvo;
        return (
          <>
            <Botao variante="texto" onClick={fechar}>
              Cancelar
            </Botao>
            {cartao && (
              <Botao type="submit" variante="principal" carregando={enviando}>
                Salvar
              </Botao>
            )}
          </>
        );
      }}
    >
      {falhou ? (
        <div role="alert">
          <p>Não foi possível carregar os cartões.</p>
          <Botao variante="contorno" onClick={reler}>
            Tentar de novo
          </Botao>
        </div>
      ) : !lido ? (
        <Esqueleto rotulo="Carregando os cartões…" />
      ) : !cartao ? (
        <p>Cadastre um cartão primeiro, em Criar, na opção Cartão.</p>
      ) : (
        <div className="financas-campos">
          <CampoEscolha
            id={`${base}-cartao`}
            rotulo="Cartão"
            value={cartao.id}
            onChange={(evento) => setEscolhido(evento.currentTarget.value)}
          >
            {lido.cartoes.map((opcao) => (
              <option key={opcao.id} value={opcao.id}>
                {opcao.nome}
              </option>
            ))}
          </CampoEscolha>
          <Campo
            id={`${base}-descricao`}
            rotulo="Descrição"
            maxLength={TAMANHO_DO_NOME}
            autoComplete="off"
            value={descricao}
            erro={conferido ? faltas.descricao : undefined}
            onChange={(evento) => setDescricao(evento.currentTarget.value)}
          />
          <CampoEscolha
            id={`${base}-categoria`}
            rotulo="Categoria"
            value={categoria}
            onChange={(evento) => setCategoria(evento.currentTarget.value as Categoria)}
          >
            {CATEGORIAS.map((opcao) => (
              <option key={opcao} value={opcao}>
                {ROTULOS_DAS_CATEGORIAS[opcao]}
              </option>
            ))}
          </CampoEscolha>
          <Campo
            id={`${base}-valor`}
            rotulo="Valor total em R$"
            inputMode="decimal"
            autoComplete="off"
            value={valor}
            erro={conferido ? faltas.valor : undefined}
            onChange={(evento) => setValor(evento.currentTarget.value)}
          />
          <Campo
            id={`${base}-parcelas`}
            rotulo="Número de parcelas"
            inputMode="numeric"
            autoComplete="off"
            value={parcelas}
            erro={conferido ? faltas.parcelas : undefined}
            onChange={(evento) => setParcelas(evento.currentTarget.value)}
          />
          <Campo
            id={`${base}-dia`}
            rotulo="Data da compra"
            type="date"
            value={compradoEm}
            erro={conferido ? faltas.dia : undefined}
            onChange={(evento) => setDia(evento.currentTarget.value)}
          />
          {previa.length > 0 && (
            <ol className="cartoes-parcelas" aria-label="Parcelas e vencimentos">
              {previa.map((parcela) => (
                <li key={parcela.numero}>
                  <span>
                    {parcela.numero}ª, vencimento em {dataPorExtenso(parcela.vence)}
                  </span>
                  <strong>{formatarReais(parcela.valor)}</strong>
                </li>
              ))}
            </ol>
          )}
          {falha && (
            <p role="alert" className="erro">
              {falha}
            </p>
          )}
        </div>
      )}
    </Moldura>
  );
}
