#!/usr/bin/env python3
"""Pure-python one-shot analyzer: duration, peak, RMS, attack time, f0 (autocorrelation).
Reads WAV via ffmpeg -> raw mono s16le 44100."""
import subprocess, sys, os, struct, math, glob

SR = 44100

def load(path):
    raw = subprocess.run(
        ['ffmpeg', '-v', 'quiet', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 's16le', '-'],
        capture_output=True).stdout
    n = len(raw) // 2
    return struct.unpack('<%dh' % n, raw[:n * 2])

def analyze(path):
    s = load(path)
    n = len(s)
    if n < 256:
        return None
    dur = n / SR
    peak = max(abs(v) for v in s) / 32768.0
    rms = math.sqrt(sum(v * v for v in s) / n) / 32768.0
    # attack: time to reach 90% of peak (envelope on 1ms windows)
    win = SR // 1000
    env = []
    for i in range(0, n - win, win):
        env.append(max(abs(v) for v in s[i:i + win]))
    mx = max(env) or 1
    atk_ms = next((i for i, e in enumerate(env) if e >= 0.9 * mx), 0)
    # decay: time from peak to 10% of peak
    pk_i = env.index(mx)
    dec_ms = next((i - pk_i for i, e in enumerate(env[pk_i:], pk_i) if e <= 0.1 * mx), len(env) - pk_i)
    # f0 via autocorrelation on a window after the attack (skip transient)
    st = min(n - 2048, max(0, (atk_ms + 8) * win))
    w = s[st:st + 2048]
    f0 = 0.0
    if len(w) == 2048:
        best, bl = 0, 0.0
        e0 = sum(v * v for v in w) or 1
        for lag in range(20, 1200):  # 36Hz..2200Hz
            c = 0
            for i in range(0, 2048 - lag, 4):
                c += w[i] * w[i + lag]
            c = c * 4 / e0
            if c > bl:
                bl, best = c, lag
        if best and bl > 0.25:
            f0 = SR / best
    midi = 69 + 12 * math.log2(f0 / 440) if f0 > 0 else 0
    return dict(dur=round(dur, 3), peak=round(peak, 3), rms=round(rms, 4),
                atk_ms=atk_ms, dec_ms=dec_ms, f0=round(f0, 1), midi=round(midi, 2))

if __name__ == '__main__':
    paths = []
    for pattern in sys.argv[1:]:
        if os.path.exists(pattern):
            paths.append(pattern)
        else:
            paths.extend(glob.glob(pattern))
    if True:
        for p in sorted(paths):
            a = analyze(p)
            if a:
                print(f"{os.path.basename(p):32s} dur={a['dur']:6.3f} peak={a['peak']:5.3f} rms={a['rms']:7.4f} atk={a['atk_ms']:4d}ms dec={a['dec_ms']:5d}ms f0={a['f0']:7.1f}Hz midi={a['midi']:6.2f}")
