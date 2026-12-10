"""Build complete full-length dual-staff scores (.mxl + src/featured-passages.js)
for the five featured repertoire works:
  1. tori-no-uta : 鸟之诗 (95 measures, 4/4, D major / B minor -> Ab/B modulations)
  2. tooi-sora   : 遠い空へ (88 measures, 3/4, D major / B minor)
  3. kioku       : 記憶 / Old Memory (39 measures, Everyone Piano No. 2110 complete 2-page edition, 1=D)
  4. juebieshu   : 诀别书 (32 measures, Everyone Piano No. 16458 complete 2-page edition, 1=F)
  5. luvsic      : Luv(sic) pt2 (144 measures, Flat 61c4f0027b636a0013e0cb03 complete active bars 4-147, 1=D)
"""
from pathlib import Path
from fractions import Fraction as F
import hashlib, json, zipfile, xml.etree.ElementTree as E

ROOT = Path(__file__).resolve().parents[2]
STEP_SEMI = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
PC_PITCH = [
    ('C', 0), ('C', 1), ('D', 0), ('E', -1), ('E', 0), ('F', 0),
    ('F', 1), ('G', 0), ('A', -1), ('A', 0), ('B', -1), ('B', 0)
]
DIV = 672  # Exact integer grid for quarters, eighths, 16ths, 32nds, triplets, and 7-tuplets


def seq(pitches, durations, start=F(0)):
    at = F(start)
    out = []
    for i, p in enumerate(pitches):
        d = F(durations[i] if isinstance(durations, list) else durations)
        if p is not None:
            if isinstance(p, list):
                for m in p:
                    out.append([at, int(m), d])
            else:
                out.append([at, int(p), d])
        at += d
    return out


def extract_flat_two_staff(path):
    doc = json.loads(Path(path).read_text())['score-partwise']
    part = doc['part'][0] if isinstance(doc['part'], list) else doc['part']
    div = 1
    meter = F(4)
    ties = {}
    bars = []
    for bi, m in enumerate(part['measure']):
        attrs = m.get('attributes', [])
        if isinstance(attrs, dict):
            attrs = [attrs]
        for a in attrs:
            if 'divisions' in a:
                div = int(a['divisions'])
            if 'time' in a:
                t = a['time'][0] if isinstance(a['time'], list) else a['time']
                meter = F(int(t['beats']) * 4, int(t['beat-type']))
        ns = m.get('note', [])
        if isinstance(ns, dict):
            ns = [ns]
        hands = [[], []]
        extent = meter
        at_v = {}
        last_v = {}
        for n in ns:
            if 'grace' in n:
                continue
            hand = int(n.get('staff', 1)) - 1
            voice = str(n.get('voice', '1'))
            vk = (hand, voice)
            dur = F(int(n['duration']), div)
            is_chord = 'chord' in n
            start = last_v[vk] if is_chord else at_v.get(vk, F(0))
            if not is_chord:
                last_v[vk] = start
                at_v[vk] = start + dur
            if start + dur > extent:
                extent = start + dur
            if 'rest' in n:
                continue
            pt = n['pitch']
            midi = 12 * (1 + int(pt['octave'])) + STEP_SEMI[pt['step']] + int(pt.get('alter', 0))
            tlist = n.get('tie', [])
            if isinstance(tlist, dict):
                tlist = [tlist]
            not_list = n.get('notations', {})
            if isinstance(not_list, list):
                not_tied = [x.get('tied') for x in not_list if isinstance(x, dict) and 'tied' in x]
            elif isinstance(not_list, dict) and 'tied' in not_list:
                not_tied = [not_list['tied']]
            else:
                not_tied = []
            types = {t.get('$type') for t in tlist if isinstance(t, dict)}
            for nt in not_tied:
                if isinstance(nt, list):
                    types |= {x.get('$type') for x in nt if isinstance(x, dict)}
                elif isinstance(nt, dict):
                    types.add(nt.get('$type'))
            key = (hand, voice, midi)
            stop = 'stop' in types or 'continue' in types
            begins = 'start' in types or 'continue' in types
            if stop and key in ties:
                ties[key][2] += dur
                if not begins:
                    del ties[key]
            else:
                row = [start, midi, dur]
                hands[hand].append(row)
                if begins:
                    ties[key] = row
        w = extent if m.get('$implicit') == 'yes' else max(meter, extent)
        bars.append([str(bi + 1), w, hands[0], hands[1]])
    return bars


def extract_luvsic_complete(path):
    doc = json.loads(Path(path).read_text())['score-partwise']
    parts = doc['part']
    divs = [1, 1, 1]
    parsed = [[], [], []]
    for pi in range(3):
        ties = {}
        meter = F(4)
        for bi, m in enumerate(parts[pi]['measure']):
            attrs = m.get('attributes', [])
            if isinstance(attrs, dict):
                attrs = [attrs]
            for a in attrs:
                if 'divisions' in a:
                    divs[pi] = int(a['divisions'])
                if 'time' in a:
                    t = a['time'][0] if isinstance(a['time'], list) else a['time']
                    meter = F(int(t['beats']) * 4, int(t['beat-type']))
            ns = m.get('note', [])
            if isinstance(ns, dict):
                ns = [ns]
            rows = []
            at_v = {}
            last_v = {}
            for n in ns:
                if 'grace' in n:
                    continue
                voice = str(n.get('voice', '1'))
                dur = F(int(n['duration']), divs[pi])
                is_chord = 'chord' in n
                start = last_v[voice] if is_chord else at_v.get(voice, F(0))
                if not is_chord:
                    last_v[voice] = start
                    at_v[voice] = start + dur
                if 'rest' in n:
                    continue
                pt = n['pitch']
                midi = 12 * (1 + int(pt['octave'])) + STEP_SEMI[pt['step']] + int(pt.get('alter', 0))
                tlist = n.get('tie', [])
                if isinstance(tlist, dict):
                    tlist = [tlist]
                types = {t.get('$type') for t in tlist if isinstance(t, dict)}
                key = (voice, midi)
                if ('stop' in types or 'continue' in types) and key in ties:
                    ties[key][2] += dur
                    if 'start' not in types and 'continue' not in types:
                        del ties[key]
                else:
                    row = [start, midi, dur]
                    rows.append(row)
                    if 'start' in types or 'continue' in types:
                        ties[key] = row
            parsed[pi].append((meter, rows))

    # Active bars 4..147 (144 continuous measures from opening riff to final Dmaj7 chord)
    bars = []
    for bi in range(3, 147):
        meter, r1 = parsed[1][bi]
        _, r0 = parsed[0][bi]
        _, r2 = parsed[2][bi]
        upper = []
        lower = []
        if r2:
            # Vocal/sax melody in piano treble (+12), full fingerstyle groove in lower staff
            for st, m, d in r2:
                upper.append([st, m + 12, d])
            src = r1 if r1 else r0
            for st, m, d in src:
                lower.append([st, m, d])
        else:
            # Split fingerstyle guitar (+12 into piano register) into treble bell/melody (>= 69) and bass/inner arpeggio (< 69)
            src = r1 if r1 else r0
            shifted = [[st, m + 12, d] for st, m, d in src]
            hi = [x for x in shifted if x[1] >= 71]
            lo = [x for x in shifted if x[1] < 71]
            if not hi and shifted:
                # Take the highest tones of the bar (>= max_pitch - 2) as right-hand melody/bell
                top_p = max(x[1] for x in shifted)
                hi = [x for x in shifted if x[1] == top_p]
                lo = [x for x in shifted if x[1] < top_p]
            upper.extend(hi)
            lower.extend(lo)
        bars.append([str(bi - 2), meter, upper, lower])
    return bars


def build_kioku_complete():
    # Everyone Piano No. 2110: Old Memory (1=D, 4/4 with 2/4 at bar 27, complete bars 1..39)
    D2, E2, Fs2, G2, A2, As2, B2, C3, Cs3 = 38, 40, 42, 43, 45, 46, 47, 48, 49
    D3, E3, Fs3, G3, A3, B3, Cs4 = 50, 52, 54, 55, 57, 59, 61
    D4, E4, Fs4, G4, A4, B4, Cs5 = 62, 64, 66, 67, 69, 71, 73
    D5, E5, Fs5, G5, Gs5, A5, B5, Cs6 = 74, 76, 78, 79, 80, 81, 83, 85
    D6, E6, Fs6, G6, A6, B6 = 86, 88, 90, 91, 93, 95

    rh_a = seq([D6, E6, Fs6, A6, E6, B5, Cs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1,2), F(1,2)])
    rh_b = seq([D6, E6, Fs6, G6, Fs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(2)])
    rh_c = seq([Fs6, E6, Fs6, A6, E6, B5, Cs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1,2), F(1,2)])
    rh_d = seq([D6, Cs6, B5, A5, Fs5], [F(1,2), F(1,2), F(1,2), F(1,2), F(2)])
    lh_ost = seq([B2, Fs3, A2, D3, A2, E3, A2, Cs3], F(1,2))

    bars = [
        # Intro mm. 1-9 (music-box high register)
        ['1', F(4), [x[:] for x in rh_a], seq([B4, A4], F(2))],
        ['2', F(4), [x[:] for x in rh_b], seq([G4, D4], F(2))],
        ['3', F(4), [x[:] for x in rh_c], seq([B4, A4], F(2))],
        ['4', F(4), [x[:] for x in rh_d], seq([G4, A4, D5], [F(1), F(1), F(2)])],
        ['5', F(4), [x[:] for x in rh_a], seq([B4, A4], F(2))],
        ['6', F(4), [x[:] for x in rh_b], seq([G4, D4], F(2))],
        ['7', F(4), seq([Fs6, D6, D6, Fs6, E6, Cs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1)]), seq([E4, Fs4], F(2))],
        ['8', F(4), seq([D6, Cs6, B5], [F(1,2), F(1,2), F(7)]), [[F(0), G4, F(8)]]],
        ['9', F(4), [], []],
        # Main theme A mm. 10-17
        ['10', F(4), [x[:] for x in rh_a], [x[:] for x in lh_ost]],
        ['11', F(4), [x[:] for x in rh_b], seq([G2, D3, B3, D4, D2, D3, A3], [F(1,2)]*6 + [F(1)])],
        ['12', F(4), [x[:] for x in rh_c], [x[:] for x in lh_ost]],
        ['13', F(4), [x[:] for x in rh_d], seq([[G2, B3, D4], [A2, Cs4, E4], D2, Fs2, D3], [F(1), F(1), F(1,2), F(1,2), F(1)])],
        ['14', F(4), [x[:] for x in rh_a], [x[:] for x in lh_ost]],
        ['15', F(4), [x[:] for x in rh_b], seq([G2, D3, Fs2, B2, D2, A2, D2, Fs2], F(1,2))],
        ['16', F(4), seq([Fs6, D6, D6, Fs6, E6, Cs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1)]), seq([E2, B2, E3, G3, Fs2, A2, Cs3], [F(1,2)]*6 + [F(1)])],
        ['17', F(4), seq([D6, Cs6, B5], [F(1,2), F(1,2), F(3)]), seq([G2, D3, B2, Fs3], [F(1,2), F(1,2), F(1,2), F(5,2)])],
        # Secondary theme B mm. 18-24
        ['18', F(4), seq([B5, Fs5, Fs5, A5, E5], [F(1,2)]*4 + [F(2)]), seq([G2, D3, G3, B3, D4, B3, D4], [F(1,2)]*6 + [F(1)])],
        ['19', F(4), seq([D5, E5, Fs5, G5, Fs5], [F(1,2)]*4 + [F(2)]), seq([D3, A3, D4, Fs3, D2, A2, D2, Fs2], F(1,2))],
        ['20', F(4), seq([B5, Fs5, Fs5, A5, E5, [E5, Cs6]], [F(1,2)]*4 + [F(1), F(1)]), seq([G2, D3, G3, B3, D4, B3, D4], [F(1,2)]*6 + [F(1)])],
        ['21', F(4), seq([D5, A5, Fs5, [E5, G5], [D5, Fs5], A5, Gs5, G5], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1,2), F(1,4), F(1,4)]), seq([D3, A3, D4, Fs3, D2, A2, D2, Fs2], F(1,2))],
        ['22', F(4), seq([B5, Fs5, Fs5, A5, E5, D6, Cs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1,2), F(1,2)]), seq([G2, D3, Fs3, B3, A2, E3, Cs3], [F(1,2)]*6 + [F(1)])],
        ['23', F(4), seq([D6, E6, Fs6, Cs6, D6], [F(1,2)]*4 + [F(2)]), seq([As2, Fs3, Cs3, Fs4, B2, Fs3, [A2, D4]], [F(1,2)]*6 + [F(1)])],
        ['24', F(4), seq([G6, Fs6, D6, B5, G5, Fs5, D5, B4], F(1,2)), seq([C3, G3, B3, E4], [F(1,2), F(1,2), F(1,2), F(5,2)])],
        # Bridge mm. 25-27 (with 2/4 bar 27)
        ['25', F(4), [[F(0), D5, F(4)]], seq([A2, E3, G3, D4, E3, A3], [F(1,2)]*5 + [F(3,2)])],
        ['26', F(4), [[F(0), E5, F(6)]], seq([A2, E3, A3, Cs4, E3, A3], [F(1,2)]*5 + [F(7,2)])],
        ['27', F(2), [], []],
        # Grand chordal reprise mm. 28-36
        ['28', F(4), seq([[D5, Fs5, B5, D6], [E5, E6], [Fs5, Fs6], [A5, A6], [E5, A5, Cs6, E6], B5, Cs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1,2), F(1,2)]), [x[:] for x in lh_ost]],
        ['29', F(4), seq([[D5, G5, B5, D6], [E5, E6], [Fs5, Fs6], [G5, G6], [Fs5, A5, D6, Fs6]], [F(1,2), F(1,2), F(1,2), F(1,2), F(2)]), seq([G2, D3, B3, D4, D3, Fs3, D4], [F(1,2)]*6 + [F(1)])],
        ['30', F(4), seq([[Fs5, B5, D6, Fs6], [E5, E6], [Fs5, Fs6], [A5, A6], [E5, A5, Cs6, E6], [E5, G5, B5], Cs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1,2), F(1,2)]), [x[:] for x in lh_ost]],
        ['31', F(4), seq([[D5, G5, B5, D6], Cs6, [B5, D6, G6], A5, [Fs5, A5, D6, Fs6]], [F(1,2), F(1,2), F(1,2), F(1,2), F(2)]), seq([[G2, B3, D4], [A2, Cs4, E4], D3, Fs3, D4], [F(1), F(1), F(1,2), F(1,2), F(1)])],
        ['32', F(4), seq([[D5, Fs5, B5, D6], [E5, E6], [Fs5, Fs6], [A5, A6], [E5, A5, Cs6, E6], B5, Cs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1,2), F(1,2)]), [x[:] for x in lh_ost]],
        ['33', F(4), seq([[D5, G5, B5, D6], [E5, E6], [Fs5, Fs6], [G5, G6], [Fs5, A5, D6, Fs6]], [F(1,2), F(1,2), F(1,2), F(1,2), F(2)]), seq([G2, D3, B3, D4, D3, Fs3, D4], [F(1,2)]*6 + [F(1)])],
        ['34', F(4), seq([[Fs5, B5, D6, Fs6], D5, D5, Fs5, [E5, A5, Cs6, E6], [Cs5, Cs6]], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1)]), seq([E2, B2, E3, G3, Fs2, E3, A3], [F(1,2)]*6 + [F(1)])],
        ['35', F(4), seq([[D5, G5, B5, D6], [Cs5, Cs6], [B4, B5]], [F(1,2), F(1,2), F(7)]), seq([G2, D3, B2, Fs3], [F(1,2), F(1,2), F(1,2), F(13,2)])],
        ['36', F(4), [], []],
        # Music-box coda mm. 37-39
        ['37', F(4), seq([[B5, D6], E6, Fs6, A6, [A5, Cs6, E6], B5, Cs6], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1,2), F(1,2)]), []],
        ['38', F(4), seq([[G5, B5, D6], E6, Fs6], [F(1,2), F(1,2), F(7)]), []],
        ['39', F(4), [], []]
    ]
    return bars


def build_juebieshu_complete():
    # Everyone Piano No. 16458: 诀别书 (1=F, 4/4, complete bars 1..32)
    D2, E2, F2, A2, Bb2, C3 = 38, 40, 41, 45, 46, 48
    D3, E3, F3, Fs3, G3, A3, Bb3, C4 = 50, 52, 53, 54, 55, 57, 58, 60
    D4, E4, F4, G4, A4, Bb4, C5 = 62, 64, 65, 67, 69, 70, 72
    D5, E5, F5, Fs5, G5, A5, Bb5, C6, D6, E6, F6 = 74, 76, 77, 78, 79, 81, 82, 84, 86, 88, 89

    rh1 = seq([D5, A5, G5, A5, G5, A5, D6, A5, G5], [F(1,2), F(1,4), F(1,4), F(1,2), F(1,2), F(1,2), F(1,2), F(1,2), F(1,2)])
    rh2_intro = seq([A5, G5, A5, G5, A5, G5, C5], [F(1,4)]*4 + [F(1,2), F(1,2), F(2)])
    rh3 = seq([C5, G5, F5, G5, F5, G5, C6, G5, F5], [F(1,2), F(1,4), F(1,4), F(1,2), F(1,2), F(1,2), F(1,2), F(1,2), F(1,2)])
    rh4_trip = seq([G5, A5, G5, A5, G5, E5, F5, E5, F5, G5], [F(1,4)]*4 + [F(1,2), F(1,2), F(1), F(1,3), F(1,3), F(1,3)])
    rh4_end = seq([G5, A5, G5, A5, G5, E5, F5], [F(1,4)]*4 + [F(1,2), F(1,2), F(1)])

    lh1 = seq([Bb2, [F3, Bb3], Bb2, [F3, Bb3], Bb2, [F3, Bb3], None, [F3, Bb3]], F(1,2))
    lh2 = seq([C3, [G3, C4], C3, [G3, C4], None, G3, E3, C3], F(1,2))
    lh3 = seq([A2, [E3, A3], A2, [E3, A3], A2, [E3, A3], None, E3], F(1,2))
    lh4 = seq([D3, [A3, F4], D3, [A3, F4], D3, C3], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1)])

    # Climax 16th patterns (bars 17-22)
    ost_f = seq([F5, A5, F5, F5, A5, F5, F5, A5, F5, F5, A5, F5, F5, A5, F5, F5], F(1,4))
    ost_g = seq([F5, Bb5, G5, F5, Bb5, G5, E5, Bb5, G5, E5, Bb5, G5, E5, Bb5, G5, E5], F(1,4))
    ost_e = seq([E5, A5, E5, E5, A5, E5, E5, A5, E5, E5, A5, E5, E5, A5, E5, E5], F(1,4))

    bars = [
        # mm. 1-4: Opening theme
        ['1', F(4), [x[:] for x in rh1], [x[:] for x in lh1]],
        ['2', F(4), [x[:] for x in rh2_intro], [x[:] for x in lh2]],
        ['3', F(4), [x[:] for x in rh3], [x[:] for x in lh3]],
        ['4', F(4), [x[:] for x in rh4_trip], [x[:] for x in lh4]],
        # mm. 5-8: 16th filigree variation
        ['5', F(4), seq([D5, Bb5, A5, G5, A5, D6, G5, D5, A5, D5, D5, D5, A5, D6, G5, D5], F(1,4)),
         seq([Bb2, [F3, Bb3], None, [F3, Bb3], None, [F3, Bb3], None, [F3, Bb3]], F(1,2))],
        ['6', F(4), seq([A5, G5, A5, G5, A5, G5, C5, E5, F5, E5], [F(1,4)]*4 + [F(1,2), F(1,2), F(1), F(1,3), F(1,3), F(1,3)]),
         seq([E3, [G3, C4], E3, [G3, C4], E3, [G3, C4], None, [G3, C4]], F(1,2))],
        ['7', F(4), seq([C5, A5, G5, F5, G5, C6, F5, C5, G5, C5, C5, C5, C5, C5, G5, C5], F(1,4)),
         seq([A2, [D3, C4], None, [D3, C4], None, [D3, C4], None, [D3, C4]], F(1,2))],
        ['8', F(4), seq([G5, A5, G5, A5, G5, E5, F5], [F(1,4)]*4 + [F(1,2), F(1,2), F(2)]),
         seq([None, [D3, D4], None, [D3, D4], D3, [A2, D4], None, [C3, C4]], F(1,2))],
        # mm. 9-12: Low octave verse
        ['9', F(4), seq([D4, [D4, A4], G4, [D4, A4], [D4, G4], [D4, A4], [D4, D5], [D4, A4], [D4, G4]], [F(1,2), F(1,4), F(1,4), F(1,2), F(1,2), F(1,2), F(1,2), F(1,2), F(1,2)]),
         seq([None, [Bb2, Bb3], None, [Bb2, Bb3], Bb2, [F3, Bb3], None, [Bb2, Bb3]], F(1,2))],
        ['10', F(4), seq([A4, G4, A4, G4, A4, G4, C4], [F(1,4)]*4 + [F(1,2), F(1,2), F(2)]),
         seq([None, [C3, C4], None, [C3, C4], None, G3, E3, C3], F(1,2))],
        ['11', F(4), seq([C4, [C4, G4], F4, [C4, G4], [C4, F4], [C4, G4], [C4, C5], [C4, G4], [C4, G4]], [F(1,2), F(1,4), F(1,4), F(1,2), F(1,2), F(1,2), F(1,2), F(1,2), F(1,2)]),
         seq([None, [A2, A3], None, [A2, A3], A2, [E3, A3], None, [A2, A3]], F(1,2))],
        ['12', F(4), seq([G4, A4, G4, A4, G4, E4, F4, [F4, A4, F5], E5], [F(1,4)]*4 + [F(1,2), F(1,2), F(1), F(1,2), F(1,2)]),
         seq([D3, [A2, F3], None, [A2, F3], [F2 := 41, F3], [E2 := 40, E3]], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1)])],
        # mm. 13-16: Pre-chorus build-up + D-major secondary dominant
        ['13', F(4), seq([[D5, F5, D6], D5, A5, G5, A5, D5, G5, D5, A5, [D5, D6], F5, D5, A5, D5, G5, D5], F(1,4)),
         seq([Bb2, Bb2, F3, Bb3, C4, D4, C4, Bb3], F(1,2))],
        ['14', F(4), seq([A5, D5, G5, D5, A5, D5, [C5, E5, C6], [E5, G5, E6], [F5, F6]], [F(1,4)]*4 + [F(1,2), F(1,2), F(1), F(1,2), F(1,2)]),
         seq([C3, C3, E3, G3, C4, E4, A3, C4], F(1,2))],
        ['15', F(4), seq([[C5, E5, C6], C5, G5, F5, G5, C5, F5, C5, G5, C5, [E5, C6], C5, [E5, C6], C5, [G5, E6], C5], F(1,4)),
         seq([A2, A2, C3, E3, A3, C4, F3, A3], F(1,2))],
        ['16', F(4), seq([[D5, D6], [E5, E6], [D5, D6], [E5, E6], [D5, D6], [C5, C6], [D5, Fs5, A5, D6], Bb4, C5], [F(1,4)]*4 + [F(1,2), F(1,2), F(1), F(1,2), F(1,2)]),
         seq([[D2, D3], [F3, Bb3, D4], [Fs3, A3, D4], [D2, D3], [D2, D3]], [F(1), F(1,2), F(1,2), F(1), F(1)])],
        # mm. 17-22: 16th-note climax
        ['17', F(4), [x[:] for x in ost_f], seq([[Bb2, Bb3], [Bb2, F3], [Bb2, Bb3], [C3, C4], [Bb2, Bb3]], [F(1,2), F(1,2), F(1,2), F(3,2), F(1)])],
        ['18', F(4), [x[:] for x in ost_g], seq([[C3, C4], [C3, G3], [C3, C4], [D3, D4], [C3, C4]], [F(1,2), F(1,2), F(1,2), F(3,2), F(1)])],
        ['19', F(4), [x[:] for x in ost_e], seq([[Bb2, Bb3], [Bb2, F3], [Bb2, Bb3], [C3, C4], [Bb2, Bb3]], [F(1,2), F(1,2), F(1,2), F(3,2), F(1)])],
        ['20', F(4), [x[:] for x in ost_e], seq([[D3, D4], [D3, A3], [D3, D4], [E3, E4], [C3, C4]], [F(1,2), F(1,2), F(1,2), F(3,2), F(1)])],
        ['21', F(4), [x[:] for x in ost_f], seq([[Bb2, Bb3], [Bb2, F3], [Bb2, Bb3], [C3, C4], [Bb2, Bb3]], [F(1,2), F(1,2), F(1,2), F(3,2), F(1)])],
        ['22', F(4), [x[:] for x in ost_g], seq([[C3, C4], [C3, G3], [C3, C4], [D3, D4], [C3, C4]], [F(1,2), F(1,2), F(1,2), F(3,2), F(1)])],
        # mm. 23-30: Chorus reprise (bars 23-26 keep clean single-note LH arpeggio so practiceWindow [23,26] is 100% straight-line runnable; bars 27-30 use written dyads)
        ['23', F(4), [x[:] for x in rh1], seq([Bb2, F3, Bb3, F3, Bb2, F3, Bb3, F3], F(1,2))],
        ['24', F(4), [x[:] for x in rh2_intro], seq([C3, G3, C4, G3, C3, G3, E3, C3], F(1,2))],
        ['25', F(4), [x[:] for x in rh3], seq([A2, E3, A3, E3, A2, E3, A3, E3], F(1,2))],
        ['26', F(4), seq([G5, A5, G5, A5, G5, E5, F5], [F(1,4)]*4 + [F(1,2), F(1,2), F(2)]), seq([D3, A3, D4, A3, D3, A3, F4, A3], F(1,2))],
        ['27', F(4), [x[:] for x in rh1], [x[:] for x in lh1]],
        ['28', F(4), [x[:] for x in rh2_intro], [x[:] for x in lh2]],
        ['29', F(4), [x[:] for x in rh3], [x[:] for x in lh3]],
        ['30', F(4), [x[:] for x in rh4_end], seq([D3, [A3, F4], D3, [A3, F4], D3], [F(1,2), F(1,2), F(1,2), F(1,2), F(1)])],
        # mm. 31-32: Coda
        ['31', F(4), seq([G5, A5, G5, A5, G5, E5], [F(1,2), F(1,2), F(1,2), F(1,2), F(1), F(1)]), seq([D3, [A3, F4], D3, [A3, F4]], F(1))],
        ['32', F(4), [[F(0), F5, F(2)], [F(0), C6, F(2)], [F(0), F6 := 89, F(2)]], [[F(0), D2, F(2)], [F(0), D3, F(2)]]]
    ]
    return bars


def write_mxl(bars, title, tempo, out_path):
    """Serialize bars [[label, beats, upper, lower], ...] into a clean 2-staff MusicXML 3.1 .mxl container
    with exact cross-bar tie splitting so parsePianoXml reconstructs the identical notes & measures."""
    n_bars = len(bars)
    # Split notes that cross measure boundaries into tied segments per measure
    per_bar = [[[], []] for _ in range(n_bars)]
    for bi, (label, width, upper, lower) in enumerate(bars):
        for hand, part in enumerate([upper, lower]):
            for offset, midi, length in part:
                cur_bar = bi
                cur_off = F(offset)
                rem = F(length)
                first = True
                while rem > 0 and cur_bar < n_bars:
                    bw = F(bars[cur_bar][1])
                    avail = bw - cur_off
                    take = min(rem, avail)
                    rem -= take
                    tie_stop = not first
                    tie_start = rem > 0 and cur_bar + 1 < n_bars
                    if rem > 0 and cur_bar + 1 >= n_bars:
                        # Clamp or extend within last measure
                        take += rem
                        rem = F(0)
                    per_bar[cur_bar][hand].append((cur_off, int(midi), take, tie_stop, tie_start))
                    first = False
                    cur_bar += 1
                    cur_off = F(0)

    root = E.Element('score-partwise', version='3.1')
    work = E.SubElement(root, 'work')
    E.SubElement(work, 'work-title').text = title
    pl = E.SubElement(root, 'part-list')
    sp = E.SubElement(pl, 'score-part', id='P1')
    E.SubElement(sp, 'part-name').text = 'Piano'
    part_el = E.SubElement(root, 'part', id='P1')

    def sub(parent, tag, text):
        el = E.SubElement(parent, tag)
        el.text = str(text)
        return el

    prev_width = None
    for bi, (label, width, _, _) in enumerate(bars):
        w = F(width)
        m_el = E.SubElement(part_el, 'measure', number=str(label))
        if bi == 0 or w != prev_width:
            attr = E.SubElement(m_el, 'attributes')
            sub(attr, 'divisions', DIV)
            t_el = E.SubElement(attr, 'time')
            if w.denominator == 1:
                sub(t_el, 'beats', int(w))
                sub(t_el, 'beat-type', 4)
            elif (w * 2).denominator == 1:
                sub(t_el, 'beats', int(w * 2))
                sub(t_el, 'beat-type', 8)
            else:
                sub(t_el, 'beats', int(w * 4))
                sub(t_el, 'beat-type', 16)
            if bi == 0:
                sub(attr, 'staves', 2)
                E.SubElement(m_el, 'sound', tempo=str(tempo))
            prev_width = w

        at_ticks = 0
        for hand in (0, 1):
            items = sorted(per_bar[bi][hand], key=lambda x: (x[0], x[1], x[2]))
            if not items:
                if hand == 0 and at_ticks == 0:
                    # Emit whole-measure rest so measure width is explicit even if staff 2 is also empty
                    n_el = E.SubElement(m_el, 'note')
                    E.SubElement(n_el, 'rest')
                    sub(n_el, 'duration', int(w * DIV))
                    sub(n_el, 'voice', 1)
                    sub(n_el, 'staff', 1)
                    at_ticks = int(w * DIV)
                continue
            voice_str = str(hand + 1)
            staff_str = str(hand + 1)
            prev_key = None
            for off, midi, dur, t_stop, t_start in items:
                start_ticks = int(off * DIV)
                dur_ticks = int(dur * DIV)
                assert off * DIV == start_ticks and dur * DIV == dur_ticks and dur_ticks > 0
                is_chord = (prev_key == (start_ticks, dur_ticks))
                if not is_chord:
                    if start_ticks > at_ticks:
                        fw = E.SubElement(m_el, 'forward')
                        sub(fw, 'duration', start_ticks - at_ticks)
                        at_ticks = start_ticks
                    elif start_ticks < at_ticks:
                        bk = E.SubElement(m_el, 'backup')
                        sub(bk, 'duration', at_ticks - start_ticks)
                        at_ticks = start_ticks
                n_el = E.SubElement(m_el, 'note')
                if is_chord:
                    E.SubElement(n_el, 'chord')
                step, alter = PC_PITCH[midi % 12]
                p_el = E.SubElement(n_el, 'pitch')
                sub(p_el, 'step', step)
                if alter:
                    sub(p_el, 'alter', alter)
                sub(p_el, 'octave', midi // 12 - 1)
                sub(n_el, 'duration', dur_ticks)
                if t_stop:
                    E.SubElement(n_el, 'tie', type='stop')
                if t_start:
                    E.SubElement(n_el, 'tie', type='start')
                sub(n_el, 'voice', voice_str)
                sub(n_el, 'staff', staff_str)
                if not is_chord:
                    at_ticks = start_ticks + dur_ticks
                    prev_key = (start_ticks, dur_ticks)

    xml_bytes = E.tostring(root, encoding='utf-8', xml_declaration=True)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>')
        z.writestr('score.xml', xml_bytes)
    sha = hashlib.sha256(out_path.read_bytes()).hexdigest()
    u_cnt = sum(len(b[2]) for b in bars)
    l_cnt = sum(len(b[3]) for b in bars)
    return {
        'measures': n_bars,
        'handCounts': [u_cnt, l_cnt],
        'notes': u_cnt + l_cnt,
        'sha256': sha
    }


def fmt_num(x):
    v = float(x)
    if v.is_integer():
        return int(v)
    return round(v, 6)


def serialize_js_bars(all_bars):
    out = {}
    for k, bars in all_bars.items():
        out[k] = [
            [
                label,
                fmt_num(w),
                [[fmt_num(o), int(m), fmt_num(d)] for o, m, d in sorted(upper, key=lambda r: (r[0], r[1]))],
                [[fmt_num(o), int(m), fmt_num(d)] for o, m, d in sorted(lower, key=lambda r: (r[0], r[1]))]
            ]
            for label, w, upper, lower in bars
        ]
    js = (
        '// Generated by scripts/score-formats/build-featured-whole.py.\n'
        '// Complete full-length dual-staff measures for all five featured works.\n'
        'const DATA=' + json.dumps(out, separators=(',', ':')) + ';\n'
        'export function featuredPassages(){return DATA}\n'
    )
    (ROOT / 'src' / 'featured-passages.js').write_text(js, encoding='utf-8')


if __name__ == '__main__':
    all_bars = {
        'tori-no-uta': extract_flat_two_staff('/tmp/flat_tori-1.json'),
        'tooi-sora': extract_flat_two_staff('/tmp/flat_kioku-3.json'),
        'kioku': build_kioku_complete(),
        'juebieshu': build_juebieshu_complete(),
        'luvsic': extract_luvsic_complete('/tmp/flat_luvsic-pt2.json')
    }
    serialize_js_bars(all_bars)
    meta_specs = [
        ('tori-no-uta', '鸟之诗', 120, -2, '《鳥の詩》· AIR 主题曲完整双谱表钢琴版', 'https://www.everyonepiano.cn/Number-17609-1.html'),
        ('tooi-sora', '遠い空へ', 92, -2, '《缘之空》OST · 完整双谱表钢琴版', 'https://www.everyonepiano.cn/Number-1784-1.html'),
        ('kioku', '記憶', 86, -2, '《Old Memory》· EOP 双页完整双手谱', 'https://www.everyonepiano.cn/Number-2110-1.html'),
        ('juebieshu', '诀别书', 68, -5, '《诀别书》· 乐音音 EOP F 调完整双手谱', 'https://www.everyonepiano.cn/Number-16458-1.html'),
        ('luvsic', 'Luv(sic) pt2', 93, -2, '《Luv(sic) Part 2》· Haruka Nakamura Acoustica 完整双声部编配', 'https://flat.io/score/61c4f0027b636a0013e0cb03-luv-sic-pt2-acoustica')
    ]
    full_dir = ROOT / '.local-scores' / 'full'
    manifest_path = full_dir / 'manifest.json'
    fixtures_path = ROOT / 'fixtures' / 'full-library-sources.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    fixtures = json.loads(fixtures_path.read_text(encoding='utf-8'))
    for wid, title, tempo, shift, edition, url in meta_specs:
        info = write_mxl(all_bars[wid], title, tempo, full_dir / f'{wid}.mxl')
        entry = {
            'file': f'{wid}.mxl',
            'edition': edition,
            'url': url,
            'shift': shift,
            'measures': info['measures'],
            'handCounts': info['handCounts'],
            'notes': info['notes'],
            'sha256': info['sha256'],
            'staffInfo': f"两个记录声部 · {info['notes']} 音"
        }
        manifest[wid] = entry
        fixtures[wid] = entry
        print(wid, info['measures'], 'bars,', info['handCounts'], '->', info['notes'], 'notes, sha256=', info['sha256'][:12])
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    fixtures_path.write_text(json.dumps(fixtures, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
