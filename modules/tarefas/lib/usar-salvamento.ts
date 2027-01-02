/** O salvar de uma tela: retoma o envio sem recibo antes de escolher o identificador. */
import type { Fuso } from "@app/base/tempo";
import { useCliente } from "@app/cliente/interface";
import { useEffect, useRef, useState } from "react";
import type { Tarefa } from "../dominio.ts";
import { iniciarEnvio, retomarEnvio, retomarIdentificador, terminarEnvio } from "./retomada.ts";
import { AntigaJaSalva, criarSalvamento, type PedidoDaTarefa } from "./salvamento.ts";
import { avisoDeJaSalva, mesmoTitulo } from "./titulo.ts";

/** Quanto o salvar espera pela pergunta sobre o envio de antes. */
const ESPERA_DA_PERGUNTA_MS = 5_000;

/** O valor da promessa, ou nulo se ela não responder no prazo. */
async function noPrazo<T>(promessa: Promise<T>): Promise<{ valor: T } | null> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const esgotado = new Promise<null>((pronto) => {
    relogio = setTimeout(pronto, ESPERA_DA_PERGUNTA_MS, null);
  });
  try {
    return await Promise.race([promessa.then((valor) => ({ valor })), esgotado]);
  } finally {
    clearTimeout(relogio);
  }
}

/**
 * Sabida a tarefa do envio de antes, nada do que a pessoa escreveu é trocado sem aviso: campo
 * vazio confirma a antiga; o mesmo título só confirma automaticamente fora da edição. Outro
 * título ou edição em andamento avisam, e o salvar decide qual tarefa deve ser confirmada.
 */
export function useSalvamento(
  /** Chamado quando o envio de antes de recarregar tinha chegado, sem outro texto escrito. */
  aoRecuperar: (tarefa: Tarefa) => void,
  /** O que está no campo agora. */
  escrito: () => string,
  retomar = true,
  /** A pessoa está editando o campo, mesmo se o texto ainda coincide com o envio antigo. */
  estaEditando: () => boolean = () => false,
) {
  const { dados: porta, ids, relogio } = useCliente();
  const [retomada] = useState(() => (retomar ? retomarEnvio(porta) : Promise.resolve(null)));
  const [aviso, setAviso] = useState<string | null>(null);
  const salvamento = useRef<ReturnType<typeof criarSalvamento> | null>(null);
  const avisado = useRef(false);
  const salvando = useRef(false);
  const atual = useRef({ aoRecuperar, escrito, estaEditando });
  atual.current = { aoRecuperar, escrito, estaEditando };

  const avisar = useRef((tarefa: Tarefa) => {
    avisado.current = true;
    setAviso(avisoDeJaSalva(tarefa.title));
  });

  useEffect(() => {
    let montada = true;
    void retomada.then((antiga) => {
      // Com o salvar em andamento, ou já passado, é ele que decide.
      if (!montada || !antiga?.tarefa || salvando.current || salvamento.current) return;
      const texto = atual.current.escrito();
      if (
        !texto.trim() ||
        (!atual.current.estaEditando() && mesmoTitulo(texto, antiga.tarefa.title))
      ) {
        atual.current.aoRecuperar(antiga.tarefa);
      } else {
        avisar.current(antiga.tarefa);
      }
    });
    return () => {
      montada = false;
    };
  }, [retomada]);

  async function tentar(pedido: PedidoDaTarefa, fuso: Fuso): Promise<Tarefa | null> {
    if (!salvamento.current) {
      const resposta = await noPrazo(retomada);
      const antiga = resposta?.valor;
      if (antiga?.tarefa) {
        if (mesmoTitulo(pedido.title, antiga.tarefa.title)) return antiga.tarefa;
        // Para antes de gravar: a pessoa lê o aviso e salva de novo.
        if (!avisado.current) {
          avisar.current(antiga.tarefa);
          return null;
        }
      }
      // Só se reaproveita o identificador do envio que não se achou. Sem resposta, é o mesmo:
      // se ele tinha chegado, o serviço recusa o novo, e a tarefa antiga aparece aí.
      const pendente = resposta
        ? antiga && !antiga.tarefa
          ? antiga.id
          : null
        : await retomarIdentificador();
      salvamento.current = criarSalvamento(
        pendente ?? ids.novo(),
        porta,
        { ids, relogio },
        retomar
          ? { aoEnviar: iniciarEnvio, aoTerminar: terminarEnvio }
          : { aoEnviar: () => {}, aoTerminar: () => {} },
        pendente !== null,
      );
    }
    return salvamento.current(pedido, fuso);
  }

  return {
    /** A tarefa antiga existe e o campo diz outra coisa. */
    aviso,
    /** Nulo quando parou para avisar: nada foi enviado, ou o enviado foi recusado. */
    async salvar(pedido: PedidoDaTarefa, fuso: Fuso): Promise<Tarefa | null> {
      salvando.current = true;
      try {
        return await tentar(pedido, fuso);
      } catch (erro) {
        if (!(erro instanceof AntigaJaSalva)) throw erro;
        avisar.current(erro.tarefa);
        return null;
      } finally {
        salvando.current = false;
      }
    },
  };
}
