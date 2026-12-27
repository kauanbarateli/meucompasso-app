"use client";

import { fuso, instanteDaParede } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import {
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Selecao,
} from "@app/ui";
import { ConfirmacaoDeOperacao } from "@app/ui/confirmacao";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { respostaDaOperacao } from "../contrato.ts";
import { mudancasDe, type Operacional, situacaoDe } from "./apresentacao.ts";
import "@app/ui/confirmacao.css";
import "./alterar.css";

const destinos = z.object({
  fuso: z.string(),
  listas: z.array(z.object({ id: z.uuid(), conta: z.string(), destino: z.string() })),
});
const configuracao = z
  .object({
    conta: z.string(),
    destino: z.string(),
    campos: z.array(
      z.object({
        id: z.string(),
        nome: z.string(),
        tipo: z.string(),
        obrigatorio: z.boolean(),
        opcoes: z.array(
          z.object({
            id: z.string(),
            nome: z.string(),
            ordem: z.number().int().nonnegative().nullable(),
          }),
        ),
      }),
    ),
    membros: z.array(z.object({ id: z.string(), nome: z.string() })),
    acompanhantes: z.array(z.string()).nullable(),
    responsaveisDaLista: z.array(z.string()).nullable(),
  })
  .nullable();
const anotacao = z
  .object({
    id: z.uuid(),
    version: z.number().int().positive(),
    text: z.string(),
    fuso: z.string(),
  })
  .nullable();
type Configuracao = NonNullable<z.infer<typeof configuracao>>;

export function CriarNoClickUp() {
  const [aberta, abrir] = useState(false);
  return (
    <>
      <Botao variante="contorno" onClick={() => abrir(true)}>
        Criar no ClickUp
      </Botao>
      {aberta && <Janela aoFechar={() => abrir(false)} />}
    </>
  );
}

export function ComentarNoClickUp({
  tarefa,
}: {
  tarefa: { id: string; source?: { id: string; url?: string | null | undefined } | undefined };
}) {
  const [aberta, abrir] = useState(false);
  if (tarefa.source?.id !== "clickup") return null;
  return (
    <>
      <Botao variante="contorno" onClick={() => abrir(true)}>
        Comentário e anotação
      </Botao>
      {aberta && (
        <Janela tarefa={tarefa.id} url={tarefa.source.url} aoFechar={() => abrir(false)} />
      )}
    </>
  );
}

function Janela({
  tarefa,
  url,
  aoFechar,
}: {
  tarefa?: string;
  url?: string | null | undefined;
  aoFechar(): void;
}) {
  const endereco = url && URL.canParse(url) ? new URL(url) : null;
  const origem =
    endereco?.protocol === "https:" &&
    endereco.hostname === "app.clickup.com" &&
    !endereco.username &&
    !endereco.password
      ? endereco.href
      : "https://app.clickup.com/";
  const cliente = useCliente();
  const contaInicial = useRef(cliente.dados.conta);
  const dialogo = useRef<HTMLDialogElement>(null);
  const confirmacao = useRef<HTMLDialogElement>(null);
  const emCurso = useRef(false);
  const pendentes = useRef(new Map<string, Operacao>());
  const id = useId();
  const [fusoDaConta, definirFuso] = useState("UTC");
  const [erro, definirErro] = useState<string | null>(null);
  const [ocupado, definirOcupado] = useState(false);
  const [listas, definirListas] = useState<z.infer<typeof destinos>["listas"] | null>(null);
  const [lista, definirLista] = useState("");
  const [config, definirConfig] = useState<Configuracao | null>(null);
  const [texto, definirTexto] = useState("");
  const [titulo, definirTitulo] = useState("");
  const [prazo, definirPrazo] = useState("");
  const [avisar, definirAvisar] = useState(false);
  const [pessoas, definirPessoas] = useState<{
    responsaveis: string[] | null;
    acompanhantes: string[] | null;
  } | null>(null);
  const [selecionados, definirSelecionados] = useState<string[]>([]);
  const [valores, definirValores] = useState<Record<string, string>>({});
  const [nota, definirNota] = useState<z.infer<typeof anotacao>>(null);
  const [notaTexto, definirNotaTexto] = useState("");
  const [notaSalva, definirNotaSalva] = useState(false);
  const [pendenciaPronta, definirPendenciaPronta] = useState(false);
  const [operacaoId, definirOperacaoId] = useState<string | null>(null);
  const [operacao, definirOperacao] = useState<Operacional | null>(null);
  const consultar = useCallback(
    (nome: string, parametros?: Record<string, string>) =>
      cliente.dados.consultar(nome, parametros, { somenteServico: true }),
    [cliente.dados],
  );
  const falha = useCallback(
    (erro?: unknown) =>
      definirErro(
        erro instanceof FalhaDeDados && erro.codigo === "sem_internet"
          ? "Sem internet. Conecte-se para continuar; seu texto continua aqui."
          : "Não foi possível falar com o serviço. Confira a conexão e tente de novo; seu texto continua aqui.",
      ),
    [],
  );

  useEffect(() => {
    if (!operacao && dialogo.current && !dialogo.current.open) dialogo.current.showModal();
  }, [operacao]);
  useEffect(() => {
    if (tarefa) {
      void consultar("anotacaoClickUp", { tarefa })
        .then((dados) => {
          const lida = anotacao.parse(dados);
          definirNota(lida);
          if (lida) definirFuso(lida.fuso);
          definirNotaTexto(lida?.text ?? "");
        })
        .catch(falha);
    } else
      void consultar("destinosCriacaoClickUp")
        .then((dados) => {
          const lido = destinos.parse(dados);
          definirListas(lido.listas);
          definirFuso(lido.fuso);
        })
        .catch(falha);
  }, [consultar, tarefa, falha]);
  useEffect(() => {
    if (!tarefa) return;
    let ativa = true;
    void consultar("pessoasComentarioClickUp", { tarefa })
      .then((dados) => {
        const lida = z
          .object({
            responsaveis: z.array(z.string()).nullable(),
            acompanhantes: z.array(z.string()).nullable(),
          })
          .parse(dados);
        if (ativa) definirPessoas(lida);
      })
      .catch((erro) => {
        if (ativa) falha(erro);
      });
    return () => {
      ativa = false;
    };
  }, [consultar, tarefa, falha]);
  useEffect(() => {
    const alvo = tarefa ?? lista;
    definirPendenciaPronta(false);
    if (!alvo) return;
    let ativa = true;
    void consultar("pendentePublicacaoClickUp", { tipo: tarefa ? "comentario" : "criacao", alvo })
      .then((dados) => {
        const lido = z.object({ operacao: z.uuid().nullable() }).parse(dados);
        if (ativa && lido.operacao) definirOperacaoId(lido.operacao);
        if (ativa && !lido.operacao) definirPendenciaPronta(true);
      })
      .catch((erro) => {
        if (ativa) falha(erro);
      });
    return () => {
      ativa = false;
    };
  }, [consultar, tarefa, lista, falha]);
  useEffect(() => {
    definirConfig(null);
    definirSelecionados([]);
    definirValores({});
    if (!lista) return;
    let ativa = true;
    void consultar("configuracaoCriacaoClickUp", { lista })
      .then((dados) => {
        if (ativa) definirConfig(configuracao.parse(dados));
      })
      .catch(() => {
        if (ativa) falha();
      });
    return () => {
      ativa = false;
    };
  }, [consultar, lista, falha]);
  const lerOperacao = useCallback(
    async (chave: string) => {
      const atual = respostaDaOperacao.parse(await consultar("detalheDaOperacao", { id: chave }));
      definirOperacao(atual);
      return atual;
    },
    [consultar],
  );
  useEffect(() => {
    if (operacaoId) void lerOperacao(operacaoId).catch(falha);
  }, [operacaoId, lerOperacao, falha]);
  useEffect(() => {
    if (
      !operacaoId ||
      !operacao ||
      !["confirmed", "executing", "uncertain"].includes(operacao.status)
    )
      return;
    const temporizador = setInterval(() => void lerOperacao(operacaoId).catch(() => {}), 2000);
    return () => clearInterval(temporizador);
  }, [operacaoId, operacao, lerOperacao]);
  useEffect(() => {
    if (operacao?.content && confirmacao.current && !confirmacao.current.open)
      confirmacao.current.showModal();
  }, [operacao]);

  async function executar(comando: Parameters<typeof criarOperacao>[0], preservar = false) {
    if (cliente.dados.conta !== contaInicial.current) throw new Error("A conta mudou.");
    const anterior = preservar ? pendentes.current.get(comando.command) : undefined;
    if (anterior && JSON.stringify(anterior.changes) !== JSON.stringify(comando.changes))
      throw new Error("Aguarde a confirmação do envio anterior.");
    const pedido = anterior ?? criarOperacao(comando, cliente);
    if (preservar) pendentes.current.set(comando.command, pedido);
    const recibo = await cliente.dados.enviar(pedido);
    if (recibo.result !== "applied") {
      if (preservar) pendentes.current.delete(comando.command);
      throw new Error("Não aplicada");
    }
    if (preservar) pendentes.current.delete(comando.command);
    return pedido;
  }
  async function salvarNota() {
    if (!tarefa || !nota || emCurso.current) return;
    emCurso.current = true;
    definirOcupado(true);
    definirErro(null);
    try {
      await executar(
        {
          command: "salvarAnotacaoClickUp",
          entity_id: tarefa,
          observed_version: nota.version,
          changes: { text: { seen: nota.text, next: notaTexto } },
        },
        true,
      );
      const atual = anotacao.parse(await consultar("anotacaoClickUp", { tarefa }));
      definirNota(atual);
      definirNotaSalva(true);
    } catch (erro) {
      falha(erro);
    } finally {
      emCurso.current = false;
      definirOcupado(false);
    }
  }
  async function revisar(evento: FormEvent) {
    evento.preventDefault();
    if (emCurso.current || !pendenciaPronta) return;
    if (!texto.trim() && tarefa) return definirErro("Escreva o comentário.");
    if (!tarefa && (!config || !titulo.trim()))
      return definirErro("Escolha a lista e escreva o título.");
    const obrigatorios = config?.campos.filter((campo) => campo.obrigatorio) ?? [];
    if (tarefa && !pessoas) return definirErro("Aguarde a leitura de quem pode ser avisado.");
    const tipos = [
      "short_text",
      "text",
      "number",
      "drop_down",
      "labels",
      "date",
      "checkbox",
      "currency",
      "url",
      "email",
      "phone",
    ];
    const naoSuportado = obrigatorios.find(
      (campo) =>
        !tipos.includes(campo.tipo) ||
        (campo.tipo === "drop_down" &&
          (!campo.opcoes.length || campo.opcoes.some((o) => o.ordem === null))) ||
        (campo.tipo === "labels" && !campo.opcoes.length),
    );
    if (naoSuportado)
      return definirErro(
        `O campo obrigatório “${naoSuportado.nome}” precisa ser preenchido no ClickUp. Abra a lista no ClickUp para criar a tarefa.`,
      );
    const convertidos: { id: string; value: string | number | boolean | string[] }[] = [];
    for (const campo of obrigatorios) {
      const valor = valores[campo.id] ?? "";
      if (!valor.trim()) return definirErro(`Preencha o campo obrigatório “${campo.nome}”.`);
      let convertido: string | number | boolean | string[] = valor;
      if (campo.tipo === "number" || campo.tipo === "currency") {
        const decimal = valor.replace(",", ".");
        if (
          !/^-?\d+(?:\.\d+)?$/.test(decimal) ||
          !Number.isFinite(Number(decimal)) ||
          (campo.tipo === "currency" &&
            (!/^-?\d+(?:\.\d{1,2})?$/.test(decimal) ||
              !Number.isSafeInteger(Math.round(Number(decimal) * 100))))
        )
          return definirErro(`Confira o valor de “${campo.nome}”.`);
        convertido =
          campo.tipo === "currency" ? Math.round(Number(decimal) * 100) / 100 : Number(decimal);
      } else if (campo.tipo === "checkbox") {
        if (!["true", "false"].includes(valor))
          return definirErro(`Escolha uma opção em “${campo.nome}”.`);
        convertido = valor === "true";
      } else if (campo.tipo === "date") {
        const momento = instanteDaParede(valor, fuso(fusoDaConta));
        if (!momento) return definirErro(`Confira a data de “${campo.nome}”.`);
        convertido = Date.parse(momento);
      } else if (campo.tipo === "drop_down") {
        const opcao = campo.opcoes.find((o) => o.id === valor);
        if (!opcao || opcao.ordem === null)
          return definirErro(`Escolha uma opção em “${campo.nome}”.`);
        convertido = opcao.ordem;
      } else if (campo.tipo === "labels") {
        const escolhidas = JSON.parse(valor) as string[];
        if (!escolhidas.length || escolhidas.some((v) => !campo.opcoes.some((o) => o.id === v)))
          return definirErro(`Escolha etiquetas em “${campo.nome}”.`);
        convertido = escolhidas;
      } else if (
        campo.tipo === "url" &&
        (!URL.canParse(valor) || !["https:", "http:"].includes(new URL(valor).protocol))
      )
        return definirErro(`Confira o endereço de “${campo.nome}”.`);
      else if (campo.tipo === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor))
        return definirErro(`Confira o e-mail de “${campo.nome}”.`);
      convertidos.push({ id: campo.id, value: convertido });
    }
    emCurso.current = true;
    definirOcupado(true);
    definirErro(null);
    try {
      const nomeDoComando = tarefa ? "proporComentarioClickUp" : "proporCriacaoClickUp";
      const entity = pendentes.current.get(nomeDoComando)?.entity_id ?? cliente.ids.novo();
      const changes: Record<string, { next: unknown }> = tarefa
        ? {
            task_id: { next: tarefa },
            text: { next: texto },
            notify_all: { next: avisar },
            responsaveis_avisados: { next: pessoas?.responsaveis ?? null },
            acompanhantes_avisados: { next: pessoas?.acompanhantes ?? null },
          }
        : {
            list_id: { next: lista },
            title: { next: titulo },
            description: { next: texto },
            assignees: {
              next:
                config?.membros
                  .filter((m) => selecionados.includes(m.id))
                  .map((m) => ({ id: m.id, name: m.nome })) ?? [],
            },
            due_on: { next: prazo || null },
            acompanhantes_avisados: { next: config?.acompanhantes ?? null },
            responsaveis_da_lista: { next: config?.responsaveisDaLista ?? null },
            fields: { next: convertidos },
          };
      const proposta = await executar(
        {
          command: nomeDoComando,
          entity_id: entity,
          observed_version: null,
          changes,
        },
        true,
      );
      definirOperacaoId(proposta.entity_id);
    } catch (erro) {
      falha(erro);
    } finally {
      emCurso.current = false;
      definirOcupado(false);
    }
  }
  async function agir(command: string, changes: Record<string, { seen?: unknown; next: unknown }>) {
    if (!operacao || emCurso.current) return;
    emCurso.current = true;
    definirOcupado(true);
    definirErro(null);
    try {
      await executar({
        command,
        entity_id: operacao.id,
        observed_version: operacao.version,
        changes,
      });
    } catch (erro) {
      falha(erro);
    } finally {
      await lerOperacao(operacao.id).catch(() => {});
      emCurso.current = false;
      definirOcupado(false);
    }
  }
  if (cliente.dados.conta !== contaInicial.current)
    return <p role="alert">A conta mudou. Feche esta janela e abra novamente.</p>;
  if (operacao?.content) {
    const conteudo = operacao.content;
    return (
      <div className="clickup-alterar">
        <ConfirmacaoDeOperacao
          ref={confirmacao}
          titulo={tarefa ? "Comentário no ClickUp" : "Criar tarefa no ClickUp"}
          servico={{ nome: "ClickUp", artigo: "o", item: tarefa ? "o comentário" : "a tarefa" }}
          origem={{ texto: conteudo.destination, tom: "clickup" }}
          objeto={conteudo.title}
          conta={conteudo.account}
          destino={conteudo.destination}
          mudancas={mudancasDe(conteudo, fuso(fusoDaConta))
            .filter((m) => m.campo !== "responsaveis")
            .map((m) => {
              if (m.campo === "rotulos")
                return {
                  ...m,
                  campo: "Responsáveis",
                  depois: (JSON.parse(m.depois) as string[]).join(", ") || "Nenhum",
                };
              if (m.campo === "notificar")
                return {
                  ...m,
                  campo: "Avisar todos os participantes",
                  depois: m.depois === "true" ? "Sim" : "Não",
                };
              if (m.campo === "comentario") return { ...m, campo: "Comentário" };
              if (m.campo === "titulo") return { ...m, campo: "Título" };
              if (m.campo === "avisados") {
                const p = JSON.parse(m.depois) as {
                  responsaveis: string[] | null;
                  acompanhantes: string[] | null;
                  responsaveis_da_lista_conhecidos?: boolean;
                };
                const nomes = (itens: string[] | null) =>
                  itens === null
                    ? "A origem não informou os nomes"
                    : itens.join(", ") || "Nenhum informado";
                return {
                  ...m,
                  campo: "Pessoas que podem ser avisadas",
                  depois: `Responsáveis: ${nomes(p.responsaveis)}.${p.responsaveis_da_lista_conhecidos === false ? " A origem não informou os demais responsáveis da lista." : ""} Acompanhantes: ${nomes(p.acompanhantes)}.`,
                };
              }
              if (m.campo === "campos") {
                const valores = JSON.parse(m.depois) as {
                  id: string;
                  value: string | number | boolean | string[];
                }[];
                return {
                  ...m,
                  campo: "Campos obrigatórios",
                  depois:
                    valores
                      .map((v) => {
                        const campo = config?.campos.find((item) => item.id === v.id);
                        let valor = String(v.value);
                        if (campo?.tipo === "drop_down")
                          valor = campo.opcoes.find((o) => o.ordem === v.value)?.nome ?? valor;
                        if (campo?.tipo === "labels" && Array.isArray(v.value))
                          valor = v.value
                            .map((id) => campo.opcoes.find((o) => o.id === id)?.nome ?? id)
                            .join(", ");
                        if (campo?.tipo === "checkbox") valor = v.value ? "Sim" : "Não";
                        if (campo?.tipo === "date" && typeof v.value === "number")
                          valor = new Intl.DateTimeFormat("pt-BR", {
                            dateStyle: "short",
                            timeZone: fusoDaConta,
                          }).format(new Date(v.value));
                        if (campo?.tipo === "currency" && typeof v.value === "number")
                          valor = new Intl.NumberFormat("pt-BR", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          }).format(v.value);
                        return `${campo?.nome ?? v.id}: ${valor}`;
                      })
                      .join("; ") || "Nenhum",
                };
              }
              return m;
            })}
          consequencia={conteudo.consequence}
          irreversivel
          linkConferencia={{ href: origem, texto: "Conferir no ClickUp" }}
          situacao={situacaoDe(operacao, {
            ocupado,
            fuso: fuso(fusoDaConta),
            confirmar: () =>
              void agir("confirmarOperacao", {
                status: { seen: "proposed", next: "confirmed" },
                seal: { seen: operacao.seal, next: operacao.seal },
                expired: { seen: false, next: false },
              }),
            cancelar: () =>
              void agir("cancelarOperacao", { status: { seen: "proposed", next: "canceled" } }),
            conferirDeNovo: () =>
              void agir("conferirOperacaoDeNovo", { expired: { seen: true, next: false } }),
            encerrar: () =>
              void agir("encerrarOperacao", { status: { seen: "manual_review", next: "done" } }),
            repropor: () =>
              void agir("reproporOperacao", {
                status: { seen: "manual_review", next: "proposed" },
              }),
          })}
          aoFechar={aoFechar}
        />
      </div>
    );
  }
  return (
    <Dialogo
      ref={dialogo}
      aria-label={tarefa ? "Comentário e anotação" : "Criar no ClickUp"}
      onClose={aoFechar}
    >
      <DialogoCabecalho>
        <h2>{tarefa ? "Comentário e anotação" : "Criar no ClickUp"}</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {erro && <p role="alert">{erro}</p>}
        {tarefa && (
          <section>
            <h3>Anotação particular</h3>
            <p>Fica somente aqui; não é enviada ao ClickUp.</p>
            {nota ? (
              <>
                <label htmlFor={`${id}-nota`}>Sua anotação</label>
                <textarea
                  id={`${id}-nota`}
                  maxLength={50_000}
                  value={notaTexto}
                  onChange={(e) => {
                    definirNotaTexto(e.currentTarget.value);
                    definirNotaSalva(false);
                  }}
                />
                <Botao variante="contorno" disabled={ocupado} onClick={() => void salvarNota()}>
                  Guardar anotação
                </Botao>
                {notaSalva && <p role="status">Anotação guardada.</p>}
              </>
            ) : (
              <Esqueleto rotulo="Buscando anotação…" />
            )}
          </section>
        )}
        {!tarefa && !listas && <Esqueleto rotulo="Buscando listas…" />}
        {!tarefa && listas?.length === 0 && (
          <p>Nenhuma lista disponível. Confira a conexão no ClickUp.</p>
        )}
        <form id={`${id}-form`} onSubmit={(e) => void revisar(e)}>
          {tarefa ? (
            <h3>Comentário publicado no ClickUp</h3>
          ) : (
            <>
              <CampoEscolha
                id={`${id}-lista`}
                rotulo="Conta, espaço e lista"
                value={lista}
                onChange={(e) => definirLista(e.currentTarget.value)}
              >
                <option value="">Escolha a lista</option>
                {listas?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.conta} · {item.destino}
                  </option>
                ))}
              </CampoEscolha>
              <Campo
                id={`${id}-titulo`}
                rotulo="Título"
                maxLength={200}
                value={titulo}
                onChange={(e) => definirTitulo(e.currentTarget.value)}
              />
              <Campo
                id={`${id}-prazo`}
                rotulo="Prazo"
                type="date"
                value={prazo}
                onChange={(e) => definirPrazo(e.currentTarget.value)}
              />
              {config && (
                <>
                  <fieldset>
                    <legend>Responsáveis</legend>
                    {config.membros.map((m) => (
                      <Selecao
                        key={m.id}
                        rotulo={m.nome}
                        checked={selecionados.includes(m.id)}
                        onChange={(e) =>
                          definirSelecionados(
                            e.currentTarget.checked
                              ? [...selecionados, m.id]
                              : selecionados.filter((v) => v !== m.id),
                          )
                        }
                      />
                    ))}
                  </fieldset>
                  {config.campos
                    .filter((c) => c.obrigatorio)
                    .map((c) => {
                      const atual = valores[c.id] ?? "";
                      const alterar = (valor: string) =>
                        definirValores({ ...valores, [c.id]: valor });
                      if (
                        (c.tipo === "drop_down" &&
                          (!c.opcoes.length || c.opcoes.some((o) => o.ordem === null))) ||
                        (c.tipo === "labels" && !c.opcoes.length)
                      )
                        return (
                          <p key={c.id}>
                            A origem não informou as opções do campo obrigatório “{c.nome}”.{" "}
                            <a href="https://app.clickup.com/" target="_blank" rel="noreferrer">
                              Abrir no ClickUp
                            </a>
                          </p>
                        );
                      if (c.tipo === "drop_down" || c.tipo === "checkbox")
                        return (
                          <CampoEscolha
                            key={c.id}
                            id={`${id}-${c.id}`}
                            rotulo={`${c.nome} (obrigatório)`}
                            value={atual}
                            onChange={(e) => alterar(e.currentTarget.value)}
                          >
                            <option value="">Escolha</option>
                            {c.tipo === "checkbox" ? (
                              <>
                                <option value="true">Sim</option>
                                <option value="false">Não</option>
                              </>
                            ) : (
                              c.opcoes.map((o) => (
                                <option key={o.id} value={o.id}>
                                  {o.nome}
                                </option>
                              ))
                            )}
                          </CampoEscolha>
                        );
                      if (c.tipo === "labels") {
                        const escolhidas = atual ? (JSON.parse(atual) as string[]) : [];
                        return (
                          <fieldset key={c.id}>
                            <legend>{c.nome} (obrigatório)</legend>
                            {c.opcoes.map((o) => (
                              <Selecao
                                key={o.id}
                                rotulo={o.nome}
                                checked={escolhidas.includes(o.id)}
                                onChange={(e) =>
                                  alterar(
                                    JSON.stringify(
                                      e.currentTarget.checked
                                        ? [...escolhidas, o.id]
                                        : escolhidas.filter((v) => v !== o.id),
                                    ),
                                  )
                                }
                              />
                            ))}
                          </fieldset>
                        );
                      }
                      if (
                        ![
                          "short_text",
                          "text",
                          "number",
                          "date",
                          "currency",
                          "url",
                          "email",
                          "phone",
                        ].includes(c.tipo)
                      )
                        return (
                          <p key={c.id}>
                            O campo obrigatório “{c.nome}” precisa ser preenchido no ClickUp.{" "}
                            <a href="https://app.clickup.com/" target="_blank" rel="noreferrer">
                              Abrir no ClickUp
                            </a>
                          </p>
                        );
                      return (
                        <Campo
                          key={c.id}
                          id={`${id}-${c.id}`}
                          rotulo={`${c.nome} (obrigatório)`}
                          type={
                            c.tipo === "date"
                              ? "date"
                              : c.tipo === "url"
                                ? "url"
                                : c.tipo === "email"
                                  ? "email"
                                  : c.tipo === "phone"
                                    ? "tel"
                                    : "text"
                          }
                          value={atual}
                          onChange={(e) => alterar(e.currentTarget.value)}
                        />
                      );
                    })}
                </>
              )}
            </>
          )}
          <label htmlFor={`${id}-texto`}>{tarefa ? "Comentário" : "Descrição"}</label>
          <textarea
            id={`${id}-texto`}
            maxLength={50_000}
            rows={6}
            value={texto}
            onChange={(e) => definirTexto(e.currentTarget.value)}
          />
          {tarefa && (
            <Selecao
              rotulo="Avisar todos os participantes no ClickUp"
              checked={avisar}
              onChange={(e) => definirAvisar(e.currentTarget.checked)}
            />
          )}
        </form>
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="texto" onClick={() => dialogo.current?.close()}>
          Voltar
        </Botao>
        <Botao type="submit" form={`${id}-form`} carregando={ocupado} disabled={!pendenciaPronta}>
          Revisar
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}
