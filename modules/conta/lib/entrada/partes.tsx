/** O que as telas da entrada têm em comum: o painel, os caminhos entre elas e o lado que as monta. */
import "@app/ui/entrada.css";
import type { ComponentProps, ReactNode } from "react";
import type { PainelDaEntrada } from "./moldura.tsx";

/** O painel dos quadros 102-26811 a 139-5259; cada tela escolhe só a expressão. */
export const PAINEL_DA_ENTRADA = {
  personagem: "sorrindo",
  frase: ["Organize o dia.", "Do seu jeito."],
  titulo: "Olá, sou o Timbro.",
  texto: "Vou ajudar você a encontrar compromissos, notas e tarefas ao longo do dia.",
} satisfies PainelDaEntrada;

const ENDERECOS = {
  entrar: "/entrar",
  criar: "/criar-conta",
  esqueci: "/recuperar-senha",
} as const;

export type DestinoDaEntrada = keyof typeof ENDERECOS;
/** O e-mail acompanha quem já disse qual é a conta. */
export type IrNaEntrada = ((destino: DestinoDaEntrada, email?: string) => void) | undefined;

/** O que o site e o app passam a todas as telas. */
export interface LadoDaEntrada {
  marca: ReactNode;
  /** Os links legais no pé. Sem isto, os do site. */
  rodape?: ReactNode;
  /** No app a tela troca sem navegar. */
  irPara?: IrNaEntrada;
}

/** No site é um link comum; no app, que passa `irPara`, a tela troca sem sair da janela. */
export function Caminho({
  para,
  irPara,
  children,
  ...props
}: { para: DestinoDaEntrada; irPara?: IrNaEntrada } & ComponentProps<"a">) {
  return (
    <a
      {...props}
      href={ENDERECOS[para]}
      onClick={
        irPara &&
        ((evento) => {
          evento.preventDefault();
          irPara(para);
        })
      }
    >
      {children}
    </a>
  );
}

export const voltarPara = (para: DestinoDaEntrada, irPara: IrNaEntrada) =>
  irPara ? () => irPara(para) : ENDERECOS[para];
