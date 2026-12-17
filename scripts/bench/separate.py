"""Separate the lead vocal from one mix with one candidate model and report the cost.

Run with the benchmark venv (see scripts/bench/README.md). One model per process, so
peak memory belongs to that model alone.

Usage: python scripts/bench/separate.py <model-file> <cpu|cuda> <mix.wav> <vocals-out.wav>
Prints one JSON line: loadSeconds, separateSeconds, peakRamMiB, peakGpuMiB.
"""
import contextlib
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

DEVICE = sys.argv[2]
OVERLAP = int(os.environ.get("BENCH_OVERLAP", "1"))
os.environ.setdefault("TQDM_DISABLE", "1")
if DEVICE == "cpu":
    os.environ["CUDA_VISIBLE_DEVICES"] = "-1"

import psutil  # noqa: E402
import soundfile  # noqa: E402

MODEL_DIR = Path(os.environ.get("SEPARATOR_MODEL_DIR")
                 or Path.home() / ".cache" / "melynora" / "audio-separator-models")


def gpu_used_mib():
    out = subprocess.run(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                         capture_output=True, text=True, check=True).stdout
    return int(out.split()[0])


class GpuPeak(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True)
        self.baseline = gpu_used_mib() if DEVICE == "cuda" else 0
        self.peak = self.baseline
        self.running = True

    def run(self):
        while self.running and DEVICE == "cuda":
            self.peak = max(self.peak, gpu_used_mib())
            time.sleep(0.25)


def main():
    model, _, mix, out = sys.argv[1:5]
    ffmpeg = os.environ.get("FFMPEG_PATH")
    if ffmpeg:
        os.environ["PATH"] = str(Path(ffmpeg).parent) + os.pathsep + os.environ["PATH"]
    os.environ.setdefault("TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD", "1")
    from audio_separator.separator import Separator
    import torch

    torch.set_num_threads(max(1, min(6, os.cpu_count() or 1)))
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="melynora-bench-"))
    monitor = GpuPeak()
    monitor.start()
    try:
        with contextlib.redirect_stdout(sys.stderr):
            started = time.perf_counter()
            separator = Separator(log_level=logging.WARNING, model_file_dir=str(MODEL_DIR),
                                  output_dir=str(work), output_format="WAV", output_single_stem="Vocals",
                                  # audio-separator >= 0.2x counts MDXC overlap in windows per chunk;
                                  # 1 matches the app's PSARC setting on 0.18 (an 8 s step, one pass).
                                  mdxc_params={"segment_size": 256, "batch_size": 1, "overlap": OVERLAP})
            separator.load_model(model)
            loaded = time.perf_counter()
            outputs = separator.separate(mix)
            finished = time.perf_counter()
        stems = [work / Path(o).name for o in outputs if "vocals" in Path(o).name.lower()]
        if not stems:
            raise SystemExit(f"No vocal stem in {outputs}")
        shutil.move(str(stems[0]), out)
        info = soundfile.info(out)
        monitor.running = False
        monitor.join()
        memory = psutil.Process().memory_info()
        print(json.dumps({
            "model": model, "device": DEVICE, "overlap": OVERLAP, "mix": mix,
            "audioSeconds": info.duration,
            "loadSeconds": loaded - started,
            "separateSeconds": finished - loaded,
            "peakRamMiB": getattr(memory, "peak_wset", memory.rss) / 2 ** 20,
            "peakGpuMiB": (monitor.peak - monitor.baseline) if DEVICE == "cuda" else None,
            "torchCudaPeakMiB": (torch.cuda.max_memory_reserved() / 2 ** 20) if DEVICE == "cuda" else None,
            "onnxProviders": __import__("onnxruntime").get_available_providers(),
        }))
    finally:
        monitor.running = False
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
