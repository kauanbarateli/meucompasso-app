"use client";

import { fuso } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { Bloco, Botao, Campo, Esqueleto, Icone, TelaEstado } from "@app/ui";
import { type FormEvent, type MouseEventHandler, type ReactNode, useId, useState } from "react";
import { respostaMinhaConta } from "./contrato.ts";
import { LinhaDoFuso, type PreviaDoFuso, SugestaoDeFuso } from "./lib/fuso.tsx";
import "./lib/conta.css";

function validarMinhaConta(valor: unknown) {
  const resultado = respostaMinhaConta.safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler a conta.");
  return resultado.data;
}

export function useMinhaConta() {
  const consulta = useConsulta("minhaConta", {
    validade: 60_000,
    mudaComDia: false,
    validar: validarMinhaConta,
  });
  const conta = consulta.dados;
  let regiao = null;
  try {
    if (conta) regiao = fuso(conta.fuso);
  } catch {
    /* O navegador não reconhece a região. */
  }
  return { ...consulta, dados: conta ? { ...conta, fuso: regiao } : undefined };
}

export function RodapeDaConta({
  endereco,
  ativo,
  aoAbrir,
}: {
  endereco: string;
  ativo: boolean;
  aoAbrir: MouseEventHandler<HTMLAnchorElement>;
}) {
  const { dados } = useMinhaConta();
  const nomes = dados?.nome.trim().split(/\s+/).filter(Boolean) ?? [];
  const iniciais =
    `${nomes[0]?.[0] ?? ""}${nomes.length > 1 ? (nomes.at(-1)?.[0] ?? "") : ""}`.toUpperCase();
  return (
    <a
      className="conta-rodape"
      href={endereco}
      aria-current={ativo ? "page" : undefined}
      aria-label={dados ? `${dados.nome} — Minha conta` : "Minha conta"}
      onClick={aoAbrir}
    >
      <span className="conta-avatar" aria-hidden="true">
        {dados ? iniciais : <Icone nome="perfil" tamanho={20} />}
      </span>
      <span className="conta-rodape-texto">
        <span>{dados?.nome ?? "Minha conta"}</span>
        {dados && <span className="conta-rodape-subtitulo">Minha conta</span>}
      </span>
      <Icone nome="ajustes" tamanho={18} className="conta-ajustes" />
    </a>
  );
}

export function AvisoDeEmailPendente({
  somenteNavegador = false,
}: {
  somenteNavegador?: boolean;
} = {}) {
  const { dados, tentarDeNovo } = useMinhaConta();
  const { dados: porta } = useCliente();
  const id = useId();
  const [dispensado, dispensar] = useState(false);
  const [ocupado, ocupar] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [erro, setErro] = useState("");
  if (!dados || (dados.emailConfirmado && !dados.trocaEmailPendente) || dispensado) return null;

  async function enviar(caminho: string, corpo: object) {
    if (ocupado) return;
    ocupar(true);
    setMensagem("");
    setErro("");
    try {
      const resposta = await fetch(caminho, {
        method: "POST",
        headers: { "content-type": "application/json", "x-app-account": porta.conta },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(15_000),
      });
      if (!resposta.ok) {
        const resultado = (await resposta.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setErro(resultado?.error?.message ?? "Não foi possível concluir. Tente de novo.");
      } else if (caminho === "/api/confirmar-email") {
        setMensagem("E-mail confirmado.");
        tentarDeNovo();
      } else setMensagem("Se houver um envio disponível, o código chegará em alguns minutos.");
    } catch {
      setErro("Sem resposta. Confira a conexão e tente de novo.");
    } finally {
      ocupar(false);
    }
  }

  function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const codigo = String(new FormData(evento.currentTarget).get("codigo") ?? "");
    void enviar("/api/confirmar-email", { codigo });
  }
  return (
    <section className="conta-email-pendente" aria-label="E-mail não confirmado">
      <p>
        {dados.trocaEmailPendente ? (
          <strong>Confirme seu novo endereço de e-mail.</strong>
        ) : dados.email === null ? (
          <strong>Este endereço passou para outra pessoa. Informe outro e-mail.</strong>
        ) : (
          <>
            <strong>Confirme seu e-mail.</strong> Se você esquecer a senha antes de confirmar, pode
            perder o acesso à conta.
          </>
        )}
      </p>
      {somenteNavegador ? (
        <p>Confirme pelo navegador.</p>
      ) : (
        (dados.email !== null || dados.trocaEmailPendente) && (
          <>
            <form onSubmit={confirmar}>
              <Campo
                id={id}
                name="codigo"
                rotulo="Código de confirmação"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
              />
              <Botao type="submit" variante="contorno" carregando={ocupado}>
                Confirmar e-mail
              </Botao>
            </form>
            <Botao
              variante="texto"
              disabled={ocupado}
              onClick={() => void enviar("/api/reenviar-confirmacao", {})}
            >
              Reenviar código
            </Botao>
          </>
        )
      )}
      {mensagem && <p role="status">{mensagem}</p>}
      {erro && <p role="alert">{erro}</p>}
      <Botao variante="texto" onClick={() => dispensar(true)}>
        Dispensar aviso
      </Botao>
    </section>
  );
}

export function MeuPerfil({
  children,
  Previa,
  somenteNavegador = false,
}: PreviaDoFuso & {
  children?: ReactNode;
  somenteNavegador?: boolean;
}) {
  const { dados, erro, tentarDeNovo } = useMinhaConta();
  if ((!dados && erro) || (dados && !dados.fuso))
    return (
      <TelaEstado
        titulo="Meu perfil"
        descricao="Não foi possível carregar seu perfil."
        icone="erro"
      >
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar novamente
        </Botao>
        {children}
      </TelaEstado>
    );
  return (
    <Bloco titulo="Meu perfil" icone="perfil" className="conta-perfil">
      {dados ? (
        <dl>
          <dt>Nome</dt>
          <dd>{dados.nome}</dd>
          <dt>E-mail</dt>
          <dd>{dados.email ?? "Endereço não informado"}</dd>
          <dt>Fuso horário</dt>
          <dd>{dados.fuso && <LinhaDoFuso daConta={dados.fuso} Previa={Previa} />}</dd>
        </dl>
      ) : (
        <Esqueleto rotulo="Carregando perfil…" />
      )}
      <AvisoDeEmailPendente somenteNavegador={somenteNavegador} />
      {dados && <SugestaoDeFuso Previa={Previa} />}
      {children}
    </Bloco>
  );
}

export { BaixarMeusDados, type EstadoDoPacote, type PortaDoPacote } from "./lib/baixar-dados.tsx";
export { type PreviaDoFuso, SugestaoDeFuso } from "./lib/fuso.tsx";
