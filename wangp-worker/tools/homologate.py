#!/usr/bin/env python3
"""Homologação headless do WanGP pelo MESMO adaptador que o worker usa em produção.

Executa o preset uma vez "frio" (carrega pesos) e outra "quente" (sessão já carregada),
amostrando VRAM e RAM, e valida o MP4 de entrega com ffprobe.

Uso (dentro do venv do WanGP, com WANGP_ROOT e ckpts prontos):

    WANGP_ROOT=/opt/laytech-ai/models/wangp/WanGP \
    WANGP_OFFLINE=1 \
    python wangp-worker/tools/homologate.py \
        --image /caminho/referencia.png --out /tmp/wangp-poc --runs 2

Saída: relatório JSON no stdout e os MP4s em --out.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import wangp_adapter  # noqa: E402


def sample_gpu() -> int:
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=5,
            check=True,
        )
        return int(float(out.stdout.strip().splitlines()[0]))
    except Exception:
        return -1


def rss_mb() -> int:
    try:
        import psutil  # type: ignore

        return int(psutil.Process().memory_info().rss / (1024 * 1024))
    except Exception:
        return -1


def total_ram_mb() -> int:
    try:
        with open("/proc/meminfo", encoding="utf-8") as fh:
            for line in fh:
                if line.startswith("MemTotal:"):
                    return int(line.split()[1]) // 1024
    except OSError:
        pass
    return -1


class Monitor:
    def __init__(self, interval: float = 0.1) -> None:
        self.interval = interval
        self.peak_vram = 0
        self.peak_rss = 0
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, daemon=True)

    def _loop(self) -> None:
        while not self._stop.is_set():
            self.peak_vram = max(self.peak_vram, sample_gpu())
            self.peak_rss = max(self.peak_rss, rss_mb())
            self._stop.wait(self.interval)

    def __enter__(self):
        self.peak_vram = max(0, sample_gpu())
        self.peak_rss = rss_mb()
        self._thread.start()
        return self

    def __exit__(self, *exc):
        self._stop.set()
        self._thread.join(timeout=2)


def run_once(preset: dict, image: Path, out: Path, label: str, fake: bool) -> dict:
    phases: list[dict] = []
    started = time.time()
    last = {"t": started}

    def progress(phase: str, step: int, total: int) -> None:
        at = time.time()
        phases.append(
            {
                "phase": phase,
                "step": step,
                "total": total,
                "atSeconds": round(at - started, 3),
                "sinceSeconds": round(at - last["t"], 3),
            }
        )
        last["t"] = at

    target = out / f"{label}.mp4"
    with Monitor() as mon:
        wangp_adapter.generate(
            dict(preset),
            image,
            target,
            progress,
            lambda: False,
            fake=fake,
        )
    elapsed = time.time() - started
    info = wangp_adapter.probe(target)
    return {
        "label": label,
        "seconds": round(elapsed, 2),
        "peakVramMb": mon.peak_vram,
        "peakRssMb": mon.peak_rss,
        "output": str(target),
        "bytes": target.stat().st_size,
        "probe": info,
        "phases": phases,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument(
        "--preset",
        type=Path,
        default=ROOT / "presets" / "k6-lite-i2v.json",
    )
    parser.add_argument("--runs", type=int, default=2)
    parser.add_argument("--fake", action="store_true")
    args = parser.parse_args()

    preset = json.loads(args.preset.read_text(encoding="utf-8"))
    args.out.mkdir(parents=True, exist_ok=True)
    if not args.image.exists():
        print(f"imagem ausente: {args.image}", file=sys.stderr)
        return 2

    ready = wangp_adapter.readiness(fake=args.fake)
    report = {
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "preset": str(args.preset),
        "presetSettings": {
            k: v for k, v in preset.items() if k not in ("image_start", "prompt")
        },
        "image": str(args.image),
        "readiness": ready,
        "totalRamMb": total_ram_mb(),
        "runs": [],
    }
    if not ready["ready"]:
        report["error"] = "not_ready"
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return 3

    for index in range(args.runs):
        label = "cold" if index == 0 else f"warm-{index}"
        print(f"== {label} ==", file=sys.stderr, flush=True)
        try:
            result = run_once(preset, args.image, args.out, label, args.fake)
        except Exception as exc:  # noqa: BLE001 - relatório precisa do erro real
            report["runs"].append({"label": label, "error": f"{type(exc).__name__}: {exc}"})
            print(json.dumps(report, indent=2, ensure_ascii=False))
            return 4
        report["runs"].append(result)
        print(
            f"{label}: {result['seconds']}s | VRAM pico {result['peakVramMb']} MiB | "
            f"RSS pico {result['peakRssMb']} MiB | {result['probe']}",
            file=sys.stderr,
            flush=True,
        )

    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
