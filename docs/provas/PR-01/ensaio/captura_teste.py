import os
import pathlib, select, subprocess, sys
modo=sys.argv[1]
app=os.environ['ENSAIO_APP']
p=subprocess.Popen([app, '--captura', modo], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    pronto,_,_=select.select([p.stdout], [], [], 20)
    assert pronto, 'sem janela de ensaio'
    linha=p.stdout.readline().strip()
    assert linha.startswith('janela='), 'modo de captura não disponível'
    numero=linha.split('=',1)[1]
    assert numero.isdigit()
    saida=pathlib.Path(os.environ['ENSAIO_DIR']) / (modo + '.png')
    subprocess.run(['screencapture','-x','-o','-l',numero,str(saida)], check=True, timeout=15)
    assert saida.exists() and saida.stat().st_size > 1000
    print(f'{modo}: captura de janela gravada')
finally:
    if p.poll() is None:
        p.stdin.write('\n');p.stdin.flush()
    try: p.communicate(timeout=10)
    except subprocess.TimeoutExpired: p.kill(); p.communicate()
