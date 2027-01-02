"use client";

import { useCliente } from "@app/cliente/interface";
import { avisoSemServico, Botao, Campo, Icone, Lista, Selecao } from "@app/ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { prepararResposta } from "../dominio.ts";
import { ComporGmail } from "./compor-gmail.tsx";
import "./gmail.css";

type Anexo = {
  id: string;
  nome: string;
  tipo: string;
  tamanho: number;
  linkDoDrive: string | null;
};
type Resumo = { id: string; assunto: string; remetente: string; data: string; anexos: Anexo[] };
type Resultado = {
  disponivel: boolean;
  somente_leitura?: boolean;
  envio_simulado?: boolean;
  resultados: {
    conta: string;
    nome: string;
    mensagens: Resumo[];
    envio_autorizado?: boolean;
    falha: "sem_permissao" | "indisponivel" | "reconectar" | "api_desativada" | null;
    /** A pesquisa mostra só as mais recentes. */
    cortada?: boolean;
  }[];
};
type Mensagem = {
  resposta?: {
    conversa: string;
    messageId: string;
    referencias: string[];
    replyTo: string[];
    from: string;
    to: string[];
    cc: string[];
  };
  assunto: string;
  remetente: string;
  data: string;
  documento: string;
  links: string[];
  anexos: Anexo[];
};

/** Nada é guardado em armazenamento do navegador: o estado vive só enquanto a tela está aberta. */
export function PesquisaGmail({
  autorizarEnvio,
  aoCompor,
}: {
  autorizarEnvio?: ((conexao: string) => Promise<void>) | undefined;
  aoCompor?: ((aberta: boolean) => void) | undefined;
}) {
  const { dados } = useCliente();
  const id = useId();
  const [aberta, abrir] = useState(false);
  const [texto, mudarTexto] = useState("");
  const [remetente, mudarRemetente] = useState("");
  const [depois, mudarDepois] = useState("");
  const [antes, mudarAntes] = useState("");
  const [comAnexo, mudarComAnexo] = useState(false);
  const [contas, mudarContas] = useState<string[]>([]);
  const [disponiveis, mudarDisponiveis] = useState<
    {
      conta: string;
      nome: string;
      envioAutorizado: boolean;
      falha: Resultado["resultados"][number]["falha"];
    }[]
  >([]);
  const [visivel, mudarVisivel] = useState<boolean | null>(null);
  const [temRascunhos, mudarTemRascunhos] = useState(false);
  const geracao = useRef(0);
  const [resultado, mudarResultado] = useState<Resultado | null>(null);
  const [disponivel, mudarDisponivel] = useState<boolean | null>(null);
  const [mensagem, mudarMensagem] = useState<Mensagem | null>(null);
  const [contaDaMensagem, mudarContaDaMensagem] = useState<string | null>(null);
  const [composicao, definirComposicao] = useState<null | "nova" | "responder" | "todos">(null);
  function mudarComposicao(valor: null | "nova" | "responder" | "todos") {
    aoCompor?.(valor !== null);
    definirComposicao(valor);
  }
  const [somenteLeitura, mudarSomenteLeitura] = useState(false);
  const [envioSimulado, mudarEnvioSimulado] = useState(false);
  const [erro, mudarErro] = useState<string | null>(null);
  const [ocupado, mudarOcupado] = useState(false);
  useEffect(() => {
    let ativa = true;
    void dados
      .consultar("pesquisarGmail", { listar: "true" }, { somenteServico: true })
      .then(async (resposta) => {
        const disponivel = (resposta as Resultado).disponivel;
        if (!disponivel) {
          const rascunhos = await dados
            .consultar("rascunhosGmail", {}, { somenteServico: true })
            .catch(() => []);
          if (ativa) mudarTemRascunhos((rascunhos as unknown[]).length > 0);
        }
        if (ativa) mudarVisivel(disponivel);
      })
      .catch(() => {
        if (ativa) mudarVisivel(true);
      });
    return () => {
      ativa = false;
    };
  }, [dados]);
  async function abrirPesquisa() {
    abrir(true);
    const chamada = ++geracao.current;
    mudarOcupado(true);
    mudarErro(null);
    try {
      const resposta = (await dados.consultar(
        "pesquisarGmail",
        { listar: "true" },
        { somenteServico: true },
      )) as Resultado;
      if (chamada !== geracao.current) return;
      mudarDisponivel(resposta.disponivel);
      mudarSomenteLeitura(resposta.somente_leitura === true);
      mudarEnvioSimulado(resposta.envio_simulado === true);
      mudarDisponiveis(
        resposta.resultados.map(({ conta, nome, falha, envio_autorizado }) => ({
          conta,
          nome,
          falha,
          envioAutorizado: envio_autorizado === true,
        })),
      );
      mudarContas(resposta.resultados.map(({ conta }) => conta));
    } catch (causa) {
      if (chamada === geracao.current)
        mudarErro(
          avisoSemServico(
            "Não foi possível carregar as contas. Confira a conexão e tente de novo.",
            causa,
          ),
        );
    } finally {
      if (chamada === geracao.current) mudarOcupado(false);
    }
  }
  async function pesquisar(evento: FormEvent) {
    evento.preventDefault();
    const chamada = ++geracao.current;
    mudarOcupado(true);
    mudarErro(null);
    mudarMensagem(null);
    try {
      const params = {
        ...(texto.trim() && { texto: texto.trim() }),
        ...(remetente.trim() && { remetente: remetente.trim() }),
        ...(depois && { depois }),
        ...(antes && { antes }),
        ...(comAnexo && { comAnexo: "true" }),
        ...(contas.length && { contas: contas.join(",") }),
      };
      const resposta = (await dados.consultar("pesquisarGmail", params, {
        somenteServico: true,
      })) as Resultado;
      if (chamada !== geracao.current) return;
      mudarResultado(resposta);
    } catch (causa) {
      if (chamada === geracao.current)
        mudarErro(
          avisoSemServico("Não foi possível pesquisar. Confira a conexão e tente de novo.", causa),
        );
    } finally {
      if (chamada === geracao.current) mudarOcupado(false);
    }
  }
  async function ler(conta: string, idMensagem: string) {
    const chamada = ++geracao.current;
    mudarOcupado(true);
    mudarErro(null);
    mudarMensagem(null);
    try {
      const resposta = (await dados.consultar(
        "mensagemGmail",
        { conta, mensagem: idMensagem },
        { somenteServico: true },
      )) as Mensagem;
      if (chamada === geracao.current) {
        mudarMensagem(resposta);
        mudarContaDaMensagem(conta);
      }
    } catch {
      if (chamada === geracao.current)
        mudarErro("Não foi possível abrir esta mensagem. Tente de novo.");
    } finally {
      if (chamada === geracao.current) mudarOcupado(false);
    }
  }
  function fechar() {
    geracao.current += 1;
    mudarOcupado(false);
    mudarDisponiveis([]);
    mudarDisponivel(null);
    abrir(false);
    mudarResultado(null);
    mudarMensagem(null);
    mudarContaDaMensagem(null);
    mudarComposicao(null);
    mudarTexto("");
    mudarRemetente("");
    mudarDepois("");
    mudarAntes("");
    mudarContas([]);
    mudarComAnexo(false);
    mudarErro(null);
  }
  if (composicao) {
    const meta = mensagem?.resposta;
    const conta = contaDaMensagem ?? disponiveis[0]?.conta ?? "";
    const nome = disponiveis.find((item) => item.conta === conta)?.nome ?? "";
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nome) ? nome : null;
    const resposta = meta ? prepararResposta(meta, email, composicao === "todos") : null;
    const inicial =
      composicao !== "nova" && mensagem && meta
        ? {
            connection: conta,
            to: resposta?.para ?? [],
            cc: resposta?.cc ?? [],
            subject: /^re:/i.test(mensagem.assunto) ? mensagem.assunto : `Re: ${mensagem.assunto}`,
            body: "",
            attachments: [],
            thread: meta.conversa,
            message_id: meta.messageId,
            references: meta.referencias,
          }
        : undefined;
    return (
      <ComporGmail
        contas={disponiveis}
        autorizarEnvio={autorizarEnvio}
        simulado={envioSimulado}
        {...(inicial && { inicial })}
        aoFechar={() => {
          mudarComposicao(null);
          if (visivel === false) {
            mudarVisivel(null);
            void dados
              .consultar("rascunhosGmail", {}, { somenteServico: true })
              .then((itens) => mudarTemRascunhos((itens as unknown[]).length > 0))
              .catch(() => mudarTemRascunhos(false))
              .finally(() => mudarVisivel(false));
          }
        }}
      />
    );
  }
  if (visivel === null) return null;
  if (!visivel)
    return temRascunhos ? (
      <Botao variante="contorno" onClick={() => mudarComposicao("nova")}>
        <Icone nome="mail" tamanho={16} />
        Rascunhos do Gmail
      </Botao>
    ) : null;
  if (!aberta)
    return (
      <Botao variante="contorno" className="drive-gmail" onClick={() => void abrirPesquisa()}>
        <Icone nome="mail" tamanho={16} />
        Pesquisar no Gmail
      </Botao>
    );
  return (
    <section className="drive-gmail-painel" aria-labelledby={`${id}-titulo`}>
      <div className="gmail-titulo">
        <Icone nome="mail" />
        <h2 id={`${id}-titulo`}>Pesquisar no Gmail</h2>
      </div>
      <p>
        O acesso ao Gmail é restrito. Autorize cada conta em Ajustes, Contas e conexões. Nada é
        indexado nem guardado aqui.
      </p>
      {!somenteLeitura && (
        <div className="gmail-acoes">
          <Botao variante="contorno" disabled={!disponivel} onClick={() => mudarComposicao("nova")}>
            Escrever mensagem
          </Botao>
        </div>
      )}
      <form className="gmail-pesquisa" onSubmit={pesquisar}>
        <div className="gmail-campos">
          <Campo
            id={`${id}-texto`}
            rotulo="Texto"
            value={texto}
            maxLength={200}
            autoComplete="off"
            onChange={(e) => mudarTexto(e.currentTarget.value)}
          />
          <Campo
            id={`${id}-remetente`}
            rotulo="Remetente"
            value={remetente}
            maxLength={254}
            autoComplete="off"
            onChange={(e) => mudarRemetente(e.currentTarget.value)}
          />
          <Campo
            id={`${id}-depois`}
            rotulo="A partir de"
            type="date"
            value={depois}
            onChange={(e) => mudarDepois(e.currentTarget.value)}
          />
          <Campo
            id={`${id}-antes`}
            rotulo="Até"
            type="date"
            value={antes}
            onChange={(e) => mudarAntes(e.currentTarget.value)}
          />
        </div>
        <Selecao
          rotulo="Somente com anexo"
          checked={comAnexo}
          onChange={(e) => mudarComAnexo(e.currentTarget.checked)}
        />
        {disponiveis.length > 0 && (
          <fieldset className="gmail-grupo">
            <legend>Contas para pesquisar</legend>
            {disponiveis.map((conta) => (
              <Selecao
                key={conta.conta}
                rotulo={
                  conta.falha === "reconectar" ? `${conta.nome} · Precisa reconectar` : conta.nome
                }
                checked={contas.includes(conta.conta)}
                onChange={(e) => {
                  const marcada = e.currentTarget.checked;
                  mudarContas((atuais) =>
                    marcada ? [...atuais, conta.conta] : atuais.filter((x) => x !== conta.conta),
                  );
                }}
              />
            ))}
          </fieldset>
        )}
        <div className="gmail-acoes">
          <Botao type="submit" disabled={ocupado || disponivel !== true || contas.length === 0}>
            Pesquisar
          </Botao>
          <Botao type="button" variante="contorno" onClick={fechar}>
            Fechar
          </Botao>
        </div>
      </form>
      {ocupado && <p role="status">Consultando contas…</p>}
      {disponivel === false && (
        <p role="status">A pesquisa no Gmail está desativada nesta configuração.</p>
      )}
      {disponivel && !disponiveis.length && (
        <p role="status">Nenhuma conta Google disponível. Conecte uma conta em Ajustes.</p>
      )}
      {erro && <p role="alert">{erro}</p>}
      {resultado && !resultado.disponivel && (
        <p role="status">A pesquisa no Gmail está desativada nesta configuração.</p>
      )}
      {resultado?.disponivel && !resultado.resultados.length && (
        <p role="status">Nenhuma conta Google disponível. Conecte uma conta em Ajustes.</p>
      )}
      {resultado?.resultados.map((conta) => (
        <section className="gmail-conta" key={conta.conta}>
          <h3>Gmail · {conta.nome}</h3>
          {conta.falha && (
            <p role="status">
              {conta.falha === "sem_permissao"
                ? "Autorize o Gmail para esta conta em Ajustes."
                : conta.falha === "reconectar"
                  ? "Reconecte esta conta em Ajustes."
                  : conta.falha === "api_desativada"
                    ? "A API do Gmail não está ativada no seu projeto do Google. Ative-a lá e pesquise de novo."
                    : "Esta conta está indisponível. As outras continuam disponíveis."}
            </p>
          )}
          {!conta.falha && !conta.mensagens.length && <p>Nenhuma mensagem encontrada.</p>}
          {conta.cortada && (
            <p>Aparecem as mensagens mais recentes. Refine a pesquisa para ver outras.</p>
          )}
          <Lista className="gmail-linhas gmail-mensagens" compacta>
            {conta.mensagens.map((item) => (
              <li key={item.id}>
                <Icone nome="mail" tamanho={18} />
                <div>
                  <Botao
                    variante="texto"
                    disabled={ocupado}
                    onClick={() => void ler(conta.conta, item.id)}
                  >
                    {item.assunto || "Sem assunto"}
                  </Botao>
                  <span>
                    {item.remetente} · {item.data}
                    {item.anexos.length > 0 && " · Com anexo"}
                  </span>
                </div>
                <Icone nome="avancar" tamanho={16} />
              </li>
            ))}
          </Lista>
        </section>
      ))}
      {mensagem && (
        <section className="gmail-mensagem" aria-label="Mensagem">
          <div className="gmail-mensagem-cabecalho">
            <div>
              <h3>{mensagem.assunto || "Sem assunto"}</h3>
              <p>Gmail · {mensagem.data}</p>
            </div>
            {mensagem.resposta && (
              <div className="gmail-acoes">
                <Botao variante="contorno" onClick={() => mudarComposicao("responder")}>
                  Responder
                </Botao>
                <Botao variante="contorno" onClick={() => mudarComposicao("todos")}>
                  Responder a todos
                </Botao>
              </div>
            )}
          </div>
          <div className="gmail-carta">
            <p className="gmail-remetente">{mensagem.remetente}</p>
            <h4>Conteúdo da mensagem</h4>
            <pre className="gmail-corpo">{mensagem.documento}</pre>
            {mensagem.links.length > 0 && (
              <>
                <h4>Destinos da mensagem</h4>
                <Lista className="gmail-linhas" compacta>
                  {mensagem.links.map((link) => (
                    <li key={link}>
                      <a href={link} target="_blank" rel="noopener noreferrer">
                        {link}
                      </a>
                    </li>
                  ))}
                </Lista>
              </>
            )}
            {mensagem.anexos.length > 0 && (
              <>
                <h4>Anexos</h4>
                <p>Guardar anexo ainda não está disponível.</p>
                <Lista className="gmail-linhas" compacta>
                  {mensagem.anexos.map((anexo) => (
                    <li key={anexo.id}>
                      {anexo.nome} · {anexo.tipo}
                    </li>
                  ))}
                </Lista>
              </>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
