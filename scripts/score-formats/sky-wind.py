# Convert the author's two recorded key lanes. Sky's format has no note-off;
# we use one column per reference note, leaving every recorded attack intact.
import json,struct
from pathlib import Path
import sys
b=Path(sys.argv[1]).read_bytes()
try:s=json.loads(b.decode('utf-8-sig'))[0]
except UnicodeError:s=json.loads(b.decode('utf-16'))[0]
assert [i['name'] for i in s['instruments']]==['Piano','Piano'] and s['pitch']=='Bb'
ppq=960;tempo=round(60000000/(s['bpm']/4))
def vl(v):
 out=[v&127];v>>=7
 while v:out.insert(0,(v&127)|128);v>>=7
 return bytes(out)
def tr(events,end):
 data=b'';at=0
 for tick,prio,msg in sorted(events):
  data+=vl(tick-at)+msg;at=tick
 data+=vl(end-at)+bytes.fromhex('ff2f00');return b'MTrk'+struct.pack('>I',len(data))+data
first=s['songNotes'][0]['time'];hands=[[],[]]
for n in s['songNotes']:
 h,i=map(int,n['key'].split('Key'));i0=h-1
 assert h in [1,2] and 0<=i<=14
 note=58+12*(i//7)+[0,2,4,5,7,9,11][i%7]
 tick=round((n['time']-first)*1000/tempo*ppq)
 hands[i0].extend([(tick,1,bytes([144+i0,note,90])),(tick+ppq//4,0,bytes([128+i0,note,0]))])
end=max(ev[0] for t in hands for ev in t)
meta=[(0,0,b'\xff\x51\x03'+tempo.to_bytes(3,'big')),(0,0,bytes.fromhex('ff580404021808'))]
Path(sys.argv[2]).write_bytes(b'MThd'+struct.pack('>IHHH',6,1,3,ppq)+tr(meta,end)+b''.join(tr(t,end) for t in hands))
print('wind',s.get('transcribedBy'),end/ppq,[len(h)//2 for h in hands],tempo)
