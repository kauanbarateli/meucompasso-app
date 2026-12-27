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
  esquecerPrimeiroEnvio,
  type Identificadores,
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
  const [falha, setFalha] = useState<{ tipo: Tipo; texto: string; aceite?: boolean }>();
  const [enviando, setEnviando] = useState(false);
  const bloqueado = useRef(false);
  const idsEmMemoria = useRef<Partial<Record<Tipo, Identificadores>>>({});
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
      const ids =
        idsEmMemoria.current[tipo] ??
        identificadores(tipo, () => {
          const operacao = criarOperacao(provisoria, cliente);
          return {
            entidade: operacao.entity_id,
            operacao: operacao.operation_id,
          };
        });
      idsEmMemoria.current[tipo] = ids;
      const operacao: Operacao = {
        ...montar(ids.entidade),
        contract: "sync/v1",
        operation_id: ids.operacao,
        after: null,
        created_at: instanteDoPrimeiroEnvio(ids.operacao),
      };
      const recibo = await cliente.dados.enviar(operacao);
      esquecerPrimeiroEnvio(tipo);
      delete idsEmMemoria.current[tipo];
      if (recibo.result !== "applied") {
        throw new Error(
          recibo.message ?? "Não foi possível salvar. Confira os dados e tente de novo.",
        );
      }
      aoSalvar();
    } catch (erro) {
      const outroTexto = erro instanceof FalhaDeDados && erro.codigo === "conflito_de_recibo";
      if (outroTexto) {
        esquecerPrimeiroEnvio(tipo);
        delete idsEmMemoria.current[tipo];
      }
      setFalha({
        tipo,
        aceite: erro instanceof FalhaDeDados && erro.codigo === "aceite_pendente",
        texto: outroTexto
          ? "O envio anterior já tinha chegado, com outro texto. Confira se ele está lá. Para guardar também este, salve de novo."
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
          {falha.aceite && (
            <>
              {" "}
              <a href="/aceite" target="_blank" rel="noopener noreferrer">
                Ler e aceitar os textos
              </a>
            </>
          )}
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
