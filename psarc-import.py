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


# BS-RoFormer (arXiv 2309.02612), the strongest model in JacobLinCool/vocal-separation,
# run through audio-separator with the UVR-trained checkpoint.
VOCAL_MODEL = "model_bs_roformer_ep_317_sdr_12.9755.ckpt"


def single_pass_overlap(version):
    """The MDXC "overlap" that processes each ~8 s RoFormer chunk once (fastest on CPU).

    audio-separator before 0.47 reads it as the chunk step in seconds; 0.47 and later read
    it as overlapping windows per chunk, where 8 would run every chunk eight times.
    """
    parts = []
    for part in version.split(".")[:2]:
        digits = "".join(c for c in part if c.isdigit())
        parts.append(int(digits or 0))
    return 1 if tuple(parts) >= (0, 47) else 8


def isolate(mix):
    import contextlib
    import logging
    import os
    import shutil
    from importlib.metadata import version

    import soundfile
    import torch
    from audio_separator.separator import Separator

    if not shutil.which("ffmpeg"):
        raise ImportErrorMessage("PSARC import requires FFmpeg. Run npm install or set FFMPEG_PATH.")
    info = soundfile.info(str(mix))
    if info.channels not in (1, 2):
        raise ImportErrorMessage("Choose a PSARC with mono or stereo song audio.")
    audio, _ = soundfile.read(str(mix), dtype="float32", always_2d=True)
    if not audio.size or float(abs(audio).max()) <= 1e-6:
        raise ImportErrorMessage("The PSARC song mix contains no usable audio.")

    torch.set_num_threads(max(1, min(6, os.cpu_count() or 1)))
    models = Path(os.environ.get("SEPARATOR_MODEL_DIR")
                  or Path.home() / ".cache" / "melynora" / "audio-separator-models")
    models.mkdir(parents=True, exist_ok=True)
    # stdout carries the lyrics JSON, so keep the separator's chatter on stderr.
    with contextlib.redirect_stdout(sys.stderr):
        separator = Separator(log_level=logging.WARNING, model_file_dir=str(models),
                              output_dir=str(mix.parent), output_format="WAV",
                              output_single_stem="Vocals",
                              mdxc_params={"segment_size": 256, "batch_size": 1,
                                           "overlap": single_pass_overlap(version("audio-separator"))})
        separator.load_model(VOCAL_MODEL)
        outputs = separator.separate(str(mix))
    if not outputs:
        raise ImportErrorMessage("The PSARC song mix contains no usable audio.")
    stem = Path(outputs[0])
    if not stem.is_absolute():
        stem = mix.parent / stem
    vocal, rate = soundfile.read(str(stem), dtype="float32", always_2d=True)
    vocal = vocal.mean(axis=1)
    vocal /= max(1.0, float(abs(vocal).max()) / 0.999)
    soundfile.write(str(mix.with_name("vocals.wav")), vocal, rate, subtype="PCM_16")
    stem.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        mix, lyrics = extract_song(Path(sys.argv[1]), sys.argv[2])
        isolate(mix)
        print(json.dumps(lyrics))
    except ModuleNotFoundError:
        sys.exit("PSARC import requires the Python packages rsrtools, audio-separator, and soundfile.")
    except FileNotFoundError:
        sys.exit("PSARC import requires vgmstream-cli. Install it or set VGMSTREAM_PATH.")
    except ImportErrorMessage as error:
        sys.exit(str(error))
