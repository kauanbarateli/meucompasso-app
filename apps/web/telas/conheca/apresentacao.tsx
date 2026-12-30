import { Icone } from "@app/ui";
import { Assinatura } from "../assinatura.tsx";
import type { prepararConteudo } from "./conteudo.ts";
import { tituloAtrasado } from "./demonstracao.ts";
import { imagens } from "./imagens.ts";
import { Imagem } from "./quadro.tsx";
import { ImagemSobDemanda } from "./sob-demanda.tsx";

type Conteudo = ReturnType<typeof prepararConteudo>;
type Props = {
  nome: string;
  frase: string;
  assinatura?: string | null;
  conteudo: Conteudo;
};

function Acesso({ acoes }: Pick<Conteudo, "acoes">) {
  const principal = acoes.find((acao) => acao.texto === "Criar conta") ?? acoes[0];
  const segunda = acoes.find((acao) => acao !== principal);
  if (!principal) return null;
  return (
    <div className="conheca-acoes">
      <a className="conheca-acao" href={principal.href}>
        {principal.texto}
      </a>
      {segunda && (
        <a className="conheca-segunda" href={segunda.href}>
          {segunda.texto}
        </a>
      )}
    </div>
  );
}

function Mac({ download, acoes }: Pick<Conteudo, "download" | "acoes">) {
  return (
    <section className="conheca-mac" id="mac" aria-labelledby="titulo-mac">
      <div className="conheca-miolo conheca-divisao">
        <div className="conheca-texto">
          <h2 id="titulo-mac">Aplicativo para Mac</h2>
          {download ? (
            <>
              <p>
                Versão {download.versao} · {download.tamanho}
              </p>
              <p>
                Mac com chip Apple (M1 ou posterior). O mínimo declarado é {download.minimo}.
                Até agora, só testamos no macOS 27.
              </p>
              <p id="assinatura-mac">
                Se o aplicativo tiver só assinatura local, sem a assinatura da Apple, o macOS
                bloqueia a abertura em outro Mac.
              </p>
              <a
                className="conheca-acao"
                href={download.href}
                aria-describedby="assinatura-mac"
                download
              >
                Baixar para Mac
              </a>
            </>
          ) : (
            <p>O aplicativo para Mac ainda não está disponível para baixar.</p>
          )}
        </div>
        <div className="conheca-texto">
          {download && (
            <>
              <h3>Como instalar</h3>
              <ol>
                <li>Abra o arquivo .dmg que você baixou.</li>
                <li>Arraste o aplicativo para a pasta Aplicativos.</li>
                <li>Tente abri-lo nessa pasta. Se o macOS bloquear, use o navegador.</li>
              </ol>
            </>
          )}
          {acoes.length > 0 && (
            <div className="conheca-texto" id="acesso">
              <h3>Use no navegador</h3>
              <p>Entre na sua conta sem instalar nada.</p>
              <Acesso acoes={acoes} />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export function Apresentacao({ nome, frase, assinatura = null, conteudo }: Props) {
  const { tarefas, habitos, projetos, areas, acoes, links, download, privacidade } = conteudo;
  const entrar = acoes.find((acao) => acao.texto === "Entrar");
  const criar = acoes.find((acao) => acao.texto === "Criar conta");
  const principal = download
    ? { href: "#mac", texto: "Baixar para Mac" }
    : (criar ?? (entrar && { href: "#acesso", texto: "Use no navegador" }));
  const temRecursos = tarefas || habitos || projetos || areas.length > 0;
  const temAcesso = download || acoes.length > 0;
  return (
    <div className="conheca" id="inicio">
      <a className="conheca-pular" href="#conteudo">
        Pular para o conteúdo
      </a>
      <header className="conheca-cabecalho">
        <div className="conheca-miolo">
          <a className="conheca-marca" href="#inicio">
            <Assinatura nome={nome} endereco={assinatura} />
          </a>
          {(temRecursos || temAcesso || privacidade) && (
            <nav aria-label="Seções">
              {temRecursos && <a href="#recursos">Recursos</a>}
              {temAcesso && <a href="#mac">Mac</a>}
              {privacidade && <a href="#privacidade">Privacidade</a>}
            </nav>
          )}
          {principal && (
            <div className="conheca-acoes">
              {entrar && <a href={entrar.href}>{entrar.texto}</a>}
              <a className="conheca-acao" href={principal.href}>
                {principal.texto}
              </a>
            </div>
          )}
        </div>
      </header>
      <main id="conteudo">
        <section className="conheca-abertura">
          <div className="conheca-miolo">
            <div className="conheca-texto">
              <h1>
                {conteudo.painel ? (
                  <>
                    <span>Comece o dia </span>
                    <span>pelo Painel.</span>
                  </>
                ) : (
                  nome
                )}
              </h1>
              <p>
                {conteudo.panorama
                  ? `O ${nome} reúne tarefas, hábitos, projetos e finanças para você organizar a rotina.`
                  : conteudo.frase
                    ? frase
                    : conteudo.descricao}
              </p>
              <Acesso acoes={acoes} />
            </div>
            {conteudo.panorama && (
              <figure>
                <Imagem
                  de={imagens.painel}
                  abertura
                  alt="Painel com as prioridades do dia e as tarefas que ficaram em aberto."
                />
                <figcaption>Demonstração com dados fictícios</figcaption>
              </figure>
            )}
          </div>
        </section>
        {temRecursos && (
          <div id="recursos" className="conheca-miolo">
            {tarefas && (
              <section className="conheca-recurso">
                <div className="conheca-texto">
                  <h2>Tarefas com ou sem prazo</h2>
                  <p>
                    Anote uma tarefa e escolha a data depois. Se o prazo passar, ela continua
                    na lista de atrasadas. Concluiu por engano? Reabra a tarefa na mesma lista.
                  </p>
                </div>
                <ImagemSobDemanda
                  de={imagens.tarefas}
                  alt={`Lista de tarefas com “${tituloAtrasado}” entre as atrasadas.`}
                />
              </section>
            )}
            {habitos && (
              <section className="conheca-recurso">
                <div className="conheca-texto">
                  <h2>Hábitos da semana</h2>
                  <p>
                    Defina quantas vezes quer caminhar ou ler. Marque os dias em que conseguiu
                    e veja o personagem reagir ao seu progresso.
                  </p>
                </div>
                <ImagemSobDemanda
                  de={imagens.habitos}
                  alt="Personagem de Hábitos ao lado da barra de progresso da meta semanal."
                />
              </section>
            )}
            {projetos && (
              <section className="conheca-recurso">
                <div className="conheca-texto">
                  <h2>Projetos em pastas</h2>
                  <p>
                    Junte as tarefas de cada projeto em uma pasta. Abra a pasta para ver o que
                    falta e acompanhe a porcentagem concluída.
                  </p>
                </div>
                <ImagemSobDemanda
                  de={imagens.projetos}
                  alt="Pastas de projetos em andamento com o progresso de cada um."
                />
              </section>
            )}
            {areas.length > 0 && (
              <section className="conheca-areas">
                <h2>Outras áreas</h2>
                <dl>
                  {areas.map(([id, titulo, icone, texto]) => (
                    <div key={id}>
                      <dt>
                        <Icone nome={icone} />
                        {titulo}
                      </dt>
                      <dd>{texto}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </div>
        )}
        {temAcesso && <Mac download={download} acoes={acoes} />}
        {privacidade && (
          <section id="privacidade" className="conheca-miolo conheca-divisao">
            <h2>Privacidade</h2>
            <div className="conheca-texto">
              <p>Não há anúncios. Não vendemos seus dados.</p>
              <p>
                O que você escreve não tem criptografia de ponta a ponta. Quem opera o serviço
                pode ler o que está no banco de dados.
              </p>
              <a href={privacidade}>Ler a política de privacidade</a>
            </div>
          </section>
        )}
      </main>
      {links.length > 0 && (
        <footer className="conheca-rodape">
          <div className="conheca-miolo">
            <a href="#inicio">Voltar ao topo</a>
            <nav aria-label="Informações">
              {links.map((link) => (
                <a key={link.href} href={link.href}>
                  {link.texto}
                </a>
              ))}
            </nav>
          </div>
        </footer>
      )}
    </div>
  );
}
