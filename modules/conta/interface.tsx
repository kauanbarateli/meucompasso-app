"use client";

import { fuso, nomeDoFuso } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone, TelaEstado } from "@app/ui";
import { type MouseEventHandler, type ReactNode, useState } from "react";
import { respostaMinhaConta } from "./contrato.ts";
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

export function AvisoDeEmailPendente() {
  const { dados } = useMinhaConta();
  const [dispensado, dispensar] = useState(false);
  if (!dados || dados.emailConfirmado || dispensado) return null;
  return (
    <section className="conta-email-pendente" aria-label="E-mail não confirmado">
      <p>
        {dados.email === null ? (
          <strong>Este endereço passou para outra pessoa. Informe outro e-mail.</strong>
        ) : (
          <>
            <strong>Confirme seu e-mail.</strong> Se você esquecer a senha antes de confirmar, pode
            perder o acesso à conta.
          </>
        )}
      </p>
      <Botao variante="texto" onClick={() => dispensar(true)}>
        Dispensar aviso
      </Botao>
    </section>
  );
}

export function MeuPerfil({ children }: { children?: ReactNode }) {
  const { dados, erro, tentarDeNovo } = useMinhaConta();
  const { relogio } = useCliente();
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
  const nomeDaRegiao = dados?.fuso && nomeDoFuso(dados.fuso, relogio.agora());
  return (
    <Bloco titulo="Meu perfil" icone="perfil" className="conta-perfil">
      {dados ? (
        <dl>
          <dt>Nome</dt>
          <dd>{dados.nome}</dd>
          <dt>E-mail</dt>
          <dd>{dados.email ?? "Endereço não informado"}</dd>
          <dt>Fuso horário</dt>
          <dd>{nomeDaRegiao}</dd>
        </dl>
      ) : (
        <Esqueleto rotulo="Carregando perfil…" />
      )}
      <AvisoDeEmailPendente />
      {children}
    </Bloco>
  );
}
