/** Compara os controles no instante da saída, inclusive antes de o React redesenhar. */
import { type FormEvent, type RefObject, useCallback, useLayoutEffect, useRef } from "react";

type Campo = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Registro = {
  inicial: string;
  atual: string;
  campo: Campo;
  escrito: boolean;
  escolha: boolean;
  tocado: boolean;
};

function controle(alvo: EventTarget | null): alvo is Campo {
  return (
    alvo instanceof HTMLInputElement ||
    alvo instanceof HTMLTextAreaElement ||
    alvo instanceof HTMLSelectElement
  );
}
function escrito(campo: Campo) {
  return (
    campo instanceof HTMLTextAreaElement ||
    (campo instanceof HTMLInputElement &&
      !["hidden", "file", "checkbox", "radio", "button", "submit"].includes(campo.type) &&
      !campo.readOnly &&
      !campo.disabled)
  );
}
function elegivel(campo: Campo) {
  return (
    Boolean(campo.id || campo.name) &&
    !(
      campo instanceof HTMLInputElement &&
      ["hidden", "file", "button", "submit"].includes(campo.type)
    )
  );
}
function valor(campo: Campo) {
  return campo instanceof HTMLInputElement && ["checkbox", "radio"].includes(campo.type)
    ? String(campo.checked)
    : campo.value;
}

/** A chave do passo conserva o antes mesmo quando seus campos saem e voltam ao DOM. */
export function useCamposDoRascunho(formulario: RefObject<HTMLFormElement | null>, passo: string) {
  const registros = useRef(new Map<string, Registro>());
  const fase = useRef(passo);
  fase.current = passo;
  const chave = (campo: Campo) => `${fase.current}:${campo.id || campo.name}`;
  const controles = () =>
    Array.from(formulario.current?.querySelectorAll<Campo>("input, textarea, select") ?? []).filter(
      elegivel,
    );
  useLayoutEffect(() => {
    for (const campo of controles()) {
      const id = chave(campo);
      const anterior = registros.current.get(id);
      if (anterior) {
        anterior.campo = campo;
        if (!anterior.tocado) {
          anterior.inicial = valor(campo);
          anterior.atual = valor(campo);
          anterior.escrito = escrito(campo);
        }
      } else
        registros.current.set(id, {
          inicial: valor(campo),
          atual: valor(campo),
          campo,
          escrito: escrito(campo),
          escolha: false,
          tocado: false,
        });
    }
  });
  function registrar(evento: FormEvent<HTMLFormElement>) {
    const campo = evento.target;
    if (!controle(campo) || !elegivel(campo)) return;
    const id = chave(campo);
    const registro = registros.current.get(id);
    if (!registro) return;
    registro.campo = campo;
    registro.atual = valor(campo);
    registro.tocado = true;
    registro.escrito ||= escrito(campo);
    registro.escolha ||= !escrito(campo) && controles().some(escrito);
  }
  const mudou = useCallback(() => {
    const itens = [...registros.current.values()];
    const difere = (item: Registro) =>
      item.tocado && (item.campo.isConnected ? valor(item.campo) : item.atual) !== item.inicial;
    const textoMudou = itens.some((item) => item.escrito && difere(item));
    const atuais = Array.from(
      formulario.current?.querySelectorAll<Campo>("input, textarea, select") ?? [],
    ).filter(elegivel);
    return (
      textoMudou || (atuais.some(escrito) && itens.some((item) => item.escolha && difere(item)))
    );
  }, [formulario]);
  return { registrar, mudou };
}
