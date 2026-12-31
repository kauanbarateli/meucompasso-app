import os
import json, subprocess, sys, time
inicio = time.monotonic()
p = subprocess.run([os.environ['ENSAIO_APP']], capture_output=True, text=True, timeout=20)
resultado = {'abertura': int(sys.argv[1]), 'segundos': round(time.monotonic() - inicio, 6), 'codigo': p.returncode, 'etapas': p.stderr.splitlines(), 'pronta': 'tela-pronta tarefas=10000' in p.stdout}
print(json.dumps(resultado, ensure_ascii=False), flush=True)
with open(os.path.join(os.environ['ENSAIO_DIR'], 'tempos.jsonl'), 'a') as arquivo:
    arquivo.write(json.dumps(resultado, ensure_ascii=False) + '\n')
if p.returncode != 0 or not resultado['pronta']:
    sys.exit(1)
