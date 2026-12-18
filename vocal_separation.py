"""Isolate the lead vocal from a song mix with BS-RoFormer through audio-separator.

Shared by psarc-import.py and the YouTube import. Run directly as
`python vocal_separation.py <source audio> <output wav>`: it decodes any audio FFmpeg
can read, isolates the vocals and writes them as a mono 16-bit WAV.
"""

from pathlib import Path
import subprocess
import sys


class SeparationError(Exception):
    pass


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


def require_ffmpeg():
    import shutil

    if not shutil.which("ffmpeg"):
        raise SeparationError("Vocal isolation requires FFmpeg. Run npm install or set FFMPEG_PATH.")


def check_device(torch, require_gpu):
    """Report whether PyTorch can use a CUDA GPU; BS-RoFormer on CPU is about 30x slower.

    Set MELYNORA_REQUIRE_GPU=1 to fail at once instead of running for many minutes on CPU.
    """
    if torch.cuda.is_available():
        return "cuda"
    if require_gpu:
        raise SeparationError(
            "Vocal isolation requires a CUDA GPU, but PyTorch cannot see one. "
            "Install a CUDA build of PyTorch, or unset MELYNORA_REQUIRE_GPU.")
    print("Vocal isolation is running on the CPU, which is about 30x slower than a CUDA GPU "
          "(roughly 14 minutes for a 4-minute song). Install a CUDA build of PyTorch to speed it up.",
          file=sys.stderr)
    return "cpu"


def isolate(mix, output):
    """Write the vocals of the WAV `mix` to `output` as a mono 16-bit WAV."""
    import contextlib
    import logging
    import os
    from importlib.metadata import version

    import soundfile
    import torch
    from audio_separator.separator import Separator

    require_ffmpeg()
    info = soundfile.info(str(mix))
    if info.channels not in (1, 2):
        raise SeparationError("Choose a song with mono or stereo audio.")
    audio, _ = soundfile.read(str(mix), dtype="float32", always_2d=True)
    if not audio.size or float(abs(audio).max()) <= 1e-6:
        raise SeparationError("The song mix contains no usable audio.")

    check_device(torch, os.environ.get("MELYNORA_REQUIRE_GPU") == "1")
    torch.set_num_threads(max(1, min(6, os.cpu_count() or 1)))
    models = Path(os.environ.get("SEPARATOR_MODEL_DIR")
                  or Path.home() / ".cache" / "melynora" / "audio-separator-models")
    models.mkdir(parents=True, exist_ok=True)
    # Callers may use stdout for results, so keep the separator's chatter on stderr.
    with contextlib.redirect_stdout(sys.stderr):
        separator = Separator(log_level=logging.WARNING, model_file_dir=str(models),
                              output_dir=str(mix.parent), output_format="WAV",
                              output_single_stem="Vocals",
                              mdxc_params={"segment_size": 256, "batch_size": 1,
                                           "overlap": single_pass_overlap(version("audio-separator"))})
        separator.load_model(VOCAL_MODEL)
        outputs = separator.separate(str(mix))
    if not outputs:
        raise SeparationError("The song mix contains no usable audio.")
    stem = Path(outputs[0])
    if not stem.is_absolute():
        stem = mix.parent / stem
    vocal, rate = soundfile.read(str(stem), dtype="float32", always_2d=True)
    vocal = vocal.mean(axis=1)
    vocal /= max(1.0, float(abs(vocal).max()) / 0.999)
    soundfile.write(str(output), vocal, rate, subtype="PCM_16")
    stem.unlink(missing_ok=True)


def decode(source, mix):
    """Decode any FFmpeg-readable audio to a 44.1 kHz stereo WAV for the separator."""
    require_ffmpeg()
    try:
        subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(source),
                        "-map", "0:a:0", "-vn", "-ac", "2", "-ar", "44100", str(mix)],
                       capture_output=True, check=True, timeout=300)
    except subprocess.CalledProcessError as error:
        raise SeparationError("The audio could not be decoded for vocal isolation.") from error


if __name__ == "__main__":
    try:
        source, output = Path(sys.argv[1]), Path(sys.argv[2])
        mix = output.with_name("separation-mix.wav")
        decode(source, mix)
        try:
            isolate(mix, output)
        finally:
            mix.unlink(missing_ok=True)
    except ModuleNotFoundError:
        sys.exit("Vocal isolation requires the Python packages audio-separator and soundfile.")
    except SeparationError as error:
        sys.exit(str(error))
