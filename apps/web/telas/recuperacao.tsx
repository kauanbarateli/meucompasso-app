"use client";

import { lerProduto } from "@app/base/produto";
import { SENHA } from "@app/conta/dominio";
import {
  AVISO_DO_COFRE,
  MolduraDaEntrada,
  PAINEL_DA_ENTRADA,
  type PedidoDoLink,
  RecuperarSenha,
  RecusaDaEntrada,
  RodapeLegal,
} from "@app/conta/interface";
import { Botao, CampoSenha, Icone, useHidratado } from "@app/ui";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Assinatura } from "./assinatura.tsx";
import { pedirSobreSenha } from "./pedido-de-senha.ts";

/** O "Esqueci a senha" é do módulo; aqui ele pede o link pela API do site. */
export function RecuperarSenhaWeb({ nome }: { nome: string }) {
  return <RecuperarSenha marca={marcaDe(nome)} pedirLink={pedirLink} />;
}

const marcaDe = (nome: string) => (
  <Assinatura nome={nome} endereco={lerProduto().marca.assinatura} />
);

async function pedirLink({ email, desafio }: PedidoDoLink) {
  const resposta = await pedirSobreSenha("/api/recuperar-senha", {
    email,
    ...(desafio && { desafio: { token: desafio.token, resposta: desafio.resposta } }),
  });
  if (!resposta.ok) throw new RecusaDaEntrada(resposta.mensagem, resposta);
}

type EstadoDoLink = "conferindo" | "valido" | "vencido" | "sem_resposta" | "trocada";

export function NovaSenha({ nome }: { nome: string }) {
  const hidratado = useHidratado();
  const token = useRef<string>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const [estado, mostrar] = useState<EstadoDoLink>("conferindo");
  const consulta = useRef<AbortController>(null);
  const troca = useRef<AbortController>(null);
  const [enviando, enviar] = useState(false);
  const [falha, falhar] = useState<string>();
  const [diferentes, apontar] = useState(false);

  const conferir = useCallback(async () => {
    const codigo = token.current;
    if (!codigo) {
      mostrar("vencido");
      return;
    }
    consulta.current?.abort();
    const abortar = new AbortController();
    consulta.current = abortar;
    mostrar("conferindo");
    const resposta = await pedirSobreSenha(
      "/api/conferir-recuperacao",
      { token: codigo },
      undefined,
      abortar.signal,
    );
    if (abortar.signal.aborted) return;
    mostrar(
      resposta.ok ? "valido" : resposta.codigo === "link_invalido" ? "vencido" : "sem_resposta",
    );
  }, []);

  useEffect(() => {
    const limparFormulario = () => {
      troca.current?.abort();
      formulario.current?.reset();
      enviar(false);
      falhar(undefined);
      apontar(false);
    };
    const lerLink = () => {
      const hash = window.location.hash.slice(1);
      if (!hash) return;
      // O fragmento só passa à memória, mesmo quando se cola outro link nesta aba.
      window.history.replaceState(null, "", window.location.pathname);
      token.current = hash;
      limparFormulario();
      void conferir();
    };
    if (window.location.hash) lerLink();
    else void conferir();

    const esquecer = () => {
      token.current = null;
      limparFormulario();
      mostrar("vencido");
      consulta.current?.abort();
    };
    const aoVoltar = (evento: PageTransitionEvent) => {
      if (evento.persisted) esquecer();
    };
    window.addEventListener("hashchange", lerLink);
    window.addEventListener("pagehide", esquecer);
    window.addEventListener("pageshow", aoVoltar);
    return () => {
      consulta.current?.abort();
      troca.current?.abort();
      window.removeEventListener("hashchange", lerLink);
      window.removeEventListener("pagehide", esquecer);
      window.removeEventListener("pageshow", aoVoltar);
    };
  }, [conferir]);

  async function trocar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const codigo = token.current;
    if (!codigo || enviando) return;
    const campos = evento.currentTarget;
    const digitado = new FormData(campos);
    const senha = String(digitado.get("senha"));
    falhar(undefined);
    apontar(senha !== digitado.get("confirmacao"));
    if (senha !== digitado.get("confirmacao")) {
      campos.querySelector<HTMLInputElement>('[name="confirmacao"]')?.focus();
      return;
    }
    enviar(true);
    const abortar = new AbortController();
    troca.current = abortar;
    const resposta = await pedirSobreSenha(
      "/api/nova-senha",
      { token: codigo, senha },
      undefined,
      abortar.signal,
    );
    if (abortar.signal.aborted) return;
    troca.current = null;
    enviar(false);
    if (resposta.ok || resposta.codigo === "link_invalido") {
      campos.reset();
      token.current = null;
      mostrar(resposta.ok ? "trocada" : "vencido");
    } else falhar(resposta.mensagem);
  }

  return (
    <MolduraDaEntrada
      marca={marcaDe(nome)}
      painel={PAINEL_DA_ENTRADA}
      topo={{
        voltar: "/entrar",
        rotulo: "Recuperar acesso",
        acao: (
          <a href="/entrar">
            <Icone nome="seta" tamanho={16} />
            Já tenho conta
          </a>
        ),
      }}
      chave={estado}
      titulo={
        estado === "vencido"
          ? "Link inválido"
          : estado === "trocada"
            ? "Senha atualizada"
            : "Escolha uma nova senha"
      }
      explicacao={
        estado === "valido"
          ? AVISO_DO_COFRE
          : estado === "trocada"
            ? "Use a nova senha na próxima vez que entrar."
            : undefined
      }
      rodape={<RodapeLegal />}
    >
      {estado === "conferindo" && <p role="status">Conferindo o link…</p>}
      {estado === "sem_resposta" && (
        <>
          <p role="alert">Sem resposta. Confira a conexão.</p>
          <div className="moldura-acoes">
            <Botao variante="contorno" onClick={() => void conferir()}>
              Tentar de novo
            </Botao>
          </div>
        </>
      )}
      {estado === "vencido" && (
        <>
          <p>Este link não vale mais.</p>
          <div className="moldura-acoes">
            <a className="botao botao--horizonte" href="/recuperar-senha">
              Pedir outro link
            </a>
            <a href="/entrar">Voltar para entrar</a>
          </div>
        </>
      )}
      {estado === "trocada" && (
        <>
          <p role="status" className="moldura-aviso">
            <Icone nome="concluido" tamanho={16} />
            <span>Senha trocada. Entre com a nova senha.</span>
          </p>
          <div className="moldura-acoes">
            <a className="botao botao--horizonte" href="/entrar">
              Entrar
            </a>
            <a href="/">Voltar ao site</a>
          </div>
        </>
      )}
      {estado === "valido" && (
        <form ref={formulario} method="post" className="entrada-formulario" onSubmit={trocar}>
          <CampoSenha
            id="nova-senha"
            name="senha"
            rotulo="Nova senha"
            icone="permissao"
            autoComplete="new-password"
            required
          />
          <p className="entrada-dica">Use {SENHA.minimo} caracteres ou mais.</p>
          <CampoSenha
            id="confirmar-nova-senha"
            name="confirmacao"
            rotulo="Confirme a nova senha"
            icone="permissao"
            autoComplete="new-password"
            erro={diferentes ? "As senhas não são iguais." : undefined}
            required
          />
          <p className="moldura-aviso">
            <Icone nome="permissao" tamanho={16} />
            <span>
              Escolha uma frase longa e exclusiva. Você pode usar um gerenciador de senhas.
            </span>
          </p>
          {falha && (
            <span role="alert" className="erro">
              {falha}
            </span>
          )}
          <Botao type="submit" variante="horizonte" carregando={enviando} disabled={!hidratado}>
            Salvar nova senha
          </Botao>
        </form>
      )}
    </MolduraDaEntrada>
  );
}
