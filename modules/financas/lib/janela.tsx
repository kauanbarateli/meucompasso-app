/** A janela de uma conta a pagar: criar, ver, editar, registrar o pagamento e excluir. */
import { formatarCentavos, formatarReais } from "@app/base/dinheiro";
import { useCliente, useHistoricoDoDialogo } from "@app/cliente/interface";
import {
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
} from "@app/ui";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { type LinhaDaConta, respostaDaConta } from "../contrato.ts";
import { lerValor, TAMANHO_DO_NOME } from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import { motivoDaFalha } from "./leitura-da-tela.ts";
import { situacao, vencimentoPorExtenso } from "./textos.ts";

const MANUAL = "O registro é manual. Nenhum dinheiro será transferido.";

/** O que dá para desfazer depois que a janela fecha. */
export interface Desfazivel {
  texto: string;
  comando: {
    command: string;
    entity_id: string;
    observed_version: number;
    changes: Record<string, { seen: unknown; next: unknown }>;
  };
}

type Lida = LinhaDaConta & { hoje: string };
type Passo = "ver" | "editar" | "pagar" | "excluir";

export function JanelaDaConta({
  id,
  acionador,
  aoFechar,
  aoMudar,
}: {
  /** Nulo: conta nova. */
  id: string | null;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: (desfazivel?: Desfazivel) => void;
}) {
  const base = useId();
  const { dados: porta, ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  const [conta, setConta] = useState<Lida | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [passo, setPasso] = useState<Passo>(id ? "ver" : "editar");
  const [nome, setNome] = useState("");
  const [valor, setValor] = useState("");
  const [vencimento, setVencimento] = useState("");
  const [hora, setHora] = useState("");
  const [pagaEm, setPagaEm] = useState("");
  const [conferido, setConferido] = useState(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  const dialogoRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    segurar: () => noAr.current,
    aoFechar,
  });

  const preencher = useCallback((lida: Lida) => {
    setNome(lida.nome);
    setValor(formatarCentavos(lida.valor));
    setVencimento(lida.vencimento);
    setHora(lida.horaDoAviso ?? "");
    setPagaEm(lida.hoje);
    setConferido(false);
  }, []);

  const carregar = useCallback(async () => {
    if (!id) return;
    setErro(null);
    try {
      const lida = respostaDaConta.parse(await porta.consultar("detalheDaConta", { id }));
      if (!lida) return setErro("Esta conta a pagar não está mais disponível.");
      setConta(lida);
      preencher(lida);
    } catch (causa) {
      setErro(motivoDaFalha(causa));
    }
  }, [porta, id, preencher]);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  // Trocado o passo, o foco vai para o título da janela.
  useEffect(() => {
    if (passo && id) titulo.current?.focus();
  }, [passo, id]);

  const centavos = lerValor(valor);
  const faltas = {
    nome: nome.trim() ? undefined : "Diga o nome da conta.",
    valor: centavos === null ? "Digite um valor de R$ 0,01 a R$ 9.999.999,99." : undefined,
    vencimento: vencimento ? undefined : "Escolha o vencimento.",
  };

  const mudar = (entidade: Lida, comando: string, campo: string, seen: unknown, next: unknown) =>
    enviar({
      command: comando,
      entity_id: entidade.id,
      observed_version: entidade.version,
      changes: { [campo]: { seen, next } },
    });

  async function salvar() {
    setConferido(true);
    if (faltas.nome || faltas.valor || faltas.vencimento || centavos === null) return;
    const novo = {
      name: nome.trim(),
      amount_cents: centavos,
      due_on: vencimento,
      alert_time: hora || null,
    };
    let feito: boolean;
    if (!conta) {
      feito = await enviar({
        command: "criarContaAPagar",
        entity_id: ids.novo(),
        observed_version: null,
        changes: Object.fromEntries(Object.entries(novo).map(([campo, next]) => [campo, { next }])),
      });
    } else {
      const antes = {
        name: conta.nome,
        amount_cents: conta.valor,
        due_on: conta.vencimento,
        alert_time: conta.horaDoAviso,
      };
      const changes = Object.fromEntries(
        Object.entries(novo)
          .filter(([campo, next]) => antes[campo as keyof typeof antes] !== next)
          .map(([campo, next]) => [campo, { seen: antes[campo as keyof typeof antes], next }]),
      );
      if (!Object.keys(changes).length) return fechar();
      feito = await enviar({
        command: "editarContaAPagar",
        entity_id: conta.id,
        observed_version: conta.version,
        changes,
      });
    }
    if (!feito) return;
    aoMudar();
    fechar();
  }

  async function salvarAviso(entidade: Lida) {
    const next = hora || null;
    if (next === entidade.horaDoAviso) return fechar();
    if (!(await mudar(entidade, "editarContaAPagar", "alert_time", entidade.horaDoAviso, next))) {
      return;
    }
    aoMudar();
    fechar();
  }

  async function pagar() {
    if (!conta || !pagaEm) return;
    if (!(await mudar(conta, "pagarConta", "paid_on", null, pagaEm))) return;
    aoMudar({
      texto: "Pagamento registrado.",
      comando: {
        command: "desfazerPagamento",
        entity_id: conta.id,
        observed_version: conta.version + 1,
        changes: { paid_on: { seen: pagaEm, next: null } },
      },
    });
    fechar();
  }

  async function desfazer(entidade: Lida) {
    if (!(await mudar(entidade, "desfazerPagamento", "paid_on", entidade.pagaEm, null))) return;
    aoMudar();
    fechar();
  }

  async function excluir(entidade: Lida) {
    const feito = await enviar({
      command: "excluirContaAPagar",
      entity_id: entidade.id,
      observed_version: entidade.version,
      changes: {},
    });
    if (!feito) return;
    aoMudar({
      texto: "Conta a pagar excluída.",
      comando: {
        command: "restaurarContaAPagar",
        entity_id: entidade.id,
        observed_version: entidade.version + 1,
        changes: { deleted: { seen: true, next: false } },
      },
    });
    fechar();
  }

  /** Enter num campo faz o que o passo à vista faria. */
  function aoEnviar(evento: FormEvent) {
    evento.preventDefault();
    if (passo === "pagar") void pagar();
    else if (passo === "editar") void salvar();
    else if (passo === "ver" && conta && !conta.pagaEm) void salvarAviso(conta);
  }

  const nomeDaJanela = !id
    ? "Adicionar conta"
    : passo === "editar"
      ? "Editar conta"
      : passo === "pagar"
        ? "Registrar pagamento"
        : passo === "excluir"
          ? "Excluir conta"
          : (conta?.nome ?? "Conta a pagar");

  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={`${base}-titulo`}
      className="financas-janela"
      acionador={acionador}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <form noValidate onSubmit={aoEnviar}>
        <DialogoCabecalho>
          <h2 id={`${base}-titulo`} ref={titulo} tabIndex={-1}>
            {nomeDaJanela}
          </h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={fechar}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        <DialogoCorpo>
          {erro ? (
            <p role="alert" className="erro">
              {erro}
            </p>
          ) : id && !conta ? (
            <Esqueleto rotulo="Carregando a conta a pagar…" />
          ) : passo === "editar" ? (
            <div className="financas-campos">
              <Campo
                id={`${base}-nome`}
                rotulo="Nome da conta"
                maxLength={TAMANHO_DO_NOME}
                autoComplete="off"
                value={nome}
                erro={conferido ? faltas.nome : undefined}
                onChange={(evento) => setNome(evento.currentTarget.value)}
              />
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
                id={`${base}-vencimento`}
                rotulo="Vencimento"
                type="date"
                value={vencimento}
                erro={conferido ? faltas.vencimento : undefined}
                onChange={(evento) => setVencimento(evento.currentTarget.value)}
              />
              <Campo
                id={`${base}-hora`}
                rotulo="Horário do aviso"
                type="time"
                value={hora}
                onChange={(evento) => setHora(evento.currentTarget.value)}
              />
              {/* O que foi entendido aparece antes de salvar. */}
              <p role="status">{centavos !== null && `Entendido: ${formatarReais(centavos)}`}</p>
              <p>Sem horário, a conta fica no painel sem enviar um aviso.</p>
            </div>
          ) : conta && passo === "pagar" ? (
            <div className="financas-campos">
              <p className="financas-quantia">{formatarReais(conta.valor)}</p>
              <p>{conta.nome}</p>
              <Campo
                id={`${base}-paga`}
                rotulo="Data do pagamento"
                type="date"
                max={conta.hoje}
                value={pagaEm}
                onChange={(evento) => setPagaEm(evento.currentTarget.value)}
              />
              <p>{MANUAL}</p>
            </div>
          ) : conta && passo === "excluir" ? (
            <p>Esta conta já tem pagamento registrado. Excluir apaga a conta e o registro.</p>
          ) : (
            conta && (
              <div className="financas-campos">
                <p className="financas-quantia">{formatarReais(conta.valor)}</p>
                <p className="financas-vencimento">
                  {vencimentoPorExtenso(conta.vencimento, conta.hoje)}
                </p>
                {conta.pagaEm ? (
                  <p>{situacao(conta, conta.hoje).texto}</p>
                ) : (
                  <>
                    {situacao(conta, conta.hoje).tom === "vencida" && (
                      <p className="financas-atraso">{situacao(conta, conta.hoje).texto}</p>
                    )}
                    <div className="financas-aviso-do-dia">
                      <Campo
                        id={`${base}-aviso`}
                        rotulo="Aviso no dia do vencimento"
                        type="time"
                        value={hora}
                        onChange={(evento) => setHora(evento.currentTarget.value)}
                      />
                      <Botao
                        variante="suave"
                        disabled={enviando}
                        onClick={() => void salvarAviso(conta)}
                      >
                        <Icone nome="sino" tamanho={16} />
                        Salvar aviso
                      </Botao>
                    </div>
                    <p>Deixe o horário vazio para desativar o aviso.</p>
                    <p>{MANUAL}</p>
                  </>
                )}
                <div className="financas-acoes">
                  <Botao variante="texto" onClick={() => setPasso("editar")}>
                    Editar conta
                  </Botao>
                  <Botao
                    variante="texto"
                    disabled={enviando}
                    onClick={() => (conta.pagaEm ? setPasso("excluir") : void excluir(conta))}
                  >
                    Excluir conta
                  </Botao>
                </div>
              </div>
            )
          )}
          {falha && (
            <p role="alert" className="erro">
              {falha}
            </p>
          )}
        </DialogoCorpo>
        <DialogoRodape>
          {id && (passo === "pagar" || passo === "excluir" || passo === "editar") ? (
            <Botao
              key="voltar"
              variante="texto"
              onClick={() => {
                if (conta) preencher(conta);
                setPasso("ver");
              }}
            >
              Voltar
            </Botao>
          ) : (
            <Botao key="cancelar" variante="texto" onClick={fechar}>
              Cancelar
            </Botao>
          )}
          {erro ? (
            <Botao key="tentar" variante="contorno" onClick={() => void carregar()}>
              Tentar de novo
            </Botao>
          ) : passo === "editar" ? (
            <Botao key="salvar" type="submit" variante="principal" carregando={enviando}>
              Salvar conta
            </Botao>
          ) : conta && passo === "pagar" ? (
            <Botao key="confirmar" type="submit" variante="principal" carregando={enviando}>
              Confirmar pagamento
            </Botao>
          ) : conta && passo === "excluir" ? (
            <Botao
              key="excluir"
              variante="principal"
              carregando={enviando}
              onClick={() => void excluir(conta)}
            >
              Excluir mesmo assim
            </Botao>
          ) : conta?.pagaEm ? (
            <Botao
              key="desfazer"
              variante="contorno"
              carregando={enviando}
              onClick={() => void desfazer(conta)}
            >
              Desfazer pagamento
            </Botao>
          ) : (
            conta && (
              // A chave impede o clique de cair no botão de envio que entra no lugar.
              <Botao
                key="pagar"
                variante="principal"
                onClick={() => {
                  setPagaEm(conta.hoje);
                  setPasso("pagar");
                }}
              >
                Registrar pagamento
              </Botao>
            )
          )}
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}
