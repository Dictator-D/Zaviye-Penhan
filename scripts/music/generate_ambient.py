#!/usr/bin/env python3
"""
Procedural background loop for «زاویه پنهان» — original, wordless, copyright-free.

Everything is synthesised from scratch (no samples): soft detuned pads, a low
breathing pulse, brushed (filtered) noise and a few sparse muted plucks, all run
through a synthetic room reverb.

Seamless loop by construction: the whole track is rendered on a *circular*
buffer of exactly LOOP_SECONDS. Every oscillator frequency is snapped to a
multiple of 1/LOOP_SECONDS (so every partial completes a whole number of
cycles), every envelope/LFO period divides the loop length, noise and reverb
are applied with circular (FFT) convolution, and every pluck/reverb tail that
runs past the end is wrapped (crossfaded/summed) back into the head. The last
sample therefore flows straight into the first one with no click.

Usage:
    pip install numpy
    python3 scripts/music/generate_ambient.py            # writes build/noir_ambient.wav
    ./scripts/music/build_music.sh                        # wav -> loudness-normalised Ogg/Opus in public/audio/

Deterministic: fixed RNG seed, so the output is reproducible.
"""
from __future__ import annotations

import os
import sys
import wave

import numpy as np

SR = 48_000                 # Opus native rate
LOOP_SECONDS = 64           # 4 chords x 16 s
N = SR * LOOP_SECONDS
PAD_SECONDS = 0.5           # wrapped lead-in / lead-out around the loop region (see main)
RNG = np.random.default_rng(1404)
T = np.arange(N) / SR
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "build")


def snap(freq: float) -> float:
    """Snap a frequency so it completes an integer number of cycles in the loop."""
    return max(1, round(freq * LOOP_SECONDS)) / LOOP_SECONDS


def midi(n: float) -> float:
    return 440.0 * 2 ** ((n - 69) / 12)


def periodic_env(centre_s: float, width_s: float, period_s: float = LOOP_SECONDS) -> np.ndarray:
    """Smooth raised-cosine bump centred at centre_s, wrapped around the loop."""
    d = (T - centre_s + period_s / 2) % period_s - period_s / 2
    x = np.clip(d / width_s, -1, 1)
    return 0.5 * (1 + np.cos(np.pi * x))


def circular_lowpass(x: np.ndarray, cutoff: float, order: float = 2.0) -> np.ndarray:
    """Zero-phase, circular low-pass in the frequency domain (keeps the loop periodic)."""
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    spec *= 1 / np.sqrt(1 + (f / cutoff) ** (2 * order))
    return np.fft.irfft(spec, len(x))


def circular_bandpass(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    hp = 1 / np.sqrt(1 + (lo / np.maximum(f, 1e-3)) ** 4)
    lp = 1 / np.sqrt(1 + (f / hi) ** 4)
    spec *= hp * lp
    return np.fft.irfft(spec, len(x))


# ---------------------------------------------------------------- pads
# D minor colour, all voiced low/mid (no bright top): Dm(add9) -> Bbmaj7 -> Gm9 -> Asus4(b9-ish)
CHORDS = [
    [38, 50, 53, 57, 64],      # D2 D3 F3 A3 E4
    [34, 46, 50, 53, 57],      # Bb1 Bb2 D3 F3 A3
    [31, 43, 46, 50, 57],      # G1 G2 Bb2 D3 A3
    [33, 45, 50, 52, 55],      # A1 A2 D3 E3 G3
]
CHORD_LEN = LOOP_SECONDS / len(CHORDS)


def pad_voice(freq: float, detune_cents: float, pan: float) -> tuple[np.ndarray, np.ndarray]:
    """Additive soft saw (harmonics rolled off fast) with two detuned copies."""
    left = np.zeros(N)
    right = np.zeros(N)
    for cents, side in ((-detune_cents, -1), (detune_cents, 1)):
        base = freq * 2 ** (cents / 1200)
        phase = RNG.uniform(0, 2 * np.pi)
        v = np.zeros(N)
        for h in range(1, 9):
            f = snap(base * h)
            if f > 2400:
                break
            v += np.sin(2 * np.pi * f * T + phase * h) / (h ** 1.45)
        p = np.clip(pan + 0.25 * side, -1, 1)
        left += v * np.sqrt((1 - p) / 2)
        right += v * np.sqrt((1 + p) / 2)
    return left, right


def render_pads() -> np.ndarray:
    out = np.zeros((2, N))
    for ci, chord in enumerate(CHORDS):
        centre = ci * CHORD_LEN + CHORD_LEN / 2
        env = periodic_env(centre, CHORD_LEN * 0.95) ** 1.2  # long overlapping crossfades
        for vi, note in enumerate(chord):
            gain = 0.22 if note < 40 else (0.34 if note < 52 else 0.3)
            l, r = pad_voice(midi(note), detune_cents=6 + vi, pan=-0.5 + vi * 0.25)
            out[0] += l * env * gain
            out[1] += r * env * gain
    # slow "breathing" filter feel: amplitude swell with an 8 s period (divides 64)
    swell = 0.82 + 0.18 * np.sin(2 * np.pi * T / 8.0)
    out *= swell
    out[0] = circular_lowpass(out[0], 1300)
    out[1] = circular_lowpass(out[1], 1300)
    return out


# ---------------------------------------------------------------- low pulse (heartbeat-like, very soft)
def render_pulse() -> np.ndarray:
    roots = [38, 34, 31, 33]
    sig = np.zeros(N)
    beat = 2.0  # seconds; 32 beats per loop
    for b in range(int(LOOP_SECONDS / beat)):
        t0 = b * beat
        root = roots[int(t0 // CHORD_LEN) % 4]
        f = snap(midi(root))  # bass octave (phone speakers cannot reproduce a true sub)
        # soft attack (180 ms) and slow decay: no sharp transient
        d = (T - t0) % LOOP_SECONDS
        env = np.where(d < 0.18, np.sin(0.5 * np.pi * d / 0.18) ** 2, np.exp(-(d - 0.18) / 0.55))
        env *= (d < 1.9)
        accent = 1.0 if b % 2 == 0 else 0.6
        sig += (np.sin(2 * np.pi * f * T) + 0.45 * np.sin(2 * np.pi * 2 * f * T)) * env * accent
    sig = circular_lowpass(sig, 260)
    return np.vstack([sig, sig]) * 0.3


# ---------------------------------------------------------------- brushed noise
def render_brush() -> np.ndarray:
    out = np.zeros((2, N))
    for ch in range(2):
        noise = RNG.standard_normal(N)
        # pinkish tilt then band-limit to a soft "brush" region
        spec = np.fft.rfft(noise)
        f = np.fft.rfftfreq(N, 1 / SR)
        spec /= np.sqrt(np.maximum(f, 20))
        noise = np.fft.irfft(spec, N)
        noise = circular_bandpass(noise, 300, 2400)
        noise /= np.max(np.abs(noise)) + 1e-9
        # slow sweeps, periods 16 s and 32 s (divide 64), offset per channel
        lfo = 0.5 + 0.5 * np.sin(2 * np.pi * T / 16 + ch * 1.3) * np.sin(2 * np.pi * T / 32 + 0.4)
        out[ch] = noise * (0.25 + 0.75 * lfo)
    return out * 0.13


# ---------------------------------------------------------------- sparse muted plucks
PLUCKS = [  # (time s, midi note, velocity) — sparse, low register, no melody line
    (5.5, 62, 0.55), (13.0, 57, 0.45), (22.5, 65, 0.5), (29.0, 58, 0.4),
    (38.5, 62, 0.45), (45.0, 55, 0.4), (53.5, 64, 0.5), (60.5, 57, 0.4),
]


def render_plucks() -> np.ndarray:
    out = np.zeros((2, N))
    dur = 4.0
    n = int(dur * SR)
    t = np.arange(n) / SR
    for i, (t0, note, vel) in enumerate(PLUCKS):
        f0 = midi(note)
        tone = np.zeros(n)
        for h, amp in ((1, 1.0), (2, 0.35), (3, 0.12), (4, 0.05)):
            tone += amp * np.sin(2 * np.pi * f0 * h * t) * np.exp(-t * (1.6 + h * 1.4))
        attack = np.sin(0.5 * np.pi * np.clip(t / 0.03, 0, 1)) ** 2  # 30 ms soft attack (felt-muted)
        tone *= attack * vel
        start = int(t0 * SR)
        idx = (start + np.arange(n)) % N               # wrap tail into the head
        pan = -0.35 if i % 2 == 0 else 0.35
        np.add.at(out[0], idx, tone * np.sqrt((1 - pan) / 2))
        np.add.at(out[1], idx, tone * np.sqrt((1 + pan) / 2))
    out[0] = circular_lowpass(out[0], 2200)
    out[1] = circular_lowpass(out[1], 2200)
    return out * 0.3


# ---------------------------------------------------------------- circular reverb
def reverb(x: np.ndarray, seconds: float = 3.2, wet: float = 0.35) -> np.ndarray:
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = np.empty_like(x)
    for ch in range(x.shape[0]):
        ir = RNG.standard_normal(n) * np.exp(-t * 6.9 / seconds)
        ir = circular_lowpass(np.pad(ir, (0, N - n)), 3500)
        ir /= np.sqrt(np.sum(ir ** 2))
        wet_sig = np.fft.irfft(np.fft.rfft(x[ch]) * np.fft.rfft(ir), N)  # circular convolution
        out[ch] = (1 - wet) * x[ch] + wet * wet_sig
    return out


def main() -> None:
    mix = render_pads() * 0.9 + render_pulse() + render_brush() + render_plucks()
    mix = reverb(mix)
    # gentle DC removal (circular) and peak safety; final loudness is set by ffmpeg loudnorm
    mix -= mix.mean(axis=1, keepdims=True)
    mix /= np.max(np.abs(mix)) + 1e-9
    mix *= 0.5
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, "noir_ambient.wav")
    # Lossy codecs smear the very first/last frames, so the exported file carries
    # PAD_SECONDS of wrapped audio on both sides; the player loops the region
    # [PAD_SECONDS, PAD_SECONDS + LOOP_SECONDS] which sits in well-conditioned audio.
    pad = int(PAD_SECONDS * SR)
    mix = np.concatenate([mix[:, -pad:], mix, mix[:, :pad]], axis=1)
    pcm = (np.clip(mix.T, -1, 1) * 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    a, b = pad, pad + N
    seam = np.abs(mix[:, b - 1] - mix[:, a]).max()
    step = np.abs(np.diff(mix, axis=1)).max()
    print(f"wrote {path}: loop {LOOP_SECONDS}s (+{PAD_SECONDS}s pad each side), seam jump {seam:.5f} vs max step {step:.5f}")


if __name__ == "__main__":
    sys.exit(main())
