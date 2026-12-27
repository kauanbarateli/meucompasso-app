/*! @license hash-wasm 4.13.0, MIT License
 *
 * Copyright (c) 2020 Dani Biró
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * The Argon2 C code in hash-wasm was written by Dani Biró, based on the Argon2
 * implementation in Go's crypto package by The Go Authors.
 * The upstream project also credits Alexander Peslyak (Solar Designer),
 * Aleksey Kravchenko, Colin Percival, Stephan Brumme, Steve Reid, Samuel Neves,
 * Project Nayuki, ARM Limited, Yanbo Li, Mark Adler, and Yann Collet for C implementations.
 */
import { argon2id } from "hash-wasm";
import { CUSTO_DA_SENHA } from "../dominio.ts";

self.onmessage = async ({ data }: MessageEvent<{ senha: Uint8Array; sal: Uint8Array }>) => {
  const { senha, sal } = data;
  let raiz: Uint8Array<ArrayBuffer> | null = null;
  try {
    const resultado = await argon2id({
      password: senha,
      salt: sal,
      memorySize: CUSTO_DA_SENHA.memory_kib,
      iterations: CUSTO_DA_SENHA.iterations,
      parallelism: CUSTO_DA_SENHA.parallelism,
      hashLength: 32,
      outputType: "binary",
    });
    raiz = new Uint8Array(resultado);
    resultado.fill(0);
  } catch {
    // O cliente recebe apenas o código estável de indisponibilidade.
  } finally {
    senha.fill(0);
    sal.fill(0);
  }
  self.postMessage(raiz, { transfer: raiz ? [raiz.buffer] : [] });
};
