import { Botao, Icone } from "@app/ui";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { type AcaoDaChave, JanelaDaChave } from "./copia-chave.tsx";
import {
  type Controle,
  type Copia,
  orientar,
  type PortaDeCopia,
  quando,
  type Saida,
} from "./copia-local.tsx";
import "./copia.css";

export function AcessoDaCopia({
  controle,
  voltar,
  abrir,
}: {
  controle: Controle;
  voltar: RefObject<boolean>;
  abrir: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const { estado, ocupado, problema } = controle;
  useLayoutEffect(() => {
    if (voltar.current) {
      ref.current?.focus();
      voltar.current = false;
    }
  }, [voltar]);
  return (
    <button
      type="button"
      className="copia-acesso"
      ref={ref}
      aria-label="Cópia de segurança"
      aria-describedby="copia-situacao"
      onClick={() => {
        controle.limpar();
        void controle.atualizar();
        abrir();
      }}
    >
      <Icone nome="drive" />
      <strong>Cópia de segurança</strong>
      <span id="copia-situacao" data-aviso={!!problema}>
        {ocupado
          ? "Em andamento…"
          : problema
            ? estado?.erro
              ? "Falha na cópia ou no acesso"
              : "Confira a cópia"
            : !estado
              ? "Consultando…"
              : estado.ultima
                ? quando(estado.ultima.data)
                : "Ainda sem cópia"}
      </span>
      <Icone nome="avancar" tamanho={16} />
    </button>
  );
}

function tamanho(bytes: number) {
  const unidade = bytes >= 1e9 ? 3 : bytes >= 1e6 ? 2 : bytes >= 1000 ? 1 : 0;
  return (
    (bytes / 1000 ** unidade).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) +
    " " +
    ["B", "kB", "MB", "GB"][unidade]
  );
}

function Historico({ lista }: { lista: Copia[] }) {
  if (!lista.length) return <p>Nenhuma cópia encontrada nesta pasta.</p>;
  return (
    <ul aria-label="Cópias guardadas">
      {lista.map((item) => (
        <li key={item.id}>
          <Icone nome="arquivo" tamanho={17} />
          <time dateTime={new Date(item.data).toISOString()}>{quando(item.data)}</time>
          <span>{item.notas ? "Com notas" : "Sem pasta de notas"}</span>
          <span>{tamanho(item.bytes)}</span>
        </li>
      ))}
    </ul>
  );
}

export function Copias({
  porta,
  controle,
  sair,
}: {
  porta: PortaDeCopia;
  controle: Controle;
  sair: () => void;
}) {
  const titulo = useRef<HTMLHeadingElement>(null);
  const sequencia = useRef(0);
  const [janela, abrir] = useState<{ id: number; acao: AcaoDaChave; origem: HTMLElement }>();
  const { estado, erro, ocupado, executar, problema, lista, aviso, acao } = controle;
  const pasta = estado?.pasta;
  useLayoutEffect(() => {
    titulo.current?.closest("main")?.scrollTo(0, 0);
    titulo.current?.focus();
  }, []);
  function pedir(acao: AcaoDaChave, origem: HTMLElement) {
    // O evento close pode chegar depois do próximo Enter. Cada abertura
    // tem seu próprio diálogo e só encerra o pedido que o criou.
    abrir({ id: ++sequencia.current, acao, origem });
  }
  return (
    <section className="ajustes-locais copias">
      <Botao variante="texto" className="copia-voltar" onClick={sair}>
        <Icone nome="voltar" tamanho={16} />
        Ajustes
      </Botao>
      <header>
        <h1 tabIndex={-1} ref={titulo}>
          Cópia de segurança
        </h1>
        <Botao
          variante="contorno"
          disabled={ocupado || !!erro || !estado}
          onClick={(e) => pedir("restaurar", e.currentTarget)}
        >
          Restaurar cópia…
        </Botao>
      </header>
      {!estado && !erro && <p role="status">Consultando as cópias…</p>}
      {problema && !ocupado && (
        <div className="copia-problema" role="alert">
          <Icone nome="aviso" tamanho={18} />
          <span>{orientar(problema)}</span>
          <Botao
            variante="texto"
            onClick={() => {
              controle.limpar();
              void controle.atualizar();
            }}
          >
            Atualizar
          </Botao>
        </div>
      )}
      {estado && !erro && (
        <>
          <section className="copia-secao">
            <div className="copia-linha">
              <Icone nome="drive" />
              <div>
                <h2>{pasta ?? "Onde guardar as cópias?"}</h2>
                <p>
                  {pasta
                    ? "Com o app aberto, a cópia é diária. Se trocar de pasta, as cópias antigas ficam no disco anterior."
                    : "Escolha uma pasta no Mac ou em um disco externo para ativar a cópia diária."}
                </p>
              </div>
              <Botao
                variante={pasta ? "contorno" : "principal"}
                carregando={acao === "pasta"}
                disabled={ocupado}
                onClick={() => executar("pasta")}
              >
                {pasta ? "Trocar pasta…" : "Escolher pasta…"}
              </Botao>
            </div>
            {pasta && (
              <div className="copia-linha">
                <Icone nome="relogio-leitura" />
                <div>
                  <h3>Última cópia</h3>
                  <p>
                    {estado.ultima
                      ? `${quando(estado.ultima.data)} · ${tamanho(estado.ultima.bytes)}`
                      : "Ainda sem cópia nesta pasta."}
                  </p>
                </div>
                <Botao
                  carregando={acao === "copia"}
                  disabled={ocupado}
                  onClick={() => executar("copia")}
                >
                  Copiar agora
                </Botao>
              </div>
            )}
            <div className="copia-retorno" role="status">
              {ocupado ? (
                acao === "copia" ? (
                  "Copiando e conferindo os arquivos…"
                ) : acao === "lista" ? (
                  "Conferindo as cópias…"
                ) : acao === "pasta" ? (
                  "Escolha a pasta no Mac."
                ) : (
                  "Operação em andamento. Aguarde…"
                )
              ) : aviso && !problema ? (
                <>
                  <Icone nome="concluido" tamanho={16} />
                  {aviso}
                </>
              ) : null}
            </div>
          </section>
          {pasta && (
            <>
              <section className="copia-secao">
                <div className="copia-linha">
                  <Icone nome="chave" />
                  <div>
                    <h2>Chave de recuperação</h2>
                    <p>Sem a chave, a cópia não abre em outro Mac.</p>
                    {estado.chaveConfirmada && (
                      <span className="copia-confirmada" role="status">
                        <Icone nome="concluido" tamanho={15} />
                        Anotação confirmada
                      </span>
                    )}
                  </div>
                  <div className="copia-acoes">
                    <Botao
                      variante="texto"
                      disabled={ocupado}
                      onClick={(e) => pedir("mostrar", e.currentTarget)}
                    >
                      Mostrar chave
                    </Botao>
                    {!estado.chaveConfirmada && (
                      <Botao
                        variante="contorno"
                        disabled={ocupado}
                        onClick={(e) => pedir("confirmar", e.currentTarget)}
                      >
                        Confirmar chave
                      </Botao>
                    )}
                  </div>
                </div>
              </section>
              <section className="copia-secao">
                <div className="copia-linha">
                  <Icone nome="pasta" />
                  <div>
                    <h2>Cópias guardadas</h2>
                    <p>Ficam as 7 diárias e as 4 semanais mais recentes.</p>
                  </div>
                  <Botao
                    variante="contorno"
                    disabled={ocupado}
                    carregando={acao === "lista"}
                    onClick={() => executar("lista")}
                  >
                    {lista ? "Atualizar lista" : "Ver cópias"}
                  </Botao>
                </div>
                {lista && <Historico lista={lista} />}
              </section>
            </>
          )}
          {estado.anterior && (
            <p className="copia-anterior">
              Seus dados anteriores estão na pasta <strong>{estado.anterior}</strong>, ao lado dos
              dados atuais.
            </p>
          )}
          {janela && (
            <JanelaDaChave
              key={janela.id}
              {...janela}
              porta={porta}
              controle={controle}
              fechar={() => {
                if (!janela.origem.isConnected) titulo.current?.focus();
                abrir((atual) => (atual === janela ? undefined : atual));
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

export function FimDaRestauracao({ saida }: { saida: Saida }) {
  const titulo = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    titulo.current?.focus();
  }, []);
  return (
    <main className="copia-fim">
      <section>
        <Icone nome={typeof saida === "string" ? "aviso" : "protecao"} />
        <h1 tabIndex={-1} ref={titulo}>
          {saida === "sem_resposta"
            ? "Não foi possível confirmar a troca"
            : saida === "reabrir_app"
              ? "Reabra o app"
              : "Cópia restaurada"}
        </h1>
        {typeof saida !== "string" && (
          <>
            {saida.anterior && (
              <p>
                Os dados anteriores ficaram em <strong>{saida.anterior}</strong>, ao lado dos dados
                restaurados.
              </p>
            )}
            {saida.pastaNotas && (
              <p>
                As notas restauradas estão em <strong>{saida.pastaNotas}</strong>.
              </p>
            )}
          </>
        )}
        <p>
          {saida === "sem_resposta"
            ? "Encerre e reabra o app para conferir quais dados estão em uso."
            : "Encerre e reabra o app para continuar."}
        </p>
      </section>
    </main>
  );
}
