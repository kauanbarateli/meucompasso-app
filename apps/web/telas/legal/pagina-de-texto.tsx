/**
 * Privacidade, termos e contato. Montadas no servidor, sem nada no navegador: abrem sem conta
 * e sem JavaScript. Não há quadro no Figma: só os estilos do pacote.
 */
import { lerProduto } from "@app/base/produto";
import type { ReactNode } from "react";
import { TEXTOS, versaoAtual } from "../../legal/textos.ts";
import type { Documento, VersaoDeTexto } from "../../legal/versao.ts";
import { responsavelPelosDados } from "../../servidor/responsavel.ts";
import "./legal.css";

const DIA_POR_EXTENSO = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const porExtenso = (dia: string) => DIA_POR_EXTENSO.format(new Date(`${dia}T00:00:00Z`));

const PAGINAS = [
  ["/privacidade", "Privacidade"],
  ["/termos", "Termos de uso"],
  ["/contato", "Contato"],
  ["/situacao", "Situação do serviço"],
] as const;

function Contato() {
  const responsavel = responsavelPelosDados();
  if (!responsavel) {
    return (
      <p>
        Quem responde pelos dados e o contato <strong>ainda serão definidos</strong>.
      </p>
    );
  }
  const { nome, contato } = responsavel;
  const endereco = /^https:\/\/\S+$/.test(contato)
    ? contato
    : /^[^\s@]+@[^\s@]+$/.test(contato)
      ? `mailto:${contato}`
      : null;
  return (
    <p>
      Quem responde pelos dados: {nome}.<br />
      Contato: {endereco ? <a href={endereco}>{contato}</a> : contato}
    </p>
  );
}

export function Pagina({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="legal">
      <header>
        <p className="legal-produto">{lerProduto().nome}</p>
        <nav aria-label="Textos e contato">
          <ul>
            {PAGINAS.map(([destino, rotulo]) => (
              <li key={destino}>
                <a href={destino} aria-current={rotulo === titulo ? "page" : undefined}>
                  {rotulo}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main>{children}</main>
    </div>
  );
}

export function PaginaDeTexto({ versao }: { versao: VersaoDeTexto }) {
  const { nome } = lerProduto();
  const escrito = (texto: string) => texto.replaceAll("{produto}", nome);
  const atual = versaoAtual(versao.documento);
  return (
    <Pagina titulo={versao.documento === "privacidade" ? "Privacidade" : "Termos de uso"}>
      <h1>{versao.titulo}</h1>
      <p className="legal-apoio">
        Versão {versao.numero}, de {porExtenso(versao.data)}.
      </p>
      {versao.rascunho && (
        <p className="bloco">
          <strong>Rascunho à espera de revisão jurídica.</strong>
        </p>
      )}
      {atual.numero !== versao.numero && (
        <p className="bloco">
          Esta é uma versão antiga. <a href={`/${versao.documento}`}>Ler a versão atual</a>.
        </p>
      )}
      <section className="bloco">
        <h2>Responsável e contato</h2>
        <Contato />
      </section>
      {versao.secoes.map((secao) => (
        <section className="bloco" key={secao.titulo}>
          <h2>{secao.titulo}</h2>
          {secao.paragrafos?.map((paragrafo) => (
            <p key={paragrafo}>{escrito(paragrafo)}</p>
          ))}
          {secao.dados && (
            <ul className="legal-dados">
              {secao.dados.map(({ nome: dado, paraQue, prazo }) => (
                <li key={dado}>
                  <strong>{escrito(dado)}</strong>
                  <span>Para quê: {escrito(paraQue)}</span>
                  <span>Por quanto tempo: {escrito(prazo)}</span>
                </li>
              ))}
            </ul>
          )}
          {secao.itens && (
            <ul>
              {secao.itens.map((item) => (
                <li key={item}>{escrito(item)}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
      <Versoes documento={versao.documento} />
    </Pagina>
  );
}

function Versoes({ documento }: { documento: Documento }) {
  return (
    <section className="bloco">
      <h2>Versões publicadas</h2>
      <ul>
        {[...TEXTOS[documento]].reverse().map((versao) => (
          <li key={versao.numero}>
            <a href={`/${documento}/${versao.numero}`}>
              Versão {versao.numero}, de {porExtenso(versao.data)}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PaginaDeContato() {
  return (
    <Pagina titulo="Contato">
      <h1>Contato</h1>
      <section className="bloco">
        <h2>Responsável e contato</h2>
        <Contato />
      </section>
      <section className="bloco">
        <h2>Ajuda com um erro</h2>
        <p>
          Mande o código do pedido que aparece na mensagem de erro e diga o que estava fazendo. Não
          precisa de captura de tela, e não mande senhas, códigos de acesso nem seus registros.
          Antes de escrever, veja a <a href="/situacao">situação do serviço</a>.
        </p>
      </section>
      <section className="bloco">
        <h2>Pedidos sobre os seus dados</h2>
        <p>Escreva para o contato acima para:</p>
        <ul>
          <li>saber o que guardamos sobre você;</li>
          <li>corrigir o seu nome ou e-mail;</li>
          <li>receber uma cópia dos seus dados;</li>
          <li>excluir a conta.</li>
        </ul>
        <p>Escreva do e-mail da sua conta, para podermos conferir que o pedido é seu.</p>
      </section>
    </Pagina>
  );
}
