"use client";

import { MeuPerfil } from "@app/conta/interface";
import { Botao, CampoSenha } from "@app/ui";
import { createContext, type FormEvent, useContext, useState } from "react";
import { pedirSobreSenha } from "./pedido-de-senha.ts";
import { PrazosNaPrevia } from "./previa-do-fuso.tsx";
import { FormularioDeSair } from "./saida.tsx";
import "./entrada.css";

const ContaDoPerfil = createContext<string | null>(null);
export const ContextoDoPerfilWeb = ContaDoPerfil.Provider;

export function MeuPerfilWeb() {
  const conta = useContext(ContaDoPerfil);
  const [enviando, enviar] = useState(false);
  const [falha, falhar] = useState<string>();
  const [trocada, concluir] = useState(false);

  async function trocar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!conta || enviando) return;
    const formulario = evento.currentTarget;
    const campos = new FormData(formulario);
    enviar(true);
    concluir(false);
    falhar(undefined);
    const resposta = await pedirSobreSenha(
      "/api/trocar-senha",
      {
        senhaAtual: String(campos.get("senhaAtual")),
        senha: String(campos.get("senha")),
      },
      conta,
    );
    enviar(false);
    if (resposta.ok) {
      formulario.reset();
      concluir(true);
    } else falhar(resposta.mensagem);
  }

  if (!conta) return <MeuPerfil Previa={PrazosNaPrevia} />;

  return (
    <MeuPerfil Previa={PrazosNaPrevia}>
      <div className="conta-acoes-do-perfil">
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
          {trocada && (
            <span role="status">
              Senha trocada. Os outros aparelhos vão pedir a entrada de novo.
            </span>
          )}
          <p className="entrada-dica">Seus outros aparelhos vão pedir para entrar de novo.</p>
          <Botao type="submit" variante="horizonte" carregando={enviando}>
            Trocar a senha
          </Botao>
        </form>
        <FormularioDeSair conta={conta} />
      </div>
    </MeuPerfil>
  );
}
