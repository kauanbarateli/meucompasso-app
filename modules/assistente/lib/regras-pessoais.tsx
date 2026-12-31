"use client";

/** Nos Ajustes: ligar, ver, desfazer e desligar as regras pessoais (ADR 0126). */
import { fuso, instante, paredeDe } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useMemoriaDaConta } from "@app/cliente/interface";
import { avisoSemConcluir, Bloco, Botao, Campo, CampoEscolha, Esqueleto, Selecao } from "@app/ui";
import { useRef, useState } from "react";
import {
  type PreviaDaRegra,
  type RegrasPessoaisNaTela,
  respostaPreviaDaRegra,
  respostaRegrasPessoais,
} from "../contrato.ts";
import "./assistente.css";

type Modelo = RegrasPessoaisNaTela["models"][number];
type Regra = RegrasPessoaisNaTela["rules"][number];
type Execucao = Regra["runs"][number];
type Item = Execucao["items"][number];
type Comando = Parameters<typeof criarOperacao>[0];

const fraseDaFalha = (erro: unknown) =>
  avisoSemConcluir("Sem resposta. Confira a conexão com a internet e tente de novo.", erro);
const SITUACAO = {
  ativa: "Ligada",
  desligada: "Desligada",
  suspensa: "Suspensa: perdeu a permissão de ler a fonte",
  pausada: "Pausada: você desfez três execuções em uma semana",
} as const;
const ITEM = {
  criada: "Criada",
  desfeita: "Desfeita",
  mantida: "Mantida: você já tinha mudado",
  limite: "Não criada: passou do limite do dia",
} as const;
const MOTIVO: Record<string, string> = {
  teto_atingido: "o limite mensal da inteligência artificial foi atingido",
  sem_teto: "falta definir o limite mensal da inteligência artificial",
  aceite_pendente: "há um texto para aceitar",
  analise_falhou: "a análise da reunião não terminou",
};

/** Cada pedido guarda a própria operação: repetir depois de uma resposta perdida não duplica. */
function useEnvio() {
  const cliente = useCliente();
  const pendentes = useRef(new Map<string, Operacao>());
  return async (comando: Comando) => {
    const { entity_id: _, ...pedido } = comando;
    const chave = JSON.stringify(
      comando.observed_version === null ? pedido : [comando.entity_id, pedido],
    );
    const operacao = pendentes.current.get(chave) ?? criarOperacao(comando, cliente);
    pendentes.current.set(chave, operacao);
    const recibo = await cliente.dados.enviar(operacao);
    pendentes.current.delete(chave);
    return recibo;
  };
}

export function RegrasPessoais() {
  const consulta = useConsulta("regrasPessoais", {
    mudaComDia: false,
    validar: respostaRegrasPessoais.parse,
  });
  const enviar = useEnvio();
  const [ocupado, ocupar] = useState(false);
  const [falha, avisar] = useState("");
  const [feito, confirmar] = useState("");

  async function executar(comando: Comando, mensagem: string) {
    if (ocupado) return false;
    ocupar(true);
    avisar("");
    confirmar("");
    try {
      const recibo = await enviar(comando);
      await consulta.revalidar();
      if (recibo.result === "applied") {
        confirmar(mensagem);
        return true;
      }
      avisar(recibo.message ?? "A regra mudou. Confira de novo.");
    } catch (causa) {
      avisar(fraseDaFalha(causa));
    } finally {
      ocupar(false);
    }
    return false;
  }

  const { dados, erro } = consulta;
  const proibida = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  return (
    <Bloco titulo="Regras pessoais" icone="lista" className="assistente-ajustes">
      {erro ? (
        <div className="assistente-estado">
          <p role="status">
            {proibida
              ? "Você não pode ver as regras nesta sessão."
              : "Não foi possível carregar as regras."}
          </p>
          {!proibida && (
            <Botao variante="contorno" onClick={consulta.tentarDeNovo}>
              Tentar de novo
            </Botao>
          )}
        </div>
      ) : !dados ? (
        <Esqueleto rotulo="Carregando as regras pessoais…" />
      ) : (
        <>
          <p>
            Uma regra faz sozinha só o que você autorizar. Ela cria registros seus, que dá para
            desfazer, e nunca envia nada para fora nem mexe em dinheiro.
          </p>
          {!dados.rules.length && <p>Nenhuma regra ligada.</p>}
          <ul className="assistente-regras">
            {dados.rules.map((regra) => (
              <CartaoDaRegra
                key={regra.id}
                regra={regra}
                limite={dados.daily_limit}
                ocupado={ocupado}
                executar={executar}
              />
            ))}
          </ul>
          {dados.models.map((modelo) => (
            <NovaRegra
              key={modelo.name}
              modelo={modelo}
              limite={dados.daily_limit}
              ocupado={ocupado}
              executar={executar}
            />
          ))}
          <div aria-live="polite">{feito}</div>
          {falha && <p role="alert">{falha}</p>}
        </>
      )}
    </Bloco>
  );
}

type Executar = (comando: Comando, mensagem: string) => Promise<boolean>;

function CartaoDaRegra({
  regra,
  limite,
  ocupado,
  executar,
}: {
  regra: Regra;
  limite: number;
  ocupado: boolean;
  executar: Executar;
}) {
  const { navegacao } = useCliente();
  const { dados } = useConsulta("ajustesDeIa", { mudaComDia: false });
  const zona = (dados as { timezone?: string } | undefined)?.timezone;
  const quando = (texto: string) => {
    if (!zona) return texto.slice(0, 10).split("-").reverse().join("/");
    const parede = paredeDe(instante(texto), fuso(zona));
    return `${parede.slice(8, 10)}/${parede.slice(5, 7)} às ${parede.slice(11, 16)}`;
  };
  const ligada = regra.status === "ativa";
  const mudar = () =>
    executar(
      {
        command: "mudarRegraPessoal",
        entity_id: regra.id,
        observed_version: regra.version,
        changes: { status: { seen: regra.status, next: ligada ? "desligada" : "ativa" } },
      },
      ligada ? "Regra desligada." : "Regra ligada.",
    );
  const desfazer = (alvo: Execucao | Item, command: string, seen: string) =>
    executar(
      {
        command,
        entity_id: alvo.id,
        observed_version: alvo.version,
        changes: { status: { seen, next: "desfeita" } },
      },
      "Desfeito.",
    );
  const nome = `regra-${regra.id}`;

  return (
    <li className="assistente-regra">
      <div className="assistente-fonte">
        <div>
          <p id={nome} className="assistente-fonte-nome">
            {regra.title}
          </p>
          <p>{regra.summary}</p>
          <p role="status">{SITUACAO[regra.status]}</p>
          {regra.notice === "limite" && (
            <p>A regra chegou ao limite de {limite} itens por dia. O restante não foi criado.</p>
          )}
          {regra.notice === "sem_busca" && <p>Uma reunião nova não foi lida. Veja o histórico.</p>}
        </div>
        <div className="assistente-fonte-acoes">
          <Botao
            role="switch"
            aria-checked={ligada}
            aria-labelledby={nome}
            aria-disabled={ocupado}
            variante={ligada ? "suave" : "contorno"}
            onClick={() => void mudar()}
          >
            {ligada ? "Ligada" : "Desligada"}
          </Botao>
        </div>
      </div>
      <details>
        <summary>Histórico</summary>
        {!regra.runs.length && <p>A regra ainda não fez nada.</p>}
        <ul className="assistente-regras">
          {regra.runs.map((execucao) => (
            <li key={execucao.id}>
              <p className="assistente-fonte-nome">{quando(execucao.at)}</p>
              {execucao.reason && (
                <p>
                  Não rodou:{" "}
                  {MOTIVO[execucao.reason] ?? "a inteligência artificial não estava disponível"}.
                </p>
              )}
              <ul className="assistente-regras">
                {execucao.items.map((item) => (
                  <li key={item.id} className="assistente-fonte">
                    <div>
                      <p id={`item-${item.id}`}>{item.title}</p>
                      <p>{ITEM[item.status]}</p>
                    </div>
                    <div className="assistente-fonte-acoes">
                      {item.status === "criada" && item.record_id && (
                        <>
                          <Botao
                            variante="texto"
                            aria-describedby={`item-${item.id}`}
                            onClick={() => navegacao.irPara(`/tarefas?tarefa=${item.record_id}`)}
                          >
                            Abrir
                          </Botao>
                          <Botao
                            variante="texto"
                            aria-describedby={`item-${item.id}`}
                            aria-disabled={ocupado}
                            onClick={() => void desfazer(item, "desfazerItemDaRegra", "criada")}
                          >
                            Desfazer
                          </Botao>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {!execucao.undone && execucao.items.some(({ status }) => status === "criada") && (
                <Botao
                  variante="contorno"
                  aria-disabled={ocupado}
                  onClick={() => void desfazer(execucao, "desfazerExecucaoDaRegra", "feita")}
                >
                  Desfazer tudo desta vez
                </Botao>
              )}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

function NovaRegra({
  modelo,
  limite,
  ocupado,
  executar,
}: {
  modelo: Modelo;
  limite: number;
  ocupado: boolean;
  executar: Executar;
}) {
  const cliente = useCliente();
  const [rascunho, publicar] = useMemoriaDaConta(
    `assistente:nova-regra:${modelo.name}`,
    () => ({ calendario: "", nome: "", soComPrazo: false }),
    (valor) => valor.calendario !== "" || valor.nome !== "" || valor.soComPrazo,
  );
  const { calendario, nome, soComPrazo } = rascunho;
  const escolher = (valor: string) => {
    rascunho.calendario = valor;
    publicar();
  };
  const escrever = (valor: string) => {
    rascunho.nome = valor;
    publicar();
  };
  const marcar = (valor: boolean) => {
    rascunho.soComPrazo = valor;
    publicar();
  };
  const [previa, mostrar] = useState<PreviaDaRegra | null>(null);
  const [lendo, ler] = useState(false);
  const [falha, avisar] = useState("");
  const completo = calendario !== "" && nome.trim() !== "";
  const escopo = () =>
    JSON.stringify({
      calendar_id: rascunho.calendario,
      name: rascunho.nome.trim(),
      tasks: rascunho.soComPrazo ? "with_due_date" : "all",
    });
  const mudou = () => {
    mostrar(null);
    avisar("");
  };

  async function ver() {
    if (!completo || lendo) return;
    ler(true);
    avisar("");
    try {
      const resposta = await cliente.dados.consultar(
        "previaDaRegra",
        { model: modelo.name, scope: escopo() },
        { somenteServico: true },
      );
      if (resposta) mostrar(respostaPreviaDaRegra.parse(resposta));
      else avisar("Confira o calendário e o nome.");
    } catch (causa) {
      avisar(fraseDaFalha(causa));
    } finally {
      ler(false);
    }
  }

  async function ligar() {
    if (!completo) return;
    const enviado = escopo();
    const ligou = await executar(
      {
        command: "criarRegraPessoal",
        entity_id: cliente.ids.novo(),
        observed_version: null,
        changes: { model: { next: modelo.name }, scope: { next: enviado } },
      },
      "Regra ligada.",
    );
    if (ligou && escopo() === enviado) {
      escolher("");
      escrever("");
      marcar(false);
      mostrar(null);
    }
  }

  const id = `nova-regra-${modelo.name}`;
  return (
    <form
      className="assistente-nova-regra"
      aria-labelledby={id}
      onSubmit={(evento) => {
        evento.preventDefault();
        void ligar();
      }}
    >
      <p id={id} className="assistente-fonte-nome">
        {modelo.title}
      </p>
      <p>{modelo.description}</p>
      <p>Cria no máximo {limite} itens por dia. Cada reunião analisada conta no limite mensal.</p>
      {!modelo.source_authorized && (
        <p role="status">
          Ligue a fonte Drive na inteligência artificial antes de criar esta regra.
        </p>
      )}
      {!modelo.calendars.length ? (
        <p role="status">Conecte um calendário nas Conexões para criar esta regra.</p>
      ) : (
        <>
          {modelo.examples.length > 0 && (
            <div className="assistente-fonte-acoes">
              {modelo.examples.map((exemplo) => (
                <Botao
                  key={exemplo.scope}
                  variante="texto"
                  onClick={() => {
                    const lido = JSON.parse(exemplo.scope) as {
                      calendar_id: string;
                      name: string;
                    };
                    escolher(lido.calendar_id);
                    escrever(lido.name);
                    mudou();
                  }}
                >
                  {exemplo.title}
                </Botao>
              ))}
            </div>
          )}
          <CampoEscolha
            id={`${id}-calendario`}
            rotulo="Calendário"
            value={calendario}
            onChange={(evento) => {
              escolher(evento.currentTarget.value);
              mudou();
            }}
          >
            <option value="">Escolha um calendário</option>
            {modelo.calendars.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </CampoEscolha>
          <Campo
            id={`${id}-nome`}
            rotulo="Como seu nome aparece nas reuniões"
            maxLength={80}
            value={nome}
            onChange={(evento) => {
              escrever(evento.currentTarget.value);
              mudou();
            }}
          />
          <Selecao
            rotulo="Só o que tiver prazo"
            checked={soComPrazo}
            onChange={(evento) => {
              marcar(evento.currentTarget.checked);
              mudou();
            }}
          />
          <div className="assistente-fonte-acoes">
            <Botao
              variante="contorno"
              aria-disabled={!completo}
              carregando={lendo}
              onClick={() => void ver()}
            >
              Ver a última semana
            </Botao>
            <Botao type="submit" aria-disabled={ocupado || !completo || !modelo.source_authorized}>
              Ligar regra
            </Botao>
          </div>
        </>
      )}
      {falha && <p role="alert">{falha}</p>}
      {previa && (
        <div role="status">
          {previa.items.length ? (
            <>
              <p>Na última semana, a regra teria tratado:</p>
              <ul>
                {previa.items.map((item) => (
                  <li key={`${item.at}-${item.title}`}>
                    {item.title}
                    {item.done ? " (já cadastrada)" : ""}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Na última semana, nada caberia nesta regra.</p>
          )}
          {previa.without_search > 0 && (
            <p>
              Reuniões ainda sem procura de tarefas, fora desta prévia: {previa.without_search}.
            </p>
          )}
        </div>
      )}
    </form>
  );
}
