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
  Radio,
  Selecao,
  TelaEstado,
} from "@app/ui";
import { useEffect, useId, useRef, useState } from "react";
import "./vitrine.css";

const LinkVitrine: LinkNavegacao = ({ destino, children, ...props }) => (
  <a href={destino} {...props}>
    {children}
  </a>
);

const LinkFoco: LinkNavegacao = (props) => <LinkVitrine {...props} data-exemplo="foco" />;

export function DialogoExemplo({
  compacto = false,
  rotulo = "Criar tarefa",
}: {
  compacto?: boolean;
  rotulo?: string;
}) {
  const identificador = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const [titulo, setTitulo] = useState("");
  const [prazo, setPrazo] = useState("hoje");
  const [erro, setErro] = useState(false);
  return (
    <>
      <Botao
        className={compacto ? "botao-icone" : ""}
        aria-label={compacto ? "Adicionar tarefa" : undefined}
        onClick={() => dialogo.current?.showModal()}
      >
        {compacto ? <Icone nome="mais" /> : rotulo}
      </Botao>
      <Dialogo ref={dialogo} aria-labelledby={`${identificador}-titulo`}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!titulo.trim()) {
              setErro(true);
              return;
            }
            setErro(false);
            dialogo.current?.close();
          }}
        >
          <DialogoCabecalho>
            <h2 id={`${identificador}-titulo`}>Nova tarefa</h2>
            <Botao
              variante="suave"
              className="dialogo-fechar"
              aria-label="Fechar"
              onClick={() => dialogo.current?.close()}
            >
              <Icone nome="fechar" />
            </Botao>
          </DialogoCabecalho>
          <DialogoCorpo>
            <Campo
              id={`${identificador}-tarefa`}
              rotulo="O que você precisa fazer?"
              placeholder="Título da tarefa"
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
              {...(erro ? { erro: "Informe um título para a tarefa." } : {})}
            />
            <p className="dialogo-contexto">
              <CampoEscolha
                id={`${identificador}-prazo`}
                rotulo="Prazo"
                variante="linha"
                value={prazo}
                onChange={(evento) => setPrazo(evento.target.value)}
              >
                <option value="hoje">Hoje</option>
                <option value="amanha">Amanhã, 17 de março</option>
                <option value="sem-data">Sem data</option>
              </CampoEscolha>
              <span className="dialogo-contexto-texto">
                · {prazo === "hoje" ? "Tarefa pessoal" : "Pessoal"}
              </span>
            </p>
          </DialogoCorpo>
          <DialogoRodape>
            <Botao
              variante="texto"
              className="dialogo-cancelar"
              onClick={() => dialogo.current?.close()}
            >
              Cancelar
            </Botao>
            <Botao variante="horizonte" className="dialogo-salvar" type="submit">
              Salvar tarefa
            </Botao>
          </DialogoRodape>
        </form>
      </Dialogo>
    </>
  );
}

export function Vitrine() {
  const [escolha, setEscolha] = useState<"claro" | "grafite" | null>(null);
  const [sistema, setSistema] = useState<"claro" | "grafite">("claro");
  const [trocando, setTrocando] = useState(false);
  const tema = escolha ?? sistema;
  useEffect(() => {
    const preferencia = window.matchMedia("(prefers-color-scheme: dark)");
    const atualizar = () => setSistema(preferencia.matches ? "grafite" : "claro");
    atualizar();
    preferencia.addEventListener("change", atualizar);
    return () => preferencia.removeEventListener("change", atualizar);
  }, []);
  useEffect(() => {
    if (escolha) document.documentElement.dataset.mcTheme = escolha;
    else delete document.documentElement.dataset.mcTheme;
  }, [escolha]);
  function trocarTema() {
    setTrocando(true);
    setEscolha(tema === "claro" ? "grafite" : "claro");
    requestAnimationFrame(() => requestAnimationFrame(() => setTrocando(false)));
  }
  const [secao, setSecao] = useState("componentes");
  useEffect(() => {
    const atualizar = () =>
      setSecao(window.location.hash === "#estados" ? "estados" : "componentes");
    atualizar();
    window.addEventListener("hashchange", atualizar);
    return () => window.removeEventListener("hashchange", atualizar);
  }, []);
  const [concluidas, setConcluidas] = useState<Record<string, boolean>>({
    "Revisar uma anotação": true,
  });
  const concluir = (titulo: string, valor: boolean) =>
    setConcluidas((atuais) => ({ ...atuais, [titulo]: valor }));
  const [selecionada, setSelecionada] = useState<string | null>("Planejar entrega");
  const escolher = (titulo: string) =>
    setSelecionada((atual) => (atual === titulo ? null : titulo));
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const origemAviso = useRef<HTMLElement | null>(null);
  function criarAviso(texto: string, tipo: Aviso["tipo"], origem: HTMLElement) {
    origemAviso.current = origem;
    setAvisos((atuais) => [
      ...atuais,
      { id: Math.max(0, ...atuais.map((aviso) => aviso.id)) + 1, texto, tipo },
    ]);
  }
  return (
    <div className="vitrine" data-trocando-tema={trocando || undefined}>
      <MenuLateral
        navegacao={LinkVitrine}
        marca={<strong className="menu-marca">Marca fictícia</strong>}
        busca={
          <Campo
            id="busca-menu"
            rotulo="Buscar"
            rotuloOculto
            icone="busca"
            placeholder="Buscar"
            type="search"
          />
        }
        itens={[
          {
            href: "#componentes",
            rotulo: "Componentes",
            atual: secao === "componentes",
            icone: "lista",
            contador: "3",
            onClick: () => setSecao("componentes"),
          },
        ]}
        grupos={[
          {
            titulo: "Exemplos",
            itens: [
              {
                href: "#estados",
                rotulo: "Estados",
                atual: secao === "estados",
                icone: "informacao",
                onClick: () => setSecao("estados"),
              },
            ],
          },
        ]}
        conta={<span>Conta de teste</span>}
      />
      <main className="conteudo">
        <header className="cabecalho">
          <div>
            <p className="sobretitulo">Fundamentos e componentes</p>
            <h1>Vitrine de interface</h1>
            <p>Exemplos para as duas cascas, com dados fictícios.</p>
          </div>
          <Botao variante="contorno" onClick={trocarTema}>
            Tema: {tema === "claro" ? "claro" : "Grafite"}
          </Botao>
        </header>
        <section id="componentes">
          <h2>Componentes</h2>
          <div className="grade">
            <Bloco titulo="Botões">
              <div className="amostras">
                <Botao>Principal</Botao>
                <Botao variante="suave">Suave</Botao>
                <Botao variante="contorno">Contorno</Botao>
                <Botao variante="texto">Texto</Botao>
                <Botao disabled>Indisponível</Botao>
                <DialogoExemplo />
              </div>
            </Bloco>
            <Bloco titulo="Campos e seleção">
              <div className="pilha">
                <Campo id="campo-exemplo" rotulo="Título" placeholder="Escreva aqui" />
                <Campo id="campo-erro" rotulo="Campo com erro" erro="Revise este campo." />
                <Selecao rotulo="Tarefa concluída" />
                <Selecao rotulo="Selecionada" defaultChecked />
                <CampoEscolha id="selecao-prazo" rotulo="Prazo">
                  <option>Hoje</option>
                  <option>Amanhã</option>
                  <option>Sem data</option>
                </CampoEscolha>
              </div>
            </Bloco>
            <Bloco
              className="amostra-bloco-cheio"
              titulo="Tarefas de hoje"
              icone="tarefas"
              contador="1 de 3"
              progresso={{ valor: 1, total: 3, rotulo: "Progresso das tarefas" }}
              acao={<DialogoExemplo compacto />}
            >
              <Lista compacta>
                <ItemLista
                  titulo="Organizar a semana"
                  concluida={Boolean(concluidas["Organizar a semana"])}
                  onConcluir={(valor) => concluir("Organizar a semana", valor)}
                  origem="Pessoal"
                  detalhe="Hoje"
                  compacta
                  selecionada={selecionada === "Organizar a semana"}
                  onSelecionar={() => escolher("Organizar a semana")}
                />
                <ItemLista
                  titulo="Revisar uma anotação"
                  concluida={Boolean(concluidas["Revisar uma anotação"])}
                  onConcluir={(valor) => concluir("Revisar uma anotação", valor)}
                  origem="Pessoal"
                  detalhe="Feita"
                  compacta
                  selecionada={selecionada === "Revisar uma anotação"}
                  onSelecionar={() => escolher("Revisar uma anotação")}
                />
                <ItemLista
                  titulo="Planejar entrega"
                  concluida={Boolean(concluidas["Planejar entrega"])}
                  onConcluir={(valor) => concluir("Planejar entrega", valor)}
                  origem="Aurora"
                  detalhe="14:30"
                  vinculo={
                    <span className="vinculo-externo">
                      <Icone nome="vinculo" className="icone--pequeno" />
                      ClickUp
                    </span>
                  }
                  externa
                  compacta
                  selecionada={selecionada === "Planejar entrega"}
                  onSelecionar={() => escolher("Planejar entrega")}
                />
              </Lista>
            </Bloco>
            <Bloco titulo="Tarefas vazias" icone="tarefas">
              <p>Sem tarefas</p>
              <p className="apoio">Adicione uma tarefa para começar.</p>
              <DialogoExemplo />
            </Bloco>
            <Bloco titulo="Itens de lista">
              <p role="status">Selecionada: {selecionada ?? "nenhuma"}</p>
              <Lista>
                <ItemLista
                  titulo="Organizar a semana"
                  concluida={Boolean(concluidas["Organizar a semana"])}
                  onConcluir={(valor) => concluir("Organizar a semana", valor)}
                  origem="Pessoal"
                  detalhe="09:00"
                  selecionada={selecionada === "Organizar a semana"}
                  onSelecionar={() => escolher("Organizar a semana")}
                />
                <ItemLista
                  titulo="Planejar entrega"
                  concluida={Boolean(concluidas["Planejar entrega"])}
                  onConcluir={(valor) => concluir("Planejar entrega", valor)}
                  origem="ClickUp"
                  detalhe="14:30"
                  externa
                  selecionada={selecionada === "Planejar entrega"}
                  onSelecionar={() => escolher("Planejar entrega")}
                />
                <ItemLista
                  titulo="Revisar uma anotação"
                  concluida={Boolean(concluidas["Revisar uma anotação"])}
                  onConcluir={(valor) => concluir("Revisar uma anotação", valor)}
                  origem="Pessoal"
                  detalhe="Feita"
                  selecionada={selecionada === "Revisar uma anotação"}
                  onSelecionar={() => escolher("Revisar uma anotação")}
                />
              </Lista>
            </Bloco>
          </div>
        </section>
        <section aria-labelledby="variantes-titulo" className="variantes">
          <h2 id="variantes-titulo">Variantes e estados</h2>
          {(["principal", "suave", "contorno", "texto"] as const).map((variante) => (
            <Bloco key={variante} titulo={`Botão ${variante}`}>
              <div className="estados-amostras">
                {(
                  [
                    "repouso",
                    "cursor",
                    "foco",
                    "pressionado",
                    "indisponível",
                    "carregando",
                  ] as const
                ).map((estado) => (
                  <div className="amostra-estado" key={estado}>
                    <span>{estado}</span>
                    <Botao
                      variante={variante}
                      data-exemplo={estado}
                      disabled={estado === "indisponível"}
                      carregando={estado === "carregando"}
                      aria-label={`${variante}: ${estado}`}
                    >
                      {estado === "carregando" ? "Carregando…" : "Exemplo"}
                    </Botao>
                  </div>
                ))}
              </div>
            </Bloco>
          ))}
          <Bloco titulo="Campo: estados">
            <div className="estados-amostras">
              <Campo id="campo-repouso" rotulo="Repouso" placeholder="Escreva aqui" />
              <Campo id="campo-foco" rotulo="Foco" data-exemplo="foco" />
              <Campo id="campo-preenchido" rotulo="Preenchido" defaultValue="Exemplo" />
              <Campo id="campo-invalido" rotulo="Erro" erro="Revise o campo." />
              <Campo
                id="campo-indisponivel"
                rotulo="Indisponível"
                disabled
                defaultValue="Indisponível"
              />
            </div>
          </Bloco>
          <Bloco titulo="Seleção: estados">
            <div className="estados-amostras">
              <Selecao rotulo="Aberta" />
              <Selecao rotulo="Feita" defaultChecked />
              <Selecao rotulo="Parcial" parcial />
              <Selecao rotulo="Foco" data-exemplo="foco" />
              <Selecao rotulo="Indisponível" disabled />
            </div>
          </Bloco>
          <Bloco titulo="Escolha única: estados">
            <div className="estados-amostras">
              <Radio name="amostra-aberta" rotulo="Aberta" />
              <Radio name="amostra-feita" rotulo="Feita" defaultChecked />
              <Radio name="amostra-foco" rotulo="Foco" data-exemplo="foco" />
              <Radio name="amostra-indisponivel" rotulo="Indisponível" disabled />
              <Radio name="amostra-fixa" rotulo="Fixa" disabled defaultChecked />
            </div>
          </Bloco>
          <Bloco titulo="Menu: estados">
            <div className="estados-amostras">
              <MenuLateral
                navegacao={LinkVitrine}
                titulo="Repouso"
                itens={[{ href: "#variantes-titulo", rotulo: "Disponível", icone: "lista" }]}
              />
              <MenuLateral
                navegacao={LinkVitrine}
                titulo="Ativo"
                itens={[
                  { href: "#variantes-titulo", rotulo: "Ativo", atual: true, icone: "lista" },
                ]}
              />
              <div className="exemplo-menu-foco">
                <MenuLateral
                  navegacao={LinkFoco}
                  titulo="Foco"
                  itens={[
                    {
                      href: "#variantes-titulo",
                      rotulo: "Em foco",
                      icone: "lista",
                    },
                  ]}
                />
              </div>
            </div>
          </Bloco>
        </section>
        <section id="estados">
          <h2>Estados</h2>
          <div className="grade">
            <TelaEstado titulo="Vazio" descricao="Nada por aqui ainda." icone="lista">
              <DialogoExemplo rotulo="Adicionar" />
            </TelaEstado>
            <TelaEstado
              titulo="Carregando"
              descricao="Carregando conteúdo…"
              icone="sincronizando"
              andamento
            >
              <Esqueleto rotulo="Carregando conteúdo…" anunciar={false} />
            </TelaEstado>
            <TelaEstado titulo="Erro" descricao="Não foi possível carregar." icone="erro">
              <Botao
                variante="contorno"
                onClick={(evento) =>
                  criarAviso("Tentativa simulada.", "atencao", evento.currentTarget)
                }
              >
                Tentar novamente
              </Botao>
            </TelaEstado>
            <TelaEstado
              titulo="Sem permissão"
              descricao="Você não tem permissão para acessar este conteúdo."
              icone="permissao"
            >
              <Botao
                variante="contorno"
                onClick={(evento) =>
                  criarAviso("Consulta de permissões simulada.", "atencao", evento.currentTarget)
                }
              >
                Ver permissões
              </Botao>
            </TelaEstado>
            <TelaEstado
              titulo="Sem internet"
              descricao="Conecte-se à internet e tente novamente."
              icone="offline"
            >
              <Botao
                variante="contorno"
                onClick={(evento) =>
                  criarAviso("Tentativa simulada.", "atencao", evento.currentTarget)
                }
              >
                Tentar novamente
              </Botao>
            </TelaEstado>
            <TelaEstado
              titulo="Sincronizando"
              descricao="Sincronizando alterações…"
              icone="sincronizando"
              andamento
            />
            <TelaEstado
              titulo="Conflito"
              descricao="Há duas versões desta alteração. Revise antes de continuar."
              icone="aviso"
            >
              <Botao
                variante="contorno"
                onClick={(evento) =>
                  criarAviso("Revisão simulada.", "atencao", evento.currentTarget)
                }
              >
                Revisar versões
              </Botao>
            </TelaEstado>
            <TelaEstado titulo="Sucesso" descricao="Alteração salva." icone="concluido" />
            <TelaEstado titulo="Atenção" descricao="Há uma ação pendente." icone="aviso" />
          </div>
        </section>
        <section aria-labelledby="avisos-titulo">
          <h2 id="avisos-titulo">Avisos em pilha</h2>
          <div className="amostras">
            <Botao
              variante="suave"
              onClick={(evento) => criarAviso("Alteração salva.", "sucesso", evento.currentTarget)}
            >
              Criar aviso de sucesso
            </Botao>
            <Botao
              variante="suave"
              onClick={(evento) =>
                criarAviso("Sincronização pendente.", "atencao", evento.currentTarget)
              }
            >
              Criar aviso de atenção
            </Botao>
            <Botao
              variante="suave"
              onClick={(evento) =>
                criarAviso("Não foi possível salvar.", "erro", evento.currentTarget)
              }
            >
              Criar aviso de erro
            </Botao>
          </div>
          <PilhaAvisos
            origemRef={origemAviso}
            avisos={avisos}
            dispensar={(id) => setAvisos((atuais) => atuais.filter((item) => item.id !== id))}
          />
        </section>
      </main>
    </div>
  );
}
