/**
 * O aviso de texto novo. Dois formulários simples, sem nada no navegador. Não há quadro no
 * Figma: só componentes do pacote, como a entrada.
 */
import { lerProduto } from "@app/base/produto";
import { type Fuso, instante, opcoesDeFuso, fuso as regiaoValida } from "@app/base/tempo";
import { Bloco, Botao, CampoEscolha, Selecao } from "@app/ui";
import type { VersaoDeTexto } from "../legal/versao.ts";
import "@app/ui/entrada.css";
import { FormularioDeSair } from "./saida.tsx";

const ERROS: Record<string, string> = {
  teto: "A criação de contas atingiu o limite temporário. Tente novamente mais tarde.",
  pausado: "A criação de contas está temporariamente pausada.",
  marque: "Marque que leu e aceita para continuar.",
  mudou: "O texto mudou. Leia de novo e marque.",
  fuso: "Escolha o seu fuso horário.",
  conta: "Esta tela era de outra conta. Confira e tente de novo.",
};

/** Sem JavaScript não se sabe o fuso do computador: vem o do Brasil, e a pessoa troca. */
function CampoDoFuso() {
  const regioes = Intl.supportedValuesOf("timeZone").map(regiaoValida) as Fuso[];
  return (
    <CampoEscolha id="fuso" name="fuso" rotulo="Fuso horário" defaultValue="America/Sao_Paulo">
      {opcoesDeFuso(regioes, instante(new Date().toISOString())).map((opcao) => (
        <option key={opcao.fuso} value={opcao.fuso}>
          {opcao.nome}
        </option>
      ))}
    </CampoEscolha>
  );
}

export function Aceite({
  conta,
  semConta,
  textos,
  erro,
  voltar,
  volta,
}: {
  /** Para qual conta a tela foi montada: os dois formulários a devolvem. */
  conta: string;
  /** O cadastro parou no meio: a conta nasce com o aceite, e precisa do fuso. */
  semConta: boolean;
  textos: readonly VersaoDeTexto[];
  erro?: string | undefined;
  /** A autorização de outro aplicativo que ficou esperando o aceite. */
  voltar?: string | null;
  /** O nome da tela que o app pediu antes de a pessoa entrar. */
  volta?: string | null;
}) {
  const mensagem = erro ? ERROS[erro] : undefined;
  return (
    <main className="entrada">
      <header className="entrada-marca">
        <h1>{lerProduto().nome}</h1>
      </header>
      <Bloco titulo="Antes de continuar">
        <p>Para usar a sua conta, leia e aceite:</p>
        <p className="entrada-textos">
          {textos.map((texto) => (
            <a key={texto.documento} href={`/${texto.documento}`} target="_blank" rel="noopener">
              {texto.titulo}, versão {texto.numero} (abre em outra aba)
            </a>
          ))}
        </p>
        <form method="post" action="/api/aceite" className="entrada-formulario">
          <input type="hidden" name="conta" value={conta} />
          {voltar && <input type="hidden" name="voltar" value={voltar} />}
          {volta && <input type="hidden" name="volta" value={volta} />}
          {textos.map((texto) => (
            <input
              key={texto.documento}
              type="hidden"
              name={texto.documento}
              value={texto.numero}
            />
          ))}
          {semConta && <CampoDoFuso />}
          <div className="entrada-aceite">
            <Selecao
              name="aceite"
              rotulo="Li e aceito."
              aria-invalid={mensagem ? true : undefined}
              aria-describedby={mensagem ? "aceite-erro" : undefined}
            />
            {mensagem && (
              <p id="aceite-erro" role="alert" className="erro">
                {mensagem}
              </p>
            )}
          </div>
          <Botao type="submit" variante="horizonte">
            Aceitar e continuar
          </Botao>
        </form>
      </Bloco>
      {!semConta && <a href="/aceite/baixar-dados">Baixar meus dados</a>}
      <FormularioDeSair conta={conta} />
    </main>
  );
}
