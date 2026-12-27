/** A janela de uma conta a pagar: criar, ver, editar, registrar o pagamento e excluir. */
import { formatarCentavos, formatarReais } from "@app/base/dinheiro";
import { useCliente, useHistoricoDoDialogo } from "@app/cliente/interface";
import {
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
} from "@app/ui";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { respostaDaConta } from "../contrato.ts";
import {
  CATEGORIAS,
  type Categoria,
  lerValor,
  ROTULOS_DAS_CATEGORIAS,
  TAMANHO_DO_NOME,
} from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import { motivoDaFalha } from "./leitura-da-tela.ts";
import { Quantia } from "./quantia.tsx";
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

type Lida = NonNullable<ReturnType<typeof respostaDaConta.parse>>;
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
  // Um por janela aberta: salvar de novo depois de uma resposta perdida não cria outro.
  const [novoId] = useState(() => ids.novo());
  const [conta, setConta] = useState<Lida | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [passo, setPasso] = useState<Passo>(id ? "ver" : "editar");
  const [nome, setNome] = useState("");
  const [valor, setValor] = useState("");
  const [vencimento, setVencimento] = useState("");
  const [hora, setHora] = useState("");
  const [pagaEm, setPagaEm] = useState("");
  const [doBanco, setDoBanco] = useState("");
  const [categoria, setCategoria] = useState<Categoria | "">("");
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
    setValor(lida.valor === null ? "" : formatarCentavos(lida.valor));
    // Quem tem uma conta bancária só já a encontra escolhida.
    setDoBanco(lida.contasBancarias.length === 1 ? (lida.contasBancarias[0]?.id ?? "") : "");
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
  // Com os valores ocultos, o valor não veio, e não se muda. Paga, também não.
  const escondido = conta !== null && conta.valor === null;
  const valorPreso = escondido || Boolean(conta?.pagaEm);
  const faltas = {
    nome: nome.trim() ? undefined : "Diga o nome da conta.",
    valor:
      valorPreso || centavos !== null ? undefined : "Digite um valor de R$ 0,01 a R$ 9.999.999,99.",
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
    if (faltas.nome || faltas.valor || faltas.vencimento) return;
    const novo = {
      name: nome.trim(),
      ...(!valorPreso && { amount_cents: centavos }),
      due_on: vencimento,
      alert_time: hora || null,
    };
    let feito: boolean;
    if (!conta) {
      feito = await enviar({
        command: "criarContaAPagar",
        entity_id: novoId,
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

  /** Depois de um conflito na baixa: a conta como está agora, sem mexer no que foi escolhido. */
  async function reler(daConta: string) {
    try {
      const lida = respostaDaConta.parse(await porta.consultar("detalheDaConta", { id: daConta }));
      if (!lida) return "Esta conta a pagar não está mais disponível.";
      setConta(lida);
      if (lida.pagaEm) setPasso("ver");
      return "Esta conta mudou em outro lugar. Confira o valor antes de pagar.";
    } catch {
      return "Esta conta mudou em outro lugar. Feche e confira antes de pagar.";
    }
  }

  async function pagar() {
    if (!conta || !pagaEm) return;
    const feito = await enviar(
      {
        command: "pagarConta",
        entity_id: conta.id,
        observed_version: conta.version,
        changes: {
          paid_on: { seen: null, next: pagaEm },
          account_id: { seen: null, next: doBanco || null },
          category: { seen: null, next: categoria || null },
          // O valor que está na tela: se mudou, o serviço não paga.
          ...(conta.valor !== null && {
            amount_cents: { seen: conta.valor, next: conta.valor },
          }),
        },
      },
      () => reler(conta.id),
    );
    if (!feito) return;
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
              {conta?.pagaEm ? (
                <p>Para mudar o valor, desfaça o pagamento, corrija e pague de novo.</p>
              ) : escondido ? (
                <p>Mostre os valores para mudar o valor.</p>
              ) : (
                <Campo
                  id={`${base}-valor`}
                  rotulo="Valor em R$"
                  inputMode="decimal"
                  autoComplete="off"
                  value={valor}
                  erro={conferido ? faltas.valor : undefined}
                  onChange={(evento) => setValor(evento.currentTarget.value)}
                />
              )}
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
              <p role="status">
                {!valorPreso && centavos !== null && `Entendido: ${formatarReais(centavos)}`}
              </p>
              <p>Sem horário, a conta fica no painel sem enviar um aviso.</p>
            </div>
          ) : conta && passo === "pagar" ? (
            <div className="financas-campos">
              <p className="financas-quantia">
                <Quantia valor={conta.valor} />
              </p>
              <p>{conta.nome}</p>
              <Campo
                id={`${base}-paga`}
                rotulo="Data do pagamento"
                type="date"
                max={conta.hoje}
                value={pagaEm}
                onChange={(evento) => setPagaEm(evento.currentTarget.value)}
              />
              <CampoEscolha
                id={`${base}-banco`}
                rotulo="Conta bancária"
                value={doBanco}
                onChange={(evento) => setDoBanco(evento.currentTarget.value)}
              >
                <option value="">Sem conta bancária</option>
                {conta.contasBancarias.map(({ id: doId, nome: daConta }) => (
                  <option key={doId} value={doId}>
                    {daConta}
                  </option>
                ))}
              </CampoEscolha>
              {!doBanco && <p>Sem conta bancária, entra no gasto do mês e não muda saldo.</p>}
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
              <p>{MANUAL}</p>
            </div>
          ) : conta && passo === "excluir" ? (
            <p>
              Esta conta já foi paga. Excluir apaga a conta, e o pagamento continua nos lançamentos.
              Se o dinheiro não saiu, exclua-o por lá depois.
            </p>
          ) : (
            conta && (
              <div className="financas-campos">
                <p className="financas-quantia">
                  <Quantia valor={conta.valor} />
                </p>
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
