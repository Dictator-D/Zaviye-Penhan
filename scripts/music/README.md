# Background music («زاویه پنهان»)

`public/audio/noir_ambient.ogg` is an **original, procedurally synthesised** loop (no samples,
no third-party material): soft detuned pads (Dm(add9) → B♭maj7 → Gm9 → Asus), a slow
low "heartbeat" pulse, brushed filtered noise and a few muted plucks, through a synthetic room reverb.

- Loop: 64 s, rendered on a circular buffer (frequencies snapped to whole cycles, circular
  filtering/reverb, tails wrapped into the head), so the end flows into the start.
- File: Ogg/Opus 48 kHz stereo, 48 kb/s VBR, ~360 KB, 65 s = 0.5 s wrapped lead-in + 64 s loop + 0.5 s lead-out.
- Player (`src/audio/soundEngine.ts`): plays `[0.5 − 0.06, 64.5]` per pass and starts the next pass
  64 s later → 60 ms crossfade inside clean audio (lossy codecs smear the first/last frames).
- Mastered to about −20 LUFS integrated, true peak ≈ −7 dBFS.

Rebuild:

```bash
pip install numpy                # ffmpeg with libopus is also required
./scripts/music/build_music.sh   # render + loudness-match + encode
python3 scripts/music/check_loop.py   # clipping / loudness / seam analysis
```
