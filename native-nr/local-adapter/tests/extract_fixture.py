from pathlib import Path
import sys,hashlib,json
root=Path(sys.argv[1]);variant=sys.argv[2];src=root/('provenance' if variant=='before' else 'src')/'NativeChild.cs';text=src.read_text();names=['Wait','WaitGuarded','Dispose']+(['WriteWaitEvidence'] if ' WriteWaitEvidence(' in text else [])
def extract(name):
 import re
 m=re.search(r'(?m)^[ \t]*(?:public|private|static)(?:[ \t]+static)?[ \t]+[\w<>]+[ \t]+'+name+r'\(',text)
 assert m,name
 start=m.start()+1;brace=text.index('{',m.start());depth=1;i=brace+1
 while depth:
  if text[i]=='{':depth+=1
  elif text[i]=='}':depth-=1
  i+=1
 return text[start:i]
methods={n:extract(n) for n in names};template=(root/'tests/FixtureTemplate.cs.txt').read_text();code=template.replace('@@METHODS@@','\n'.join(methods.values()));out=root/'tests'/('Fixture-'+variant+'.cs');out.write_text(code);(root/'tests'/('extraction-'+variant+'.json')).write_text(json.dumps({'sourceSHA256':hashlib.sha256(src.read_bytes()).hexdigest(),'methods':{k:hashlib.sha256(v.encode()).hexdigest() for k,v in methods.items()},'scope':'Verbatim method extraction; Win32/clock/Sample controlled stubs. Wait and Dispose extracted as well.'},indent=2));print(variant,len(code))
