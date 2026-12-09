#!/usr/bin/env python3
"""Analyse the encoded loop: duration, clipping, seam continuity (decoded via ffmpeg)."""
import subprocess, sys
import numpy as np
path = sys.argv[1] if len(sys.argv) > 1 else "public/audio/noir_ambient.ogg"
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", "48000", "-"],
                     capture_output=True, check=True).stdout
x = np.frombuffer(raw, dtype="<f4").reshape(-1, 2).T
PAD, LOOP = 0.5, 64  # must match generate_ambient.py / the player
full = x
a, b = int(PAD*48000), int((PAD+LOOP)*48000)
print(f"file samples {full.shape[1]} = {full.shape[1]/48000:.4f}s; loop region {a}..{b}")
x = full[:, a:b]
n = x.shape[1]
print(f"decoded samples {n} = {n/48000:.4f}s")
print(f"peak {20*np.log10(np.abs(x).max()):.2f} dBFS, clipped samples {(np.abs(x) >= 0.999).sum()}")
d = np.abs(np.diff(x, axis=1))
seam = np.abs(x[:, 0] - x[:, -1])
print(f"seam jump L/R {seam[0]:.5f}/{seam[1]:.5f}; median step {np.median(d):.5f}; 99.9th pct step {np.percentile(d, 99.9):.5f}; max step {d.max():.5f}")
# local RMS around the seam vs the rest (should be continuous)
w = 4800
looped = np.concatenate([x[:, -w:], x[:, :w]], axis=1)
rms = lambda a: 20*np.log10(np.sqrt((a**2).mean()) + 1e-12)
print(f"RMS last 100ms {rms(x[:, -w:]):.2f} dB, first 100ms {rms(x[:, :w]):.2f} dB")
# transient check: largest 10ms-block energy jump
blk = 2400  # 50 ms (shorter blocks just measure the phase of the sub-bass)
e = np.array([np.sqrt((x[:, i:i+blk]**2).mean()) for i in range(0, n - blk, blk)])
jump = 20*np.log10((e[1:] + 1e-9) / (e[:-1] + 1e-9))
print(f"largest 50 ms energy rise {jump.max():.2f} dB (no sharp transients if small)")

# Player emulation: each pass plays [PAD-XF, PAD+LOOP] and the next pass starts LOOP later,
# so the last XF of one pass is linearly crossfaded with the wrapped lead-in of the next.
XF = 0.06
xf = int(XF * 48000)
fade = np.linspace(0, 1, xf, endpoint=False)
seq = np.concatenate([full[:, b - 4800:b - xf],
                      full[:, b - xf:b] * (1 - fade) + full[:, a - xf:a] * fade,
                      full[:, a:a + 4800]], axis=1)
ds = np.abs(np.diff(seq, axis=1))
print(f"crossfaded seam: max step across the join {ds.max():.5f} (loop-body max step {d.max():.5f}); "
      f"RMS before/after join {rms(seq[:, :4800-xf]):.2f}/{rms(seq[:, -4800:]):.2f} dB")
print("SEAM OK" if ds.max() <= d.max() * 1.05 else "SEAM CHECK FAILED")
