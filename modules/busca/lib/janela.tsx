/** A janela da busca: o campo em cima, e embaixo os recentes ou os resultados por tipo. */
import { lerProduto } from "@app/base/produto";
import { alvoDoComando, type ComandoDeTeclado, pedirComando } from "@app/cliente/comandos";
import { criarOperacao, FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta, useHistoricoDoDialogo } from "@app/cliente/interface";
import {
  avisoSemServico,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  Esqueleto,
  Icone,
  type NomeIcone,
} from "@app/ui";
import { type KeyboardEvent as TeclaDoCampo, useEffect, useId, useRef, useState } from "react";
import { respostaDosRecentes } from "../contrato.ts";
import {
  nomeDaCombinacao,
  type Parte,
  palavrasDoTermo,
  quantidadeDeResultados,
  TAMANHO_DO_TERMO,
} from "../dominio.ts";
import { type ProcurarNoAparelho, useBusca } from "./consulta.ts";
import {
  type Grupo,
  grupoDosComandos,
  grupoDosRecentes,
  gruposDosResultados,
  type Opcao,
} from "./opcoes.ts";
import type { ItemDoMenu } from "./usar-atalhos.ts";

export type { ProcurarNoAparelho } from "./consulta.ts";

export interface BuscaDaCasca {
  /** O ícone de cada tipo de registro. Quem monta o app sabe; a busca não. */
  icones: Readonly<Record<string, NomeIcone>>;
  /** No Mac sem internet, procura só no que está neste computador. */
  procurarNoAparelho?: ProcurarNoAparelho;
  /** Os comandos que os módulos declararam e que esta casca oferece agora. */
  comandos?: readonly ComandoDeTeclado[];
  /** No Mac: recebe os comandos e as combinações para o menu do sistema. */
  publicarNoMenu?: (itens: readonly ItemDoMenu[]) => void;
  /** No Mac: endereço de fora só abre dentro do gesto da pessoa. */
  soAbreNoGesto?: boolean;
}

/** Só depois de a pessoa parar de digitar o leitor de tela ouve a quantidade. */
const ESPERA_DO_ANUNCIO = 600;
const OUTRO_ENTER = "Aperte Enter de novo para abrir.";

const Trecho = ({ partes }: { partes: readonly Parte[] }) =>
  partes.map((parte, i) =>
    parte.destaque ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: as partes não mudam de lugar.
      <strong key={i} className="busca-destaque">
        {parte.texto}
      </strong>
    ) : (
      parte.texto
    ),
  );

export function JanelaDeBusca({
  acionador,
  openRecord,
  aoFechar,
  icones,
  procurarNoAparelho,
  soAbreNoGesto,
  comandos,
  atalhos,
  apple,
}: BuscaDaCasca & {
  comandos: readonly ComandoDeTeclado[];
  atalhos: ReadonlyMap<string, string | null>;
  apple: boolean;
  acionador: HTMLElement;
  openRecord?: (type: string, id: string, week?: string, month?: string) => void;
  aoFechar: () => void;
}) {
  const base = useId();
  const produto = lerProduto();
  const { navegacao, dados: porta, ids, relogio } = useCliente();
  const [texto, setTexto] = useState("");
  const [grupo, setGrupo] = useState<string | null>(null);
  const [ativa, setAtiva] = useState(0);
  const [anuncio, setAnuncio] = useState("");
  /** O Enter veio antes da resposta, e o achado é de fora: falta a pessoa pedir de novo. */
  const [faltaOutroEnter, setFaltaOutroEnter] = useState(false);
  // Sem letra nem número, ainda não há o que procurar.
  const termo = palavrasDoTermo(texto).length ? texto.trim() : "";
  const { achado, tentarDeNovo } = useBusca(termo, grupo, procurarNoAparelho);
  const recentes = useConsulta("buscasRecentes", {
    mudaComDia: false,
    validar: (valor) => respostaDosRecentes.parse(valor),
  });

  // O que dá para fazer a partir de onde a pessoa estava, antes de o foco vir para a janela.
  const [oferecidos] = useState(() =>
    comandos.filter((comando) => comando.tela || alvoDoComando(comando, acionador)),
  );
  const escolhido = useRef<Extract<Opcao, { tipo: "item" | "comando" }> | null>(null);
  const week = useRef<string | undefined>(undefined);
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const local = !!openRecord;
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
    if (local) dialogoRef.current?.querySelector("input")?.focus();
  }, [local]);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    aoFechar: () => {
      const item = escolhido.current;
      aoFechar();
      if (!item) return;
      if (item.tipo === "comando") {
        // Depois de o foco voltar para onde estava.
        setTimeout(() => pedirComando(item.comando, (tela) => navegacao.irPara(tela), acionador));
        return;
      }
      if (openRecord) {
        const { tipo, id } = item.registro;
        setTimeout(() => openRecord(tipo, id, week.current, item.periodo));
        return;
      }
      if (item.endereco) return;
      // Depois de a janela sair do histórico: a tela do registro lê o parâmetro do endereço.
      setTimeout(() => {
        const url = new URL(item.destino.tela, location.href);
        url.searchParams.set(item.destino.parametro, item.documento ?? item.registro.id);
        if (item.documento) url.searchParams.set("fala", item.registro.id);
        if (item.periodo) url.searchParams.set("mes", item.periodo);
        // O caminho e o pedido chegam juntos ao roteador e à tela de destino.
        navegacao.irPara(`${url.pathname}${url.search}${url.hash}`);
        // A tela que já estava aberta só relê o endereço quando ele anuncia que mudou.
        dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      });
    },
  });

  const noAparelho = achado.situacao === "lida" && achado.noAparelho;
  const resposta = achado.situacao === "lida" ? achado.resposta : null;
  const registros: readonly Grupo[] = termo
    ? resposta
      ? gruposDosResultados(resposta, grupo !== null)
      : []
    : recentes.dados && !recentes.erro
      ? grupoDosRecentes(recentes.dados)
      : [];
  // Enquanto a resposta não vem, nenhum comando toma o lugar do que o Enter vai abrir.
  const grupos: readonly Grupo[] =
    grupo !== null || (termo && achado.situacao === "carregando")
      ? registros
      : [...registros, ...grupoDosComandos(oferecidos, atalhos, termo)];
  const opcoes = grupos.flatMap((um) => um.opcoes);
  const atual = Math.min(ativa, Math.max(opcoes.length - 1, 0));
  const idDaOpcao = (opcao: Opcao) => `${base}-${opcao.chave}`;
  const idAtivo = opcoes[atual] ? idDaOpcao(opcoes[atual]) : undefined;

  useEffect(() => {
    if (idAtivo) document.getElementById(idAtivo)?.scrollIntoView({ block: "nearest" });
  }, [idAtivo]);

  const itens = opcoes.filter((opcao) => opcao.tipo !== "mais").length;
  const haMais = opcoes.some((opcao) => opcao.tipo === "mais");
  const avisos = resposta
    ? [
        ...resposta.desativados.map(({ nome, por }) =>
          por === "voce"
            ? `${nome} está desativado em Ajustes.`
            : `${nome} está fora do ar por um tempo.`,
        ),
        ...(!noAparelho
          ? (resposta.fora ?? []).map((nome) =>
              nome === "Arquivos do Google Drive"
                ? `${nome} não entram nesta busca. Procure por eles no Drive.`
                : `${nome} não entram nesta busca.`,
            )
          : []),
        ...(resposta.preparando ? ["Ainda preparando a busca."] : []),
        ...(resposta.incompleta ? ["A busca está incompleta: pode faltar algo mais antigo."] : []),
      ]
    : [];
  const fora = noAparelho && resposta?.fora?.length ? resposta.fora.join(" e ") : null;
  const semRede = `${avisoSemServico(
    "Sem internet: procurando só no que está neste Mac.",
    undefined,
    "Procurando só no que está neste Mac.",
  )}${fora ? ` Ficam de fora: ${fora}.` : ""}`;
  const frase =
    termo && resposta
      ? [
          quantidadeDeResultados(itens, haMais),
          ...(noAparelho ? [semRede] : []),
          ...avisos,
          ...(faltaOutroEnter ? [OUTRO_ENTER] : []),
        ]
          .join(". ")
          .replaceAll("..", ".")
      : "";
  useEffect(() => {
    setAnuncio("");
    if (!frase) return;
    const espera = setTimeout(() => setAnuncio(frase), ESPERA_DO_ANUNCIO);
    return () => clearTimeout(espera);
  }, [frase]);

  /** Enter antes da resposta: fica esperando a do texto que está escrito, e de mais nenhum. */
  const enterNaEspera = useRef<string | null>(null);
  useEffect(() => {
    if (enterNaEspera.current === null) return;
    if (
      enterNaEspera.current === termo &&
      (achado.situacao === "carregando" || (openRecord && resposta?.preparando))
    )
      return;
    const vale = enterNaEspera.current === termo;
    enterNaEspera.current = null;
    const primeira = opcoes[0];
    if (!vale || !primeira) return;
    // Aqui o Enter já passou: fora de um gesto, o app recusaria a janela e nada abriria.
    if (soAbreNoGesto && primeira.tipo === "item" && primeira.endereco) setFaltaOutroEnter(true);
    else ativar(primeira);
  });

  function ativar(opcao: Opcao) {
    if (opcao.tipo === "mais") {
      // Ao ampliar, os grupos anteriores saem da lista. A primeira novidade entra
      // no lugar de "Ver mais" dentro do grupo escolhido, mesmo que fosse o último.
      const indice = grupos.find((um) => um.chave === opcao.grupo)?.opcoes.indexOf(opcao);
      setAtiva(Math.max(0, indice ?? 0));
      setGrupo(opcao.grupo);
      return;
    }
    if (openRecord && opcao.tipo === "item") {
      const { tipo, id } = opcao.registro;
      week.current = termo
        ? resposta?.grupos.find((g) => g.tipo === tipo)?.itens.find((i) => i.id === id)?.semana
        : recentes.dados?.itens.find((i) => i.tipo === tipo && i.id === id)?.semana;
    }
    enterNaEspera.current = null;
    escolhido.current = opcao;
    if (!openRecord && opcao.tipo === "item" && opcao.endereco)
      window.open(opcao.endereco, "_blank", "noopener,noreferrer");
    // Guardar o que foi aberto não pode atrasar nem impedir a abertura.
    if (opcao.tipo === "item" && !noAparelho) {
      void porta
        .enviar(
          criarOperacao(
            {
              command: "registrarAbertura",
              entity_id: ids.novo(),
              observed_version: null,
              changes: {
                record_type: { next: opcao.registro.tipo },
                record_id: { next: opcao.registro.id },
              },
            },
            { ids, relogio },
          ),
        )
        .then(() => recentes.revalidar())
        .catch(() => {});
    }
    fechar();
  }

  function aoTeclar(evento: TeclaDoCampo) {
    // Com o acento ainda sendo composto, a tecla é do teclado, não da lista.
    if (evento.nativeEvent.isComposing) return;
    if (evento.key === "ArrowDown" || evento.key === "ArrowUp") {
      evento.preventDefault();
      if (!opcoes.length) return;
      const passo = evento.key === "ArrowDown" ? 1 : -1;
      setAtiva((atual + passo + opcoes.length) % opcoes.length);
    } else if (evento.key === "Enter") {
      evento.preventDefault();
      const opcao = opcoes[atual];
      if (opcao) ativar(opcao);
      else if (termo && (achado.situacao === "carregando" || (openRecord && resposta?.preparando)))
        enterNaEspera.current = termo;
    }
  }

  function corpo() {
    if (!termo) {
      if (recentes.erro) {
        const codigo = recentes.erro instanceof FalhaDeDados ? recentes.erro.codigo : null;
        return (
          <div role="alert" className="busca-vazio">
            <p>
              {codigo === "sem_permissao"
                ? "Este acesso não permite ver os itens recentes."
                : !openRecord && (codigo === "sem_resposta" || codigo === "sem_internet")
                  ? avisoSemServico("Os acessados recentemente precisam de internet.")
                  : "Não foi possível carregar os itens recentes."}
            </p>
            {codigo !== "sem_permissao" && (
              <Botao variante="contorno" onClick={recentes.tentarDeNovo}>
                Tentar de novo
              </Botao>
            )}
          </div>
        );
      }
      if (recentes.dados)
        return registros.length ? null : (
          <p className="busca-vazio">O que você abrir pela busca aparece aqui.</p>
        );
      return <Esqueleto rotulo="Carregando…" anunciar={false} />;
    }
    if (achado.situacao === "carregando") return <Esqueleto rotulo="Procurando…" />;
    if (achado.situacao === "falhou") {
      return (
        <div className="busca-vazio" role="alert">
          <p>
            {!openRecord && achado.motivo === "sem_internet"
              ? avisoSemServico("A busca precisa de internet.")
              : achado.motivo === "sem_permissao"
                ? "Este acesso não permite buscar."
                : "Não foi possível buscar."}
          </p>
          {achado.motivo !== "sem_permissao" && (
            <Botao variante="contorno" onClick={tentarDeNovo}>
              Tentar de novo
            </Botao>
          )}
        </div>
      );
    }
    if (itens || resposta?.preparando) return null;
    return (
      <p className="busca-vazio">
        {noAparelho ? "Nada encontrado neste Mac." : "Nada encontrado."}
      </p>
    );
  }

  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={`${base}-titulo`}
      className="busca-janela"
      acionador={acionador}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <DialogoCabecalho>
        <div className="busca-cabecalho">
          <h2 id={`${base}-titulo`}>
            Buscar<span className="leitor"> no {produto.nome}</span>
          </h2>
          {!openRecord && <p>Tarefas, projetos, arquivos e notas</p>}
        </div>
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
        <Campo
          id={`${base}-campo`}
          rotulo="Buscar no aplicativo"
          rotuloOculto
          icone="busca"
          placeholder="Buscar no aplicativo"
          type="text"
          inputMode="search"
          autoComplete="off"
          spellCheck={false}
          maxLength={TAMANHO_DO_TERMO}
          role="combobox"
          aria-expanded={opcoes.length > 0}
          aria-controls={`${base}-lista`}
          aria-activedescendant={idAtivo}
          aria-autocomplete="list"
          value={texto}
          onChange={(evento) => {
            setTexto(evento.target.value);
            setGrupo(null);
            setAtiva(0);
            setFaltaOutroEnter(false);
          }}
          onKeyDown={aoTeclar}
        />
        {faltaOutroEnter && (
          <p className="busca-aviso">
            <Icone nome="informacao" tamanho={16} />
            <span>{OUTRO_ENTER}</span>
          </p>
        )}
        {noAparelho && (
          <p className="busca-aviso">
            <Icone nome="offline" tamanho={16} />
            <span>{semRede}</span>
          </p>
        )}
        {termo &&
          avisos.map((aviso) => (
            <p key={aviso} className="busca-aviso">
              <Icone nome="informacao" tamanho={16} />
              <span>{aviso}</span>
            </p>
          ))}
        {corpo()}
        {termo && resposta && itens > 0 && (
          <h3 className="busca-quantidade">{quantidadeDeResultados(itens, haMais)}</h3>
        )}
        {/* O foco fica no campo, que aponta a opção ativa. */}
        <div id={`${base}-lista`} className="busca-lista" role="listbox" aria-label="Resultados">
          {grupos.map((um) => (
            // biome-ignore lint/a11y/useSemanticElements: grupo de opções de uma lista, não de campos.
            <div key={um.chave} role="group" aria-labelledby={`${base}-${um.chave}`}>
              <div
                id={`${base}-${um.chave}`}
                className={termo && um.chave !== "comandos" ? "leitor" : "busca-grupo"}
                role="presentation"
              >
                {um.titulo}
              </div>
              {um.opcoes.map((opcao) => (
                // biome-ignore lint/a11y/useKeyWithClickEvents: o teclado passa pelo campo.
                <div
                  key={opcao.chave}
                  id={idDaOpcao(opcao)}
                  role="option"
                  tabIndex={-1}
                  aria-selected={idDaOpcao(opcao) === idAtivo}
                  className={opcao.tipo === "mais" ? "busca-linha busca-mais" : "busca-linha"}
                  onPointerMove={(evento) => {
                    if (evento.pointerType === "mouse" && (evento.movementX || evento.movementY)) {
                      setAtiva(opcoes.indexOf(opcao));
                    }
                  }}
                  // O campo não perde o foco quando a pessoa aperta o ponteiro numa linha.
                  onPointerDown={(evento) => evento.preventDefault()}
                  onClick={() => ativar(opcao)}
                >
                  {opcao.tipo === "mais" ? (
                    opcao.rotulo
                  ) : opcao.tipo === "comando" ? (
                    <>
                      <Icone
                        nome={(opcao.comando.icone as NomeIcone | undefined) ?? "avancar"}
                        tamanho={19}
                      />
                      <span className="busca-textos">
                        <span className="busca-titulo">{opcao.comando.nome}</span>
                      </span>
                      {opcao.atalho && (
                        <kbd className="busca-atalho">{nomeDaCombinacao(opcao.atalho, apple)}</kbd>
                      )}
                    </>
                  ) : (
                    <>
                      <Icone nome={icones[opcao.registro.tipo] ?? "arquivo"} tamanho={19} />
                      <span className="busca-textos">
                        <span className="busca-titulo">
                          <Trecho partes={opcao.titulo} />
                        </span>
                        <span className="busca-detalhe">
                          {opcao.origem ?? um.titulo}
                          {opcao.trecho.length > 0 && " · "}
                          <Trecho partes={opcao.trecho} />
                        </span>
                      </span>
                      <Icone nome="avancar" tamanho={17} />
                    </>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
        <p className="leitor" role="status">
          {anuncio}
        </p>
      </DialogoCorpo>
    </Dialogo>
  );
}
