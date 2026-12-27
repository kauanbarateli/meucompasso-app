// Primeira implementação do formato, sobre WebCrypto. Roda igual no Node, no
// navegador e no WebKit do Mac. O Argon2id entra por parâmetro, porque a Web
// ainda não o oferece. É prova de desenho, não é o módulo do produto.

const ALFABETO = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const BLOCO = 256;
const MAIOR_ITEM = 32768;
const utf8 = new TextEncoder();

export class Recusa extends Error {}

export const deB64 = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const paraB64 = (b) => {
  let t = '';
  for (const x of b) t += String.fromCharCode(x);
  return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const iguais = (a, b) => {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return d === 0;
};

/** PAE do PASETO: quantidade e tamanho de cada peça antes do conteúdo. */
export function pae(pecas) {
  const total = pecas.reduce((s, p) => s + 8 + p.length, 8);
  const saida = new Uint8Array(total);
  const vista = new DataView(saida.buffer);
  let i = 0;
  const numero = (n) => { vista.setBigUint64(i, BigInt(n), true); i += 8; };
  numero(pecas.length);
  for (const p of pecas) { numero(p.length); saida.set(p, i); i += p.length; }
  return saida;
}

// Forma canônica do que entra na AAD e nas derivações. O identificador é
// reescrito em minúsculas; o que não tiver a forma de UUID é recusado.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function uuidCanonico(valor) {
  const texto = typeof valor === 'string' ? valor.toLowerCase() : '';
  if (!UUID.test(texto)) throw new Recusa('identificador_invalido');
  return texto;
}
export function versaoCanonica(valor) {
  if (!Number.isSafeInteger(valor) || valor < 1) throw new Recusa('versao_invalida');
  return String(valor);
}

const contexto = (rotulo, dono, ...resto) =>
  pae([rotulo, uuidCanonico(dono.conta), uuidCanonico(dono.cofre), ...resto].map((p) => (typeof p === 'string' ? utf8.encode(p) : p)));

export const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));

export async function hkdf(segredo, sal, info, bytes) {
  const base = await crypto.subtle.importKey('raw', segredo, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sal, info }, base, bytes * 8));
}
const derivar = (segredo, rotulo, dono) => hkdf(segredo, new Uint8Array(0), contexto(rotulo, dono), 32);

export async function aesGcm(modo, chave, nonce, aad, dados) {
  const k = await crypto.subtle.importKey('raw', chave, 'AES-GCM', false, [modo]);
  return new Uint8Array(await crypto.subtle[modo]({ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: 128 }, k, dados));
}

async function fechar(chave, nonce, aad, claro) {
  const cifrado = await aesGcm('encrypt', chave, nonce, aad, claro);
  const envelope = new Uint8Array(13 + cifrado.length);
  envelope[0] = 1;
  envelope.set(nonce, 1);
  envelope.set(cifrado, 13);
  return envelope;
}

// O tamanho é conferido antes de tentar decifrar, com um código por caso.
const CABECALHO = 29; // versão, nonce e etiqueta
function tamanhoDaChave(total) {
  if (total !== CABECALHO + 32) throw new Recusa('tamanho_de_chave_invalido');
}
function tamanhoDeItem(total) {
  const claro = total - CABECALHO;
  if (claro > MAIOR_ITEM) throw new Recusa('item_grande_demais');
  if (claro === 0 || claro % BLOCO) throw new Recusa('tamanho_de_item_invalido');
}

async function abrir(chave, envelope, aad, conferirTamanho) {
  if (envelope.length < CABECALHO) throw new Recusa('envelope_invalido');
  if (envelope[0] !== 1) throw new Recusa('versao_desconhecida');
  conferirTamanho(envelope.length);
  try {
    return await aesGcm('decrypt', chave, envelope.subarray(1, 13), aad, envelope.subarray(13));
  } catch {
    throw new Recusa('nao_autentico');
  }
}

/** ISO/IEC 7816-4 até o próximo múltiplo de 256, para esconder o tamanho exato. */
export function preencher(claro) {
  if (claro.length + 1 > MAIOR_ITEM) throw new Recusa('item_grande_demais');
  const saida = new Uint8Array(Math.ceil((claro.length + 1) / BLOCO) * BLOCO);
  saida.set(claro);
  saida[claro.length] = 0x80;
  return saida;
}
export function retirarPreenchimento(dados) {
  let fim = dados.length - 1;
  while (fim >= 0 && dados[fim] === 0) fim--;
  if (!dados.length || dados.length % BLOCO || fim < 0 || dados[fim] !== 0x80 || dados.length - 1 - fim >= BLOCO) {
    throw new Recusa('preenchimento_invalido');
  }
  return dados.slice(0, fim);
}

// Lista fechada por versão de formato. O servidor entrega o custo, e um servidor
// invadido pediria um custo baixo para testar a senha depois, barato.
const CUSTOS_ACEITOS = [{ algorithm: 'argon2id', version: 19, memory_kib: 131072, iterations: 3, parallelism: 1, salt_bytes: 16 }];

export function conferirCusto(custo, sal) {
  // Comparação estrita: texto ou valor lógico no lugar do número não casa. O
  // tamanho do sal declarado e o entregue têm de ser os da lista.
  const aceito = CUSTOS_ACEITOS.some((c) => Object.entries(c).every(([k, v]) => custo[k] === v) && sal.length === c.salt_bytes);
  if (!aceito) throw new Recusa('custo_recusado');
}

export const normalizarSenha = (senha) => senha.replace(/\p{Zs}/gu, ' ').normalize('NFC');

/** O sal que vai ao Argon2id prende o sal guardado à conta e ao Cofre. */
export const salDaSenha = async (salGuardado, dono) => sha256(contexto('cofre/1/senha/sal', dono, salGuardado));

export async function raizDaSenha(argon2id, senha, sal, custo, dono) {
  conferirCusto(custo, sal);
  return argon2id(utf8.encode(normalizarSenha(senha)), await salDaSenha(sal, dono), custo);
}

// `via` é "senha" ou "recuperacao". A raiz é a saída do Argon2id ou o segredo da chave.
export const chaveDoEnvelope = (via, raiz, dono) => derivar(raiz, `cofre/1/${via}/chave`, dono);
export const verificador = (via, raiz, dono) => derivar(raiz, `cofre/1/${via}/verificador`, dono);
export const fecharEnvelope = async (via, raiz, dono, nonce, chaveDoCofre) =>
  fechar(await chaveDoEnvelope(via, raiz, dono), nonce, contexto(`cofre/1/${via}/envelope`, dono), chaveDoCofre);
export const abrirEnvelope = async (via, raiz, dono, envelope) =>
  abrir(await chaveDoEnvelope(via, raiz, dono), envelope, contexto(`cofre/1/${via}/envelope`, dono), tamanhoDaChave);

export const chaveDosItens = (chaveDoCofre, dono) => derivar(chaveDoCofre, 'cofre/1/itens/chave', dono);
const doItem = (dono, item, versao) => contexto('cofre/1/item', dono, uuidCanonico(item), versaoCanonica(versao));
export const fecharItem = (chave, dono, item, versao, nonce, claro) => fechar(chave, nonce, doItem(dono, item, versao), preencher(claro));
export const abrirItem = async (chave, dono, item, versao, envelope) =>
  retirarPreenchimento(await abrir(chave, envelope, doItem(dono, item, versao), tamanhoDeItem));

async function conferencia(segredo, dono) {
  const r = await sha256(contexto('cofre/1/recuperacao/conferencia', dono, segredo));
  return (r[0] << 12) | (r[1] << 4) | (r[2] >> 4);
}
export async function escreverChave(segredo, dono) {
  let n = segredo.reduce((s, b) => (s << 8n) | BigInt(b), 0n);
  n = (n << 20n) | BigInt(await conferencia(segredo, dono));
  let letras = '';
  for (let i = 0; i < 36; i++) { letras = ALFABETO[Number(n & 31n)] + letras; n >>= 5n; }
  return letras.match(/.{4}/g).join('-');
}
export async function lerChave(texto, dono) {
  const limpo = texto.replace(/[\s-]/g, '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
  if (limpo.length !== 36 || [...limpo].some((l) => !ALFABETO.includes(l))) throw new Recusa('chave_malformada');
  const n = [...limpo].reduce((s, l) => (s << 5n) | BigInt(ALFABETO.indexOf(l)), 0n);
  const segredo = new Uint8Array(20);
  let resto = n >> 20n;
  for (let i = 19; i >= 0; i--) { segredo[i] = Number(resto & 255n); resto >>= 8n; }
  if ((await conferencia(segredo, dono)) !== Number(n & 0xfffffn)) throw new Recusa('conferencia_nao_bate');
  return segredo;
}

/** O que o servidor faz com um verificador apresentado: só compara resumos. */
export async function servidorConfere(resumoGuardado, apresentado) {
  if (!iguais(resumoGuardado, await sha256(apresentado))) throw new Recusa('verificador_recusado');
}
/** Prova de quem abriu o Cofre. Só sai de quem tem a chave do Cofre. */
export const provaDaChave = (chaveDoCofre, dono) => derivar(chaveDoCofre, 'cofre/1/chave/prova', dono);

/** Trocar envelope exige o verificador atual e a prova. Nada muda sem os dois. */
export async function servidorTrocaEnvelope({ verificadorGuardado, provaGuardada }, apresentado, prova) {
  await servidorConfere(verificadorGuardado, apresentado);
  if (!prova || !iguais(provaGuardada, await sha256(prova))) throw new Recusa('prova_recusada');
}

/** Configurar ou reconfigurar: só sem Cofre confirmado, e sempre com vault_id novo. */
// `conta` é o que o servidor sabe do Cofre de uma conta: o atual e os vault_id
// aposentados, que nunca voltam.
export function servidorConfigura({ atual, aposentados }, vaultIdNovo) {
  const novo = uuidCanonico(vaultIdNovo);
  if (atual?.state === 'confirmed') throw new Recusa('cofre_ja_existe');
  if (atual?.vault_id === novo || aposentados.includes(novo)) throw new Recusa('cofre_repetido');
  return { atual: { vault_id: novo, state: 'unconfirmed' }, aposentados: atual ? [...aposentados, atual.vault_id] : aposentados };
}

export const servidorRecomeca = ({ atual, aposentados }) => ({ atual: null, aposentados: atual ? [...aposentados, atual.vault_id] : aposentados });

// Lista fechada do que o cliente sabe ler. Vale para o que o servidor diz na
// consulta, antes de derivar qualquer coisa.
const FORMATOS_ACEITOS = [1];

export function conferirConsulta({ format, kdf }, sal) {
  if (!FORMATOS_ACEITOS.includes(format)) throw new Recusa('versao_desconhecida');
  conferirCusto(kdf, sal);
}
