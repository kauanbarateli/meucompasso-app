import { Bloco, Botao, Campo, useHidratado } from "@app/ui";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { CascaDaEntrada } from "./casca.tsx";
import { type Desafio, RecusaDaEntrada, type RespostaDoDesafio } from "./recusa.ts";

export const AVISO_DO_COFRE = "A senha do Cofre é outra e não muda aqui.";
const RECEBIDO = "Se houver uma conta com este e-mail, o link chega em alguns minutos.";

export interface PedidoDoLink {
  email: string;
  desafio?: RespostaDoDesafio;
}

export function RecuperarSenha({
  nome,
  pedirLink,
}: {
  nome: string;
  /** Resolve com o pedido aceito, exista ou não a conta. Recusa com `RecusaDaEntrada`. */
  pedirLink(pedido: PedidoDoLink): Promise<void>;
}) {
  const hidratado = useHidratado();
  const [enviando, enviar] = useState(false);
  const [recebido, receber] = useState(false);
  const [falha, falhar] = useState<string>();
  const [desafio, setDesafio] = useState<Desafio>();
  const formulario = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (desafio)
      formulario.current?.querySelector<HTMLElement>('[name="resposta-desafio"]')?.focus();
  }, [desafio]);

  async function pedir(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    const formulario = evento.currentTarget;
    const campos = new FormData(formulario);
    const email = String(campos.get("email"));
    enviar(true);
    falhar(undefined);
    try {
      await pedirLink({
        email,
        ...(desafio && {
          desafio: { token: desafio.token, resposta: String(campos.get("resposta-desafio") ?? "") },
        }),
      });
      formulario.reset();
      receber(true);
    } catch (erro) {
      if (erro instanceof RecusaDaEntrada && erro.desafio) setDesafio(erro.desafio);
      falhar(erro instanceof Error ? erro.message : "Não foi possível concluir. Tente de novo.");
    } finally {
      enviar(false);
    }
  }

  return (
    <CascaDaEntrada nome={nome}>
      <Bloco titulo="Recuperar senha">
        {recebido ? (
          <p role="status">{RECEBIDO}</p>
        ) : (
          <form ref={formulario} method="post" className="entrada-formulario" onSubmit={pedir}>
            <Campo
              id="email"
              name="email"
              rotulo="E-mail"
              type="email"
              autoComplete="username"
              required
            />
            {desafio && (
              <Campo
                id="resposta-desafio"
                name="resposta-desafio"
                rotulo={desafio.pergunta}
                autoComplete="off"
                required
              />
            )}
            <p className="entrada-dica">{AVISO_DO_COFRE}</p>
            {falha && (
              <span role="alert" className="erro">
                {falha}
              </span>
            )}
            <Botao type="submit" variante="horizonte" carregando={enviando} disabled={!hidratado}>
              Enviar link
            </Botao>
          </form>
        )}
      </Bloco>
      <p className="entrada-outra">
        <a href="/entrar">Voltar para entrar</a>
      </p>
    </CascaDaEntrada>
  );
}
