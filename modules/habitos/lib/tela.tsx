/** A tela Hábitos: a semana, o mês, a meta e os arquivados. */

import type { DiaCivil } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  avisoSemConcluir,
  Bloco,
  Botao,
  Esqueleto,
  Icone,
  TelaEstado,
} from "@app/ui";
import { useEffect, useId, useRef, useState } from "react";
import type { HabitoNaRotina, Rotina } from "../dominio.ts";
import { Calendario, Postais } from "./calendario.tsx";
import { PRECISA_DE_INTERNET, useHabitosNoMac } from "./escrita-no-mac.tsx";
import { Enseada, type Expressao, Personagem } from "./ilustracoes.tsx";
import { EditarHabito, NovoHabito, useAbertura } from "./janelas.tsx";
import { Avisos, IconeDoHabito, type Marcar, Pendencias, SemLeitura } from "./pecas.tsx";
import { usePersonagem, Vestuario } from "./personagem.tsx";
import { Semana } from "./semana.tsx";
import { nomeDoDia } from "./textos.ts";
import { useRotina } from "./usar-rotina.ts";

function expressao(r: Rotina): Expressao {
  if (r.meta.total > 0 && r.meta.feitos === r.meta.total) return 3;
  return r.marcadosHoje === 0 ? 0 : r.marcadosHoje === 1 ? 1 : 2;
}

type UltimaMarca = { id: string; dia: DiaCivil; marcado: boolean; nome: string; ordem: number };
// O navegador pode considerar visível um botão debaixo da barra fixa.
// Só reposiciona o foco de teclado de fato encoberto, sem mover a tela no toque.
function revelarFoco(alvo: HTMLElement) {
  if (alvo.closest("dialog, .habito-retorno") || !alvo.matches(":focus-visible")) return;
  requestAnimationFrame(() => {
    if (document.activeElement !== alvo) return;
    const { x, y, width, height } = alvo.getBoundingClientRect();
    const acima = document.elementFromPoint(x + width / 2, y + height / 2);
    if (!alvo.contains(acima)) alvo.scrollIntoView({ block: "center", behavior: "instant" });
  });
}

export function TelaHabitos({ semConta = false }: { semConta?: boolean } = {}) {
  const consulta = useRotina();
  const aparencia = usePersonagem();
  // Uma recusa descarta as janelas e seus rascunhos, inclusive se a permissão voltar.
  return (
    <ConteudoDaRotina
      key={consulta.semPermissao ? "sem-acesso" : "rotina"}
      semConta={semConta}
      consulta={consulta}
      aparencia={aparencia}
    />
  );
}

function ConteudoDaRotina({
  semConta,
  consulta,
  aparencia,
}: {
  semConta: boolean;
  consulta: ReturnType<typeof useRotina>;
  aparencia: ReturnType<typeof usePersonagem>;
}) {
  // Cada abertura guarda quem a pediu: é para onde o foco volta.
  const {
    aberta: criando,
    abrir: criar,
    encerrar: encerrarCriacao,
  } = useAbertura<{ acionador: HTMLElement }>();
  const {
    aberta: editando,
    abrir: editar,
    encerrar: encerrarEdicao,
  } = useAbertura<{ habito: HabitoNaRotina; acionador: HTMLElement }>();
  const {
    rotina: lida,
    linhas,
    erro,
    semPermissao,
    tentarDeNovo,
    revalidar,
    falha,
    marcar: gravar,
    pendencias,
    mudancas,
  } = consulta;
  const rotina = semPermissao ? undefined : lida;
  const visual =
    aparencia.erro instanceof FalhaDeDados && aparencia.erro.codigo === "sem_permissao"
      ? undefined
      : aparencia.dados;
  const {
    aberta: provador,
    abrir: personalizar,
    encerrar: fecharProvador,
  } = useAbertura<{ acionador: HTMLElement }>();
  const [periodo, ir] = useState<DiaCivil | null>(null);
  const [ultima, lembrar] = useState<UltimaMarca | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const devolverFoco = () => titulo.current?.focus();
  const ordem = useRef(0);
  const marcar: Marcar = (id, dia, marcado) => {
    const habito = rotina?.habitos.find((h) => h.id === id);
    if (!habito) return;
    gravar(id, dia, marcado);
    lembrar({ id, dia, marcado, nome: habito.nome, ordem: ++ordem.current });
  };
  useEffect(() => {
    if (!ultima) return;
    const timer = setTimeout(() => lembrar(null), 7500);
    return () => clearTimeout(timer);
  }, [ultima]);
  const motivo = useId();
  const semInternet = useHabitosNoMac().semInternet ? motivo : undefined;
  const desarquivar = useDesarquivar(revalidar);
  const focarArquivado = useFocoNoArquivado(Boolean(editando), rotina);
  const nada = rotina && !rotina.habitos.length && !rotina.arquivados.length;
  // Ao salvar o primeiro hábito, o convite que abriu a janela dá lugar à semana.
  const estavaVazia = useRef(false);
  useEffect(() => {
    if (!semConta || nada === undefined) return;
    if (estavaVazia.current && !nada && document.activeElement === document.body)
      titulo.current?.focus();
    estavaVazia.current = nada;
  }, [nada, semConta]);
  const nivel = rotina && !falha ? expressao(rotina) : 0;
  const saudacao = nada
    ? "Vamos começar?"
    : !visual?.visible
      ? "Sua semana"
      : ["Bom te ver!", "Boa!", "Que ritmo!", "Semana completa!"][nivel];
  const total = rotina?.meta;
  const ultimaLinha = linhas?.habitos.find((h) => h.id === ultima?.id);
  const confirmacao =
    ultima && !falha && ultimaLinha?.marcas.includes(ultima.dia) === ultima.marcado ? ultima : null;

  return (
    <div className="painel habitos" onFocusCapture={(e) => revelarFoco(e.target)}>
      <header className="habitos-cabecalho">
        <div className="habitos-data">
          <h1 ref={titulo} tabIndex={-1}>
            Hábitos
          </h1>
          <p>{rotina && nomeDoDia(rotina.hoje)}</p>
        </div>
        <AcaoDoCabecalho />
        <Botao
          variante="contorno"
          className="habito-personalizar"
          aria-label="Personagem"
          disabled={!rotina || !visual}
          onClick={(e) => personalizar({ acionador: e.currentTarget })}
        >
          <Icone nome="perfil" tamanho={18} />
          <span>Personagem</span>
        </Botao>
        {(!semConta || (rotina && !nada)) && (
          <Botao
            variante="horizonte"
            aria-label="Novo hábito"
            data-comando="habitos.novo"
            aria-describedby={semInternet}
            disabled={!rotina || Boolean(semInternet)}
            onClick={(evento) => criar({ acionador: evento.currentTarget })}
          >
            <Icone nome="mais" tamanho={18} />
            <span>Novo hábito</span>
          </Botao>
        )}
      </header>
      {!rotina && erro && (
        <SemLeitura titulo="Hábitos" semPermissao={semPermissao} tentarDeNovo={tentarDeNovo} />
      )}
      {!rotina && !erro && (
        <Bloco titulo="Rotina da semana">
          <Esqueleto rotulo="Carregando hábitos…" />
        </Bloco>
      )}
      {rotina && (
        <>
          <Avisos
            falha={
              semConta && falha
                ? "Não foi possível salvar a marca. Confira o dia e tente de novo."
                : (falha ?? desarquivar.falha)
            }
            desatualizado={Boolean(erro)}
            tentarDeNovo={tentarDeNovo}
            mudancas={mudancas}
            devolverFoco={devolverFoco}
          />
          {semInternet && (
            <p id={semInternet} className="habitos-desatualizados">
              Para criar, editar ou arquivar: {PRECISA_DE_INTERNET.toLowerCase()}
            </p>
          )}
          <Pendencias {...pendencias} devolverFoco={devolverFoco} />
          {aparencia.erro && !visual && (
            <p className="habitos-desatualizados" role="status">
              Não foi possível abrir o personagem.{" "}
              <Botao variante="texto" onClick={aparencia.tentarDeNovo}>
                Tentar de novo
              </Botao>
            </p>
          )}
          <section
            aria-label="Meta semanal"
            className={visual?.visible ? "habitos-meta" : "habitos-meta habitos-discretos"}
          >
            <div className="habito-saudacao">
              <h2>{saudacao}</h2>
              {semConta && nada && (
                <Botao
                  variante="horizonte"
                  data-comando="habitos.novo"
                  onClick={(e) => criar({ acionador: e.currentTarget })}
                >
                  <Icone nome="mais" tamanho={18} />
                  Criar hábito
                </Botao>
              )}
              {nada ? null : total && total.total > 0 ? (
                <div aria-live="polite" aria-atomic="true">
                  <p>
                    <strong>
                      {total.feitos} de {total.total}
                    </strong>{" "}
                    registros na semana <span className="leitor">{total.percentual}%</span>
                  </p>
                  <progress
                    className="habitos-meta-barra"
                    value={total.feitos}
                    max={total.total}
                    aria-label={`Meta da semana: ${total.feitos} de ${total.total} registros`}
                  />
                </div>
              ) : (
                <p>
                  {rotina.habitos.length > 0 &&
                  rotina.habitos.every((h) => h.resultado === "pausada")
                    ? "Sem meta nesta semana: os hábitos estão pausados."
                    : "Sem meta nesta semana."}
                </p>
              )}
            </div>
            {visual?.visible && (
              <>
                <Enseada nivel={nivel} />
                <button
                  type="button"
                  className="habito-amigo"
                  onClick={(e) => personalizar({ acionador: e.currentTarget })}
                >
                  <Personagem visual={visual} nivel={nivel} aceno={confirmacao?.ordem ?? 0} />
                  <span className="leitor">, personalizar</span>
                </button>
              </>
            )}
          </section>
          {!semConta && nada && (
            <TelaEstado titulo="Nenhum hábito ainda" icone="lista">
              <Botao
                variante="horizonte"
                disabled={Boolean(semInternet)}
                aria-describedby={semInternet}
                onClick={(e) => criar({ acionador: e.currentTarget })}
              >
                Criar hábito
              </Botao>
            </TelaEstado>
          )}
          {!nada && linhas && (
            <div className="habitos-blocos">
              <div>
                {rotina.habitos.length > 0 ? (
                  <Semana
                    rotina={rotina}
                    linhas={linhas}
                    segunda={periodo && periodo < rotina.segunda ? periodo : rotina.segunda}
                    ir={ir}
                    marcar={marcar}
                    editar={(habito, alvo) => editar({ habito, acionador: alvo })}
                    semInternet={semInternet}
                  />
                ) : (
                  <p>Seus hábitos estão arquivados. Você pode retomá-los abaixo.</p>
                )}
              </div>
              <div>
                <Calendario
                  rotina={rotina}
                  linhas={linhas}
                  verSemana={(segunda) => {
                    ir(segunda);
                    requestAnimationFrame(() =>
                      document.querySelector<HTMLElement>(".habitos-rotina h2")?.focus(),
                    );
                  }}
                />
                {visual?.visible && <Postais rotina={rotina} visual={visual} />}
              </div>
            </div>
          )}
          {confirmacao && (
            <div className="habito-retorno" key={confirmacao.ordem}>
              {visual?.visible && <Personagem visual={visual} nivel={nivel} decorativo />}
              <span role="status">
                {confirmacao.nome} · {confirmacao.marcado ? "Dia marcado" : "Marca desfeita"}
              </span>
              <button
                type="button"
                className="habito-link"
                onClick={() => {
                  gravar(confirmacao.id, confirmacao.dia, !confirmacao.marcado);
                  lembrar(null);
                }}
              >
                Desfazer
              </button>
              <button
                type="button"
                aria-label="Dispensar confirmação"
                onClick={() => lembrar(null)}
              >
                <Icone nome="fechar" tamanho={16} />
              </button>
            </div>
          )}
          {visual && provador && (
            <Vestuario
              key={provador.abertura}
              acionador={provador.acionador}
              semConta={semConta}
              inicial={visual}
              consulta={aparencia}
              fechar={() => fecharProvador(provador.abertura)}
            />
          )}
          {rotina.arquivados.length > 0 && (
            <Bloco titulo="Arquivados" className="habitos-arquivados">
              <ul>
                {rotina.arquivados.map((habito) => (
                  <li key={habito.id}>
                    <IconeDoHabito habito={habito} />
                    <span className="habito-arquivado-nome">{habito.nome}</span>
                    <Botao
                      id={idDeDesarquivar(habito.id)}
                      variante="contorno"
                      aria-label={`Desarquivar ${habito.nome}`}
                      aria-describedby={semInternet}
                      disabled={Boolean(semInternet)}
                      carregando={desarquivar.enviando === habito.id}
                      onClick={() => void desarquivar.enviar(habito.id, habito.version)}
                    >
                      Desarquivar
                    </Botao>
                  </li>
                ))}
              </ul>
            </Bloco>
          )}
        </>
      )}
      {criando && (
        <NovoHabito
          key={criando.abertura}
          acionador={criando.acionador}
          aoMudar={() => void revalidar()}
          aoFechar={() => encerrarCriacao(criando.abertura)}
        />
      )}
      {editando && (
        <EditarHabito
          key={editando.abertura}
          habito={editando.habito}
          acionador={editando.acionador}
          aoMudar={() => void revalidar()}
          aoArquivar={() => focarArquivado(editando.habito.id, editando.acionador)}
          aoFechar={() => encerrarEdicao(editando.abertura)}
        />
      )}
    </div>
  );
}

const idDeDesarquivar = (id: string) => `desarquivar-${id}`;

/**
 * Arquivar tira da tela a linha de quem abriu a janela, e o foco cairia no corpo da página.
 * Ele vai para o Desarquivar do mesmo hábito, a menos que a pessoa já o tenha posto em outro lugar.
 */
function useFocoNoArquivado(janelaAberta: boolean, rotina: unknown) {
  const pendente = useRef<{ id: string; acionador: HTMLElement } | null>(null);
  // Sem lista de dependências: a janela e a releitura terminam em qualquer ordem.
  useEffect(() => {
    if (!pendente.current || janelaAberta || !rotina) return;
    const { id, acionador } = pendente.current;
    const botao = document.getElementById(idDeDesarquivar(id));
    if (!botao) return;
    pendente.current = null;
    const foco = document.activeElement;
    if (foco === document.body || foco === acionador) botao.focus();
  });
  return (id: string, acionador: HTMLElement) => {
    pendente.current = { id, acionador };
  };
}

function useDesarquivar(revalidar: () => Promise<void>) {
  const { dados: porta, ids, relogio } = useCliente();
  const [enviando, setEnviando] = useState<string | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  return {
    enviando,
    falha,
    async enviar(id: string, versao: number) {
      if (enviando) return;
      setEnviando(id);
      setFalha(null);
      try {
        const recibo = await porta.enviar(
          criarOperacao(
            {
              command: "desarquivarHabito",
              entity_id: id,
              observed_version: versao,
              changes: { archived: { seen: true, next: false } },
            },
            { ids, relogio },
          ),
        );
        if (recibo.result !== "applied") setFalha("Este hábito mudou em outro lugar.");
      } catch (causa) {
        setFalha(
          avisoSemConcluir(
            "Não foi possível desarquivar. Confira a conexão e tente de novo.",
            causa,
          ),
        );
      } finally {
        await revalidar();
        setEnviando(null);
      }
    },
  };
}
