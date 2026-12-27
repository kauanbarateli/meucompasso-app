import type { DiaCivil } from "../../packages/base/tempo.ts";
import type { Conta } from "../conta/dominio.ts";
import { ordenar } from "./lib/ordem.ts";

export const tarefasDoDia = (_conta: Conta, _dia: DiaCivil, nomes: string[]) => ordenar(nomes);
