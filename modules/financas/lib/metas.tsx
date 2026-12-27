/** As metas de economia (MC19-02): quanto já foi separado, por registro à mão. */

import { formatarReais } from "@app/base/dinheiro";
import { useJanelaAberta } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto } from "@app/ui";
import { type ExtratoLido, type MetaLida, respostaDasMetas } from "../contrato.ts";
import { Barra } from "./barra.tsx";
import type { Desfazivel } from "./janela.tsx";
import { JanelaDaMeta, JanelaDoAporte } from "./janela-de-meta.tsx";
import { useLeituraDaSecao } from "./leitura-da-secao.ts";
import { Coberto } from "./quantia.tsx";
import { dataPorExtenso } from "./textos.ts";

type Aberta =
  | { de: "meta"; meta: MetaLida | null; acionador: HTMLElement }
  | { de: "aporte"; meta: MetaLida; hoje: string; acionador: HTMLElement };

export function Metas({
  extrato,
  aoMudar,
}: {
  extrato: ExtratoLido;
  aoMudar: (desfazivel?: Desfazivel) => void;
}) {
  const { oculto, lido, falhou, tentar } = useLeituraDaSecao(
    "metasDaConta",
    null,
    (resposta) => respostaDasMetas.parse(resposta),
    extrato,
  );
  const janela = useJanelaAberta<Aberta>();
  const coberto = oculto || lido?.oculto === true;

  return (
    <Bloco titulo="Metas" icone="alvo" className="metas">
      {coberto ? (
        <Coberto />
      ) : lido ? (
        <>
          {lido.metas.length === 0 && (
            <p>Nenhuma meta ainda. Crie uma para acompanhar quanto já separou.</p>
          )}
          <ul className="orcamento-linhas metas-linhas">
            {lido.metas.map((meta) => (
              <li key={meta.id} className="orcamento-linha--confirmado">
                <strong>{meta.nome}</strong>
                <span className="orcamento-apoio">
                  {formatarReais(meta.separado)} de {formatarReais(meta.alvo)} · {meta.porcentagem}%
                </span>
                <Barra usado={meta.separado} limite={meta.alvo} semExcesso />
                <span className="orcamento-apoio">Até {dataPorExtenso(meta.prazo)}</span>
                <span className="orcamento-acoes">
                  <Botao
                    variante="suave"
                    aria-label={`Registrar aporte em ${meta.nome}`}
                    onClick={(evento) =>
                      janela.abrir({
                        de: "aporte",
                        meta,
                        hoje: lido.hoje,
                        acionador: evento.currentTarget,
                      })
                    }
                  >
                    Registrar aporte
                  </Botao>
                  <Botao
                    variante="texto"
                    aria-label={`Editar a meta ${meta.nome}`}
                    onClick={(evento) =>
                      janela.abrir({ de: "meta", meta, acionador: evento.currentTarget })
                    }
                  >
                    Editar
                  </Botao>
                </span>
              </li>
            ))}
          </ul>
          <Botao
            variante="suave"
            onClick={(evento) =>
              janela.abrir({ de: "meta", meta: null, acionador: evento.currentTarget })
            }
          >
            Nova meta
          </Botao>
          <p className="orcamento-apoio">
            Aporte é só um registro: não move dinheiro nem muda o saldo.
          </p>
        </>
      ) : falhou ? (
        <div role="alert">
          <p>Não foi possível carregar as metas.</p>
          <Botao variante="contorno" onClick={tentar}>
            Tentar de novo
          </Botao>
        </div>
      ) : (
        <Esqueleto rotulo="Carregando as metas…" />
      )}
      {!coberto &&
        janela.montar((aberta, fechar) =>
          aberta.de === "meta" ? (
            <JanelaDaMeta
              meta={aberta.meta}
              acionador={aberta.acionador}
              aoFechar={fechar}
              aoMudar={aoMudar}
            />
          ) : (
            <JanelaDoAporte
              meta={aberta.meta}
              hoje={aberta.hoje}
              acionador={aberta.acionador}
              aoFechar={fechar}
              aoMudar={aoMudar}
            />
          ),
        )}
    </Bloco>
  );
}
