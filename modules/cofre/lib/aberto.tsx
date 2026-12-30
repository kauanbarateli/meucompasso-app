import { criarOperacao, FalhaDeDados, type Operacao, type Recibo } from "@app/cliente/dados";
import { useCliente, useProtegerRascunho } from "@app/cliente/interface";
import { criarOperacoesPrivadas } from "@app/cliente/privadas";
import { AreaDeTexto, Botao, Campo, CampoEscolha, Grupo, Icone, PerguntaDeDescarte } from "@app/ui";
import { type MouseEventHandler, type RefObject, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { type ConteudoDoItem, conteudoDoItem } from "../contrato.ts";
import { mensagemDaCota } from "./cota.ts";
import { cifrarItem, decifrarItem } from "./formato.ts";
import { useFocoDaPergunta } from "./pergunta.ts";

export interface CofreAberto {
  conta: string;
  cofre: string;
  geracao: number;
  chave: CryptoKey;
  passe: string;
  provaDoPasse: string;
  controle: AbortController;
}
type Item = { id: string; versao: number; envelope: string; conteudo: ConteudoDoItem | null };
const vazio: ConteudoDoItem = {
  title: "",
  kind: "login",
  username: "",
  password: "",
  url: "",
  note: "",
};
const pagina = z.object({
  items: z.array(
    z.object({ item_id: z.string(), version: z.number().int().positive(), envelope: z.string() }),
  ),
  after: z.string().nullable(),
});

/** A tela não grava fila nem guarda chave, passe ou texto fora da memória desta montagem. */
export function CofreAbertoNaTela({
  aberto,
  edicao,
  aoAvisarCopia,
  minutosParaBloquear,
  aoAbrirProtecao,
  reautenticar,
  aoRecusarPasse,
}: {
  aberto: CofreAberto;
  edicao: RefObject<() => boolean>;
  aoAvisarCopia: (aviso: string) => void;
  minutosParaBloquear: number;
  aoAbrirProtecao: MouseEventHandler<HTMLButtonElement>;
  reautenticar: (senha: string) => Promise<void>;
  aoRecusarPasse: () => void;
}) {
  const cliente = useCliente();
  const [itens, setItens] = useState<Item[]>([]);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todos" | "login" | "note">("todos");
  const [rascunho, setRascunho] = useState<ConteudoDoItem | null>(null);
  const [conflito, setConflito] = useState(false);
  const [revelar, setRevelar] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [revisao, setRevisao] = useState(0);
  const recusarPasseAtual = useRef(aoRecusarPasse);
  recusarPasseAtual.current = aoRecusarPasse;
  const montada = useRef(true);
  const salvando = useRef(false);
  const pendente = useRef<{ operacao: Operacao; id: string; excluir: boolean } | null>(null);
  const [aguardaRecibo, setAguardaRecibo] = useState(false);
  const [pedeSenha, setPedeSenha] = useState(false);
  const [senhaDeNovo, setSenhaDeNovo] = useState("");
  const atual = itens.find((item) => item.id === selecionado);
  const conteudoAtual = atual?.conteudo;
  const mudou = () =>
    Boolean(
      rascunho &&
        (Object.keys(vazio) as (keyof ConteudoDoItem)[]).some(
          (campo) => rascunho[campo] !== (conteudoAtual ?? vazio)[campo],
        ),
    );
  edicao.current = () => mudou();
  useProtegerRascunho(() => mudou() || aguardaRecibo);
  useEffect(
    () => () => {
      edicao.current = () => false;
    },
    [edicao],
  );
  const [pergunta, setPergunta] = useState<
    { tipo: "trocar"; id: string | null; novo: boolean } | { tipo: "cancelar" | "excluir" } | null
  >(null);
  const foco = useFocoDaPergunta(pergunta !== null, undefined, enviando);
  const continuarRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pergunta) continuarRef.current?.focus();
  }, [pergunta]);

  useEffect(() => {
    montada.current = true;
    return () => {
      montada.current = false;
    };
  }, []);
  useEffect(() => {
    if (!revelar) return;
    const prazo = setTimeout(() => setRevelar(false), 30_000);
    return () => clearTimeout(prazo);
  }, [revelar]);
  useEffect(() => {
    void revisao;
    let ativa = true;
    const porta = criarOperacoesPrivadas(cliente.dados.conta);
    async function carregar() {
      setCarregando(true);
      setErro("");
      try {
        const lidos: Item[] = [];
        let after: string | null = null;
        const cursores = new Set<string>();
        do {
          const lerPagina = () =>
            porta.executar("listarItensDoCofre", {
              vault_id: aberto.cofre,
              generation: aberto.geracao,
              authorization: aberto.passe,
              ...(after && { after }),
            });
          let resposta: Awaited<ReturnType<typeof lerPagina>>;
          try {
            resposta = await lerPagina();
          } catch (falha) {
            if (!(falha instanceof FalhaDeDados) || falha.codigo !== "sem_permissao") throw falha;
            aberto.controle.signal.throwIfAborted();
            if (!ativa) return;
            try {
              const novo = await porta.executar("pedirPasseDoCofre", {
                vault_id: aberto.cofre,
                generation: aberto.geracao,
                proof: aberto.provaDoPasse,
              });
              aberto.controle.signal.throwIfAborted();
              if (!ativa) return;
              if (!novo.authorization) throw new Error("passe_invalido");
              aberto.passe = novo.authorization;
              resposta = await lerPagina();
            } catch (outraFalha) {
              if (
                ativa &&
                !aberto.controle.signal.aborted &&
                outraFalha instanceof FalhaDeDados &&
                outraFalha.codigo === "sem_permissao"
              )
                recusarPasseAtual.current();
              throw outraFalha;
            }
          }
          aberto.controle.signal.throwIfAborted();
          const lida = pagina.parse(resposta.data);
          for (const linha of lida.items) {
            let conteudo: ConteudoDoItem | null = null;
            try {
              conteudo = await decifrarItem(
                cliente.dados.conta,
                aberto.cofre,
                aberto.chave,
                linha.item_id,
                linha.version,
                linha.envelope,
              );
            } catch {
              // Um envelope danificado não impede abrir os demais.
            }
            aberto.controle.signal.throwIfAborted();
            lidos.push({
              id: linha.item_id,
              versao: linha.version,
              envelope: linha.envelope,
              conteudo,
            });
          }
          after = lida.after;
          if (after && cursores.has(after)) throw new Error("cursor_repetido");
          if (after) cursores.add(after);
        } while (after);
        if (ativa) setItens(lidos);
      } catch {
        if (ativa && !aberto.controle.signal.aborted)
          setErro("Não foi possível abrir os itens. Tente novamente.");
      } finally {
        if (ativa && !aberto.controle.signal.aborted) setCarregando(false);
      }
    }
    void carregar();
    return () => {
      ativa = false;
    };
    // A revisão só muda após um comando; a sessão aberta não muda nesta montagem.
  }, [aberto, cliente.dados.conta, revisao]);

  async function salvar(comoCopia = false, excluir = false) {
    excluir = pendente.current?.excluir ?? excluir;
    const conteudo = excluir ? atual?.conteudo : rascunho;
    if (!conteudo || salvando.current) return;
    salvando.current = true;
    setEnviando(true);
    const registro = comoCopia ? undefined : atual;
    const anterior = pendente.current;
    const id = anterior?.id ?? registro?.id ?? cliente.ids.novo();
    const versao = registro ? registro.versao + 1 : 1;
    setErro("");
    try {
      let operacao = anterior?.operacao;
      if (!operacao) {
        const envelope = await cifrarItem(
          cliente.dados.conta,
          aberto.cofre,
          aberto.chave,
          id,
          versao,
          conteudoDoItem.parse(conteudo),
        );
        aberto.controle.signal.throwIfAborted();
        const campos = {
          vault_id: aberto.cofre,
          generation: aberto.geracao,
          envelope,
          deleted: excluir,
        };
        const anteriores = registro && {
          vault_id: aberto.cofre,
          generation: aberto.geracao,
          envelope: registro.envelope,
          deleted: false,
        };
        const changes = Object.fromEntries(
          Object.entries(campos).map(([nome, next]) => [
            nome,
            anteriores ? { seen: anteriores[nome as keyof typeof anteriores], next } : { next },
          ]),
        );
        operacao = criarOperacao(
          {
            command: registro ? "editarItemDoCofre" : "criarItemDoCofre",
            entity_id: id,
            observed_version: registro?.versao ?? null,
            changes,
          },
          cliente,
        );
        pendente.current = { operacao, id, excluir };
      }
      const porta = criarOperacoesPrivadas(cliente.dados.conta);
      let recibo: Recibo;
      try {
        recibo = await porta.enviar({ ...operacao, authorization: aberto.passe });
      } catch (falha) {
        if (!(falha instanceof FalhaDeDados) || falha.codigo !== "sem_permissao") throw falha;
        try {
          const novo = await porta.executar("pedirPasseDoCofre", {
            vault_id: aberto.cofre,
            generation: aberto.geracao,
            proof: aberto.provaDoPasse,
          });
          aberto.controle.signal.throwIfAborted();
          if (!novo.authorization) throw new Error("passe_invalido");
          aberto.passe = novo.authorization;
          recibo = await porta.enviar({ ...operacao, authorization: novo.authorization });
        } catch (outraFalha) {
          if (outraFalha instanceof FalhaDeDados && outraFalha.codigo === "sem_permissao")
            aoRecusarPasse();
          if (
            !aberto.controle.signal.aborted &&
            !mensagemDaCota(outraFalha, cliente.relogio.agora())
          )
            setPedeSenha(true);
          throw outraFalha;
        }
      }
      aberto.controle.signal.throwIfAborted();
      pendente.current = null;
      setAguardaRecibo(false);
      if (recibo.result === "conflict") {
        if (!excluir) foco.voltarAoCampo();
        setConflito(!excluir);
        setErro(
          excluir
            ? "Este item mudou em outro aparelho. Atualize antes de excluir."
            : "Este item mudou em outro aparelho. Guarde sua edição como uma nova cópia.",
        );
        return;
      }
      if (recibo.result !== "applied") throw new Error("recusado");
      setConflito(false);
      setRascunho(null);
      setPedeSenha(false);
      setSelecionado(excluir ? null : id);
      setAviso(excluir ? "Item excluído." : "Item guardado.");
      setRevisao((anterior) => anterior + 1);
    } catch (falha) {
      if (!aberto.controle.signal.aborted) {
        if (!excluir) foco.voltarAoCampo();
        const cota = mensagemDaCota(falha, cliente.relogio.agora());
        if (cota) pendente.current = null;
        const incerto = Boolean(pendente.current);
        setAguardaRecibo(incerto);
        setErro(
          cota ??
            (incerto
              ? "Não recebemos o resultado. Tente novamente o mesmo envio."
              : "Não foi possível preparar o item."),
        );
      }
    } finally {
      salvando.current = false;
      if (!aberto.controle.signal.aborted) setEnviando(false);
    }
  }

  async function copiar(valor: string, tipo: "Usuário" | "Senha") {
    const copiado = tipo === "Senha" ? "copiada" : "copiado";
    try {
      const nativa = Boolean(
        (globalThis as { webkit?: { messageHandlers?: { ponte?: unknown } } }).webkit
          ?.messageHandlers?.ponte,
      );
      if (nativa) {
        await criarOperacoesPrivadas(cliente.dados.conta).executar("copiarNoCofre", {
          text: valor,
        });
        if (montada.current && !aberto.controle.signal.aborted)
          setAviso(`${tipo} ${copiado}. Some em 30 segundos.`);
        return;
      }
      await navigator.clipboard.writeText(valor);
      if (aberto.controle.signal.aborted) {
        try {
          if ((await navigator.clipboard.readText()) === valor)
            await navigator.clipboard.writeText("");
        } catch {
          /* A limpeza programada ainda tentará ao vencer o prazo. */
        }
      }
      if (montada.current && !aberto.controle.signal.aborted)
        setAviso(`${tipo} ${copiado}. Some em 30 segundos.`);
      // A limpeza continua depois de bloquear; não apaga algo que a pessoa copiou depois.
      setTimeout(async () => {
        try {
          if ((await navigator.clipboard.readText()) === valor)
            await navigator.clipboard.writeText("");
        } catch {
          aoAvisarCopia(`${tipo} ainda está ${copiado}. Copie outra coisa para apagar.`);
        }
      }, 30_000);
    } catch {
      setAviso("Não foi possível copiar.");
    }
  }

  function mudarItem(id: string | null, novo = false) {
    setRevelar(false);
    setSelecionado(id);
    setRascunho(novo ? { ...vazio } : null);
    setConflito(false);
    setErro("");
  }
  function trocarItem(id: string | null, novo = false) {
    if (aguardaRecibo || enviando || salvando.current) return;
    if (mudou()) setPergunta({ tipo: "trocar", id, novo });
    else mudarItem(id, novo);
  }
  function confirmar() {
    if (enviando || salvando.current) return;
    const decisao = pergunta;
    setPergunta(null);
    if (!decisao) return;
    if (decisao.tipo === "trocar") mudarItem(decisao.id, decisao.novo);
    else if (decisao.tipo === "excluir") void salvar(false, true);
    else {
      setRascunho(null);
      setConflito(false);
    }
  }

  return (
    <div className="cofre-aberto" ref={foco.regiao} onFocusCapture={foco.aoFocar}>
      {pergunta && (
        <PerguntaDeDescarte
          continuarRef={continuarRef}
          titulo={
            pergunta.tipo === "excluir"
              ? "Excluir este item?"
              : "Descartar a edição que ainda não foi salva?"
          }
          rotuloContinuar={pergunta.tipo === "excluir" ? "Cancelar" : "Continuar editando"}
          rotuloDescartar={pergunta.tipo === "excluir" ? "Excluir" : "Descartar alterações"}
          continuar={() =>
            foco.continuar(
              () => setPergunta(null),
              pergunta.tipo === "excluir" ? "cofre-excluir" : undefined,
            )
          }
          descartar={confirmar}
        />
      )}
      <section className="cofre-lista" aria-label="Itens privados" hidden={pergunta !== null}>
        <h2 className="cofre-lista-titulo">
          <Icone nome="cofre" tamanho={20} />
          Itens privados
        </h2>
        <Grupo className="cofre-filtros">
          <legend className="leitor">Filtrar itens</legend>
          {(
            [
              ["todos", "Todos"],
              ["login", "Logins"],
              ["note", "Notas seguras"],
            ] as const
          ).map(([id, texto]) => (
            <Botao
              key={id}
              variante="texto"
              aria-pressed={filtro === id}
              onClick={() => setFiltro(id)}
            >
              {texto}
            </Botao>
          ))}
        </Grupo>
        {carregando && <p role="status">Carregando itens…</p>}
        {!carregando && itens.length === 0 && <p>Ainda não há itens. Crie o primeiro.</p>}
        <ul>
          {itens
            .filter((item) => !item.conteudo || filtro === "todos" || item.conteudo.kind === filtro)
            .map((item) => (
              <li key={item.id}>
                <Botao
                  variante="texto"
                  className="cofre-item"
                  disabled={aguardaRecibo || enviando}
                  aria-label={
                    item.conteudo
                      ? `${item.conteudo.title || "Sem título"}, ${item.conteudo.kind === "login" ? "Login" : "Nota segura"}`
                      : "Item ilegível"
                  }
                  aria-pressed={selecionado === item.id}
                  onClick={() => trocarItem(item.id)}
                >
                  <span className="cofre-item-icone">
                    <Icone
                      nome={item.conteudo?.kind === "note" ? "nota" : "permissao"}
                      tamanho={20}
                    />
                  </span>
                  <span className="cofre-item-texto">
                    <span>
                      {item.conteudo ? item.conteudo.title || "Sem título" : "Item ilegível"}
                    </span>
                    {item.conteudo && (
                      <small>{item.conteudo.kind === "login" ? "Login" : "Nota segura"}</small>
                    )}
                  </span>
                  <Icone nome="avancar" tamanho={17} />
                </Botao>
              </li>
            ))}
        </ul>
        <Botao disabled={aguardaRecibo || enviando} onClick={() => trocarItem(null, true)}>
          Novo item
        </Botao>
        <p className="cofre-lista-protecao">
          <Icone nome="protecao" tamanho={20} />
          <span>O conteúdo é cifrado neste aparelho antes de sair.</span>
        </p>
      </section>
      <section className="cofre-detalhe" aria-label="Detalhe do item" hidden={pergunta !== null}>
        {rascunho ? (
          <>
            <h2>{atual ? "Editar item" : "Novo item"}</h2>
            <Grupo disabled={aguardaRecibo || enviando}>
              <legend>Dados do item</legend>
              <CampoEscolha
                id="cofre-tipo"
                rotulo="Tipo"
                value={rascunho.kind}
                onChange={(evento) =>
                  setRascunho({
                    ...rascunho,
                    kind: evento.target.value === "note" ? "note" : "login",
                  })
                }
              >
                <option value="login">Login</option>
                <option value="note">Nota segura</option>
              </CampoEscolha>
              <Campo
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                id="cofre-item-titulo"
                rotulo="Título"
                value={rascunho.title}
                onChange={(e) => setRascunho({ ...rascunho, title: e.target.value })}
              />
              {rascunho.kind === "login" ? (
                <>
                  <Campo
                    spellCheck={false}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    data-1p-ignore
                    data-lpignore="true"
                    data-bwignore
                    id="cofre-item-usuario"
                    rotulo="Usuário"
                    value={rascunho.username}
                    onChange={(e) => setRascunho({ ...rascunho, username: e.target.value })}
                  />
                  <Campo
                    spellCheck={false}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    data-1p-ignore
                    data-lpignore="true"
                    data-bwignore
                    id="cofre-item-senha"
                    rotulo="Senha"
                    type="password"
                    value={rascunho.password}
                    onChange={(e) => setRascunho({ ...rascunho, password: e.target.value })}
                  />
                  <Botao
                    variante="contorno"
                    onClick={() => {
                      const alfabeto =
                        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
                      const bytes = crypto.getRandomValues(new Uint8Array(24));
                      setRascunho({
                        ...rascunho,
                        password: Array.from(bytes, (byte) => alfabeto[byte & 63]).join(""),
                      });
                      bytes.fill(0);
                    }}
                  >
                    Gerar senha
                  </Botao>
                  <Campo
                    spellCheck={false}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    id="cofre-item-endereco"
                    rotulo="Endereço"
                    value={rascunho.url}
                    onChange={(e) => setRascunho({ ...rascunho, url: e.target.value })}
                  />
                </>
              ) : (
                <AreaDeTexto
                  spellCheck={false}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  id="cofre-item-nota"
                  rotulo="Nota"
                  rows={4}
                  value={rascunho.note}
                  onChange={(e) => setRascunho({ ...rascunho, note: e.target.value })}
                />
              )}
            </Grupo>
            <div className="cofre-acoes">
              <Botao
                variante="contorno"
                disabled={aguardaRecibo || enviando}
                onClick={() => {
                  if (enviando || salvando.current) return;
                  if (mudou()) setPergunta({ tipo: "cancelar" });
                  else {
                    setRascunho(null);
                    setConflito(false);
                  }
                }}
              >
                Cancelar
              </Botao>
              <Botao
                id="cofre-guardar"
                disabled={enviando || pedeSenha || !rascunho.title.trim()}
                onClick={() => void salvar(conflito)}
              >
                {aguardaRecibo ? "Tentar mesmo envio" : conflito ? "Guardar como cópia" : "Guardar"}
              </Botao>
            </div>
          </>
        ) : conteudoAtual ? (
          <>
            <div className="cofre-detalhe-cabecalho">
              <span className="cofre-detalhe-icone">
                <Icone nome={conteudoAtual.kind === "note" ? "nota" : "permissao"} tamanho={20} />
              </span>
              <div className="cofre-detalhe-identidade">
                <h2>{conteudoAtual.title}</h2>
                <p>{conteudoAtual.kind === "login" ? "Login" : "Nota segura"}</p>
              </div>
              <span className="cofre-desbloqueado">
                <Icone nome="permissao-aberta" tamanho={17} />
                Desbloqueado
              </span>
            </div>
            {conteudoAtual.kind === "login" ? (
              <>
                <div className="cofre-dado">
                  <div className="cofre-dado-texto">
                    <span>Usuário</span>
                    <strong>{conteudoAtual.username}</strong>
                  </div>
                  <Botao
                    variante="texto"
                    className="cofre-dado-acao"
                    onClick={() => void copiar(conteudoAtual.username, "Usuário")}
                  >
                    <Icone nome="copiar" tamanho={18} />
                    <span className="leitor">Copiar usuário</span>
                  </Botao>
                </div>
                <div className="cofre-dado">
                  <div className="cofre-dado-texto">
                    <span>Senha</span>
                    <strong>{revelar ? conteudoAtual.password : "••••••••"}</strong>
                  </div>
                  <div className="cofre-dado-acoes">
                    <Botao
                      variante="texto"
                      className="cofre-dado-acao"
                      onClick={() => setRevelar(!revelar)}
                    >
                      <Icone nome={revelar ? "eye-off" : "eye"} tamanho={18} />
                      <span className="leitor">{revelar ? "Ocultar senha" : "Mostrar senha"}</span>
                    </Botao>
                    <Botao
                      variante="texto"
                      className="cofre-dado-acao"
                      onClick={() => void copiar(conteudoAtual.password, "Senha")}
                    >
                      <Icone nome="copiar" tamanho={18} />
                      <span className="leitor">Copiar senha</span>
                    </Botao>
                  </div>
                </div>
                <div className="cofre-dado">
                  <div className="cofre-dado-texto">
                    <span>Endereço</span>
                    <strong>{conteudoAtual.url}</strong>
                  </div>
                  <Botao
                    variante="texto"
                    className="cofre-dado-acao"
                    onClick={() => {
                      try {
                        const url = new URL(conteudoAtual.url);
                        if (url.protocol === "https:")
                          window.open(url.href, "_blank", "noopener,noreferrer");
                        else setAviso("Só é possível abrir endereços https.");
                      } catch {
                        setAviso("Confira o endereço.");
                      }
                    }}
                  >
                    <Icone nome="abrir" tamanho={18} />
                    <span className="leitor">Abrir endereço</span>
                  </Botao>
                </div>
              </>
            ) : (
              <div className="cofre-dado">
                <div className="cofre-dado-texto">
                  <span>Nota</span>
                  <strong>{conteudoAtual.note}</strong>
                </div>
              </div>
            )}
            <div className="cofre-detalhe-protecao">
              <span>
                <Icone nome="relogio-leitura" tamanho={17} />
                Bloqueio após {minutosParaBloquear} minutos sem uso
              </span>
              <Botao variante="texto" onClick={aoAbrirProtecao}>
                Ver proteção
              </Botao>
            </div>
            <div className="cofre-acoes">
              <Botao
                disabled={aguardaRecibo || enviando || carregando}
                onClick={() => setRascunho({ ...conteudoAtual })}
              >
                Editar
              </Botao>
              <Botao
                id="cofre-excluir"
                variante="contorno"
                disabled={enviando || pedeSenha || carregando}
                onClick={() => {
                  if (aguardaRecibo) void salvar(false, true);
                  else setPergunta({ tipo: "excluir" });
                }}
              >
                {aguardaRecibo ? "Tentar mesmo envio" : "Excluir"}
              </Botao>
            </div>
          </>
        ) : atual ? (
          <>
            <h2>Item ilegível</h2>
            <p>Não foi possível abrir este item. Ele não pode ser editado aqui.</p>
          </>
        ) : (
          <>
            <h2>Selecione um item</h2>
            <p>Escolha um item da lista ou crie um novo.</p>
          </>
        )}
        {pedeSenha && (
          <div>
            <Campo
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              id="cofre-senha-renovar"
              rotulo="Senha do Cofre"
              type="password"
              value={senhaDeNovo}
              onChange={(e) => setSenhaDeNovo(e.target.value)}
            />
            <Botao
              disabled={!senhaDeNovo || enviando}
              onClick={() => {
                const digitada = senhaDeNovo;
                setSenhaDeNovo("");
                setEnviando(true);
                void reautenticar(digitada)
                  .then(() => {
                    setPedeSenha(false);
                    setEnviando(false);
                    void salvar();
                  })
                  .catch(() => {
                    if (aberto.controle.signal.aborted) return;
                    foco.voltarAoCampo();
                    setEnviando(false);
                    setErro(
                      "Não foi possível renovar o acesso. A edição continua aqui; confira a senha e tente de novo.",
                    );
                  });
              }}
            >
              Confirmar senha e tentar de novo
            </Botao>
          </div>
        )}
        {erro && (
          <p className="erro" role="alert">
            {erro}
          </p>
        )}
        {aviso && <p role="status">{aviso}</p>}
        {erro && !rascunho && (
          <Botao variante="contorno" onClick={() => setRevisao((n) => n + 1)}>
            Tentar de novo
          </Botao>
        )}
      </section>
    </div>
  );
}
