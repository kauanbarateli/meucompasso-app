import "../../../config/fronteiras/exemplos/limpo/apps/web/tokens-visuais.tsx";
import {
  Botao,
  CampoEscolha,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  ItemLista,
  Lista,
} from "../interface.tsx";

export const exemplosCor5 = (
  <>
    <Botao style={{ "--progresso": 35 }}>Progresso</Botao>
    <Icone nome="marcado" tamanho={19} />
    <Icone nome="avancar" tamanho={17} />
    <Icone nome="marcado" tamanho={14} />
    <Icone nome="avancar" tamanho={18} />
    <Lista>
      <ItemLista
        titulo="Tarefa"
        origem="Pessoal"
        detalhe="Hoje"
        concluida={false}
        onConcluir={(_valor: boolean) => {}}
        onSelecionar={() => {}}
      />
      <ItemLista
        titulo="Somente texto"
        origem="Pessoal"
        detalhe="Hoje"
        concluida={false}
        onConcluir={(_valor: boolean) => {}}
      />
    </Lista>
    <DialogoCabecalho>Janela</DialogoCabecalho>
    <DialogoCorpo>Corpo</DialogoCorpo>
    <DialogoRodape>Rodapé</DialogoRodape>
    <CampoEscolha id="prazo-teste" rotulo="Prazo" erro="Escolha um prazo.">
      <option>Hoje</option>
    </CampoEscolha>
  </>
);
