"use client";

import type { Aviso, LinkNavegacao } from "@app/ui";
import {
  Bloco,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
  ItemLista,
  Lista,
  MenuLateral,
  PilhaAvisos,
  Selecao,
  TelaEstado,
} from "@app/ui";
import { StrictMode, useRef, useState } from "react";

const LinkLocal: LinkNavegacao = ({ destino, children, ...props }) => (
  <a href={destino} {...props}>
    {children}
  </a>
);
export function Isolada() {
  const campo = useRef<HTMLInputElement>(null);
  const selecao = useRef<HTMLInputElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const dialogo = useRef<HTMLDialogElement>(null);
  const indicado = useRef<HTMLInputElement>(null);
  const dialogoIndicado = useRef<HTMLDialogElement>(null);
  const dialogoSemOrigem = useRef<HTMLDialogElement>(null);
  const retorno = useRef<HTMLButtonElement>(null);
  const [mostraOrigem, setMostraOrigem] = useState(true);
  const [concluida, setConcluida] = useState(false);
  const [outraConcluida, setOutraConcluida] = useState(false);
  const [linhaSelecionada, setLinhaSelecionada] = useState(false);
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [mostrarAvisosIniciais, setMostrarAvisosIniciais] = useState(false);
  const proximoId = useRef(0);
  function adicionarAvisos(textos: string[]) {
    setAvisos((atuais) => [
      ...atuais,
      ...textos.map((texto) => ({ id: ++proximoId.current, tipo: "sucesso" as const, texto })),
    ]);
  }
  const [parcial, setParcial] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [contagem, setContagem] = useState(0);
  function tema(valor: "claro" | "grafite") {
    document.documentElement.dataset.mcTheme = valor;
  }
  return (
    <main>
      <h1>Componentes isolados</h1>
      <Botao onClick={() => tema("claro")}>Usar claro</Botao>
      <Botao onClick={() => tema("grafite")}>Usar Grafite</Botao>
      <MenuLateral
        titulo="Navegação de teste"
        navegacao={LinkLocal}
        itens={[{ href: "#exemplo", rotulo: "Exemplo", atual: true, icone: "lista" }]}
      />
      <span data-testid="icone-marcado">
        <Icone nome="marcado" tamanho={19} />
      </span>
      <span data-testid="icone-avancar">
        <Icone nome="avancar" tamanho={17} />
      </span>
      <span data-testid="icone-14">
        <Icone nome="marcado" tamanho={14} />
      </span>
      <span data-testid="icone-18">
        <Icone nome="avancar" tamanho={18} />
      </span>
      <Selecao id="selecao-janela" rotulo="Seleção na Janela" superficie="janela" />
      <Bloco titulo="Bloco isolado">
        <p>Texto comum para contraste.</p>
        <Campo
          ref={campo}
          id="campo-isolado"
          rotulo="Campo isolado"
          erro="Revise o campo isolado."
          aria-describedby="dica-isolada"
        />
        <p id="dica-isolada">Dica de teste.</p>
        <Botao onClick={() => campo.current?.focus()}>Focar campo</Botao>
        <Selecao
          ref={selecao}
          rotulo="Seleção controlada"
          parcial={parcial}
          onChange={() => setParcial(false)}
        />
        <Botao onClick={() => selecao.current?.focus()}>Focar seleção</Botao>
        <Botao
          ref={botao}
          carregando={ocupado}
          onClick={() => {
            setContagem((atual) => atual + 1);
            setOcupado(true);
          }}
        >
          Operação isolada
        </Botao>
        <output aria-label="Quantidade de ações">{contagem}</output>
        <Botao onClick={() => botao.current?.focus()}>Focar operação</Botao>
        <CampoEscolha id="escolha-isolada" rotulo="Escolha isolada" erro="Escolha uma opção.">
          <option>Hoje</option>
          <option>Amanhã</option>
        </CampoEscolha>
        <Lista>
          <ItemLista
            titulo="Tarefa isolada"
            origem="Pessoal"
            detalhe="Hoje"
            concluida={concluida}
            onConcluir={setConcluida}
            selecionada={linhaSelecionada}
            onSelecionar={() => setLinhaSelecionada((atual) => !atual)}
          />
          <ItemLista
            titulo="Tarefa sem seleção"
            origem="Pessoal"
            detalhe="Hoje"
            concluida={outraConcluida}
            onConcluir={setOutraConcluida}
          />
        </Lista>
        <Botao onClick={() => setConcluida(true)}>Concluir por fora</Botao>
        <Botao onClick={() => dialogo.current?.showModal()}>Abrir diálogo isolado</Botao>
        <Dialogo ref={dialogo} aria-label="Diálogo isolado" focoAlternativoRef={retorno}>
          <DialogoCabecalho>
            <Botao onClick={() => dialogo.current?.close()}>Fechar diálogo</Botao>
          </DialogoCabecalho>
          <DialogoCorpo>
            <Campo id="primeiro-campo" rotulo="Primeiro campo" />
          </DialogoCorpo>
        </Dialogo>
        <Botao onClick={() => dialogoIndicado.current?.showModal()}>
          Abrir diálogo com foco indicado
        </Botao>
        <Dialogo
          ref={dialogoIndicado}
          aria-label="Diálogo com foco indicado"
          focoInicialRef={indicado}
        >
          <DialogoCorpo>
            <Campo id="outro-campo" rotulo="Outro campo" />
            <Campo ref={indicado} id="campo-indicado" rotulo="Campo indicado" />
          </DialogoCorpo>
          <DialogoRodape>
            <Botao onClick={() => dialogoIndicado.current?.close()}>Fechar diálogo indicado</Botao>
          </DialogoRodape>
        </Dialogo>
        <Botao ref={retorno}>Retorno alternativo</Botao>
        {mostraOrigem && (
          <Botao
            onClick={() => {
              dialogoSemOrigem.current?.showModal();
              setMostraOrigem(false);
            }}
          >
            Abrir diálogo sem origem
          </Botao>
        )}
        <Dialogo
          ref={dialogoSemOrigem}
          aria-label="Diálogo sem origem"
          focoAlternativoRef={retorno}
        >
          <DialogoCorpo>
            <Campo id="campo-sem-origem" rotulo="Campo sem origem" />
          </DialogoCorpo>
          <DialogoRodape>
            <Botao onClick={() => dialogoSemOrigem.current?.close()}>
              Fechar diálogo sem origem
            </Botao>
          </DialogoRodape>
        </Dialogo>
        <Botao onClick={() => adicionarAvisos(["Repetido."])}>Aviso repetido</Botao>
        <Botao onClick={() => adicionarAvisos(["Primeiro.", "Segundo."])}>Dois avisos juntos</Botao>
      </Bloco>
      <TelaEstado titulo="Estado isolado" descricao="Descrição de teste." icone="informacao" />
      <Esqueleto rotulo="Carregando conteúdo isolado…" />
      <Botao onClick={() => setMostrarAvisosIniciais(true)}>Montar avisos de teste</Botao>
      {mostrarAvisosIniciais && (
        <section aria-label="Avisos de montagem">
          <StrictMode>
            <PilhaAvisos
              origemRef={botao}
              avisos={[{ id: 9000, tipo: "sucesso", texto: "Aviso inicial." }]}
              dispensar={() => {}}
            />
          </StrictMode>
        </section>
      )}
      <PilhaAvisos
        origemRef={botao}
        avisos={avisos}
        dispensar={(id) => setAvisos((atuais) => atuais.filter((aviso) => aviso.id !== id))}
      />
    </main>
  );
}
