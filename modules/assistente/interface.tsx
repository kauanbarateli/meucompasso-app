"use client";

import { fuso, instante, paredeDe } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { avisoSemConcluir, Bloco, Botao, Esqueleto, Lista } from "@app/ui";
import { useRef, useState } from "react";
import { type AjustesDaIa, fonteDoFormato, respostaAjustesDaIa } from "./contrato.ts";
import { chaveDaFonte } from "./dominio.ts";
import "./lib/assistente.css";
import { RegrasPessoais } from "./lib/regras-pessoais.tsx";

type FonteNaTela = AjustesDaIa["sources"][number];
const SITUACOES = {
  indisponivel: "A inteligência artificial está indisponível.",
  sem_teto: "A inteligência artificial aguarda a definição do limite mensal.",
  teto_atingido: "O limite mensal foi atingido. Você pode continuar usando as outras áreas.",
  disponivel: null,
};
const fraseDaFalha = (erro: unknown) =>
  avisoSemConcluir("Sem resposta. Confira a conexão com a internet e tente de novo.", erro);

function renovacaoDoTeto({ renews_at, timezone }: AjustesDaIa) {
  if (!renews_at) return null;
  const parede = paredeDe(instante(renews_at), fuso(timezone));
  return `Renova em ${parede.slice(8, 10)}/${parede.slice(5, 7)} às ${parede.slice(11)}.`;
}

export function AjustesDeIa() {
  const cliente = useCliente();
  const consulta = useConsulta("ajustesDeIa", {
    mudaComDia: false,
    validar: respostaAjustesDaIa.parse,
  });
  const [ocupada, ocupar] = useState<string | null>(null);
  const [falha, avisar] = useState("");
  const [confirmacao, confirmar] = useState("");
  const emCurso = useRef(false);
  const pendente = useRef<{ chave: string; operacao: Operacao } | null>(null);

  async function definir(item: FonteNaTela, ativa: boolean) {
    if (emCurso.current || (ativa && !consulta.dados?.policy)) return;
    const politica = consulta.dados?.policy ?? null;
    const chave = chaveDaFonte(fonteDoFormato(item.source));
    const repeticao = `${chave}:${ativa}:${item.permission?.version ?? 0}:${politica}`;
    const permissao = item.permission;

    if (pendente.current?.chave !== repeticao) {
      const comando: Parameters<typeof criarOperacao>[0] = permissao
        ? {
            command: "alterarFonteDaIa",
            entity_id: permissao.id,
            observed_version: permissao.version,
            changes: {
              enabled: { seen: permissao.enabled, next: ativa },
              ...(ativa && { policy: { seen: permissao.policy, next: politica } }),
            },
          }
        : {
            command: "autorizarFonteDaIa",
            entity_id: cliente.ids.novo(),
            observed_version: null,
            changes: { source: { next: item.source }, policy: { next: politica } },
          };
      pendente.current = { chave: repeticao, operacao: criarOperacao(comando, cliente) };
    }

    emCurso.current = true;
    ocupar(chave);
    avisar("");
    confirmar("");
    try {
      const recibo = await cliente.dados.enviar(pendente.current.operacao);
      pendente.current = null;
      await consulta.revalidar();
      if (recibo.result !== "applied") {
        avisar(recibo.message ?? "A permissão mudou. Confira a fonte e tente de novo.");
        return;
      }
      confirmar(ativa ? "Fonte autorizada." : "Autorização retirada.");
    } catch (causa) {
      avisar(fraseDaFalha(causa));
    } finally {
      emCurso.current = false;
      ocupar(null);
    }
  }

  const { dados, erro } = consulta;
  const proibida =
    erro instanceof FalhaDeDados && ["sem_sessao", "sem_permissao"].includes(erro.codigo);
  const semRede = erro instanceof FalhaDeDados && erro.codigo === "sem_resposta";
  return (
    <>
      <Bloco titulo="Inteligência artificial" icone="permissao" className="assistente-ajustes">
        {erro ? (
          <div className="assistente-estado">
            <p role="status">
              {proibida
                ? "Você não pode alterar estas permissões nesta sessão."
                : semRede
                  ? fraseDaFalha(erro)
                  : "Não foi possível carregar as permissões."}
            </p>
            {!proibida && (
              <Botao variante="contorno" onClick={consulta.tentarDeNovo}>
                Tentar de novo
              </Botao>
            )}
          </div>
        ) : !dados ? (
          <Esqueleto rotulo="Carregando permissões da inteligência artificial…" />
        ) : (
          <>
            <p>
              Escolha as fontes que podem ser enviadas à inteligência artificial ao pedir ajuda.
            </p>
            {dados.provider && dados.retention && (
              <dl className="assistente-politica">
                <div>
                  <dt>Fornecedor</dt>
                  <dd>{dados.provider}</dd>
                </div>
                <div>
                  <dt>Retenção pelo fornecedor</dt>
                  <dd>{dados.retention}</dd>
                </div>
              </dl>
            )}
            {SITUACOES[dados.status] && <p role="status">{SITUACOES[dados.status]}</p>}
            {dados.status === "teto_atingido" && (
              <>
                <p>{renovacaoDoTeto(dados)}</p>
                <p>Pedidos sem confirmação contam até a renovação.</p>
              </>
            )}
            {dados.sources.length ? (
              <Lista className="assistente-fontes">
                {dados.sources.map((item) => {
                  const chave = chaveDaFonte(fonteDoFormato(item.source));
                  const id = `fonte-ia-${chave}`;
                  return (
                    <li key={chave} className="assistente-fonte">
                      <div>
                        <p id={`${id}-nome`} className="assistente-fonte-nome">
                          {item.label}
                        </p>
                        <p id={`${id}-dados`}>{item.data}</p>
                      </div>
                      <div className="assistente-fonte-acoes">
                        <Botao
                          role="switch"
                          aria-checked={item.authorized}
                          aria-labelledby={`${id}-nome`}
                          aria-describedby={`${id}-dados`}
                          aria-disabled={
                            ocupada !== null ||
                            (!item.authorized && (!dados.policy || !item.available))
                          }
                          variante={item.authorized ? "suave" : "contorno"}
                          carregando={ocupada === chave}
                          onClick={() => void definir(item, !item.authorized)}
                        >
                          {item.authorized ? "Ligada" : "Desligada"}
                        </Botao>
                        {!item.authorized && item.permission?.enabled && (
                          <Botao
                            variante="texto"
                            aria-disabled={ocupada !== null}
                            onClick={() => void definir(item, false)}
                          >
                            Retirar autorização anterior
                          </Botao>
                        )}
                      </div>
                    </li>
                  );
                })}
              </Lista>
            ) : (
              <p>Nenhuma fonte disponível.</p>
            )}
            <div aria-live="polite">{confirmacao}</div>
            {falha && <p role="alert">{falha}</p>}
          </>
        )}
      </Bloco>
      <RegrasPessoais />
    </>
  );
}

export { AssistenteFlutuante } from "./lib/janela-perguntar.tsx";
export { AcoesPropostas, type JanelaDaOrigem } from "./lib/propostas-tela.tsx";
