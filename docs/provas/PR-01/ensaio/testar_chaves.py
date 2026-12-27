import os
import subprocess
p = subprocess.run([os.path.join(os.environ['ENSAIO_DIR'], 'medir-chaves'), os.environ['ENSAIO_DIR']], capture_output=True, text=True, timeout=40)
print(p.stdout, end='')
print(p.stderr, end='')
assert p.returncode == 0
assert 'senha n=10' in p.stdout and 'raw n=10' in p.stdout
assert 'controle-chave-errada=recusada' in p.stdout
