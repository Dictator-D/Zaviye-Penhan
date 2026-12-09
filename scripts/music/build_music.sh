#!/usr/bin/env bash
# Renders the procedural loop and encodes it for the app (Ogg/Opus, ~-20 LUFS).
# Requires: python3 + numpy, ffmpeg with libopus.
set -euo pipefail
cd "$(dirname "$0")"
TARGET_LUFS="${TARGET_LUFS:--20}"
python3 generate_ambient.py
WAV=build/noir_ambient.wav
OUT=../../public/audio/noir_ambient.ogg
# measure integrated loudness, then apply ONE static gain (a dynamic normaliser would break the seamless loop)
I=$(ffmpeg -hide_banner -nostats -i "$WAV" -af ebur128 -f null - 2>&1 | awk '/Integrated loudness/{f=1} f&&/ I:/{print $2; exit}')
GAIN=$(python3 -c "print(round(${TARGET_LUFS} - (${I}), 2))")
echo "measured ${I} LUFS -> gain ${GAIN} dB"
ffmpeg -hide_banner -loglevel error -y -i "$WAV" -af "volume=${GAIN}dB" \
  -c:a libopus -b:a 48k -vbr on -application audio -frame_duration 20 "$OUT"
ls -l "$OUT"
ffmpeg -hide_banner -nostats -i "$OUT" -af ebur128=peak=true -f null - 2>&1 | grep -E "^ +(I|Peak):"
