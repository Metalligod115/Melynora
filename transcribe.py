"""Transcribe an audio file to timed lyric lines as JSON on stdout.

Used by youtube-import.js as the last-resort lyrics source for videos with
no subtitles. Requires faster-whisper:  pip install faster-whisper
Usage: python transcribe.py <audio-file> [model]   (default model tiny.en)
First run downloads the model (~75 MB for tiny.en) and caches it.
"""
import json
import sys


def main():
    audio = sys.argv[1]
    model_name = sys.argv[2] if len(sys.argv) > 2 else "tiny.en"
    from faster_whisper import WhisperModel

    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    segments, _info = model.transcribe(audio, beam_size=1, vad_filter=True)
    lines = [
        {"start": round(segment.start, 2), "end": round(segment.end, 2), "text": segment.text.strip()}
        for segment in segments
        if segment.text.strip()
    ]
    print(json.dumps(lines))


if __name__ == "__main__":
    main()
