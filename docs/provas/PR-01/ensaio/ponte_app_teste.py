import os
import subprocess
p = subprocess.run([os.environ['ENSAIO_APP'], '--ponte'], capture_output=True, text=True, timeout=20)
print(p.stdout.strip())
print(p.stderr.strip())
assert p.returncode == 0
esperados = {'local:aceita', 'desconhecida:recusa', 'limite:aceita', 'excesso:recusa', 'remota:recusa', 'subquadro:recusa', 'data:recusa', 'nan:recusa', 'tela:pronta'}
assert set(p.stdout.splitlines()) == esperados
