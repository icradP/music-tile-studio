from pathlib import Path
import sys
import xml.etree.ElementTree as E,re,zipfile
from fractions import Fraction as F
source=Path(sys.argv[1]).read_text(encoding='utf-8-sig')
source=re.sub(r'//[^\n]*','',source).strip()
sections=re.split(r'\n[ \t]*\n[ \t]*\n+',source)
def pitch(t,oc):
 k=int(t[0]); assert 1<=k<=7
 return 67+[0,2,4,5,7,9,11][k-1]+12*(oc+t.count("'")-t.count(','))+t.count('#')-t.count('b')
PITCH=r"[1-7][b#',]*"
TOKEN=r"Oct\(-?\d+\)|Dur\(-?\d+\)|\(\d+/\d+\)|\{\d+\*|[{}|^$]|(?:\[(?:"+PITCH+r")+\]|[0-7][b#',]*)[-_=\.]*"
def staff(text,default_meter):
 ts=re.findall(TOKEN,text); assert ''.join(ts)==re.sub(r'\s','',text),(text,ts)
 bars=[];bar=[];pos=F(0);last=[];tie=False;roll=False;meter=default_meter
 def done():
  nonlocal bar,pos
  if pos:
   assert pos==F(meter[0]*4,meter[1]),(len(bars),pos,meter,text[:55])
   bars.append((meter,bar));bar=[];pos=F(0)
 def play(seq,octave,dur):
  nonlocal bar,pos,last,tie,roll,meter
  i=0
  while i<len(seq):
   t=seq[i];i+=1
   if t.startswith('Oct'):octave=int(t[4:-1]);continue
   if t.startswith('Dur'):dur=int(t[4:-1]);continue
   if t.startswith('('):
    done();meter=tuple(map(int,t[1:-1].split('/')));continue
   if t.startswith('{'):
    depth=1;j=i
    while depth:
     assert j<len(seq)
     if seq[j].startswith('{'):depth+=1
     if seq[j]=='}':depth-=1
     j+=1
    for _ in range(int(t[1:-1]) if len(t)>1 else 1):play(seq[i:j-1],octave,dur)
    i=j;continue
   if t=='|':done();continue
   if t=='^':tie=True;continue
   if t=='$':roll=True;continue
   if pos==F(meter[0]*4,meter[1]):done()
   sound,ops=re.fullmatch(r"(\[[^\]]+\]|[0-7][b#',]*)([-_=\.]*)",t).groups()
   d=F(2)**-dur*(1+ops.count('-'))/F(2)**(ops.count('_')+2*ops.count('='))*(2-F(1,2)**ops.count('.'))
   ps=[pitch(v,octave) for v in re.findall(PITCH,sound)]; ns=[{'p':p,'d':d,'roll':roll} for p in ps] or [{'p':None,'d':d}]
   if tie:
    for n in ns:
     for prev in last:
      if n['p'] is not None and n['p']==prev['p']:prev['start']=True;n['stop']=True
   tie=roll=False;bar.append(ns);last=ns;pos+=d
  return
 play(ts,0,1);done();return bars
pair=[];meter=(4,4)
for sec in sections:
 head,*tracks=sec.split('<Piano>');assert len(tracks)==2,sec[:75]
 for m in re.findall(r'\((\d+)/(\d+)\)',head):meter=tuple(map(int,m))
 a,b=[staff(x,meter) for x in tracks];assert [m for m,_ in a]==[m for m,_ in b],(len(a),len(b))
 pair.extend(zip(a,b));meter=a[-1][0]
root=E.Element('score-partwise',version='3.1');work=E.SubElement(root,'work');E.SubElement(work,'work-title').text="Souvenirs d'enfance"
pl=E.SubElement(root,'part-list');sp=E.SubElement(pl,'score-part',id='P1');E.SubElement(sp,'part-name').text='Piano';p=E.SubElement(root,'part',id='P1')
def sub(q,k,v):E.SubElement(q,k).text=str(v)
for i,(a,b) in enumerate(pair):
 ts=a[0];m=E.SubElement(p,'measure',number=str(i+1));attr=E.SubElement(m,'attributes');sub(attr,'divisions',24);time=E.SubElement(attr,'time');sub(time,'beats',ts[0]);sub(time,'beat-type',ts[1])
 if i==0:sub(attr,'staves',2);E.SubElement(m,'sound',tempo='100')
 for hand,(_,bar) in enumerate([a,b],1):
  if hand==2:sub(E.SubElement(m,'backup'),'duration',int(F(ts[0]*4,ts[1])*24))
  for group in bar:
   for j,ev in enumerate(group):
    n=E.SubElement(m,'note')
    if j:E.SubElement(n,'chord')
    v=ev['p']
    if v is None:E.SubElement(n,'rest')
    else:
     name=['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'][v%12];p0=E.SubElement(n,'pitch');sub(p0,'step',name[0])
     if len(name)>1:sub(p0,'alter',1 if name[1]=='#' else -1)
     sub(p0,'octave',v//12-1)
    assert (ev['d']*24).denominator==1
    sub(n,'duration',int(ev['d']*24))
    for tie in ['stop','start']:
     if ev.get(tie):E.SubElement(n,'tie',type=tie)
    sub(n,'voice',hand);sub(n,'staff',hand)
    if ev.get('roll'):E.SubElement(E.SubElement(n,'notations'),'arpeggiate')
with zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED) as z:
 z.writestr('META-INF/container.xml','<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>');z.writestr('score.xml',E.tostring(root,encoding='utf-8',xml_declaration=True))
print('verified bar sums on both staves:',len(pair),sum(F(a[0][0]*4,a[0][1]) for a,b in pair))
