"use client";

import { usePortaDeRascunhos } from "@app/cliente/rascunhos-interface";
import { MeuPerfil, SemEnvioDeEmail, useMinhaConta } from "@app/conta/interface";
import { Botao, Campo, CampoSenha, Selecao } from "@app/ui";
import { createContext, type FormEvent, useContext, useState, useSyncExternalStore } from "react";
import { pedirSobreSenha } from "./pedido-de-senha.ts";
import { PreviaNaTroca } from "./previa-do-fuso.tsx";
import { FormularioDeSair } from "./saida.tsx";
import "@app/ui/entrada.css";

const naoObservar = () => () => {};
const zero = () => 0;
export const ContaDoPerfil = createContext<string | null>(null);
export const ContextoDoPerfilWeb = ContaDoPerfil.Provider;

export function MeuPerfilWeb() {
  const conta = useContext(ContaDoPerfil);
  const semEnvio = useContext(SemEnvioDeEmail);
  const [enviando, enviar] = useState(false);
  const [falha, falhar] = useState<string>();
  const [trocada, concluir] = useState(false);
  const [trocandoEmail, enviarEmail] = useState(false);
  const [falhaEmail, setFalhaEmail] = useState("");
  const [emailSolicitado, setEmailSolicitado] = useState(false);
  const { tentarDeNovo } = useMinhaConta();
  const rascunhos = usePortaDeRascunhos();
  useSyncExternalStore(rascunhos?.observar ?? naoObservar, rascunhos?.versao ?? zero, zero);
  const [alterandoRascunhos, setAlterandoRascunhos] = useState(false);
  const [erroRascunhos, setErroRascunhos] = useState<string | null>(null);
  const [escolhaPendente, setEscolhaPendente] = useState<boolean | null>(null);
  /** A proteção não foi atualizada: depois da senha trocada, ou sem saber se trocou. */
  const [chavePendente, setChavePendente] = useState<false | "trocada" | "incerta">(false);
  const [avisouRisco, setAvisouRisco] = useState(false);

  async function trocarEndereco(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!conta || trocandoEmail) return;
    const formulario = evento.currentTarget;
    const campos = new FormData(formulario);
    enviarEmail(true);
    setFalhaEmail("");
    setEmailSolicitado(false);
    const resposta = await pedirSobreSenha(
      "/api/trocar-email",
      {
        email: String(campos.get("email")),
        senhaAtual: String(campos.get("senhaAtual")),
      },
      conta,
    );
    enviarEmail(false);
    if (resposta.ok) {
      formulario.reset();
      setEmailSolicitado(true);
      tentarDeNovo();
    } else setFalhaEmail(resposta.mensagem);
  }

  async function trocar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!conta || enviando) return;
    const formulario = evento.currentTarget;
    const campos = new FormData(formulario);
    enviar(true);
    concluir(false);
    falhar(undefined);
    const preparados = !rascunhos || (await rascunhos.prepararTrocaDeSenha());
    if (!preparados && !avisouRisco) {
      enviar(false);
      setAvisouRisco(true);
      falhar(
        "Não foi possível acessar a chave. Se trocar a senha agora, seus rascunhos podem se perder.",
      );
      return;
    }
    setAvisouRisco(false);
    const resposta = await pedirSobreSenha(
      "/api/trocar-senha",
      {
        senhaAtual: String(campos.get("senhaAtual")),
        senha: String(campos.get("senha")),
      },
      conta,
    );
    if (resposta.ok) {
      formulario.reset();
      const protegido = await rascunhos?.atualizarDepoisDaSenha();
      if (protegido === false) {
        setChavePendente("trocada");
        falhar(
          "Senha trocada. Não foi possível atualizar a proteção; seus rascunhos antigos podem ter se perdido. Mantenha esta aba aberta e tente proteger novamente.",
        );
      } else concluir(true);
    } else if (resposta.semResposta && (await rascunhos?.atualizarDepoisDaSenha()) === false) {
      // A senha pode ter trocado, e sem a chave nova o guardado não abre.
      setChavePendente("incerta");
      falhar(
        `${resposta.mensagem} Os rascunhos guardados podem ter se perdido. Copie o que está aberto antes de sair.`,
      );
    } else falhar(resposta.mensagem);
    enviar(false);
  }

  if (!conta) return <MeuPerfil Previa={PreviaNaTroca} />;

  return (
    <MeuPerfil Previa={PreviaNaTroca}>
      <div className="conta-acoes-do-perfil">
        {rascunhos && (
          <section aria-label="Rascunhos neste navegador">
            <Selecao
              rotulo="Este navegador é meu"
              checked={escolhaPendente ?? rascunhos.estado() === "ligado"}
              disabled={alterandoRascunhos}
              onChange={(evento) => {
                const ligar = evento.currentTarget.checked;
                setEscolhaPendente(ligar);
                setAlterandoRascunhos(true);
                setErroRascunhos(null);
                void (ligar ? rascunhos.ligar() : rascunhos.desligar())
                  .then((ok) => {
                    if (!ok)
                      setErroRascunhos(
                        rascunhos.motivo() ?? "Outra aba mudou a escolha. Confira e tente de novo.",
                      );
                  })
                  .finally(() => {
                    setEscolhaPendente(null);
                    setAlterandoRascunhos(false);
                  });
              }}
            />
            <p>
              Com esta escolha, rascunhos ficam cifrados neste navegador. Sem ela, dependem da aba
              aberta.
            </p>
            {alterandoRascunhos && (
              <p role="status">Aguardando confirmação. Até lá, o texto depende da aba aberta.</p>
            )}
            {erroRascunhos && <p role="alert">{erroRascunhos}</p>}
          </section>
        )}
        <form method="post" className="entrada-formulario" onSubmit={trocar}>
          <CampoSenha
            id="senha-atual"
            name="senhaAtual"
            rotulo="Senha atual"
            autoComplete="current-password"
            required
          />
          <CampoSenha
            id="senha-nova"
            name="senha"
            rotulo="Nova senha"
            autoComplete="new-password"
            required
          />
          {falha && (
            <span role="alert" className="erro">
              {falha}
            </span>
          )}
          {chavePendente && rascunhos && (
            <Botao
              type="button"
              onClick={() => {
                void rascunhos.atualizarDepoisDaSenha().then((ok) => {
                  if (ok) {
                    setChavePendente(false);
                    if (chavePendente === "incerta") {
                      falhar("A senha pode já ter sido trocada. Se precisar entrar, use a nova.");
                    } else {
                      falhar(undefined);
                      concluir(true);
                    }
                  }
                });
              }}
            >
              Tentar proteger rascunhos de novo
            </Botao>
          )}
          {trocada && (
            <span role="status">
              Senha trocada. Os outros aparelhos vão pedir a entrada de novo.
            </span>
          )}
          <p className="entrada-dica">Seus outros aparelhos vão pedir para entrar de novo.</p>
          <Botao type="submit" variante="horizonte" carregando={enviando}>
            {avisouRisco ? "Trocar mesmo assim" : "Trocar a senha"}
          </Botao>
        </form>
        {semEnvio ? (
          <p className="entrada-dica">O envio de e-mail ainda não está disponível.</p>
        ) : (
          <form method="post" className="entrada-formulario" onSubmit={trocarEndereco}>
            <Campo id="novo-email" name="email" rotulo="Novo e-mail" type="email" required />
            <CampoSenha
              id="senha-para-email"
              name="senhaAtual"
              rotulo="Senha atual para trocar e-mail"
              autoComplete="current-password"
              required
            />
            {falhaEmail && <span role="alert">{falhaEmail}</span>}
            {emailSolicitado && (
              <span role="status">Se possível, enviaremos um código ao endereço informado.</span>
            )}
            <Botao type="submit" variante="contorno" carregando={trocandoEmail}>
              Trocar e-mail
            </Botao>
          </form>
        )}
        <FormularioDeSair conta={conta} />
      </div>
    </MeuPerfil>
  );
}
