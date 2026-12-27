import { TelaEstado } from "@app/ui";

export default function NaoEncontrada() {
  return (
    <main className="painel">
      <TelaEstado
        titulo="Página não encontrada"
        descricao="Não foi possível encontrar esta página."
        icone="erro"
      >
        <a href="/">Voltar ao início</a>
      </TelaEstado>
    </main>
  );
}
