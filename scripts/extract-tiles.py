"""Extract four tile samples from the supplied recording. Requires ffmpeg and NumPy."""
import sys, subprocess, wave
from pathlib import Path
import numpy as np
fs=48000
audio=np.frombuffer(subprocess.check_output(['ffmpeg','-v','error','-i',sys.argv[1],'-map','0:a:0','-ac','1','-ar',str(fs),'-f','f32le','pipe:1']),np.float32)
dest=Path(__file__).resolve().parents[1]/'assets'
# Same pitches, two separate passes. Pick final Re for the uninterrupted decay.
sounds=[('C4',261.7,2.785,9.580,1.15),('D4',293.3,4.064,10.826,1.24),
        ('E4',330.2,2.205,8.967,1.04),('F4',349.6,3.538,10.296,.89)]
def mask(x,f,win,low):
    hop=win//8;w=np.hanning(win);fr=np.fft.rfftfreq(win,1/fs)
    k=np.maximum(1,np.round(fr/f));dist=np.abs(fr-k*f)
    band=np.exp(-.5*(dist/(1.05*fs/win+.0019*fr))**2)*(fr<12000)
    split=np.clip((fr-700)/450,0,1);band*=1-split if low else split
    pad=win;v=np.pad(x,(pad,pad));out=np.zeros_like(v);norm=np.zeros_like(v)
    for i in range(0,len(v)-win+1,hop):
        sp=np.fft.rfft(v[i:i+win]*w)
        out[i:i+win]+=np.fft.irfft(sp*band)*w;norm[i:i+win]+=w*w
    return (out/np.maximum(norm,.001))[pad:pad+len(x)]
for name,f,t1,t2,sec in sounds:
    n=round(sec*fs);lead=round(.09*fs);trail=round(.10*fs)
    def get(t):return audio[round(t*fs)-lead:round(t*fs)+n+trail].astype(float)
    a,b=[get(t) for t in (t1,t2)]
    def harmonic(v):return mask(v,f,6144,True)+mask(v,f,2048,False)
    a,b=harmonic(a),harmonic(b)
    # Align the repeated strikes by their upper partials to attenuate footsteps and ambience.
    start=lead+round(.012*fs);stop=lead+round(.145*fs)
    x=np.diff(a);y=np.diff(b);lim=round(.018*fs)
    lag=np.correlate(y[start-lim:stop+lim],x[start:stop],'valid').argmax()-lim
    v=(a[lead:lead+n]+b[lead+lag:lead+lag+n])*.5
    # The mixed recording includes the preceding note. Estimate steady leakage
    # from the pre-attack window; fade the first few ms and the noisy tail.
    v[:240]*=np.linspace(0,1,240);v[-7200:]*=np.linspace(1,0,7200)**2
    with wave.open(str(dest/('tile-'+name+'.wav')),'wb') as fp:
        fp.setparams((1,2,fs,0,'NONE','not compressed'));fp.writeframes((np.clip(v,-1,1)*32767).astype('<i2').tobytes())
    print(name,'alignment %.1f ms'%(lag/fs*1000),'peak %.2f'%abs(v).max())
