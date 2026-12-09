"""Fetch the author's published single-staff MuseScore arrangement for local practice."""
from pathlib import Path
import hashlib, io, json, sys, zipfile
from fractions import Fraction
from urllib.parse import quote
from urllib.request import urlopen
import xml.etree.ElementTree as ET
root=Path(__file__).resolve().parents[1]
rev='79937bcb744a892e305150a27e20a7f21b792cbd'
path='MyGO!!!!!/春日影 (MyGO!!!!! ver.)/春日影.mscz'
url='https://raw.githubusercontent.com/BennyNTHU/Violin-sheets/'+rev+'/'+quote(path)
blob=urlopen(url,timeout=30).read()
if hashlib.sha1(b'blob '+str(len(blob)).encode()+b'\0'+blob).hexdigest()!='b8f5763318f1e278c30204b2d13cc3e8ab97ad81':raise ValueError('Source revision mismatch')
with zipfile.ZipFile(io.BytesIO(blob)) as z:score=ET.fromstring(z.read('春日影.mscx'))
dur={'whole':4,'half':2,'quarter':1,'eighth':.5,'16th':.25,'32nd':.125}
beat=0;bars=0;notes=[]
for measure in score.findall('./Score/Staff/Measure'):
    if measure.find('multiMeasureRest') is not None:continue  # duplicate engraving layout, not performed
    bars+=1;start=beat
    for el in measure.find('voice'):
        if el.tag not in ('Chord','Rest'):continue
        kind=el.findtext('durationType')
        length=float(Fraction(el.findtext('duration')))*4 if kind=='measure' else dur[kind]*(2-2**-int(el.findtext('dots','0')))
        if el.tag=='Chord':
            n=el.find('Note');midi=int(n.findtext('pitch'))
            if n.find("Spanner[@type='Tie']/prev") is not None:
                assert notes and notes[-1][2]==midi
                notes[-1][1]+=length
            else:notes.append([beat,length,midi,bars])
        beat+=length
    assert beat-start==3,(bars,beat-start)
out={'source':url,'revision':rev,'title':'春日影 (MyGO!!!!! ver.)','credit':'BennyNTHU / Violin-sheets','bpm':round(float(score.findtext('.//Tempo/tempo'))*60),'beats':beat,'bars':bars,'notes':notes}
dest=root/'.local-scores';dest.mkdir(exist_ok=True)
(dest/'haruhikage.json').write_text(json.dumps(out,ensure_ascii=False,separators=(',',':')),encoding='utf8')
print(bars,'bars,',len(notes),'onsets,',beat,'quarter beats')
