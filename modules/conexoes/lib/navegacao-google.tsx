"use client";

import { criarOperacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Botao, Campo, Lista } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { respostaDeNavegacaoGoogle } from "../contrato.ts";

type Pagina = ReturnType<typeof respostaDeNavegacaoGoogle.parse>;
export function NavegacaoGoogle({
  conexao,
  vincular,
  copiar,
}: {
  conexao: string;
  copiar?: ((id: string, nome: string, acionador: HTMLElement) => void) | undefined;
  vincular?: ((id: string, nome: string, acionador: HTMLElement) => void) | undefined;
}) {
  const cliente = useCliente();
  const { dados } = cliente;
  const [pasta, escolherPasta] = useState("root");
  const [anteriores, lembrarPastas] = useState<string[]>([]);
  const [unidade, escolherUnidade] = useState("");
  const [texto, digitar] = useState("");
  const [busca, buscar] = useState("");
  const [unidades, verUnidades] = useState(false);
  const [pagina, escolherPagina] = useState("");
  const [lidos, mostrar] = useState<Pagina | null>(null);
  const [carregando, carregar] = useState(false);
  const [erro, falhar] = useState(false);
  const [vinculando, definirVinculando] = useState(false);
  const montada = useRef(true);
  useEffect(() => {
    montada.current = true;
    return () => {
      montada.current = false;
    };
  }, []);
  useEffect(() => {
    let ativa = true;
    mostrar(null);
    carregar(true);
    falhar(false);
    void dados
      .consultar("navegarDriveGoogle", {
        conexao,
        ...(unidades
          ? { listarUnidades: "true" }
          : {
              ...(!busca && { pasta }),
              ...(unidade && { unidade }),
              ...(busca && { nome: busca }),
            }),
        ...(pagina && { pagina }),
      })
      .then((valor) => {
        if (ativa) mostrar(respostaDeNavegacaoGoogle.parse(valor));
      })
      .catch(() => {
        if (ativa) falhar(true);
      })
      .finally(() => {
        if (ativa) carregar(false);
      });
    return () => {
      ativa = false;
    };
  }, [dados, conexao, pasta, unidade, busca, pagina, unidades]);
  function raiz() {
    escolherPasta("root");
    lembrarPastas([]);
    escolherUnidade("");
    buscar("");
    digitar("");
    verUnidades(false);
    escolherPagina("");
  }
  async function vincularArquivo(
    item: Pagina["arquivos"][number],
    acionador: HTMLElement,
    acao: (id: string, nome: string, acionador: HTMLElement) => void,
  ) {
    if (vinculando) return;
    if (item.local) {
      acao(item.local, item.nome, acionador);
      return;
    }
    definirVinculando(true);
    try {
      const id = cliente.ids.novo();
      const operacao = criarOperacao(
        {
          command: "registrarArquivoGoogle",
          entity_id: id,
          observed_version: null,
          changes: {
            connection_id: { next: conexao },
            external_id: { next: item.id },
          },
        },
        cliente,
      );
      const recibo = await dados.enviar(operacao);
      if (recibo.result !== "applied") throw new Error();
      if (!montada.current) return;
      mostrar((atual) =>
        atual
          ? {
              ...atual,
              arquivos: atual.arquivos.map((arquivo) =>
                arquivo.id === item.id ? { ...arquivo, local: id } : arquivo,
              ),
            }
          : atual,
      );
      acao(id, item.nome, acionador);
    } catch {
      if (montada.current) falhar(true);
    } finally {
      if (montada.current) definirVinculando(false);
    }
  }
  return (
    <section aria-label="Navegar no Google Drive">
      <h3>Navegar no Google Drive</h3>
      <Botao variante="texto" onClick={raiz}>
        Meu Drive
      </Botao>{" "}
      <Botao
        variante="texto"
        onClick={() => {
          verUnidades(true);
          escolherPagina("");
        }}
      >
        Unidades compartilhadas
      </Botao>
      {!unidades && anteriores.length > 0 && (
        <Botao
          variante="texto"
          onClick={() => {
            escolherPasta(anteriores[anteriores.length - 1] ?? "root");
            lembrarPastas((atuais) => atuais.slice(0, -1));
            escolherPagina("");
          }}
        >
          Voltar à pasta anterior
        </Botao>
      )}
      {!unidades && (
        <form
          className="conexoes-drive-acoes"
          onSubmit={(evento) => {
            evento.preventDefault();
            buscar(texto.trim());
            escolherPagina("");
          }}
        >
          <Campo
            id="drive-google-amplo-busca"
            rotulo="Buscar por nome"
            value={texto}
            onChange={(evento) => digitar(evento.target.value)}
            maxLength={200}
          />
          <Botao type="submit">Buscar</Botao>
        </form>
      )}
      {carregando && <p role="status">Carregando arquivos…</p>}
      {erro && <p role="alert">Não foi possível carregar esta parte do Google Drive.</p>}
      {lidos && !lidos.arquivos.length && !lidos.unidades.length && <p>Nenhum item encontrado.</p>}
      {lidos && (
        <Lista className="conexoes-drive-arquivos">
          {lidos.unidades.map((item) => (
            <li key={item.id}>
              <Botao
                variante="texto"
                onClick={() => {
                  escolherUnidade(item.id);
                  buscar("");
                  digitar("");
                  lembrarPastas([]);
                  escolherPasta(item.id);
                  verUnidades(false);
                  escolherPagina("");
                }}
              >
                {item.nome}
              </Botao>
            </li>
          ))}
          {lidos.arquivos.map((item) => (
            <li key={item.id}>
              {item.pasta ? (
                <Botao
                  variante="texto"
                  onClick={() => {
                    lembrarPastas((atuais) => [...atuais, pasta]);
                    buscar("");
                    digitar("");
                    escolherPasta(item.id);
                    escolherPagina("");
                  }}
                >
                  {item.nome}
                </Botao>
              ) : (
                <>
                  <a href={item.link} target="_blank" rel="noopener noreferrer">
                    {item.nome}
                  </a>
                  {copiar && (
                    <Botao
                      variante="texto"
                      disabled={vinculando}
                      onClick={(evento) => void vincularArquivo(item, evento.currentTarget, copiar)}
                    >
                      Copiar ou vincular
                    </Botao>
                  )}
                  {vincular && (
                    <Botao
                      variante="texto"
                      disabled={vinculando}
                      onClick={(evento) =>
                        void vincularArquivo(item, evento.currentTarget, vincular)
                      }
                    >
                      Projetos
                    </Botao>
                  )}
                </>
              )}
            </li>
          ))}
        </Lista>
      )}
      {lidos?.proxima && (
        <Botao variante="texto" onClick={() => escolherPagina(lidos.proxima ?? "")}>
          Próxima página
        </Botao>
      )}
    </section>
  );
}
