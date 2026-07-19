#!/usr/bin/env python3
"""Build js/samples.js: curated 808 one-shots -> trimmed/normalized mono MP3
-> base64 data URIs + measured root pitches for the repitched voices."""
import subprocess, struct, math, base64, os, json

SR = 44100
HITS = os.environ.get('HITS_DIR', 'musicradar-808-samples/Hits')  # extracted from musicradar-808-samples.zip
OUT = os.path.join(os.path.dirname(__file__), '..', 'js', 'samples.js')
TMP = '/tmp/tn-sample-enc'
os.makedirs(TMP, exist_ok=True)

# (name, path, max_seconds, mp3 quality)
CHOICES = [
    ('kick',    'Bass Drum [BD]/E808_BD[short]-05.wav', 0.7, 2),
    ('kick2',   'Bass Drum [BD]/E808_BD[short]-02.wav', 0.6, 2),
    ('sub',     'Bass Drum [BD]/E808_BD[long]-12.wav',  1.4, 2),
    ('snare',   'Snare Drum [SD]/E808_SD-19.wav',       0.75, 3),
    ('snare2',  'Snare Drum [SD]/E808_SD-03.wav',       0.8, 3),
    ('clap',    'Clap [CP]/E808_CP-03.wav',             0.9, 3),
    ('chh',     'Closed Hi Hat [CH]/E808_CH-08.wav',    0.35, 4),
    ('ohh',     'Open Hi Hat [OH]/E808_OH-13.wav',      1.1, 3),
    ('crash',   'Cymbal [CY]/E808_CY-15.wav',           2.6, 4),
    ('rim',     'Rimshot [RS]/E808_RS-11.wav',          0.4, 4),
    ('tom',     'Tom Toms [LT-MT-HT]/E808_LT-05.wav',   0.9, 3),
    ('cowbell', 'Cowbell [CB]/E808_CB-11.wav',          0.9, 2),
]
PITCHED = {'sub', 'cowbell'}


def pcm(path, extra=''):
    cmd = ['ffmpeg', '-v', 'quiet', '-i', path, '-ac', '1', '-ar', str(SR)]
    if extra:
        cmd += ['-af', extra]
    cmd += ['-f', 's16le', '-']
    raw = subprocess.run(cmd, capture_output=True).stdout
    n = len(raw) // 2
    return struct.unpack('<%dh' % n, raw[:n * 2])


def peak_db(path):
    r = subprocess.run(['ffmpeg', '-i', path, '-af', 'volumedetect', '-f', 'null', '-'],
                       capture_output=True, text=True).stderr
    for line in r.splitlines():
        if 'max_volume' in line:
            return float(line.split('max_volume:')[1].replace('dB', '').strip())
    return 0.0


def measure_root(path):
    """f0 of the sustained tail via zero crossings (works for sine-ish 808 sub & cowbell)."""
    s = pcm(path)
    n = len(s)
    # analysis window: 25%..70% into the sound (past transient, before silence)
    a, b = int(n * 0.25), int(n * 0.70)
    w = s[a:b]
    # count positive-going zero crossings
    cross = 0
    for i in range(1, len(w)):
        if w[i - 1] < 0 <= w[i]:
            cross += 1
    dur = len(w) / SR
    f0 = cross / dur if dur > 0 else 0
    midi = 69 + 12 * math.log2(f0 / 440) if f0 > 20 else 0
    return round(f0, 2), round(midi, 2)


meta = {}
files = {}
total = 0
for name, rel, maxs, q in CHOICES:
    src = os.path.join(HITS, rel)
    gain = -1.0 - peak_db(src)  # peak-normalize to -1 dBFS
    out = os.path.join(TMP, name + '.mp3')
    fade_start = max(0.05, maxs - 0.04)
    af = (f"silenceremove=start_periods=1:start_threshold=-48dB,"
          f"volume={gain:.2f}dB,atrim=0:{maxs},afade=t=out:st={fade_start:.3f}:d=0.04")
    subprocess.run(['ffmpeg', '-v', 'quiet', '-y', '-i', src, '-ac', '1', '-ar', str(SR),
                    '-af', af, '-codec:a', 'libmp3lame', '-q:a', str(q), out], check=True)
    if name in PITCHED:
        f0, midi = measure_root(out)
        meta[name + 'Root'] = midi
        print(f"{name:8s} root: {f0} Hz = midi {midi}")
    b64 = base64.b64encode(open(out, 'rb').read()).decode()
    files[name] = 'data:audio/mpeg;base64,' + b64
    sz = len(b64)
    total += sz
    print(f"{name:8s} {rel.split('/')[-1]:28s} gain {gain:+.1f}dB  {sz//1024}KB")

with open(OUT, 'w') as f:
    f.write('/* TETRA NOVA — samples.js (generated)\n'
            ' * Curated TR-808 one-shots from MusicRadar SampleRadar\n'
            ' * "378 free 808 samples" (royalty-free; do not redistribute as samples).\n'
            ' * Peak-normalized, silence-trimmed, mono 44.1k MP3 as data URIs.\n'
            ' * Regenerate with scratchpad/samples/build_samples.py */\n')
    f.write('window.TN_SAMPLES = {\n')
    f.write('  meta: ' + json.dumps(meta) + ',\n')
    f.write('  files: {\n')
    for k, v in files.items():
        f.write(f'    {k}: "{v}",\n')
    f.write('  },\n};\n')
print(f"\nTOTAL base64: {total // 1024}KB -> {OUT}")
