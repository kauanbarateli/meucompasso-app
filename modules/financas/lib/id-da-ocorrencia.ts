/**
 * O identificador de uma ocorrência, calculado da regra e do período: gerar duas vezes não duplica.
 * O serviço e o app sem conta têm de chegar ao mesmo valor. O SHA-256 está escrito aqui porque a
 * página do app não tem `node:crypto`, e o do navegador só responde depois, fora da transação.
 */
import { type Id, identificador } from "@app/base/identificadores";

/** As 64 constantes do SHA-256: as raízes cúbicas dos primeiros números primos. */
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const girar = (valor: number, casas: number) => (valor >>> casas) | (valor << (32 - casas));

/** O SHA-256 do texto, em 32 bytes. */
export function sha256(texto: string): Uint8Array {
  const mensagem = new TextEncoder().encode(texto);
  // A mensagem, um bit 1, zeros e o tamanho em bits nos últimos 8 bytes, em blocos de 64.
  const bytes = new Uint8Array(Math.ceil((mensagem.length + 9) / 64) * 64);
  bytes.set(mensagem);
  bytes[mensagem.length] = 0x80;
  const blocos = new DataView(bytes.buffer);
  blocos.setUint32(bytes.length - 8, Math.floor((mensagem.length * 8) / 0x1_0000_0000));
  blocos.setUint32(bytes.length - 4, (mensagem.length * 8) >>> 0);

  const estado = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const de = (lista: Uint32Array, i: number) => lista[i] as number;
  for (let inicio = 0; inicio < bytes.length; inicio += 64) {
    for (let i = 0; i < 16; i++) w[i] = blocos.getUint32(inicio + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = de(w, i - 15);
      const y = de(w, i - 2);
      const s0 = girar(x, 7) ^ girar(x, 18) ^ (x >>> 3);
      const s1 = girar(y, 17) ^ girar(y, 19) ^ (y >>> 10);
      w[i] = de(w, i - 16) + s0 + de(w, i - 7) + s1;
    }
    let [a, b, c, d, e, f, g, h] = estado as unknown as number[] as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let i = 0; i < 64; i++) {
      const s1 = girar(e, 6) ^ girar(e, 11) ^ girar(e, 25);
      const escolha = (e & f) ^ (~e & g);
      const t1 = (h + s1 + escolha + (K[i] as number) + de(w, i)) | 0;
      const s0 = girar(a, 2) ^ girar(a, 13) ^ girar(a, 22);
      const maioria = (a & b) ^ (a & c) ^ (b & c);
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + s0 + maioria) | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((valor, i) => {
      estado[i] = de(estado, i) + valor;
    });
  }
  const saida = new Uint8Array(32);
  const escrita = new DataView(saida.buffer);
  estado.forEach((valor, i) => {
    escrita.setUint32(i * 4, valor);
  });
  return saida;
}

export function idDaOcorrencia(serie: Id, periodo: string): Id {
  const bytes = sha256(`ocorrencia:${serie}:${periodo}`);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return identificador(hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-"));
}
