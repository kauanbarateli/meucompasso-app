/**
 * Uma publicação na hospedagem local, em processo à parte, para poder ser morta no meio.
 *
 * `node publicar-local-filho.ts <estado> <origem> <versão> <cópia>`
 */
import { hospedagemLocal } from "../lib/hospedagem-local.ts";

const [estado = "", origem = "", versao = "", copia = ""] = process.argv.slice(2);
const hospedagem = hospedagemLocal({ pasta: estado, origem });
const candidata = await hospedagem.publicar({ versao, pasta: copia }, {});
await candidata.promover();
