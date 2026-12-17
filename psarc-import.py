"""Decode a Rocksmith 2014 song and preserve its vocal chart timing."""

import json
import math
from pathlib import Path, PurePosixPath
from struct import Struct, unpack_from
import subprocess
import sys


class ImportErrorMessage(Exception):
    pass


def chart_lines(chart, duration):
    # A vocal-only SNG has four empty sections before its vocal records.
    record = Struct("<fIf48s")
    if len(chart) < 20 or any(chart[:16]):
        raise ImportErrorMessage("This Rocksmith vocal chart is unsupported.")
    count, = unpack_from("<I", chart, 16)
    end = 20 + count * record.size
    if end > len(chart):
        raise ImportErrorMessage("The Rocksmith vocal chart is incomplete.")

    lines = []
    words = []
    continues = False
    for start, _, length, raw in record.iter_unpack(chart[20:end]):
        if not (math.isfinite(length) and 0 <= start < duration and length >= 0):
            raise ImportErrorMessage("The Rocksmith vocal chart has invalid timestamps.")
        token = raw.split(b"\0", 1)[0].decode("utf-8", errors="replace").strip()
        line_end = token.endswith("+")
        token = token.removesuffix("+")
        word_end = min(duration, start + max(length, 0.04))
        text = token.removesuffix("-")
        if text:
            if continues and words:
                words[-1]["text"] += text
                words[-1]["end"] = max(words[-1]["end"], word_end)
            else:
                words.append({"start": start, "end": word_end, "text": text})
        continues = token.endswith("-")
        if line_end and words:
            lines.append(make_line(words))
            words = []
            continues = False
    if words:
        if lines:
            lines.append(make_line(words))
        else:
            # Some charts omit phrase markers. Wrap at word boundaries.
            phrase = []
            width = 0
            for word in words:
                gap = word["start"] - phrase[-1]["end"] if phrase else 0
                if phrase and (width + len(word["text"]) > 70 or gap > 2):
                    lines.append(make_line(phrase))
                    phrase = []
                    width = 0
                phrase.append(word)
                width += len(word["text"]) + 1
            lines.append(make_line(phrase))
    if not lines:
        raise ImportErrorMessage("This Rocksmith vocal chart contains no lyrics.")
    return lines


def make_line(words):
    return {
        "start": words[0]["start"],
        "end": max(word["end"] for word in words),
        "text": " ".join(word["text"] for word in words),
        "words": words,
    }


def extract_song(archive, decoder):
    from rsrtools.files.welder import Welder

    try:
        with Welder(archive, "r", sng_crypto=True) as reader:
            files = {index: PurePosixPath(reader.arc_name(index)) for index in reader}
            charts = [index for index, name in files.items() if name.name.lower().endswith("_vocals.sng")]
            if len(charts) != 1:
                raise ImportErrorMessage("Choose a single-song Rocksmith 2014 PSARC with a vocal chart.")
            chart = reader.arc_data(charts[0])
            candidates = []
            for index, name in files.items():
                if name.suffix.lower() != ".wem" or name.parts[:1] != ("audio",):
                    continue
                wem = archive.with_name(f"audio-{index}.wem")
                wem.write_bytes(reader.arc_data(index))
                probe = subprocess.run(
                    [decoder, "-I", str(wem)], capture_output=True, check=False, timeout=30,
                )
                if probe.returncode == 0:
                    info = json.loads(probe.stdout)
                    candidates.append((info["numberOfSamples"] / info["sampleRate"], wem))
    except (OSError, subprocess.TimeoutExpired, ImportErrorMessage):
        raise
    except Exception as error:
        raise ImportErrorMessage("Could not read this Rocksmith 2014 PSARC.") from error

    if not candidates:
        raise ImportErrorMessage("No decodable song audio was found in the archive.")
    # A Rocksmith song normally includes both the full mix and a short preview.
    duration, wem = max(candidates)
    if not 0 < duration <= 15 * 60:
        raise ImportErrorMessage("Choose PSARC song audio up to 15 minutes long.")
    lyrics = chart_lines(chart, duration)
    mix = archive.with_name("mix.wav")
    subprocess.run([decoder, "-i", "-o", str(mix), str(wem)],
                   capture_output=True, check=True, timeout=60)
    return mix, lyrics


if __name__ == "__main__":
    try:
        # The shared separator sits next to this script, which Python puts on sys.path.
        from vocal_separation import SeparationError, isolate

        mix, lyrics = extract_song(Path(sys.argv[1]), sys.argv[2])
        isolate(mix, mix.with_name("vocals.wav"))
        print(json.dumps(lyrics))
    except ModuleNotFoundError:
        sys.exit("PSARC import requires the Python packages rsrtools, audio-separator, and soundfile.")
    except FileNotFoundError:
        sys.exit("PSARC import requires vgmstream-cli. Install it or set VGMSTREAM_PATH.")
    except (ImportErrorMessage, SeparationError) as error:
        sys.exit(str(error))
