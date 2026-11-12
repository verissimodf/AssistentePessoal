"""Adaptador WanGP: inferência real (lazy) e backend falso para testes de contrato.

O import de `shared.api`, `torch` e das dependências do WanGP acontece só na primeira
geração real: o worker sobe e responde prontidão mesmo numa máquina sem GPU.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

FAKE_DEFAULT_SECONDS = 2.0
VIDEO_EXT = {".mp4", ".mkv", ".webm", ".mov", ".avi"}
FFMPEG = os.environ.get("FFMPEG_PATH", "ffmpeg")
FFPROBE = os.environ.get("FFPROBE_PATH", "ffprobe")


class Cancelled(Exception):
    """Cancelamento cooperativo solicitado pelo backend."""


class GenerationError(Exception):
    """Falha de inferência ou de encoding."""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


# ---------------------------------------------------------------------------
# Prontidão
# ---------------------------------------------------------------------------
def _gpu_info() -> dict | None:
    try:
        out = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,memory.free,driver_version",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if out.returncode != 0:
            return None
        first = out.stdout.strip().splitlines()[0]
        name, total, free, driver = [p.strip() for p in first.split(",")]
        return {
            "name": name,
            "totalMb": int(float(total)),
            "freeMb": int(float(free)),
            "driver": driver,
        }
    except Exception:
        return None


def readiness(fake: bool = False) -> dict:
    root = Path(os.environ.get("WANGP_ROOT", "/opt/WanGP"))
    gpu = _gpu_info()
    if fake:
        return {"ready": True, "mode": "fake", "gpu": gpu, "models": {}, "reasons": []}
    reasons = []
    if not (root / "wgp.py").exists():
        reasons.append("wangp_root_missing")
    if not (root / "shared" / "api.py").exists():
        reasons.append("wangp_api_missing")
    try:
        import torch  # noqa: F401

        if not torch.cuda.is_available():
            reasons.append("cuda_unavailable")
    except Exception:
        reasons.append("torch_missing")
    if shutil.which(FFMPEG) is None:
        reasons.append("ffmpeg_missing")

    # Catálogo fechado do MVP: um preset. Sem os arquivos, o job falharia só no fim.
    ckpt = root / "ckpts"
    transformer = next(
        (
            ckpt / name
            for name in (
                "kandinsky6_lite_distill_int8_convrot.safetensors",
                "kandinsky6_lite_distill_bf16.safetensors",
            )
            if (ckpt / name).is_file()
        ),
        None,
    )
    support = [
        ckpt / "hunyuan_video_VAE_fp32.safetensors",
        ckpt / "clip_vit_large_patch14" / "model.safetensors",
        ckpt / "mmaudio" / "v1-44.pth",
        ckpt / "bigvgan_v2_44khz_128band_512x" / "bigvgan_generator.pt",
        ckpt / "Qwen2.5-VL-7B-Instruct" / "Qwen2.5-VL-7B-Instruct_quanto_bf16_int8.safetensors",
    ]
    missing = [p.name for p in support if not p.is_file()]
    available = transformer is not None and not missing
    if not available:
        reasons.append("weights_missing")
    models = {
        "k6_lite_distill": {
            "available": available,
            "transformer": transformer.name if transformer else None,
            "missing": missing,
        }
    }
    return {
        "ready": not reasons,
        "mode": "real",
        "gpu": gpu,
        "models": models,
        "reasons": reasons,
    }


# ---------------------------------------------------------------------------
# Inspeção e normalização da saída
# ---------------------------------------------------------------------------
def _faststart(path: Path) -> bool:
    """`moov` antes de `mdat` percorrendo as caixas de nível superior."""
    try:
        data = path.read_bytes()
    except OSError:
        return False
    offset, moov, mdat, guard = 0, -1, -1, 0
    while offset + 8 <= len(data) and guard < 64:
        size = int.from_bytes(data[offset : offset + 4], "big")
        kind = data[offset + 4 : offset + 8].decode("latin1", "ignore")
        if kind == "moov" and moov < 0:
            moov = offset
        if kind == "mdat" and mdat < 0:
            mdat = offset
        if size < 8:
            break
        offset += size
        guard += 1
    return moov >= 0 and mdat >= 0 and moov < mdat


def probe(path: Path) -> dict:
    try:
        out = subprocess.run(
            [FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            capture_output=True,
            text=True,
            timeout=30,
            check=True,
        )
        data = json.loads(out.stdout)
    except Exception as exc:
        raise GenerationError("ffprobe_failed") from exc
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    if not video:
        raise GenerationError("video_stream_missing")
    audio = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    duration = float((data.get("format") or {}).get("duration") or video.get("duration") or 0)
    return {
        "duration": duration,
        "width": int(video.get("width") or 0),
        "height": int(video.get("height") or 0),
        "codec": video.get("codec_name"),
        "pixFmt": video.get("pix_fmt"),
        "audioCodec": (audio or {}).get("codec_name"),
        "faststart": _faststart(path),
    }


def to_delivery(source: Path, target: Path) -> None:
    """Formato de entrega único: H.264, yuv420p, faststart, AAC quando há áudio."""
    target.parent.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        [
            FFMPEG, "-hide_banner", "-loglevel", "error", "-y",
            "-i", str(source),
            "-map", "0:v:0", "-map", "0:a?",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            "-c:a", "aac", "-b:a", "128k", "-sn", "-map_metadata", "-1",
            str(target),
        ],
        capture_output=True,
        text=True,
        timeout=600,
    )
    if proc.returncode != 0:
        raise GenerationError("encode_failed")


# ---------------------------------------------------------------------------
# Backend falso (testes de contrato, sem GPU)
# ---------------------------------------------------------------------------
def _generate_fake(settings: dict, reference_path: Path, output_path: Path,
                   progress, should_cancel) -> None:
    resolution = str(settings.get("resolution") or "832x480")
    width, height = (int(v) for v in resolution.lower().split("x"))
    fps = int(str(settings.get("force_fps") or "24"))
    steps = int(settings.get("num_inference_steps") or 10)
    seconds = FAKE_DEFAULT_SECONDS
    total = steps
    for step in range(1, total + 1):
        if should_cancel():
            raise Cancelled()
        progress("inference", step, total)
        time.sleep(0.05)
    progress("encoding", total, total)
    raw = output_path.with_suffix(".raw.mp4")
    proc = subprocess.run(
        [
            FFMPEG, "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", f"color=c=0x101820:s={width}x{height}:d={seconds}",
            "-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}",
            "-shortest", "-r", str(fps), "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-c:a", "aac", str(raw),
        ],
        capture_output=True,
        text=True,
        timeout=120,
    )
    if proc.returncode != 0:
        raise GenerationError("engine_error")
    to_delivery(raw, output_path)
    raw.unlink(missing_ok=True)


# ---------------------------------------------------------------------------
# Backend real (WanGP)
# ---------------------------------------------------------------------------
_session = None


def _get_session():
    global _session
    if _session is None:
        root = Path(os.environ.get("WANGP_ROOT", "/opt/WanGP"))
        if str(root) not in sys.path:
            sys.path.insert(0, str(root))
        from shared.api import init  # import tardio: falha aqui vira erro explícito

        state = Path(os.environ.get("WANGP_STATE_DIR", "/work/state"))
        state.mkdir(parents=True, exist_ok=True)
        cli_args = ["--attention", "sdpa", "--profile", "4", "--settings", str(state / "settings")]
        if os.environ.get("WANGP_OFFLINE") == "1":
            cli_args.append("--offline")
        _session = init(
            root=Path(os.environ.get("WANGP_ROOT", "/opt/WanGP")),
            config_path=state / "wgp_config.json",
            output_dir=state / "outputs",
            cli_args=cli_args,
            console_output=False,
        )
    return _session


def _generate_real(settings: dict, reference_path: Path, output_path: Path,
                   progress, should_cancel) -> None:
    session = _get_session()
    job_settings = dict(settings)
    job_settings["image_start"] = str(reference_path)
    job_settings.setdefault("image_prompt_type", "S")
    job = session.submit_task(job_settings)
    last_signature = None
    while not getattr(job, "done", False):
        if should_cancel():
            try:
                job.cancel()
            except Exception:
                pass
            raise Cancelled()
        try:
            for event in job.events.iter(timeout=0.5):
                if getattr(event, "kind", None) == "progress":
                    data = event.data
                    step = int(getattr(data, "current_step", 0) or 0)
                    total = int(getattr(data, "total_steps", 0) or 0)
                    phase = str(getattr(data, "phase", "") or "inference")
                    signature = (phase, step, total)
                    if signature != last_signature:
                        last_signature = signature
                        progress(phase, step, total)
        except TypeError:
            time.sleep(0.2)
    if should_cancel():
        raise Cancelled()
    result = job.result()
    if not getattr(result, "success", False):
        errors = getattr(result, "errors", None) or []
        message = str(getattr(errors[0], "message", "") if errors else "") or "engine_error"
        raise GenerationError(message[:80])
    files = [Path(f) for f in (getattr(result, "generated_files", None) or [])]
    videos = [f for f in files if f.suffix.lower() in VIDEO_EXT and f.exists()]
    if not videos:
        raise GenerationError("output_missing")
    to_delivery(videos[0], output_path)


def generate(settings: dict, reference_path: Path, output_path: Path,
             progress, should_cancel, fake: bool = False) -> None:
    if fake:
        return _generate_fake(settings, reference_path, output_path, progress, should_cancel)
    return _generate_real(settings, reference_path, output_path, progress, should_cancel)
