/** A página de um projeto: o que falta, as datas e as tarefas dele. */
import { useConsulta, useJanelaAberta } from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  Bloco,
  Botao,
  Esqueleto,
  Icone,
  TelaEstado,
} from "@app/ui";
import { type RefObject, useEffect, useRef, useState } from "react";
import { fraseDasCanceladas } from "../dominio.ts";
import {
  type JanelaDeRetorno,
  type ProjetoLido,
  type RetornoDeDelegacao,
  useHistoricoDeDelegacoes,
  useProjeto,
} from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { useArmazenamentoDaCapa, usePortaDaCapa } from "./imagem.tsx";
import { ItensLigados } from "./itens.tsx";
import { JanelaDaCapa } from "./janela-da-capa.tsx";
import { JanelaDeExclusao, JanelaDeLigar, JanelaDeNovaTarefa, JanelaDoNome } from "./janelas.tsx";
import { LinhaDeTarefa } from "./linhas.tsx";
import { useProjetosNoMac } from "./no-mac.tsx";
import { AvisoDeFalha, classeDaCor, FrenteDaPasta } from "./pecas.tsx";
import { diaPorExtenso } from "./textos.ts";
import { useAcoesDaTarefa } from "./usar-tarefas.ts";

type Janela = "nome" | "excluir" | "ligar" | "nova" | "capa";

export function PaginaDoProjeto({
  id,
  voltar,
  aoExcluir,
  proporCurso,
  Retorno,
}: {
  id: string;
  Retorno?: JanelaDeRetorno | undefined;
  voltar: () => void;
  aoExcluir: (projeto: { id: string; nome: string; version: number }) => void;
  proporCurso?: ((id: string, nome: string) => void) | undefined;
}) {
  const { lido, erro, reler } = useProjeto(id);
  const [janelaAberta, setJanelaAberta] = useState(false);
  const ultimo = useRef<{ id: string; lido: ProjetoLido } | null>(null);
  if (lido) ultimo.current = { id, lido };
  const exibido = lido ?? (janelaAberta && ultimo.current?.id === id ? ultimo.current.lido : lido);
  const titulo = useRef<HTMLHeadingElement>(null);
  const carregado = Boolean(lido);
  const foco = useProjetosNoMac()?.foco;
  useEffect(() => {
    if (carregado && (!foco || !document.activeElement?.closest(".projetos")))
      titulo.current?.focus();
  }, [carregado, foco]);
  if (!janelaAberta && (erro === "ausente" || lido === null))
    return (
      <TelaEstado
        titulo="Projeto não encontrado"
        descricao="Ele pode ter sido excluído."
        icone="pastas"
      >
        <Botao variante="suave" onClick={voltar}>
          Todos os projetos
        </Botao>
      </TelaEstado>
    );
  if (!exibido)
    return erro ? (
      <AvisoDeFalha texto="Não foi possível abrir o projeto." tentar={reler} />
    ) : (
      <Esqueleto rotulo="Abrindo o projeto…" />
    );
  return (
    <Aberto
      lido={exibido}
      desatualizado={Boolean(erro)}
      aoMudarJanela={setJanelaAberta}
      reler={reler}
      voltar={voltar}
      aoExcluir={aoExcluir}
      titulo={titulo}
      proporCurso={proporCurso}
      Retorno={Retorno}
    />
  );
}

function Aberto({
  lido,
  desatualizado,
  reler,
  voltar,
  aoExcluir,
  titulo,
  proporCurso,
  Retorno,
  aoMudarJanela,
}: {
  lido: ProjetoLido;
  aoMudarJanela: (aberta: boolean) => void;
  Retorno?: JanelaDeRetorno | undefined;
  desatualizado: boolean;
  reler: () => void;
  voltar: () => void;
  aoExcluir: (projeto: { id: string; nome: string; version: number }) => void;
  titulo: RefObject<HTMLHeadingElement | null>;
  proporCurso?: ((id: string, nome: string) => void) | undefined;
}) {
  const { projeto, tarefas, semProjeto, hoje } = lido;
  const local = useProjetosNoMac();
  const janela = useJanelaAberta<{ de: Janela; acionador: HTMLElement }>();
  const abrir = (de: Janela) => (evento: { currentTarget: HTMLElement }) => {
    aoMudarJanela(true);
    janela.abrir({ de, acionador: evento.currentTarget });
  };
  const { concluir, desligar, enviando, falha } = useAcoesDaTarefa(reler);
  const arquivo = useEnvio();
  const portaDaCapa = usePortaDaCapa();
  const haArmazenamento = useArmazenamentoDaCapa();
  async function removerCapa() {
    const mudancas = {
      cover_id: { seen: projeto.capa_id, next: null },
      ...(projeto.capa_pendente_id && {
        pending_cover_id: { seen: projeto.capa_pendente_id, next: null },
      }),
    };
    await arquivo.enviar({
      command: "alterarCapaDoProjeto",
      entity_id: projeto.id,
      observed_version: projeto.version,
      changes: mudancas,
    });
    reler();
  }
  async function arquivar() {
    await arquivo.enviar({
      command: projeto.arquivado ? "desarquivarProjeto" : "arquivarProjeto",
      entity_id: projeto.id,
      observed_version: projeto.version,
      changes: { archived: { seen: projeto.arquivado, next: !projeto.arquivado } },
    });
    reler();
  }
  const canceladas = fraseDasCanceladas(projeto.progresso);
  return (
    <>
      <header className="projetos-cabecalho">
        <div>
          <h1 ref={titulo} tabIndex={-1}>
            {projeto.nome}
          </h1>
          {!local && <p>Projetos</p>}
        </div>
        <AcaoDoCabecalho />
        {local?.retorno && (
          <Botao variante="texto" onClick={local.retorno.voltar}>
            {local.retorno.rotulo}
          </Botao>
        )}
        {!projeto.arquivado && (
          <Botao onClick={abrir("nova")}>
            <Icone nome="mais" tamanho={16} />
            Nova tarefa
          </Botao>
        )}
      </header>
      {desatualizado && <AvisoDeFalha texto="Não foi possível atualizar." tentar={reler} />}
      <div className="projetos-pagina">
        <section className="bloco projetos-resumo" aria-label="Resumo do projeto">
          <Botao variante="texto" className="projetos-voltar" onClick={voltar}>
            {local ? "Todos os projetos" : "‹ Todos os projetos"}
          </Botao>
          <div
            className={`projetos-pasta projetos-pasta--resumo ${classeDaCor(projeto.id)}`}
            data-arquivada={projeto.arquivado || undefined}
          >
            <FrenteDaPasta projeto={projeto} />
          </div>
          <div className="projetos-detalhes">
            {projeto.descricao && <p className="projetos-descricao">{projeto.descricao}</p>}
            {canceladas && <p className="projetos-nota">{canceladas}</p>}
            {projeto.arquivado && <p role="status">Arquivado. As tarefas continuam onde estão.</p>}
            <dl className="projetos-datas">
              <dt>Início</dt>
              <dd>{diaPorExtenso(projeto.inicio)}</dd>
              <dt>Próxima entrega</dt>
              <dd>{projeto.proxima ? diaPorExtenso(projeto.proxima) : "Sem prazo"}</dd>
              {!local && <Responsavel />}
            </dl>
          </div>
          <div className="projetos-acoes">
            {!projeto.arquivado && (local || haArmazenamento) && (
              <Botao
                variante="suave"
                onClick={abrir("capa")}
                disabled={(!local && !portaDaCapa) || arquivo.enviando}
              >
                Escolher capa
              </Botao>
            )}
            {!local && !projeto.arquivado && projeto.capa_id && (
              <Botao
                variante="texto"
                onClick={() => void removerCapa()}
                disabled={arquivo.enviando}
              >
                {projeto.cena ? "Remover foto guardada" : "Remover capa"}
              </Botao>
            )}
            <Botao variante="suave" onClick={abrir("nome")}>
              Editar projeto
            </Botao>
            <Botao variante="suave" disabled={arquivo.enviando} onClick={() => void arquivar()}>
              {projeto.arquivado ? "Desarquivar" : "Arquivar"}
            </Botao>
            <Botao variante="texto" onClick={abrir("excluir")}>
              Excluir
            </Botao>
            {proporCurso && !projeto.arquivado && projeto.progresso.base !== "aulas" && (
              <Botao variante="suave" onClick={() => proporCurso(projeto.id, projeto.nome)}>
                Adicionar curso
              </Botao>
            )}
          </div>
          {arquivo.falha && (
            <p role="alert" className="erro">
              {arquivo.falha}
            </p>
          )}
        </section>
        <div className="projetos-conteudo">
          <Bloco titulo="Tarefas do projeto" icone="tarefas" className="projetos-tarefas">
            {tarefas.length === 0 ? (
              <p className="projetos-vazio">Nenhuma tarefa neste projeto.</p>
            ) : (
              <ul className="projetos-linhas">
                {tarefas.map((tarefa) => (
                  <LinhaDeTarefa
                    key={tarefa.id}
                    tarefa={tarefa}
                    hoje={hoje}
                    ocupada={enviando}
                    concluir={(alvo) => void concluir(alvo)}
                    desligar={(alvo) => void desligar(alvo, projeto.id)}
                  />
                ))}
              </ul>
            )}
            {falha && (
              <p role="alert" className="erro">
                {falha}
              </p>
            )}
            {!projeto.arquivado && (
              <Botao variante="texto" className="projetos-adicionar" onClick={abrir("ligar")}>
                <Icone nome="mais" tamanho={16} />
                Adicionar tarefa
              </Botao>
            )}
          </Bloco>
          <ItensLigados projeto={projeto.id} arquivado={projeto.arquivado} />
        </div>
      </div>

      {!local && lido.indisponiveis?.includes("clickup") && (
        <p role="status">ClickUp indisponível</p>
      )}
      {!local && <HistoricoDeDelegacoes key={projeto.id} projeto={projeto.id} Retorno={Retorno} />}
      {janela.montar((aberta, fechar) => {
        const encerrar = () => {
          fechar();
          aoMudarJanela(false);
        };
        return (
          <>
            {aberta.de === "capa" && (
              <JanelaDaCapa
                projeto={projeto}
                acionador={aberta.acionador}
                fechar={encerrar}
                reler={reler}
              />
            )}
            {aberta.de === "nome" && (
              <JanelaDoNome
                projeto={projeto}
                acionador={aberta.acionador}
                aoFechar={encerrar}
                aoSalvar={reler}
              />
            )}
            {aberta.de === "excluir" && (
              <JanelaDeExclusao
                projeto={projeto}
                ligadas={tarefas.length}
                acionador={aberta.acionador}
                aoFechar={encerrar}
                aoExcluir={(version) => aoExcluir({ id: projeto.id, nome: projeto.nome, version })}
              />
            )}
            {aberta.de === "ligar" && (
              <JanelaDeLigar
                projeto={projeto.id}
                tarefas={semProjeto}
                acionador={aberta.acionador}
                aoFechar={encerrar}
                aoLigar={reler}
              />
            )}
            {aberta.de === "nova" && (
              <JanelaDeNovaTarefa
                projeto={projeto.id}
                acionador={aberta.acionador}
                aoFechar={encerrar}
                aoCriar={reler}
              />
            )}
          </>
        );
      })}
    </>
  );
}

/** A consulta confere a origem antes de devolver nomes e link. */
function HistoricoDeDelegacoes({
  projeto,
  Retorno,
}: {
  projeto: string;
  Retorno?: JanelaDeRetorno | undefined;
}) {
  const [retorno, definirRetorno] = useState<RetornoDeDelegacao | null>(null);
  const [cursores, definirCursores] = useState<(string | null)[]>([null]);
  const { lido, erro, causa, reler } = useHistoricoDeDelegacoes(projeto, cursores.at(-1) ?? null);
  return (
    <Bloco titulo="Delegações" icone="tarefas">
      {erro && (
        <AvisoDeFalha
          texto={avisoSemServico(
            "Não foi possível carregar as delegações. Confira a conexão.",
            causa,
          )}
          tentar={reler}
        />
      )}
      {!lido && !erro && <Esqueleto rotulo="Carregando delegações…" />}
      {lido &&
        (lido.itens.length ? (
          <ul>
            {lido.itens.map((item) => (
              <li key={item.id}>
                Delegada em {diaPorExtenso(item.dia)}
                {item.pessoas && <> para {item.pessoas.join(", ")}</>}
                {item.naoConferido && <> · Não conferido agora</>}
                {item.retorno && Retorno && (
                  <Botao variante="texto" onClick={() => definirRetorno(item.retorno ?? null)}>
                    Trazer de volta
                  </Botao>
                )}
                {item.url && (
                  <>
                    {" "}
                    ·{" "}
                    <a href={item.url} target="_blank" rel="noopener noreferrer">
                      Abrir no ClickUp
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>Nenhuma delegação neste projeto.</p>
        ))}
      {retorno && Retorno && (
        <Retorno retorno={retorno} aoMudar={reler} aoFechar={() => definirRetorno(null)} />
      )}
      {cursores.length > 1 && (
        <Botao variante="texto" onClick={() => definirCursores(cursores.slice(0, -1))}>
          Mais recentes
        </Botao>
      )}
      {lido?.continuar && (
        <Botao variante="texto" onClick={() => definirCursores([...cursores, lido.continuar])}>
          Mais antigas
        </Botao>
      )}
    </Bloco>
  );
}

function Responsavel() {
  const perfil = useConsulta<{ name: string }>("perfilDaConta", {
    validade: 60_000,
    mudaComDia: false,
  });
  const conta = useConsulta<{ nome: string }>("minhaConta", {
    validade: 60_000,
    mudaComDia: false,
  });
  const responsavel = perfil.dados?.name ?? conta.dados?.nome;
  return responsavel ? (
    <>
      <dt>Responsável</dt>
      <dd>{responsavel}</dd>
    </>
  ) : null;
}
