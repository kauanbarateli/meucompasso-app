// Liga o hash-wasm à assinatura que o formato espera: (senha, sal, custo) → 32 bytes.
export const comHashWasm = (hashWasm) => (senha, sal, custo) =>
  hashWasm.argon2id({
    password: senha, salt: sal, memorySize: custo.memory_kib, iterations: custo.iterations,
    parallelism: custo.parallelism, hashLength: 32, outputType: 'binary',
  });
