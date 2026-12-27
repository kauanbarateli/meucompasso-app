import {
  type ConfiguracaoDoCofre,
  type ConteudoDoItem,
  conferirFormatoDoCofre,
  conteudoDoItem,
} from "../contrato.ts";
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
        "decrypt",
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

/** Só a troca precisa dos bytes da chave, e quem chama os apaga ao concluir. */
async function abrirBytesParaTroca(
  dono: Dono,
  via: Via,
  chave: CryptoKey,
  texto: string,
): Promise<Bytes> {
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
    return new Uint8Array(
      await crypto.subtle.decrypt(
        cifra(dono, via, envelope.subarray(1, 13)),
        chave,
        envelope.subarray(13),
      ),
    );
  } catch {
    throw new Error("nao_autentico");
  }
}

/** Gera as vias novas sem mudar a chave que já protege os itens. Nada é enviado daqui. */
export async function prepararTroca(
  titular: string,
  metadados: MetadadosDoCofre,
  via: Via,
  credencial: string,
  envelopeAnterior: string,
  novaSenha: string,
  cancelar?: AbortSignal,
) {
  if (!senhaDoCofreAceita(novaSenha)) throw new Error("senha_invalida");
  const dono = donoDoCofre(titular, metadados.vault_id);
  conferirFormatoDoCofre(metadados.format, metadados.kdf, metadados.password_salt);
  cancelar?.throwIfAborted();
  const raiz =
    via === "senha"
      ? await raizDaSenha(dono, credencial, metadados.password_salt, cancelar)
      : await lerChave(dono, credencial);
  const anterior = await materialDaVia(dono, via, raiz);
  let chave: Bytes | undefined;
  let recuperacao: Bytes | undefined;
  let verificadorNovo: Bytes | undefined;
  let verificadorRecuperacao: Bytes | undefined;
  let prova: Bytes | undefined;
  let provaDoPasse: Bytes | undefined;
  try {
    chave = await abrirBytesParaTroca(dono, via, anterior.chave, envelopeAnterior);
    cancelar?.throwIfAborted();
    const semente = await importar(chave);
    prova = await derivarBytes(semente, contexto(dono, "cofre/1/chave/prova"));
    provaDoPasse = await derivarBytes(semente, contexto(dono, "cofre/1/chave/passe"));
    const sal = base64(sorteio(CUSTO_DA_SENHA.salt_bytes));
    const senhaNova = await materialDaVia(
      dono,
      "senha",
      await raizDaSenha(dono, novaSenha, sal, cancelar),
    );
    verificadorNovo = senhaNova.verificador;
    cancelar?.throwIfAborted();
    recuperacao = sorteio(20);
    const escrita = await escreverChave(dono, recuperacao);
    const viaNova = await materialDaVia(dono, "recuperacao", recuperacao);
    verificadorRecuperacao = viaNova.verificador;
    const configuracao: ConfiguracaoDoCofre = {
      format: FORMATO_DO_COFRE,
      kdf: CUSTO_DA_SENHA,
      password_salt: sal,
      password_envelope: await fechar(dono, "senha", senhaNova.chave, chave),
      password_verifier_hash: base64(await sha(verificadorNovo)),
      recovery_envelope: await fechar(dono, "recuperacao", viaNova.chave, chave),
      recovery_verifier_hash: base64(await sha(verificadorRecuperacao)),
      key_proof_hash: base64(await sha(prova)),
      pass_proof_hash: base64(await sha(provaDoPasse)),
    };
    // Antes de apresentar a chave, verifica as duas embalagens sem gravar nada.
    let confirmadaSenha: Bytes | undefined;
    let confirmadaRecuperacao: Bytes | undefined;
    let senhaConferida: Awaited<ReturnType<typeof materialDaVia>> | undefined;
    let recuperacaoConferida: Awaited<ReturnType<typeof materialDaVia>> | undefined;
    try {
      senhaConferida = await materialDaVia(
        dono,
        "senha",
        await raizDaSenha(dono, novaSenha, sal, cancelar),
      );
      cancelar?.throwIfAborted();
      recuperacaoConferida = await materialDaVia(
        dono,
        "recuperacao",
        await lerChave(dono, escrita),
      );
      confirmadaSenha = await abrirBytesParaTroca(
        dono,
        "senha",
        senhaConferida.chave,
        configuracao.password_envelope,
      );
      confirmadaRecuperacao = await abrirBytesParaTroca(
        dono,
        "recuperacao",
        recuperacaoConferida.chave,
        configuracao.recovery_envelope,
      );
      if (
        confirmadaSenha.length !== chave.length ||
        confirmadaRecuperacao.length !== chave.length ||
        base64(await sha(senhaConferida.verificador)) !== configuracao.password_verifier_hash ||
        base64(await sha(recuperacaoConferida.verificador)) !==
          configuracao.recovery_verifier_hash ||
        chave.some(
          (byte, indice) =>
            byte !== confirmadaSenha?.[indice] || byte !== confirmadaRecuperacao?.[indice],
        )
      )
        throw new Error("troca_nao_confere");
    } finally {
      confirmadaSenha?.fill(0);
      confirmadaRecuperacao?.fill(0);
      senhaConferida?.verificador.fill(0);
      recuperacaoConferida?.verificador.fill(0);
    }
    cancelar?.throwIfAborted();
    return {
      verificadorAtual: base64(anterior.verificador),
      provaDaChave: base64(prova),
      chave: escrita,
      configuracao,
    };
  } finally {
    anterior.verificador.fill(0);
    chave?.fill(0);
    recuperacao?.fill(0);
    verificadorNovo?.fill(0);
    verificadorRecuperacao?.fill(0);
    prova?.fill(0);
    provaDoPasse?.fill(0);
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

/** O endereço autenticado de um item contém dono, Cofre, identificador e versão. */
function enderecoDoItem(titular: string, cofre: string, item: string, versao: number) {
  const dono = donoDoCofre(titular, cofre);
  const identificador = identificadorDoCofre(item);
  if (!Number.isSafeInteger(versao) || versao < 1) throw new Error("versao_invalida");
  return contexto(dono, "cofre/1/item", UTF8.encode(identificador), UTF8.encode(String(versao)));
}

export async function cifrarItem(
  titular: string,
  cofre: string,
  chave: CryptoKey,
  item: string,
  versao: number,
  conteudo: ConteudoDoItem,
): Promise<string> {
  const aad = enderecoDoItem(titular, cofre, item, versao);
  const dados = UTF8.encode(JSON.stringify(conteudoDoItem.parse(conteudo)));
  if (dados.length > 32767) {
    dados.fill(0);
    throw new Error("item_grande_demais");
  }
  const preenchido = new Uint8Array(Math.ceil((dados.length + 1) / 256) * 256);
  preenchido.set(dados);
  preenchido[dados.length] = 0x80;
  dados.fill(0);
  try {
    const nonce = sorteio(12);
    const cifra = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: aad, tagLength: 128 },
      chave,
      preenchido,
    );
    const envelope = new Uint8Array(13 + cifra.byteLength);
    envelope[0] = FORMATO_DO_COFRE;
    envelope.set(nonce, 1);
    envelope.set(new Uint8Array(cifra), 13);
    return base64(envelope);
  } finally {
    preenchido.fill(0);
  }
}

export async function decifrarItem(
  titular: string,
  cofre: string,
  chave: CryptoKey,
  item: string,
  versao: number,
  texto: string,
): Promise<ConteudoDoItem> {
  const aad = enderecoDoItem(titular, cofre, item, versao);
  let envelope: Bytes;
  try {
    if (!/^[A-Za-z0-9_-]*$/.test(texto) || texto.length % 4 === 1) throw new Error();
    envelope = deBase64(texto);
    if (base64(envelope) !== texto) throw new Error();
  } catch {
    throw new Error("envelope_invalido");
  }
  if (envelope.length < 29) throw new Error("envelope_invalido");
  if (envelope[0] !== FORMATO_DO_COFRE) throw new Error("versao_desconhecida");
  if (envelope.length > 32797) throw new Error("item_grande_demais");
  if (envelope.length <= 29 || (envelope.length - 29) % 256 !== 0)
    throw new Error("tamanho_de_item_invalido");
  let claro: Bytes;
  try {
    claro = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: envelope.subarray(1, 13),
          additionalData: aad,
          tagLength: 128,
        },
        chave,
        envelope.subarray(13),
      ),
    );
  } catch {
    throw new Error("nao_autentico");
  }
  try {
    let fim = claro.length - 1;
    while (fim >= 0 && claro[fim] === 0) fim--;
    if (fim < 0 || claro[fim] !== 0x80) throw new Error("preenchimento_invalido");
    try {
      return conteudoDoItem.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(claro.subarray(0, fim))),
      );
    } catch {
      throw new Error("item_invalido");
    }
  } finally {
    claro.fill(0);
  }
}
