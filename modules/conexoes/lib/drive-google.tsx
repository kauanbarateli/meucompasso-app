"use client";

import { useCliente, useConsulta, useJanelaAberta } from "@app/cliente/interface";
import {
  Bloco,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  Lista,
} from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { type ArquivosGoogleLidos, respostaContas, respostaDeArquivosGoogle } from "../contrato.ts";
import { CopiasDoGoogle } from "./copia-google.tsx";
import { NavegacaoGoogle } from "./navegacao-google.tsx";
import "./conexoes.css";

export function DriveGoogle({
  vincular,
  noMac = false,
  abrirNoNavegador,
  verPasta,
}: {
  vincular?: ((id: string, nome: string, acionador: HTMLElement) => void) | undefined;
  noMac?: boolean;
  abrirNoNavegador?: (() => Promise<unknown>) | undefined;
  verPasta?: ((pasta: string | null) => void) | undefined;
}) {
  const cliente = useCliente();
  const contas = useConsulta("contasConectadas", {
    validar: respostaContas.parse,
    mudaComDia: false,
  });
  const [conexao, escolher] = useState("");
  const permissoes = useJanelaAberta<HTMLElement>();
  const [escolha, escolherCopia] = useState<{
    conexao: string;
    item: string;
    nome: string;
    conta?: string | undefined;
    destino: string | null;
    acionador: HTMLElement;
    vincular?: (() => void) | undefined;
  } | null>(null);
  function abrirCopia(item: string, nome: string, acionador: HTMLElement) {
    escolherCopia({
      conexao,
      item,
      nome,
      conta: escolhida?.rotulo,
      destino: null,
      acionador,
      ...(vincular && { vincular: () => vincular(item, nome, acionador) }),
    });
  }
  const [pesquisa, pesquisar] = useState("");
  const [lidos, atualizar] = useState<{ conexao: string; dados: ArquivosGoogleLidos } | null>(null);
  const arquivos = lidos?.conexao === conexao ? lidos.dados : null;
  const [carregando, carregar] = useState(false);
  const [erro, falhar] = useState<string | null>(null);
  const [abrindo, definirAbrindo] = useState(false);
  const [revisao, reler] = useState(0);
  const disponiveis =
    contas.dados?.conexoes.filter(
      (item) => item.servico === "google" && item.situacao !== "desconectando",
    ) ?? [];
  const escolhida = disponiveis.find((item) => item.id === conexao);
  const permissao = escolhida?.permissoes.find((item) => item.id === "consultar_drive");
  const ampla = escolhida?.permissoes.find((item) => item.id === "consultar_drive_amplo");
  const autorizada = Boolean(
    permissao?.concedida && !permissao.desligada && escolhida?.situacao !== "precisa_reconectar",
  );

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.hash === "#selecao-parcial")
      falhar("Alguns arquivos escolhidos não estão disponíveis para esta conta Google.");
    else if (url.hash === "#selecao-indisponivel")
      falhar("Não foi possível concluir a escolha. Tente de novo.");
    else return;
    url.hash = "";
    window.history.replaceState(window.history.state, "", url);
  }, []);

  useEffect(() => {
    // O contador permite que a pessoa tente novamente a mesma leitura.
    void revisao;
    let ativa = true;
    atualizar(null);
    if (!conexao || !autorizada) {
      carregar(false);
      return () => {
        ativa = false;
      };
    }
    carregar(true);
    cliente.dados
      .consultar("arquivosGoogle", { conexao })
      .then((dados) => {
        const lidos = respostaDeArquivosGoogle.parse(dados);
        if (ativa) atualizar({ conexao, dados: lidos });
      })
      .catch(() => {
        if (ativa) falhar("Não foi possível consultar os arquivos desta conta.");
      })
      .finally(() => {
        if (ativa) carregar(false);
      });
    return () => {
      ativa = false;
    };
  }, [cliente.dados, conexao, autorizada, revisao]);

  async function abrirNavegador() {
    try {
      if (!abrirNoNavegador) throw new Error();
      await abrirNoNavegador();
    } catch {
      falhar("Não foi possível abrir o navegador. Tente de novo.");
    }
  }

  async function abrir(caminho: string, corpo: object) {
    definirAbrindo(true);
    falhar(null);
    try {
      const resposta = await fetch(caminho, {
        method: "POST",
        headers: { "content-type": "application/json", "x-app-account": cliente.dados.conta },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(15_000),
      });
      const dados: unknown = await resposta.json();
      const endereco =
        typeof dados === "object" &&
        dados &&
        "data" in dados &&
        typeof dados.data === "object" &&
        dados.data &&
        "endereco" in dados.data
          ? dados.data.endereco
          : null;
      if (!resposta.ok || typeof endereco !== "string" || !URL.canParse(endereco))
        throw new Error();
      const url = new URL(endereco);
      if (
        url.protocol !== "https:" ||
        url.hostname !== "accounts.google.com" ||
        url.username ||
        url.password
      )
        throw new Error();
      window.location.assign(url.href);
    } catch {
      falhar("Não foi possível abrir o Google. Tente de novo.");
      definirAbrindo(false);
    }
  }
  const termo = pesquisa.trim().toLowerCase();
  const itens =
    arquivos?.itens.filter(
      (item) => !item.disponivel || !termo || item.nome?.toLowerCase().includes(termo),
    ) ?? [];
  return (
    <>
      <Bloco titulo="Google Drive" icone="drive">
        <div className="conexoes-drive">
          <CopiasDoGoogle
            key={cliente.dados.conta}
            escolha={escolha}
            aoFechar={() => escolherCopia(null)}
            vincular={vincular}
            verPasta={verPasta}
          />
          {disponiveis.length > 0 && (
            <>
              <Botao variante="suave" onClick={(evento) => permissoes.abrir(evento.currentTarget)}>
                Ver permissões
              </Botao>
              {permissoes.montar((acionador, fechar) => (
                <PermissoesDoDrive contas={disponiveis} acionador={acionador} fechar={fechar} />
              ))}
            </>
          )}
          {!contas.dados ? (
            <p role="status">
              {contas.erro
                ? "Não foi possível carregar as contas conectadas."
                : "Carregando contas…"}
            </p>
          ) : disponiveis.length === 0 ? (
            <p>Nenhuma conta Google conectada. Abra Ajustes para conectar uma conta.</p>
          ) : (
            <>
              <CampoEscolha
                id="drive-google-conta"
                rotulo="Conta Google"
                value={conexao}
                onChange={(evento) => {
                  escolher(evento.target.value);
                  pesquisar("");
                  falhar(null);
                }}
              >
                <option value="">Escolha uma conta</option>
                {disponiveis.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.rotulo}
                  </option>
                ))}
              </CampoEscolha>
              {erro && (!escolhida || !autorizada) && <p role="alert">{erro}</p>}
              {escolhida && !autorizada && (
                <p>
                  Esta conta precisa autorizar o acesso aos arquivos escolhidos.{" "}
                  {noMac ? (
                    <Botao onClick={() => void abrirNavegador()}>Abrir Drive no navegador</Botao>
                  ) : (
                    <Botao
                      carregando={abrindo}
                      onClick={() =>
                        void abrir("/api/conexoes/google/autorizar", {
                          reconectar: conexao,
                          finalidade: "drive",
                        })
                      }
                    >
                      Autorizar Drive
                    </Botao>
                  )}
                </p>
              )}
              {escolhida && autorizada && (
                <>
                  <p>
                    Conta: {escolhida.rotulo}. A lista abaixo contém apenas arquivos escolhidos.
                  </p>
                  <div className="conexoes-drive-acoes">
                    {noMac ? (
                      <Botao onClick={() => void abrirNavegador()}>
                        Escolher arquivos no navegador
                      </Botao>
                    ) : (
                      <Botao
                        carregando={abrindo}
                        onClick={() =>
                          void abrir("/api/conexoes/google/seletor/autorizar", { conexao })
                        }
                      >
                        Escolher arquivos no Google
                      </Botao>
                    )}
                    <Campo
                      id="drive-google-busca"
                      rotulo="Buscar nos arquivos escolhidos"
                      type="search"
                      value={pesquisa}
                      onChange={(evento) => pesquisar(evento.target.value)}
                    />
                  </div>
                  {carregando && <p role="status">Carregando arquivos…</p>}
                  {erro && (
                    <p role="alert">
                      {erro}{" "}
                      <Botao variante="texto" onClick={() => reler((valor) => valor + 1)}>
                        Tentar de novo
                      </Botao>
                    </p>
                  )}
                  {!carregando && arquivos && itens.length === 0 && (
                    <p>Nenhum arquivo escolhido nesta conta.</p>
                  )}
                  {itens.length > 0 && (
                    <Lista className="conexoes-drive-arquivos">
                      {itens.map((item) => (
                        <li key={item.id}>
                          {item.disponivel && item.nome && item.destino ? (
                            <>
                              <a href={item.destino} target="_blank" rel="noopener noreferrer">
                                {item.nome}
                              </a>
                              <Botao
                                variante="texto"
                                onClick={(evento) =>
                                  abrirCopia(item.id, item.nome as string, evento.currentTarget)
                                }
                              >
                                Copiar ou vincular
                              </Botao>
                              {vincular && (
                                <Botao
                                  variante="texto"
                                  onClick={(evento) =>
                                    vincular(item.id, item.nome as string, evento.currentTarget)
                                  }
                                >
                                  Projetos
                                </Botao>
                              )}
                            </>
                          ) : (
                            <span>Arquivo indisponível nesta conta.</span>
                          )}
                        </li>
                      ))}
                    </Lista>
                  )}
                  {arquivos?.mais && (
                    <p>Há mais arquivos escolhidos; refine a seleção no Google.</p>
                  )}
                  {ampla && (!ampla.concedida || ampla.desligada) && noMac && (
                    <Botao onClick={() => void abrirNavegador()}>
                      Autorizar navegação no navegador
                    </Botao>
                  )}
                  {ampla && (!ampla.concedida || ampla.desligada) && !noMac && (
                    <Botao
                      carregando={abrindo}
                      onClick={() =>
                        void abrir("/api/conexoes/google/autorizar", {
                          reconectar: conexao,
                          finalidade: "drive_amplo",
                        })
                      }
                    >
                      Autorizar navegação em todo o Drive
                    </Botao>
                  )}
                  {ampla?.concedida && !ampla.desligada && (
                    <NavegacaoGoogle
                      key={conexao}
                      conexao={conexao}
                      vincular={vincular}
                      copiar={abrirCopia}
                    />
                  )}
                </>
              )}
            </>
          )}
        </div>
      </Bloco>
      {disponiveis.length > 0 && (
        <Bloco titulo="Vínculo ou cópia?">
          <p>
            Vincular ao original acompanha as alterações no Google Drive e precisa de acesso à conta
            conectada.
          </p>
          <p>
            Guardar uma cópia preserva a versão escolhida. Mudanças no original ficam só no Google
            Drive.
          </p>
        </Bloco>
      )}
    </>
  );
}

function PermissoesDoDrive({
  contas,
  acionador,
  fechar,
}: {
  contas: NonNullable<ReturnType<typeof respostaContas.parse>>["conexoes"];
  acionador: HTMLElement;
  fechar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialogo.current?.showModal();
  }, []);
  return (
    <Dialogo
      ref={dialogo}
      acionador={acionador}
      aria-label="Permissões do Google Drive"
      onClose={fechar}
    >
      <DialogoCabecalho>
        <h2>Permissões do Google Drive</h2>
        <Botao
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          onClick={() => dialogo.current?.close()}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>
        <Lista>
          {contas.map((conta) => {
            const autorizacoes = conta.permissoes.filter(
              (permissao) =>
                permissao.id.startsWith("consultar_drive") &&
                permissao.concedida &&
                !permissao.desligada,
            );
            const nomes =
              conta.situacao === "precisa_reconectar"
                ? "Precisa reconectar"
                : autorizacoes.map((permissao) => permissao.nome).join(", ") || "Sem permissão";
            return (
              <li key={conta.id}>
                {conta.rotulo} · {nomes}
              </li>
            );
          })}
        </Lista>
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="texto" onClick={() => dialogo.current?.close()}>
          Voltar
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}
