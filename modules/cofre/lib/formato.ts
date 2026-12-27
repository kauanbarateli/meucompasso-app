import { type ConfiguracaoDoCofre, conferirFormatoDoCofre } from "../contrato.ts";
import {
  CUSTO_DA_SENHA,
  FORMATO_DO_COFRE,
  normalizarSenhaDoCofre,
  senhaDoCofreAceita,
} from "../dominio.ts";
import { derivarNoTrabalhador } from "./argon2.ts";

type Bytes = Uint8Array<ArrayBuffer>;
type Dono = { titular: string; cofre: string };
type Via = "senha" | "recuperacao";

export interface MetadadosDoCofre {
  vault_id: string;
  format: unknown;
  kdf: unknown;
  password_salt: string;
}

const UTF8 = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ALFABETO = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function identificadorDoCofre(texto: string): string {
  const minusculo = texto.toLowerCase();
  if (!UUID.test(minusculo)) throw new Error("identificador_invalido");
  return minusculo;
}

function sorteio(tamanho: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(tamanho));
}

function deBase64(texto: string): Bytes {
  return Uint8Array.from(atob(texto.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

function base64(bytes: Bytes): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** PAE do PASETO, conforme PR-08. Os tamanhos são contados em bytes. */
function contexto(dono: Dono, rotulo: string, ...dados: Bytes[]): Bytes {
  const partes = [rotulo, dono.titular, dono.cofre].map((parte) => UTF8.encode(parte));
  partes.push(...dados);
  const saida = new Uint8Array(8 + partes.reduce((total, parte) => total + 8 + parte.length, 0));
  const vista = new DataView(saida.buffer);
  vista.setBigUint64(0, BigInt(partes.length), true);
  let posicao = 8;
  for (const parte of partes) {
    vista.setBigUint64(posicao, BigInt(parte.length), true);
    saida.set(parte, posicao + 8);
    posicao += 8 + parte.length;
  }
  return saida;
}

const sha = async (dados: Bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", dados));
const hkdf = (info: Bytes): HkdfParams => ({
  name: "HKDF",
  hash: "SHA-256",
  salt: new Uint8Array(),
  info,
});
const importar = (raiz: Bytes) =>
  crypto.subtle.importKey("raw", raiz, "HKDF", false, ["deriveBits", "deriveKey"]);
const derivarBytes = async (chave: CryptoKey, info: Bytes) =>
  new Uint8Array(await crypto.subtle.deriveBits(hkdf(info), chave, 256));
const derivarAes = (chave: CryptoKey, info: Bytes, usos: KeyUsage[]) =>
  crypto.subtle.deriveKey(hkdf(info), chave, { name: "AES-GCM", length: 256 }, false, usos);

async function raizDaSenha(dono: Dono, senha: string, sal: string, cancelar?: AbortSignal) {
  const salPresoAoDono = await sha(contexto(dono, "cofre/1/senha/sal", deBase64(sal)));
  const bytes = UTF8.encode(normalizarSenhaDoCofre(senha));
  try {
    return await derivarNoTrabalhador(bytes, salPresoAoDono, cancelar);
  } finally {
    // O trabalhador recebe os vetores por transferência e os zera antes de sair.
    if (bytes.byteLength) bytes.fill(0);
    if (salPresoAoDono.byteLength) salPresoAoDono.fill(0);
  }
}

async function escreverChave(dono: Dono, segredo: Bytes): Promise<string> {
  const entrada = contexto(dono, "cofre/1/recuperacao/conferencia", segredo);
  const conferencia = await sha(entrada).finally(() => entrada.fill(0));
  const escrita = new Uint8Array(23);
  escrita.set(segredo);
  escrita.set(conferencia.subarray(0, 3), 20);
  let texto = "";
  try {
    for (let posicao = 0; posicao < 180; posicao += 5) {
      const byte = posicao >> 3;
      const par = ((escrita[byte] ?? 0) << 8) | (escrita[byte + 1] ?? 0);
      texto += ALFABETO[(par >> (11 - (posicao % 8))) & 31];
    }
    return texto.match(/.{4}/g)?.join("-") ?? "";
  } finally {
    escrita.fill(0);
    conferencia.fill(0);
  }
}

async function lerChave(dono: Dono, texto: string): Promise<Bytes> {
  const caracteres = texto
    .replace(/[\s-]/gu, "")
    .toUpperCase()
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (!/^[0-9A-HJKMNP-TV-Z]{36}$/.test(caracteres)) throw new Error("chave_malformada");
  const segredo = new Uint8Array(20);
  let bits = 0;
  let usados = 0;
  let byte = 0;
  // Os primeiros 32 símbolos codificam exatamente os 160 bits da raiz.
  for (const simbolo of caracteres.slice(0, 32)) {
    bits = (bits << 5) | ALFABETO.indexOf(simbolo);
    usados += 5;
    if (usados >= 8) {
      usados -= 8;
      segredo[byte++] = bits >> usados;
    }
  }
  try {
    const esperado = (await escreverChave(dono, segredo)).replace(/-/g, "");
    if (caracteres !== esperado) throw new Error("conferencia_nao_bate");
    return segredo;
  } catch (erro) {
    segredo.fill(0);
    throw erro;
  }
}

async function materialDaVia(dono: Dono, via: Via, raiz: Bytes) {
  try {
    const semente = await importar(raiz);
    return {
      chave: await derivarAes(semente, contexto(dono, `cofre/1/${via}/chave`), [
        "encrypt",
        "unwrapKey",
      ]),
      verificador: await derivarBytes(semente, contexto(dono, `cofre/1/${via}/verificador`)),
    };
  } finally {
    raiz.fill(0);
  }
}

const cifra = (dono: Dono, via: Via, iv: Bytes): AesGcmParams => ({
  name: "AES-GCM",
  iv,
  additionalData: contexto(dono, `cofre/1/${via}/envelope`),
  tagLength: 128,
});

async function fechar(dono: Dono, via: Via, chave: CryptoKey, segredo: Bytes) {
  const nonce = sorteio(12);
  const cifrado = await crypto.subtle.encrypt(cifra(dono, via, nonce), chave, segredo);
  const envelope = new Uint8Array(61);
  envelope[0] = FORMATO_DO_COFRE;
  envelope.set(nonce, 1);
  envelope.set(new Uint8Array(cifrado), 13);
  return base64(envelope);
}

async function abrir(dono: Dono, via: Via, chave: CryptoKey, texto: string): Promise<CryptoKey> {
  let envelope: Bytes;
  try {
    envelope = deBase64(texto);
  } catch {
    throw new Error("envelope_invalido");
  }
  if (envelope.length < 29) throw new Error("envelope_invalido");
  if (envelope[0] !== FORMATO_DO_COFRE) throw new Error("versao_desconhecida");
  if (envelope.length !== 61) throw new Error("tamanho_de_chave_invalido");
  try {
    return await crypto.subtle.unwrapKey(
      "raw",
      envelope.subarray(13),
      chave,
      cifra(dono, via, envelope.subarray(1, 13)),
      "HKDF",
      false,
      ["deriveBits", "deriveKey"],
    );
  } catch {
    throw new Error("nao_autentico");
  }
}

export function donoDoCofre(titular: string, cofre: string): Dono {
  return { titular: identificadorDoCofre(titular), cofre: identificadorDoCofre(cofre) };
}

export async function prepararConfiguracao(titular: string, senha: string, cancelar?: AbortSignal) {
  if (!senhaDoCofreAceita(senha)) throw new Error("senha_invalida");
  const dono = donoDoCofre(titular, crypto.randomUUID());
  const sal = base64(sorteio(CUSTO_DA_SENHA.salt_bytes));
  const senhaVia = await materialDaVia(
    dono,
    "senha",
    await raizDaSenha(dono, senha, sal, cancelar),
  );
  const chave = sorteio(32);
  const recuperacao = sorteio(20);
  try {
    const escrita = await escreverChave(dono, recuperacao);
    const recuperacaoVia = await materialDaVia(dono, "recuperacao", recuperacao);
    const semente = await importar(chave);
    const provaDaChave = await derivarBytes(semente, contexto(dono, "cofre/1/chave/prova"));
    const provaDoPasse = await derivarBytes(semente, contexto(dono, "cofre/1/chave/passe"));
    try {
      const configuracao: ConfiguracaoDoCofre = {
        format: FORMATO_DO_COFRE,
        kdf: CUSTO_DA_SENHA,
        password_salt: sal,
        password_envelope: await fechar(dono, "senha", senhaVia.chave, chave),
        password_verifier_hash: base64(await sha(senhaVia.verificador)),
        recovery_envelope: await fechar(dono, "recuperacao", recuperacaoVia.chave, chave),
        recovery_verifier_hash: base64(await sha(recuperacaoVia.verificador)),
        key_proof_hash: base64(await sha(provaDaChave)),
        pass_proof_hash: base64(await sha(provaDoPasse)),
      };
      cancelar?.throwIfAborted();
      return { cofre: dono.cofre, chave: escrita, configuracao };
    } finally {
      recuperacaoVia.verificador.fill(0);
      provaDaChave.fill(0);
      provaDoPasse.fill(0);
    }
  } finally {
    senhaVia.verificador.fill(0);
    chave.fill(0);
    recuperacao.fill(0);
  }
}

export async function prepararAbertura(
  titular: string,
  metadados: MetadadosDoCofre,
  via: Via,
  credencial: string,
  cancelar?: AbortSignal,
) {
  const dono = donoDoCofre(titular, metadados.vault_id);
  conferirFormatoDoCofre(metadados.format, metadados.kdf, metadados.password_salt);
  const raiz =
    via === "senha"
      ? await raizDaSenha(dono, credencial, metadados.password_salt, cancelar)
      : await lerChave(dono, credencial);
  const material = await materialDaVia(dono, via, raiz);
  const verificador = base64(material.verificador);
  material.verificador.fill(0);
  return {
    verificador,
    async abrir(envelope: string, { provaDeTroca = false } = {}) {
      const chave = await abrir(dono, via, material.chave, envelope);
      const provaDoPasse = await derivarBytes(chave, contexto(dono, "cofre/1/chave/passe"));
      let provaDaChave: Bytes | undefined;
      try {
        if (provaDeTroca) {
          provaDaChave = await derivarBytes(chave, contexto(dono, "cofre/1/chave/prova"));
        }
        return {
          itens: await derivarAes(chave, contexto(dono, "cofre/1/itens/chave"), [
            "encrypt",
            "decrypt",
          ]),
          ...(provaDaChave && { provaDaChave: base64(provaDaChave) }),
          provaDoPasse: base64(provaDoPasse),
          resumoDoPasse: base64(await sha(provaDoPasse)),
        };
      } finally {
        provaDaChave?.fill(0);
        provaDoPasse.fill(0);
      }
    },
  };
}
