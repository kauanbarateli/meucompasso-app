/** A tela Projetos: os cartões em andamento, as próximas entregas e a página de cada um. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone, TelaEstado } from "@app/ui";
import { type ComponentType, useEffect, useState } from "react";
import { fraseDoProgresso } from "../dominio.ts";
import { type ProjetosLidos, useProjetos } from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { JanelaDoNome } from "./janelas.tsx";
import { LinhaDeTarefa } from "./linhas.tsx";
import { PaginaDoProjeto } from "./pagina.tsx";
import { AvisoDeFalha, Cartao } from "./pecas.tsx";
import { contagemDeProjetos } from "./textos.ts";
import { useAcoesDaTarefa } from "./usar-tarefas.ts";

export const ENDERECO = "/projetos";

const noEndereco = () =>
  typeof location === "undefined" ? null : new URLSearchParams(location.search).get("projeto");

/** O endereço guarda só o identificador do projeto aberto. */
function useProjetoAberto() {
  const [aberto, setAberto] = useState<string | null>(null);
  useEffect(() => {
    const ler = () => setAberto(noEndereco());
    ler();
    window.addEventListener("popstate", ler);
    return () => window.removeEventListener("popstate", ler);
  }, []);
  function abrir(id: string | null) {
    history.pushState(history.state, "", id ? `${ENDERECO}?projeto=${id}` : ENDERECO);
    setAberto(id);
  }
  return { aberto, abrir };
}

interface Excluido {
  id: string;
  nome: string;
  version: number;
}

export type PropostaDeEstudos = ComponentType<{
  projeto: string | null;
  nomeInicial: string;
  aoFechar: () => void;
  aoCriar: (id: string | null) => void;
}>;

export function TelaProjetos({ Proposta }: { Proposta?: PropostaDeEstudos } = {}) {
  const { aberto, abrir } = useProjetoAberto();
  const [excluido, setExcluido] = useState<Excluido | null>(null);
  const [proposta, setProposta] = useState<{ projeto: string; nome: string } | null>(null);
  const [revisao, setRevisao] = useState(0);
  const { enviar, enviando, falha } = useEnvio();
  async function desfazer() {
    if (!excluido) return;
    const recibo = await enviar({
      command: "restaurarProjeto",
      entity_id: excluido.id,
      observed_version: excluido.version,
      changes: { deleted: { seen: true, next: false } },
    });
    if (recibo) setExcluido(null);
  }
  return (
    <div className="projetos">
      {aberto ? (
        <PaginaDoProjeto
          key={`${aberto}-${revisao}`}
          id={aberto}
          proporCurso={Proposta ? (id, nome) => setProposta({ projeto: id, nome }) : undefined}
          voltar={() => abrir(null)}
          aoExcluir={(projeto) => {
            setExcluido(projeto);
            abrir(null);
          }}
        />
      ) : (
        <Todos
          abrir={abrir}
          permiteEstudos={!!Proposta}
          aoCriar={(id, nome, estudos) => {
            abrir(id);
            if (estudos && Proposta) setProposta({ projeto: id, nome });
          }}
        />
      )}
      {proposta && Proposta && (
        <Proposta
          projeto={proposta.projeto}
          nomeInicial={proposta.nome}
          aoFechar={() => setProposta(null)}
          aoCriar={() => {
            setProposta(null);
            setRevisao((atual) => atual + 1);
          }}
        />
      )}
      <div role="status" className="projetos-desfazer">
        {excluido && (
          <>
            <span>Projeto “{excluido.nome}” excluído.</span>
            <Botao variante="suave" disabled={enviando} onClick={() => void desfazer()}>
              Desfazer
            </Botao>
            <Botao
              variante="texto"
              className="botao-icone"
              aria-label="Dispensar"
              onClick={() => setExcluido(null)}
            >
              <Icone nome="fechar" />
            </Botao>
            {falha && <span className="erro">{falha}</span>}
          </>
        )}
      </div>
    </div>
  );
}

function Todos({
  abrir,
  permiteEstudos,
  aoCriar,
}: {
  abrir: (id: string) => void;
  permiteEstudos: boolean;
  aoCriar: (id: string, nome: string, estudos: boolean) => void;
}) {
  const { dados, erro, tentarDeNovo } = useProjetos();
  const [novo, setNovo] = useState<HTMLElement | null>(null);
  const semPermissao = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  if (!dados) {
    if (semPermissao)
      return (
        <TelaEstado
          titulo="Sem permissão"
          descricao="Esta conta não pode ver os projetos aqui."
          icone="permissao"
        />
      );
    return erro ? (
      <AvisoDeFalha texto={erro.message} tentar={() => void tentarDeNovo()} />
    ) : (
      <Esqueleto rotulo="Carregando projetos…" />
    );
  }
  return (
    <>
      <header className="projetos-cabecalho">
        <div>
          <h1>Projetos</h1>
          <p>Trabalho e estudos</p>
        </div>
        <Botao data-comando="projetos.novo" onClick={(evento) => setNovo(evento.currentTarget)}>
          <Icone nome="mais" tamanho={16} />
          Novo projeto
        </Botao>
      </header>
      {erro && (
        <AvisoDeFalha texto="Não foi possível atualizar." tentar={() => void tentarDeNovo()} />
      )}
      <Lidos dados={dados} abrir={abrir} reler={() => void tentarDeNovo()} />
      {novo && (
        <JanelaDoNome
          projeto={null}
          acionador={novo}
          aoFechar={() => setNovo(null)}
          aoSalvar={aoCriar}
          permiteEstudos={permiteEstudos}
        />
      )}
    </>
  );
}

function Lidos({
  dados,
  abrir,
  reler,
}: {
  dados: ProjetosLidos;
  abrir: (id: string) => void;
  reler: () => void;
}) {
  const { navegacao } = useCliente();
  const [pastaAberta, definirPastaAberta] = useState<string | null>(null);
  const { concluir, enviando, falha } = useAcoesDaTarefa(() => {});
  const arquivo = useEnvio();
  async function restaurar(id: string, version: number) {
    const recibo = await arquivo.enviar({
      command: "desarquivarProjeto",
      entity_id: id,
      observed_version: version,
      changes: { archived: { seen: true, next: false } },
    });
    if (recibo) reler();
  }
  const ativos = dados.projetos.filter((projeto) => !projeto.arquivado);
  const arquivados = dados.projetos.filter((projeto) => projeto.arquivado);
  return (
    <div className="projetos-blocos">
      <Bloco
        titulo="Em andamento"
        icone="pastas"
        acao={<span className="projetos-contagem">{contagemDeProjetos(ativos.length)}</span>}
      >
        {ativos.length === 0 ? (
          <p className="projetos-vazio">
            Nenhum projeto em andamento. Crie um para juntar as tarefas e ver quanto falta.
          </p>
        ) : (
          <ul className="projetos-cartoes">
            {ativos.map((projeto) => (
              <li key={projeto.id}>
                <Cartao
                  projeto={projeto}
                  aoAbrir={abrir}
                  aberto={pastaAberta === projeto.id}
                  alternar={() =>
                    definirPastaAberta((atual) => (atual === projeto.id ? null : projeto.id))
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </Bloco>
      <Bloco
        titulo="Próximas entregas"
        icone="lista-simples"
        acao={
          <Botao
            variante="suave"
            className="botao-icone"
            aria-label="Ver todas as tarefas"
            onClick={() => navegacao.irPara("/tarefas")}
          >
            <Icone nome="seta-diagonal" tamanho={17} />
          </Botao>
        }
      >
        {dados.entregas.length === 0 ? (
          <p className="projetos-vazio">Nenhuma entrega com prazo nos projetos.</p>
        ) : (
          <ul className="projetos-linhas">
            {dados.entregas.map((entrega) => (
              <LinhaDeTarefa
                key={entrega.id}
                tarefa={entrega}
                hoje={dados.hoje}
                legenda={entrega.nomeDoProjeto}
                ocupada={enviando}
                concluir={(alvo) => void concluir(alvo)}
              />
            ))}
          </ul>
        )}
        {falha && (
          <p role="alert" className="erro">
            {falha}
          </p>
        )}
      </Bloco>
      {arquivados.length > 0 && (
        <Bloco titulo="Arquivados" icone="pasta">
          <ul className="projetos-arquivados">
            {arquivados.map((projeto) => (
              <li key={projeto.id}>
                <Botao variante="texto" onClick={() => abrir(projeto.id)}>
                  {projeto.nome}
                </Botao>
                <span>Arquivada · {fraseDoProgresso(projeto.progresso)}</span>
                <Botao
                  variante="suave"
                  disabled={arquivo.enviando}
                  onClick={() => void restaurar(projeto.id, projeto.version)}
                >
                  Restaurar
                </Botao>
              </li>
            ))}
          </ul>
          {arquivo.falha && (
            <p role="alert" className="erro">
              {arquivo.falha}
            </p>
          )}
        </Bloco>
      )}
    </div>
  );
}
