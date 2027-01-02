"use client";

/**
 * A escolha do hábito em que o estudo do curso conta (ADR 0133). Ligar é o consentimento: a frase
 * diz o efeito antes, e nada muda sem o clique.
 */
import { criarOperacao, FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { avisoSemServico, Botao, CampoEscolha } from "@app/ui";
import { useId, useRef, useState } from "react";
import { useEstudosNoMac } from "./no-mac.tsx";

interface Ligacao {
  id: string;
  version: number;
  habit_id: string | null;
}

export function HabitoDoCurso({ curso }: { curso: string }) {
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const ligacoes = useConsulta<{ items: Ligacao[] }>("ligacoesDeHabito", { mudaComDia: false });
  const habitos = useConsulta<{ items: { id: string; nome: string }[] }>("habitosParaEstudos", {
    mudaComDia: false,
  });
  const [escolha, setEscolha] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState("");
  const [erro, setErro] = useState("");
  const titulo = useRef<HTMLHeadingElement>(null);
  const idDoTitulo = useId();
  const atual = ligacoes.dados?.items.find((item) => item.id === curso);
  const escolhido = atual?.habit_id ?? null;
  const opcoes = habitos.dados?.items;
  const nome = opcoes?.find((item) => item.id === escolhido)?.nome;
  const falha = ligacoes.erro ?? habitos.erro;
  const semPermissao = falha instanceof FalhaDeDados && falha.codigo === "sem_permissao";

  async function ligar(habito: string | null) {
    setEnviando(true);
    setErro("");
    setAviso("");
    try {
      const recibo = await cliente.dados.enviar(
        criarOperacao(
          {
            command: "ligarEstudoAoHabito",
            entity_id: curso,
            observed_version: atual?.version ?? 1,
            changes: { habit_id: { seen: escolhido, next: habito } },
          },
          cliente,
        ),
      );
      if (recibo.result !== "applied") {
        setErro(recibo.message ?? "A escolha mudou em outro lugar. Confira e tente de novo.");
      } else {
        setEscolha("");
        setAviso(
          local
            ? habito
              ? "Hábito vinculado."
              : "Vínculo removido."
            : habito
              ? "O estudo passa a contar no hábito."
              : "O estudo parou de contar.",
        );
      }
      await ligacoes.revalidar();
      // O botão usado some com a resposta: o foco fica no título do trecho.
      titulo.current?.focus();
    } catch (causa) {
      setErro(
        !local && causa instanceof FalhaDeDados && causa.codigo === "sem_internet"
          ? avisoSemServico("Para mudar, é preciso internet.")
          : "Não foi possível salvar a escolha. Tente de novo.",
      );
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section className="estudos-habito" aria-labelledby={idDoTitulo}>
      <h3 id={idDoTitulo} ref={titulo} tabIndex={-1}>
        {local ? "Hábito" : "Conta no hábito"}
      </h3>
      {!ligacoes.dados && !falha && <p role="status">Carregando…</p>}
      {semPermissao && <p role="alert">Você não tem permissão para ver os hábitos.</p>}
      {falha && !semPermissao && !ligacoes.dados && (
        <p role="alert">
          Não foi possível carregar a ligação com o hábito.{" "}
          <Botao
            variante="texto"
            onClick={() => {
              ligacoes.tentarDeNovo();
              habitos.tentarDeNovo();
            }}
          >
            Tentar novamente
          </Botao>
        </p>
      )}
      {ligacoes.dados && escolhido && (
        <>
          <p>
            {opcoes && !nome
              ? local
                ? "O hábito vinculado está indisponível."
                : "O hábito escolhido está arquivado ou desligado. O estudo não conta nele agora."
              : `Concluir uma sessão deste curso marca o dia em ${nome ?? "um hábito escolhido"}.`}
          </p>
          <p>
            {local
              ? "Ao desvincular, as marcas anteriores ficam guardadas."
              : "Parar de contar mantém o que já foi marcado."}
          </p>
          <Botao variante="texto" disabled={enviando} onClick={() => void ligar(null)}>
            {local ? "Desvincular hábito" : "Parar de contar"}
          </Botao>
        </>
      )}
      {ligacoes.dados &&
        !escolhido &&
        !opcoes &&
        !semPermissao &&
        (habitos.erro ? (
          <p role="alert">
            {!local &&
            habitos.erro instanceof FalhaDeDados &&
            habitos.erro.codigo === "sem_internet"
              ? avisoSemServico("Para ligar este curso a um hábito, é preciso internet.")
              : "Não foi possível carregar os hábitos."}{" "}
            <Botao variante="texto" onClick={habitos.tentarDeNovo}>
              Tentar novamente
            </Botao>
          </p>
        ) : (
          <p role="status">Carregando os hábitos…</p>
        ))}
      {ligacoes.dados && !escolhido && opcoes?.length === 0 && (
        <>
          <p>Nenhum hábito disponível.</p>
          <Botao variante="texto" onClick={() => cliente.navegacao.irPara("/habitos")}>
            Ver hábitos
          </Botao>
        </>
      )}
      {ligacoes.dados && !escolhido && !!opcoes?.length && (
        <form
          onSubmit={(evento) => {
            evento.preventDefault();
            if (escolha) void ligar(escolha);
          }}
        >
          <p>Só as próximas sessões concluídas marcam o dia no hábito escolhido.</p>
          <CampoEscolha
            id={`${idDoTitulo}-habito`}
            rotulo="Hábito"
            value={escolha}
            onChange={(evento) => setEscolha(evento.currentTarget.value)}
          >
            <option value="">Escolha um hábito</option>
            {opcoes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.nome}
              </option>
            ))}
          </CampoEscolha>
          <Botao type="submit" variante="contorno" disabled={!escolha || enviando}>
            {local ? "Vincular hábito" : "Contar neste hábito"}
          </Botao>
        </form>
      )}
      {aviso && <p role="status">{aviso}</p>}
      {erro && <p role="alert">{erro}</p>}
    </section>
  );
}
