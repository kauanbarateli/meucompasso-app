"use client";

import { primeiroLivro } from "@app/biblioteca/interface";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useProtegerRascunho } from "@app/cliente/interface";
import { primeiraContaAPagar } from "@app/financas/interface";
import { primeiroHabito } from "@app/habitos/interface";
import { primeiraNota } from "@app/notas/interface";
import { Botao, Campo, useHidratado } from "@app/ui";
import { type FormEvent, useRef, useState } from "react";
import {
  chaveDoPrimeiroEnvio,
  identificadores,
  instanteDoPrimeiroEnvio,
} from "./primeiro-envio.ts";

type Tipo = "leitura" | "conta" | "nota" | "habito";
export type RascunhosIniciais = Record<Tipo, string> & { valor: string; vencimento: string };

export function PrimeiroRegistro({
  tipo,
  rascunhos,
  mudar,
  aoSalvar,
  aoPular,
  aoOcupar,
}: {
  tipo: Tipo;
  rascunhos: RascunhosIniciais;
  mudar: (campo: keyof RascunhosIniciais, valor: string) => void;
  aoSalvar: () => void;
  aoPular: () => void;
  aoOcupar: (ocupado: boolean) => void;
}) {
  const cliente = useCliente();
  const hidratado = useHidratado();
  const [falha, setFalha] = useState<{ tipo: Tipo; texto: string }>();
  const [enviando, setEnviando] = useState(false);
  const bloqueado = useRef(false);
  const pendentes = useRef<Partial<Record<Tipo, Operacao>>>({});
  useProtegerRascunho(Object.values(rascunhos).some((valor) => valor.length > 0));
  const rotulo = {
    leitura: "Título do livro",
    conta: "Nome da conta",
    nota: "Título da nota",
    habito: "Nome do hábito",
  }[tipo];

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (bloqueado.current || !hidratado) return;
    bloqueado.current = true;
    setEnviando(true);
    aoOcupar(true);
    setFalha(undefined);
    try {
      // Valida antes de reservar identificadores; o comando pertence à interface do módulo.
      const montar = (id: string) => {
        switch (tipo) {
          case "leitura":
            return primeiroLivro(id, rascunhos.leitura);
          case "conta":
            return primeiraContaAPagar(id, rascunhos.conta, rascunhos.valor, rascunhos.vencimento);
          case "nota":
            return primeiraNota(id, rascunhos.nota);
          case "habito":
            return primeiroHabito(id, rascunhos.habito);
        }
      };
      const provisoria = montar(cliente.ids.novo());
      const ids = identificadores(tipo, () => {
        const operacao = criarOperacao(provisoria, cliente);
        return {
          entidade: operacao.entity_id,
          operacao: operacao.operation_id,
        };
      });
      const comando = montar(ids.entidade);
      const anterior = pendentes.current[tipo];
      if (anterior && JSON.stringify(anterior.changes) !== JSON.stringify(comando.changes))
        throw new Error(
          "O envio anterior ainda não foi confirmado. Confira seus registros antes de alterar este texto.",
        );
      const operacao: Operacao = anterior ?? {
        ...comando,
        contract: "sync/v1",
        operation_id: ids.operacao,
        after: null,
        created_at: instanteDoPrimeiroEnvio(ids.operacao),
      };
      pendentes.current[tipo] = operacao;
      const recibo = await cliente.dados.enviar(operacao);
      if (recibo.result !== "applied") {
        sessionStorage.removeItem(chaveDoPrimeiroEnvio(tipo));
        delete pendentes.current[tipo];
        throw new Error(
          recibo.message ?? "Não foi possível salvar. Confira os dados e tente de novo.",
        );
      }
      sessionStorage.removeItem(chaveDoPrimeiroEnvio(tipo));
      delete pendentes.current[tipo];
      aoSalvar();
    } catch (erro) {
      setFalha({
        tipo,
        texto:
          erro instanceof FalhaDeDados && erro.codigo === "conflito_de_recibo"
            ? "O envio anterior pode ter sido salvo com outros dados. Confira seus registros antes de tentar novamente."
            : erro instanceof Error
              ? erro.message
              : "Não foi possível salvar. Tente novamente.",
      });
    } finally {
      bloqueado.current = false;
      setEnviando(false);
      aoOcupar(false);
    }
  }

  return (
    <form className="primeira-tarefa" onSubmit={(evento) => void enviar(evento)}>
      <Campo
        id={`primeiro-${tipo}`}
        rotulo={rotulo}
        value={rascunhos[tipo]}
        readOnly={enviando}
        onChange={(evento) => mudar(tipo, evento.currentTarget.value)}
      />
      {tipo === "conta" && (
        <>
          <Campo
            id="primeiro-valor"
            rotulo="Valor"
            inputMode="decimal"
            value={rascunhos.valor}
            readOnly={enviando}
            onChange={(evento) => mudar("valor", evento.currentTarget.value)}
          />
          <Campo
            id="primeiro-vencimento"
            rotulo="Vencimento"
            type="date"
            value={rascunhos.vencimento}
            readOnly={enviando}
            onChange={(evento) => mudar("vencimento", evento.currentTarget.value)}
          />
        </>
      )}
      {falha?.tipo === tipo && (
        <p role="alert" className="erro">
          {falha.texto}
        </p>
      )}
      <div className="primeira-tarefa-acoes">
        <Botao type="submit" variante="horizonte" carregando={enviando} disabled={!hidratado}>
          Salvar no painel
        </Botao>
        <Botao variante="texto" className="primeira-tarefa-pular" onClick={aoPular}>
          Fazer depois
        </Botao>
      </div>
    </form>
  );
}
