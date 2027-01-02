/** "Itens ligados": o que o projeto reúne, por tipo, com o caminho até o original. */
import { useJanelaAberta } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone, type NomeIcone, tituloSemServico } from "@app/ui";
import { useState } from "react";
import { useAbrirDestino } from "./abrir.ts";
import { type GrupoDeItens, type ItemLigado, useItens } from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { JanelaDeVincular } from "./janela-de-vincular.tsx";
import { useProjetosNoMac, useRetornoDoProjeto } from "./no-mac.tsx";
import { AvisoDeFalha } from "./pecas.tsx";

const MOTIVOS = {
  excluido: "Excluído",
  sem_acesso: "Sem acesso",
  sem_internet: tituloSemServico("Precisa de internet"),
} as const;

export function ItensLigados({ projeto, arquivado }: { projeto: string; arquivado: boolean }) {
  const local = useProjetosNoMac();
  const [inteiro, setInteiro] = useState<string | null>(null);
  const { lido, erro, semOrigem, reler } = useItens(projeto, inteiro);
  const janela = useJanelaAberta<HTMLElement>();
  const [desligado, setDesligado] = useState<{ id: string; version: number } | null>(null);
  const { enviar, enviando, falha } = useEnvio();

  async function desligar(item: ItemLigado) {
    const recibo = await enviar({
      command: "desvincularRegistro",
      entity_id: item.id,
      observed_version: item.version,
      changes: {},
    });
    if (recibo?.version) setDesligado({ id: item.id, version: recibo.version });
    reler();
  }
  async function refazer() {
    if (!desligado) return;
    const recibo = await enviar({
      command: "refazerVinculo",
      entity_id: desligado.id,
      observed_version: desligado.version,
      changes: { removed: { seen: true, next: false } },
    });
    if (recibo) setDesligado(null);
    reler();
  }

  return (
    <Bloco
      titulo={local ? "Notas" : "Itens ligados"}
      icone="vinculo"
      className="projetos-itens"
      acao={
        arquivado ? undefined : (
          <Botao variante="suave" onClick={(evento) => janela.abrir(evento.currentTarget)}>
            <Icone nome="mais" tamanho={16} />
            <span>{local ? "Vincular nota" : "Vincular"}</span>
          </Botao>
        )
      }
    >
      {erro && <AvisoDeFalha texto="Não foi possível ler os itens ligados." tentar={reler} />}
      {!local && semOrigem && (
        <AvisoDeFalha texto="Não foi possível ler os nomes no Google Drive." tentar={reler} />
      )}
      {!lido ? (
        !erro && <Esqueleto rotulo="Carregando os itens ligados…" />
      ) : lido.grupos.length === 0 ? (
        <p className="projetos-vazio">{local ? "Nenhuma nota vinculada." : "Nada vinculado."}</p>
      ) : (
        lido.grupos.map((grupo) => (
          <Grupo
            key={grupo.tipo}
            grupo={grupo}
            ocupado={enviando}
            desligar={(item) => void desligar(item)}
            verTodos={() => setInteiro(grupo.tipo)}
          />
        ))
      )}
      <div className="projetos-desfazer">
        {desligado && (
          <>
            <span role="status">Vínculo removido. O original continua onde estava.</span>
            <Botao variante="suave" disabled={enviando} onClick={() => void refazer()}>
              Desfazer
            </Botao>
          </>
        )}
      </div>
      {falha && (
        <p role="alert" className="erro">
          {falha}
        </p>
      )}
      {janela.montar((acionador, fechar) => (
        <JanelaDeVincular
          projeto={projeto}
          acionador={acionador}
          aoFechar={fechar}
          aoLigar={reler}
        />
      ))}
    </Bloco>
  );
}

function Grupo({
  grupo,
  ocupado,
  desligar,
  verTodos,
}: {
  grupo: GrupoDeItens;
  ocupado: boolean;
  desligar: (item: ItemLigado) => void;
  verTodos: () => void;
}) {
  const local = useProjetosNoMac();
  return (
    <section className="projetos-grupo" aria-label={grupo.titulo}>
      {!local && (
        <h3>
          {grupo.titulo} <span className="projetos-contagem">{grupo.total}</span>
        </h3>
      )}
      <ul className="projetos-arquivados">
        {grupo.itens.map((item) => (
          <Item
            key={item.id}
            item={item}
            icone={grupo.icone as NomeIcone}
            tipo={grupo.titulo}
            ocupado={ocupado}
            desligar={() => desligar(item)}
          />
        ))}
      </ul>
      {grupo.total > grupo.itens.length && (
        <Botao variante="texto" onClick={verTodos}>
          Ver mais ({grupo.total - grupo.itens.length})
        </Botao>
      )}
    </section>
  );
}

function Item({
  item,
  icone,
  tipo,
  ocupado,
  desligar,
}: {
  item: ItemLigado;
  icone: NomeIcone;
  tipo: string;
  ocupado: boolean;
  desligar: () => void;
}) {
  const local = useProjetosNoMac();
  const foco = useRetornoDoProjeto<HTMLAnchorElement>(item.alvo);
  const abrir = useAbrirDestino();
  return (
    <li className="projetos-item">
      <span className="projetos-placa" aria-hidden="true">
        <Icone nome={icone} />
      </span>
      {item.indisponivel ? (
        <>
          <span className="projetos-linha-texto">
            <span className="projetos-item-ausente">
              Item indisponível ·{" "}
              {local && item.indisponivel === "sem_internet"
                ? "Sem acesso"
                : MOTIVOS[item.indisponivel]}
            </span>
            {(!local || item.situacao) && (
              <span className="projetos-linha-legenda">
                {local ? item.situacao : [tipo, item.situacao].filter(Boolean).join(" · ")}
              </span>
            )}
          </span>
          <Botao variante="texto" disabled={ocupado} onClick={desligar}>
            Remover vínculo
          </Botao>
        </>
      ) : (
        <>
          <span className="projetos-linha-texto">
            <a
              className="projetos-linha-titulo"
              href={item.destino ?? undefined}
              ref={foco}
              onClick={
                local
                  ? (event) => {
                      event.preventDefault();
                      local.nota(item.alvo);
                    }
                  : abrir(item.destino ?? "")
              }
            >
              {item.titulo}
            </a>
            {(!local || item.situacao) && (
              <span className="projetos-linha-legenda">
                {local ? item.situacao : [tipo, item.situacao].filter(Boolean).join(" · ")}
              </span>
            )}
          </span>
          <Icone nome="avancar" tamanho={18} />
          <details className="projetos-menu">
            <summary aria-label={`Ações de ${item.titulo}`}>
              <Icone nome="acoes" tamanho={16} />
            </summary>
            <div>
              <Botao variante="texto" disabled={ocupado} onClick={desligar}>
                Desvincular
              </Botao>
            </div>
          </details>
        </>
      )}
    </li>
  );
}
