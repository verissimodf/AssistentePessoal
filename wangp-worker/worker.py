#!/usr/bin/env python3
"""Worker local de vídeo do Estúdio (WanGP).

Serviço HTTP pequeno, stdlib apenas, que isola PyTorch/CUDA/WanGP do backend Node.
Contrato (token em `X-Wangp-Token`; /health é aberto):

    GET  /health                  -> {ok, engine, mode}
    GET  /readiness               -> {ready, mode, gpu, models, reasons}
    POST /jobs                    -> {job}         (idempotente por jobId)
    GET  /jobs/<id>               -> {job}
    POST /jobs/<id>/cancel        -> {job}
    GET  /jobs/<id>/result        -> video/mp4     (somente state=ready)

Regras:
- uma inferência por vez (a GPU é compartilhada); a espera aparece como phase="gpu_wait";
- o recibo do pedido é gravado antes de executar e o estado a cada transição;
- cancelamento é cooperativo: só vira `cancelled` quando o gerador para;
- após reinício, jobs em andamento viram `interrupted` (nunca são reenviados sozinhos);
- a saída é sempre MP4 H.264/yuv420p/faststart (AAC quando há áudio).
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import wangp_adapter

PORT = int(os.environ.get("PORT", "8091"))
TOKEN = os.environ.get("WANGP_TOKEN", "")
ROOT = Path(os.environ.get("WANGP_ROOT", "/opt/WanGP"))
WORK = Path(os.environ.get("WANGP_WORK_DIR", "/work"))
FAKE = os.environ.get("WANGP_FAKE", "") == "1"
JOB_TIMEOUT = float(os.environ.get("WANGP_JOB_TIMEOUT", "2100"))
MIN_SECONDS = float(os.environ.get("WANGP_MIN_CLIP_SECONDS", "1"))
MAX_SECONDS = float(os.environ.get("WANGP_MAX_CLIP_SECONDS", "10"))
MAX_BODY = 24 * 1024 * 1024
MAX_REFERENCE = 8 * 1024 * 1024
JOB_ID = re.compile(r"^[A-Za-z0-9._:-]{4,140}$")
REFERENCE_NAMES = {"image/png": "reference.png", "image/jpeg": "reference.jpg",
                   "image/webp": "reference.webp"}
VIDEO_EXT = {".mp4", ".mkv", ".webm", ".mov", ".avi"}

if not TOKEN:
    print("WANGP_TOKEN ausente", file=sys.stderr)
    sys.exit(1)

WORK.mkdir(parents=True, exist_ok=True)

_lock = threading.Lock()
_jobs: dict[str, dict] = {}
_cancels: dict[str, threading.Event] = {}
_queue: "queue.Queue[str]" = queue.Queue()


class JobError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


# ---------------------------------------------------------------------------
# Persistência de recibo e estado
# ---------------------------------------------------------------------------
def job_dir(job_id: str) -> Path:
    return WORK / job_id


def _write_atomic(path: Path, data: dict) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def save_receipt(job: dict) -> None:
    d = job_dir(job["jobId"])
    d.mkdir(parents=True, exist_ok=True)
    _write_atomic(d / "receipt.json", job["receipt"])


def save_state(job: dict) -> None:
    d = job_dir(job["jobId"])
    d.mkdir(parents=True, exist_ok=True)
    _write_atomic(d / "state.json", {k: v for k, v in job.items() if k != "receipt"})


def public(job: dict) -> dict:
    return {
        "jobId": job["jobId"],
        "state": job["state"],
        "phase": job.get("phase"),
        "step": job.get("step"),
        "totalSteps": job.get("totalSteps"),
        "percent": job.get("percent"),
        "error": job.get("error"),
        "createdAt": job.get("createdAt"),
        "startedAt": job.get("startedAt"),
        "finishedAt": job.get("finishedAt"),
        "result": job.get("result"),
    }


def transition(job: dict, **fields) -> None:
    with _lock:
        job.update(fields)
        save_state(job)


# ---------------------------------------------------------------------------
# Execução
# ---------------------------------------------------------------------------
def _validate_result(path: Path, max_seconds: float) -> dict:
    meta = wangp_adapter.probe(path)
    if meta["codec"] != "h264":
        raise JobError("video_codec_invalid")
    if meta["pixFmt"] != "yuv420p":
        raise JobError("video_pixfmt_invalid")
    if not meta["faststart"]:
        raise JobError("video_faststart_missing")
    if meta["duration"] < 0.5 or meta["duration"] > max_seconds + 2:
        raise JobError("video_duration_invalid")
    size = path.stat().st_size
    if size <= 0 or size > 200_000_000:
        raise JobError("video_size_invalid")
    meta.update({"bytes": size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    return meta


def run_job(job_id: str) -> None:
    job = _jobs.get(job_id)
    if not job or job["state"] != "queued":
        return
    cancel = _cancels[job_id]
    transition(job, state="running", phase="loading", startedAt=wangp_adapter.now_iso())
    settings = dict(job["receipt"]["settings"])
    reference = job_dir(job_id) / job["receipt"]["referenceFile"]
    output = job_dir(job_id) / "output.mp4"
    preset_seconds = float(job["receipt"].get("durationSeconds") or MAX_SECONDS)
    # O primeiro job depois de subir o worker carrega pesos e o text encoder (dezenas de
    # minutos numa GPU de 6 GB); o limite é do job, não da requisição HTTP.
    deadline = time.time() + JOB_TIMEOUT
    expired = {"value": False}

    def stopped() -> bool:
        if not expired["value"] and time.time() > deadline:
            expired["value"] = True
        return cancel.is_set() or expired["value"]

    def progress(phase: str, step: int | None, total: int | None) -> None:
        if stopped():
            raise wangp_adapter.Cancelled()
        percent = int(round(100 * step / total)) if step is not None and total else None
        transition(job, phase=phase, step=step, totalSteps=total, percent=percent)

    try:
        if not reference.exists():
            raise JobError("reference_missing")
        wangp_adapter.generate(
            settings=settings,
            reference_path=reference,
            output_path=output,
            progress=progress,
            should_cancel=stopped,
            fake=FAKE,
        )
        if stopped():
            raise wangp_adapter.Cancelled()
        transition(job, phase="validating")
        result = _validate_result(output, max(preset_seconds, MIN_SECONDS))
        transition(job, state="ready", phase="ready", percent=100, result=result,
                   finishedAt=wangp_adapter.now_iso())
    except wangp_adapter.Cancelled:
        output.unlink(missing_ok=True)
        timed_out = expired["value"] and not cancel.is_set()
        transition(job, state="failed" if timed_out else "cancelled", phase=None,
                   error="timeout" if timed_out else None,
                   finishedAt=wangp_adapter.now_iso())
    except JobError as e:
        output.unlink(missing_ok=True)
        transition(job, state="failed", phase=None, error=e.code,
                   finishedAt=wangp_adapter.now_iso())
    except wangp_adapter.GenerationError as e:
        output.unlink(missing_ok=True)
        transition(job, state="failed", phase=None, error=str(e)[:80] or "engine_error",
                   finishedAt=wangp_adapter.now_iso())
    except Exception as e:  # falha fechada, nunca "sucesso" silencioso
        output.unlink(missing_ok=True)
        transition(job, state="failed", phase=None,
                   error=("out_of_memory" if "out of memory" in str(e).lower() else "engine_error"),
                   finishedAt=wangp_adapter.now_iso())
    finally:
        _cancels.pop(job_id, None)


def worker_loop() -> None:
    while True:
        job_id = _queue.get()
        try:
            event = _cancels.get(job_id)
            if event is not None:
                if not event.is_set():
                    run_job(job_id)
                else:
                    _cancels.pop(job_id, None)
        finally:
            _queue.task_done()


# ---------------------------------------------------------------------------
# Recuperação após reinício
# ---------------------------------------------------------------------------
def recover() -> int:
    changed = 0
    for state_file in WORK.glob("*/state.json"):
        try:
            state = json.loads(state_file.read_text(encoding="utf-8"))
        except Exception:
            continue
        if state.get("state") in {"queued", "running"}:
            receipt_file = state_file.parent / "receipt.json"
            try:
                receipt = json.loads(receipt_file.read_text(encoding="utf-8"))
            except Exception:
                receipt = {}
            state.update({"state": "interrupted", "phase": None, "error": "worker_restarted",
                          "finishedAt": wangp_adapter.now_iso()})
            _write_atomic(state_file, {k: v for k, v in state.items() if k != "receipt"})
            job = {**state, "receipt": receipt}
            _jobs[state["jobId"]] = job
            changed += 1
    return changed


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------
def send_json(handler, status: int, payload: dict) -> None:
    body = json.dumps(payload).encode("utf-8")
    handler.send_response(status)
    handler.send_header("content-type", "application/json")
    handler.send_header("content-length", str(len(body)))
    handler.send_header("cache-control", "no-store")
    handler.send_header("x-content-type-options", "nosniff")
    handler.end_headers()
    handler.wfile.write(body)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "wangp-worker/1.0"

    def log_message(self, fmt, *args):  # sem prompts nem caminhos nos logs
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _authorized(self) -> bool:
        import hmac
        value = self.headers.get("x-wangp-token", "")
        return hmac.compare_digest(value, TOKEN)

    def _body(self) -> dict:
        length = int(self.headers.get("content-length") or 0)
        if length <= 0 or length > MAX_BODY:
            raise JobError("payload_invalid")
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            raise JobError("payload_invalid")

    def do_GET(self):  # noqa: N802
        if self.path == "/health":
            return send_json(self, 200, {
                "ok": True, "engine": "wangp", "mode": "fake" if FAKE else "real",
            })
        if not self._authorized():
            return send_json(self, 401, {"error": "unauthorized"})
        if self.path == "/readiness":
            return send_json(self, 200, wangp_adapter.readiness(FAKE))
        match = re.fullmatch(r"/jobs/([^/]+)", self.path)
        if match:
            job = _jobs.get(match.group(1))
            if not job:
                return send_json(self, 404, {"error": "job_unknown"})
            return send_json(self, 200, {"job": public(job)})
        match = re.fullmatch(r"/jobs/([^/]+)/result", self.path)
        if match:
            job = _jobs.get(match.group(1))
            if not job:
                return send_json(self, 404, {"error": "job_unknown"})
            if job["state"] != "ready":
                return send_json(self, 409, {"error": "result_not_ready"})
            path = job_dir(job["jobId"]) / "output.mp4"
            if not path.exists():
                return send_json(self, 404, {"error": "result_missing"})
            size = path.stat().st_size
            self.send_response(200)
            self.send_header("content-type", "video/mp4")
            self.send_header("content-length", str(size))
            self.send_header("cache-control", "no-store")
            self.send_header("x-content-type-options", "nosniff")
            self.end_headers()
            with path.open("rb") as fh:
                shutil.copyfileobj(fh, self.wfile)
            return None
        return send_json(self, 404, {"error": "not_found"})

    def do_POST(self):  # noqa: N802
        if not self._authorized():
            return send_json(self, 401, {"error": "unauthorized"})
        try:
            body = self._body()
        except JobError as e:
            return send_json(self, 413, {"error": e.code})
        if self.path == "/jobs":
            return self._submit(body)
        match = re.fullmatch(r"/jobs/([^/]+)/cancel", self.path)
        if match:
            return self._cancel(match.group(1))
        return send_json(self, 404, {"error": "not_found"})

    def _submit(self, body: dict):
        job_id = str(body.get("jobId") or "")
        if not JOB_ID.match(job_id):
            return send_json(self, 400, {"error": "job_id_invalid"})
        with _lock:
            existing = _jobs.get(job_id)
            if existing:
                return send_json(self, 200, {"job": public(existing), "reused": True})

        settings = body.get("settings")
        if not isinstance(settings, dict) or not settings.get("model_type"):
            return send_json(self, 400, {"error": "settings_invalid"})
        prompt = str(settings.get("prompt") or "").strip()
        if not prompt or len(prompt) > 2000:
            return send_json(self, 400, {"error": "prompt_invalid"})
        seconds = float(body.get("limits", {}).get("durationSeconds") or 5)
        if not (MIN_SECONDS <= seconds <= MAX_SECONDS):
            return send_json(self, 400, {"error": "duration_invalid"})

        reference = body.get("reference") or {}
        mime = str(reference.get("mime") or "image/png")
        if mime not in REFERENCE_NAMES:
            return send_json(self, 400, {"error": "reference_type_invalid"})
        try:
            raw = base64.b64decode(reference.get("dataBase64") or "", validate=True)
        except Exception:
            return send_json(self, 400, {"error": "reference_invalid"})
        if not raw or len(raw) > MAX_REFERENCE:
            return send_json(self, 413, {"error": "reference_too_large"})

        d = job_dir(job_id)
        d.mkdir(parents=True, exist_ok=True)
        reference_file = REFERENCE_NAMES[mime]
        (d / reference_file).write_bytes(raw)

        receipt = {
            "jobId": job_id,
            "settings": settings,
            "referenceFile": reference_file,
            "referenceSha256": hashlib.sha256(raw).hexdigest(),
            "durationSeconds": seconds,
            "submittedAt": wangp_adapter.now_iso(),
        }
        job = {
            "jobId": job_id,
            "state": "queued",
            "phase": "gpu_wait",
            "step": None,
            "totalSteps": None,
            "percent": None,
            "error": None,
            "createdAt": wangp_adapter.now_iso(),
            "startedAt": None,
            "finishedAt": None,
            "result": None,
        }
        with _lock:
            existing = _jobs.get(job_id)
            if existing:  # corrida entre dois envios idênticos: o primeiro vence
                return send_json(self, 200, {"job": public(existing), "reused": True})
            save_receipt({"jobId": job_id, "receipt": receipt})
            job["receipt"] = receipt
            _jobs[job_id] = job
            _cancels[job_id] = threading.Event()
            save_state(job)
        _queue.put(job_id)
        return send_json(self, 201, {"job": public(job)})

    def _cancel(self, job_id: str):
        job = _jobs.get(job_id)
        if not job:
            return send_json(self, 404, {"error": "job_unknown"})
        event = _cancels.get(job_id)
        if event:
            event.set()
        if job["state"] == "queued":
            transition(job, state="cancelled", phase=None,
                       finishedAt=wangp_adapter.now_iso())
        return send_json(self, 200, {"job": public(job)})


def main() -> None:
    recovered = recover()
    if recovered:
        print(f"{recovered} job(s) marcados como interrupted", file=sys.stderr)
    threading.Thread(target=worker_loop, daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"wangp-worker em :{PORT} (mode={'fake' if FAKE else 'real'})", file=sys.stderr)
    server.serve_forever()


if __name__ == "__main__":
    main()
