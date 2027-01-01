/** Lançamento e transferência: criar, mudar e excluir. */
import { formatarCentavos, formatarReais } from "@app/base/dinheiro";
import { useCliente } from "@app/cliente/interface";
import { Botao, Campo, CampoEscolha } from "@app/ui";
import { useId, useState } from "react";
import type { LancamentoLido } from "../contrato.ts";
import {
  CATEGORIAS,
  type Categoria,
  lerValor,
  ROTULOS_DAS_CATEGORIAS,
  recusaDoLancamento,
  TAMANHO_DO_NOME,
} from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import type { Desfazivel } from "./janela.tsx";
import { Moldura } from "./moldura.tsx";

export function JanelaDeLancamento({
  lancamento: atual,
  transferencia,
  contas,
  hoje,
  acionador,
  aoFechar,
  aoMudar,
}: {
  /** Nulo: novo. */
  lancamento: LancamentoLido | null;
  transferencia: boolean;
  contas: readonly { id: string; nome: string }[];
  hoje: string;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: (desfazivel?: Desfazivel) => void;
}) {
  const base = useId();
  // O que estava na tela ao abrir: uma releitura por trás não muda o que se compara ao salvar.
  const [lancamento] = useState(atual);
  const { ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  // Um por janela aberta: salvar de novo depois de uma resposta perdida não cria outro.
  const [novoId] = useState(() => ids.novo());
  const daBaixa = lancamento?.daBaixa ?? false;
  const [tipo, setTipo] = useState(lancamento?.tipo ?? (transferencia ? "transferencia" : "saida"));
  const [descricao, setDescricao] = useState(lancamento?.descricao ?? "");
  const [valor, setValor] = useState(lancamento ? formatarCentavos(lancamento.valor) : "");
  const [dia, setDia] = useState(lancamento?.dia ?? hoje);
  const [categoria, setCategoria] = useState<Categoria | "">(lancamento?.categoria ?? "");
  // Quem tem uma conta só já a encontra escolhida.
  const [conta, setConta] = useState(
    lancamento ? (lancamento.conta ?? "") : contas.length === 1 ? (contas[0]?.id ?? "") : "",
  );
  const [destino, setDestino] = useState(lancamento?.destino ?? "");
  const [conferido, setConferido] = useState(false);
  const entre = tipo === "transferencia";
  const centavos = lerValor(valor);
  const faltas = {
    descricao: descricao.trim() ? undefined : "Diga o que foi.",
    valor: centavos === null ? "Digite um valor de R$ 0,01 a R$ 9.999.999,99." : undefined,
    dia: dia ? undefined : "Escolha o dia.",
    contas:
      recusaDoLancamento({ tipo, conta: conta || null, destino: entre ? destino || null : null }) ??
      undefined,
  };

  async function salvar(fechar: () => void) {
    setConferido(true);
    if (faltas.descricao || faltas.valor || faltas.dia || faltas.contas) return;
    const novo: Record<string, unknown> = {
      description: descricao.trim(),
      amount_cents: centavos,
      occurred_on: dia,
      category: entre ? null : categoria || null,
      account_id: conta || null,
      destination_id: entre ? destino || null : null,
    };
    let comando: Parameters<typeof enviar>[0];
    if (!lancamento) {
      comando = {
        command: "criarLancamento",
        entity_id: novoId,
        observed_version: null,
        changes: Object.fromEntries(
          Object.entries({ kind: tipo, ...novo }).map(([campo, next]) => [campo, { next }]),
        ),
      };
    } else {
      const antes: Record<string, unknown> = {
        description: lancamento.descricao,
        amount_cents: lancamento.valor,
        occurred_on: lancamento.dia,
        category: lancamento.categoria,
        account_id: lancamento.conta,
        destination_id: lancamento.destino,
      };
      const changes = Object.fromEntries(
        Object.entries(novo)
          .filter(([campo, next]) => antes[campo] !== next)
          .map(([campo, next]) => [campo, { seen: antes[campo], next }]),
      );
      if (!Object.keys(changes).length) return fecharSemMudanca();
      comando = {
        command: "editarLancamento",
        entity_id: lancamento.id,
        observed_version: lancamento.version,
        changes,
      };
    }
    if (!(await enviar(comando))) return;
    aoMudar();
    fechar();
  }

  async function excluir(alvo: LancamentoLido, fechar: () => void) {
    const feito = await enviar({
      command: "excluirLancamento",
      entity_id: alvo.id,
      observed_version: alvo.version,
      changes: {},
    });
    if (!feito) return;
    aoMudar({
      texto: "Lançamento excluído.",
      comando: {
        command: "restaurarLancamento",
        entity_id: alvo.id,
        observed_version: alvo.version + 1,
        changes: { deleted: { seen: true, next: false } },
      },
    });
    fechar();
  }

  const escolhaDeConta = (
    nome: string,
    rotulo: string,
    valorEscolhido: string,
    mudar: (id: string) => void,
    vazio: string,
  ) => (
    <CampoEscolha
      id={`${base}-${nome}`}
      rotulo={rotulo}
      value={valorEscolhido}
      erro={conferido && entre ? faltas.contas : undefined}
      onChange={(evento) => mudar(evento.currentTarget.value)}
    >
      <option value="">{vazio}</option>
      {contas.map(({ id, nome: daConta }) => (
        <option key={id} value={id}>
          {daConta}
        </option>
      ))}
    </CampoEscolha>
  );

  let fecharDaMoldura = () => {};
  let fecharSemMudanca = () => {};
  return (
    <Moldura
      titulo={
        entre
          ? lancamento
            ? "Editar transferência"
            : "Transferência"
          : lancamento
            ? "Editar lançamento"
            : "Novo lançamento"
      }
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
      <div className="financas-campos financas-lancamento">
        {!entre && !daBaixa && !lancamento && (
          <CampoEscolha
            id={`${base}-tipo`}
            rotulo="Tipo"
            value={tipo}
            onChange={(evento) => setTipo(evento.currentTarget.value as "entrada" | "saida")}
          >
            <option value="saida">Saída</option>
            <option value="entrada">Entrada</option>
          </CampoEscolha>
        )}
        <Campo
          id={`${base}-descricao`}
          rotulo="Descrição"
          maxLength={TAMANHO_DO_NOME}
          autoComplete="off"
          value={descricao}
          erro={conferido ? faltas.descricao : undefined}
          onChange={(evento) => setDescricao(evento.currentTarget.value)}
        />
        {daBaixa && lancamento ? (
          <p>
            {formatarReais(lancamento.valor)}.{" "}
            {lancamento.daContaExcluida
              ? "Veio de uma baixa cuja conta foi excluída. O valor e o dia não mudam. Se o dinheiro não mudou de mãos, exclua este lançamento."
              : lancamento.tipo === "entrada"
                ? "Veio de um valor a receber: para mudar o valor ou o dia, desfaça o recebimento por lá."
                : "Veio de uma conta a pagar: para mudar o valor ou o dia, desfaça o pagamento por lá."}
          </p>
        ) : (
          <>
            <div className="financas-par">
              <Campo
                id={`${base}-valor`}
                rotulo="Valor em R$"
                inputMode="decimal"
                autoComplete="off"
                value={valor}
                erro={conferido ? faltas.valor : undefined}
                onChange={(evento) => setValor(evento.currentTarget.value)}
              />
              <Campo
                id={`${base}-dia`}
                rotulo="Dia"
                type="date"
                value={dia}
                erro={conferido ? faltas.dia : undefined}
                onChange={(evento) => setDia(evento.currentTarget.value)}
              />
            </div>
            <p role="status">{dia > hoje && "Previsto: não altera o saldo até o dia chegar."}</p>
          </>
        )}
        {entre ? (
          <>
            {contas.length < 2 && <p>Para transferir, adicione duas contas bancárias.</p>}
            {escolhaDeConta("de", "De qual conta", conta, setConta, "Escolha")}
            {escolhaDeConta("para", "Para qual conta", destino, setDestino, "Escolha")}
          </>
        ) : (
          <>
            <div className="financas-par">
              <CampoEscolha
                id={`${base}-categoria`}
                rotulo="Categoria"
                value={categoria}
                onChange={(evento) => setCategoria(evento.currentTarget.value as Categoria | "")}
              >
                <option value="">Sem categoria</option>
                {CATEGORIAS.map((opcao) => (
                  <option key={opcao} value={opcao}>
                    {ROTULOS_DAS_CATEGORIAS[opcao]}
                  </option>
                ))}
              </CampoEscolha>
              {escolhaDeConta("conta", "Conta bancária", conta, setConta, "Sem conta bancária")}
            </div>
            {!conta && <p>Sem conta bancária, não muda nenhum saldo.</p>}
          </>
        )}
        {lancamento && (!daBaixa || lancamento.daContaExcluida) && (
          <div className="financas-acoes">
            <Botao
              variante="perigo"
              disabled={enviando}
              onClick={() => void excluir(lancamento, fecharDaMoldura)}
            >
              Excluir
            </Botao>
          </div>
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
