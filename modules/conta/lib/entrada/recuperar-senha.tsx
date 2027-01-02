/** Esqueci a senha e "Confira seu e-mail". */
import { Botao, Campo, Icone, useHidratado } from "@app/ui";
import { type FormEvent, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { MolduraDaEntrada } from "./moldura.tsx";
import { Caminho, type LadoDaEntrada, PAINEL_DA_ENTRADA, voltarPara } from "./partes.tsx";
import { type Desafio, RecusaDaEntrada, type RespostaDoDesafio } from "./recusa.ts";
import { RodapeLegal } from "./rodape-legal.tsx";
import { SemEnvioDeEmail } from "./sem-envio.ts";

export const AVISO_DO_COFRE =
  "Esta senha é só da conta. O Cofre tem a própria chave de recuperação.";
const RECEBIDO = "Se houver uma conta com este e-mail, o link chega em alguns minutos.";

export interface PedidoDoLink {
  email: string;
  desafio?: RespostaDoDesafio;
}

export function RecuperarSenha({
  marca,
  rodape = <RodapeLegal />,
  irPara,
  pedirLink,
  politica = <a href="/privacidade">política de privacidade</a>,
}: LadoDaEntrada & {
  /** Resolve com o pedido aceito, exista ou não a conta. Recusa com `RecusaDaEntrada`. */
  pedirLink(pedido: PedidoDoLink): Promise<void>;
  /** Como abrir a política. No app um link comum não sai da janela. */
  politica?: ReactNode;
}) {
  const hidratado = useHidratado();
  const semEnvio = useContext(SemEnvioDeEmail);
  const [enviando, enviar] = useState(false);
  const [recebido, receber] = useState(false);
  const [falha, falhar] = useState<string>();
  // Quem volta para conferir o endereço o encontra escrito.
  const [endereco, guardarEndereco] = useState("");
  const [desafio, setDesafio] = useState<Desafio>();
  const formulario = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (desafio)
      formulario.current?.querySelector<HTMLElement>('[name="resposta-desafio"]')?.focus();
  }, [desafio]);

  async function pedir(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    const campos = new FormData(evento.currentTarget);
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
      guardarEndereco(email);
      receber(true);
    } catch (erro) {
      if (erro instanceof RecusaDaEntrada && erro.desafio) setDesafio(erro.desafio);
      falhar(erro instanceof Error ? erro.message : "Não foi possível concluir. Tente de novo.");
    } finally {
      enviar(false);
    }
  }

  return (
    <MolduraDaEntrada
      marca={marca}
      painel={PAINEL_DA_ENTRADA}
      topo={{
        voltar: voltarPara("entrar", irPara),
        rotulo: recebido ? "Recuperar acesso" : "Sua conta",
        acao: irPara && (
          <Caminho para="entrar" irPara={irPara}>
            <Icone nome="seta" tamanho={16} />
            Já tenho conta
          </Caminho>
        ),
      }}
      chave={semEnvio ? "sem-envio" : recebido ? "recebido" : "pedido"}
      titulo={
        semEnvio
          ? "Ainda não dá para recuperar"
          : recebido
            ? "Confira seu e-mail"
            : "Recupere seu acesso"
      }
      explicacao={
        semEnvio ? (
          "Ainda não enviamos e-mail, então não há como receber um link de nova senha."
        ) : recebido ? (
          <span role="status">{RECEBIDO}</span>
        ) : (
          "Se esse e-mail estiver cadastrado, você receberá um link para escolher outra senha."
        )
      }
      rodape={rodape}
    >
      {semEnvio ? (
        <>
          <p className="moldura-aviso">
            <Icone nome="informacao" tamanho={16} />
            <span>Se precisar de ajuda, escreva para o contato da {politica}.</span>
          </p>
          <p className="entrada-outra">
            <Caminho para="entrar" irPara={irPara}>
              Voltar para entrar
            </Caminho>
          </p>
        </>
      ) : recebido ? (
        <>
          <p className="moldura-aviso">
            <Icone nome="informacao" tamanho={16} />
            <span>
              Use o link mais recente. Se não encontrar a mensagem, confira a pasta de spam.
            </span>
          </p>
          <div className="moldura-acoes">
            <Botao variante={irPara ? "contorno" : "horizonte"} onClick={() => receber(false)}>
              Conferir o endereço
            </Botao>
            <Caminho para="entrar" irPara={irPara}>
              Voltar para entrar
            </Caminho>
          </div>
        </>
      ) : (
        <>
          <form ref={formulario} method="post" className="entrada-formulario" onSubmit={pedir}>
            <Campo
              id="email"
              name="email"
              rotulo="E-mail"
              icone="mail"
              type="email"
              autoComplete="username"
              defaultValue={endereco}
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
            {falha && (
              <span role="alert" className="erro">
                {falha}
              </span>
            )}
            <Botao type="submit" variante="horizonte" carregando={enviando} disabled={!hidratado}>
              Enviar link de recuperação
            </Botao>
          </form>
          <p className="entrada-outra">
            <Caminho para="entrar" irPara={irPara}>
              Voltar para entrar
            </Caminho>
          </p>
          <p className="moldura-aviso">
            <Icone nome="permissao" tamanho={16} />
            <span>{AVISO_DO_COFRE}</span>
          </p>
        </>
      )}
    </MolduraDaEntrada>
  );
}
