/** A janela da Central: próximos, histórico e, na mesma janela, o aviso aberto. */
import { useCliente, useHistoricoDoDialogo } from "@app/cliente/interface";
import {
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  Esqueleto,
  Icone,
  TelaEstado,
} from "@app/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CentralLida, LinhaDaCentral } from "../contrato.ts";
import type { Adiamento } from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import { SEM_INTERNET, semInternet } from "./sem-internet.ts";
import { quando, SEM_TITULO } from "./textos.ts";

/** A tela que abre o item de um tipo, e o parâmetro que diz qual. Quem monta o app sabe. */
export type EnderecoDoItem = (
  tipo: string,
) => { tela: string; parametro: string; rotulo?: string } | null;

type Aba = "proximos" | "historico";

const ADIAR: readonly { opcao: Adiamento; rotulo: string }[] = [
  { opcao: "10_minutos", rotulo: "Adiar 10 minutos" },
  { opcao: "1_hora", rotulo: "Adiar 1 hora" },
  { opcao: "amanha_9h", rotulo: "Adiar até amanhã às 9h" },
];

// A Central recebe o nome, nunca o valor nem a posição do olho. Uma quantia escrita
// no próprio nome também não deve ser lida por tecnologia assistiva. A prévia não traz tipo.
export function tituloDoAviso(titulo: string | null, tipo?: string) {
  if (!titulo) return SEM_TITULO;
  const conta = tipo === "contaapagar";
  if (
    ((conta || !tipo) && /\p{N}/u.test(titulo)) ||
    /\p{Sc}|\bBRL\b|\p{N}\s*(?:real|reais|centavos?)\b/iu.test(titulo)
  ) {
    return conta ? "Conta a pagar" : "Aviso";
  }
  return titulo;
}

function diaDoAviso(linha: LinhaDaCentral, tela: CentralLida, aba: Aba) {
  const instante = aba === "proximos" ? linha.devido : linha.horario;
  return quando(instante, tela.fuso, tela.agora).split(" às ")[0];
}

/** O que a linha diz além do título, sempre em palavras. */
function situacao(linha: LinhaDaCentral, tela: CentralLida, aba: Aba) {
  const hora = quando(aba === "proximos" ? linha.devido : linha.horario, tela.fuso, tela.agora);
  if (aba === "proximos") return linha.adiado ? `Adiado para ${hora}` : hora;
  return [linha.atrasado ? "Atrasado" : null, hora, linha.visto ? "Visto" : null]
    .filter(Boolean)
    .join(" · ");
}

export function Central({
  acionador,
  consulta,
  enderecoDoItem,
  aoFechar,
}: {
  acionador: HTMLElement;
  consulta: {
    dados: CentralLida | undefined;
    erro: unknown;
    semPermissao: boolean;
    tentarDeNovo: () => void;
    revalidar: () => Promise<void>;
  };
  enderecoDoItem: EnderecoDoItem;
  aoFechar: () => void;
}) {
  const preferencias = useRef(false);
  const { navegacao } = useCliente();
  const { erro, semPermissao, tentarDeNovo, revalidar } = consulta;
  const dados = semPermissao || semInternet(erro) ? undefined : consulta.dados;
  const { enviar, enviando, falha, noAr } = useEnvio();
  // Quem chega pelo número do sino quer ver o que tocou.
  const [aba, setAba] = useState<Aba>(() => (dados?.naoVistos ? "historico" : "proximos"));
  const [aberto, setAberto] = useState<string | null>(null);
  const voltarPara = useRef<string | null>(null);
  const linhas = useRef(new Map<string, HTMLButtonElement>());
  const abas = useRef<HTMLButtonElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const destino = useRef<{ tipo: string; item: string } | null>(null);
  const dialogoRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);

  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    segurar: () => noAr.current,
    aoFechar: () => {
      const para = destino.current;
      aoFechar();
      if (preferencias.current) {
        navegacao.irPara("/ajustes/avisos");
        return;
      }
      const endereco = para && enderecoDoItem(para.tipo);
      if (!para || !endereco) return;
      // A tela do item lê o parâmetro quando nasce.
      navegacao.irPara(endereco.tela);
      const url = new URL(location.href);
      url.searchParams.set(endereco.parametro, para.item);
      history.replaceState(history.state, "", url);
    },
  });

  const lista = dados?.[aba] ?? [];
  const linha = aberto
    ? [...(dados?.proximos ?? []), ...(dados?.historico ?? [])].find(({ id }) => id === aberto)
    : undefined;
  const tocou = Boolean(linha && dados?.historico.some(({ id }) => id === linha.id));

  useLayoutEffect(() => {
    if (aberto) {
      titulo.current?.focus();
      return;
    }
    const id = voltarPara.current;
    if (!id) return;
    voltarPara.current = null;
    // A linha que saiu da lista entrega o foco à que ficou no lugar dela.
    (linhas.current.get(id) ?? [...linhas.current.values()][0] ?? abas.current)?.focus();
  }, [aberto]);

  function voltar() {
    voltarPara.current = aberto;
    setAberto(null);
  }

  const visto = (alvo: LinhaDaCentral) =>
    enviar({
      command: "marcarAvisoVisto",
      entity_id: alvo.id,
      observed_version: alvo.version,
      changes: { seen: { seen: alvo.visto, next: true } },
    });

  async function marcarVisto(alvo: LinhaDaCentral) {
    if (!(await visto(alvo))) return;
    await revalidar();
    voltar();
  }

  async function adiar(alvo: LinhaDaCentral, opcao: Adiamento) {
    const feito = await enviar({
      command: "adiarAviso",
      entity_id: alvo.id,
      observed_version: alvo.version,
      changes: { snooze: { seen: null, next: opcao } },
    });
    if (!feito) return;
    await revalidar();
    voltar();
  }

  async function abrirItem(alvo: LinhaDaCentral) {
    // Abrir o item já conta como visto. Se a marca falhar, o item abre assim mesmo.
    if (tocou && !alvo.visto) {
      await visto(alvo);
      void revalidar();
    }
    // O compromisso abre a Agenda no dia dele; os outros, o próprio item.
    destino.current = { tipo: alvo.tipo, item: alvo.dia ?? alvo.item };
    fechar();
  }

  const desligados = dados?.tipos.filter(({ ligado }) => !ligado) ?? [];
  const tudoDesligado = Boolean(dados?.tipos.length) && desligados.length === dados?.tipos.length;

  return (
    <Dialogo
      ref={dialogoRef}
      aria-label="Central de avisos"
      className="avisos-janela"
      acionador={acionador}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <DialogoCabecalho>
        <div className="avisos-cabecalho">
          <h2>Avisos</h2>
          {dados && (
            <p>
              Hoje,{" "}
              {new Intl.DateTimeFormat("pt-BR", {
                day: "numeric",
                month: "long",
                timeZone: dados.fuso,
              }).format(new Date(dados.agora))}
            </p>
          )}
        </div>
        {!semPermissao && (
          <Botao
            className="avisos-preferencias"
            disabled={enviando}
            onClick={() => {
              preferencias.current = true;
              fechar();
            }}
          >
            Preferências
          </Botao>
        )}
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
        {dados && Boolean(erro) && (
          <div role="alert">
            <p>Não foi possível atualizar os avisos.</p>
            <Botao variante="contorno" onClick={tentarDeNovo}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {!dados ? (
          erro ? (
            <TelaEstado
              titulo="Central de avisos"
              descricao={
                semPermissao
                  ? "Você não tem permissão para ver os avisos."
                  : semInternet(erro)
                    ? SEM_INTERNET
                    : "Não foi possível carregar os avisos."
              }
              icone={semPermissao ? "permissao" : semInternet(erro) ? "offline" : "erro"}
            >
              <Botao variante="contorno" onClick={tentarDeNovo}>
                Tentar de novo
              </Botao>
            </TelaEstado>
          ) : (
            <Esqueleto rotulo="Carregando avisos…" />
          )
        ) : linha ? (
          <div className="avisos-aberto">
            <h3 ref={titulo} tabIndex={-1}>
              {tituloDoAviso(linha.titulo, linha.tipo)}
            </h3>
            {linha.atrasado && <p>Atrasado. Horário original:</p>}
            <p>{quando(linha.horario, dados.fuso, dados.agora)}</p>
            {linha.adiado && <p>Adiado para {quando(linha.devido, dados.fuso, dados.agora)}</p>}
            {linha.visto && <p>Visto</p>}
            <div className="avisos-acoes">
              {linha.titulo && enderecoDoItem(linha.tipo) && (
                <Botao
                  variante="principal"
                  disabled={enviando}
                  onClick={() => void abrirItem(linha)}
                >
                  {enderecoDoItem(linha.tipo)?.rotulo ?? "Abrir tarefa"}
                </Botao>
              )}
              {tocou &&
                ADIAR.map(({ opcao, rotulo }) => (
                  <Botao
                    key={opcao}
                    variante="contorno"
                    disabled={enviando}
                    onClick={() => void adiar(linha, opcao)}
                  >
                    {rotulo}
                  </Botao>
                ))}
              {tocou && !linha.visto && (
                <Botao
                  variante="contorno"
                  disabled={enviando}
                  onClick={() => void marcarVisto(linha)}
                >
                  Marcar como visto
                </Botao>
              )}
              <Botao variante="texto" onClick={voltar}>
                Voltar
              </Botao>
            </div>
          </div>
        ) : (
          <>
            <div className="avisos-abas">
              <Botao
                ref={abas}
                variante={aba === "proximos" ? "suave" : "texto"}
                aria-pressed={aba === "proximos"}
                onClick={() => setAba("proximos")}
              >
                Próximos
              </Botao>
              <Botao
                variante={aba === "historico" ? "suave" : "texto"}
                aria-pressed={aba === "historico"}
                onClick={() => setAba("historico")}
              >
                Histórico
              </Botao>
            </div>
            {desligados.map(({ tipo, rotulo }) => (
              <p key={tipo}>Avisos de {rotulo.toLowerCase()} desligados.</p>
            ))}
            {lista.length ? (
              <ul className="avisos-lista">
                {lista.map((item, indice) => {
                  const anterior = lista[indice - 1];
                  const dia = diaDoAviso(item, dados, aba);
                  const comecaDia = !anterior || diaDoAviso(anterior, dados, aba) !== dia;
                  return (
                    <li key={item.id}>
                      {comecaDia && <h3>{dia}</h3>}
                      <button
                        type="button"
                        className="avisos-linha"
                        ref={(elemento) => {
                          if (elemento) linhas.current.set(item.id, elemento);
                          else linhas.current.delete(item.id);
                        }}
                        onClick={() => setAberto(item.id)}
                      >
                        <Icone
                          nome={
                            item.tipo === "contaapagar"
                              ? "carteira"
                              : item.tipo === "compromisso"
                                ? "calendario"
                                : item.tipo === "tarefa"
                                  ? "tarefas"
                                  : "sino"
                          }
                          tamanho={19}
                        />
                        <span className="avisos-texto">
                          <span>{tituloDoAviso(item.titulo, item.tipo)}</span>
                          <span>{situacao(item, dados, aba)}</span>
                        </span>
                        <Icone nome="avancar" tamanho={16} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              !(aba === "proximos" && tudoDesligado) && (
                <p role="status">
                  {aba === "proximos" ? "Nenhum aviso marcado." : "Nada no histórico."}
                </p>
              )
            )}
          </>
        )}
        {falha && (
          <p role="alert" className="erro">
            {falha}
          </p>
        )}
      </DialogoCorpo>
    </Dialogo>
  );
}
