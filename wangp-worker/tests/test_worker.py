"""Testes de contrato do worker WanGP (backend falso, sem GPU).

Exercitam o contrato que o backend Node consome: token, prontidão, submit idempotente,
progresso, cancelamento cooperativo, resultado só quando pronto e recuperação após reinício.

Executar: python3 -m unittest discover -s wangp-worker/tests -v
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
import base64
from pathlib import Path

WORKER_DIR = Path(__file__).resolve().parents[1]
TOKEN = "token-de-teste-123"
HAS_FFMPEG = shutil.which("ffmpeg") is not None
SKIP = None if HAS_FFMPEG else "ffmpeg ausente"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Worker:
    def __init__(self, work: Path, port: int):
        self.work = work
        self.port = port
        self.proc = None

    def start(self) -> None:
        env = {
            **os.environ,
            "PORT": str(self.port),
            "WANGP_TOKEN": TOKEN,
            "WANGP_WORK_DIR": str(self.work),
            "WANGP_FAKE": "1",
            "PYTHONPATH": str(WORKER_DIR),
        }
        self.proc = subprocess.Popen(
            [sys.executable, str(WORKER_DIR / "worker.py")],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        deadline = time.time() + 20
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(self.url("/health"), timeout=1) as r:
                    if r.status == 200:
                        return
            except Exception:
                time.sleep(0.1)
        raise RuntimeError("worker não subiu")

    def url(self, path: str) -> str:
        return f"http://127.0.0.1:{self.port}{path}"

    def call(self, path: str, method="GET", body=None, token=True, timeout=30):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.url(path), data=data, method=method)
        req.add_header("content-type", "application/json")
        if token:
            req.add_header("x-wangp-token", TOKEN)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
                if r.headers.get("content-type", "").startswith("video/"):
                    return r.status, raw
                return r.status, json.loads(raw or b"{}")
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw or b"{}")
            except Exception:
                return e.code, {}

    def stop(self) -> None:
        if self.proc:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()


PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


def submit_body(job_id: str, prompt: str = "um farol na névoa") -> dict:
    return {
        "jobId": job_id,
        "settings": {
            "model_type": "k6_lite_distill",
            "prompt": prompt,
            "resolution": "832x480",
            "video_length": "5s",
            "force_fps": "24",
            "num_inference_steps": 10,
            "image_prompt_type": "S",
            "seed": 7,
        },
        "reference": {"mime": "image/png", "dataBase64": base64.b64encode(PNG).decode()},
        "limits": {"durationSeconds": 2},
    }


@unittest.skipIf(SKIP, SKIP)
class WorkerContractTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="wangp-worker-"))
        self.worker = Worker(self.tmp / "work", free_port())
        self.worker.start()

    def tearDown(self):
        self.worker.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def wait_state(self, job_id: str, states, timeout=40) -> dict:
        deadline = time.time() + timeout
        last = {}
        while time.time() < deadline:
            status, payload = self.worker.call(f"/jobs/{job_id}")
            last = payload.get("job", {})
            if last.get("state") in states:
                return last
            time.sleep(0.1)
        self.fail(f"estado não atingido: {last}")

    def test_health_aberto_e_resto_exige_token(self):
        status, payload = self.worker.call("/health", token=False)
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        status, payload = self.worker.call("/readiness", token=False)
        self.assertEqual(status, 401)
        status, payload = self.worker.call("/readiness")
        self.assertEqual(status, 200)
        self.assertTrue(payload["ready"])
        self.assertEqual(payload["mode"], "fake")

    def test_submit_idempotente_progresso_resultado(self):
        job_id = "job-0001"
        status, payload = self.worker.call("/jobs", "POST", submit_body(job_id))
        self.assertEqual(status, 201, payload)
        # Reenvio idêntico: devolve o mesmo job, sem duplicar diretório.
        status, again = self.worker.call("/jobs", "POST", submit_body(job_id))
        self.assertEqual(status, 200)
        self.assertTrue(again["reused"])
        self.assertEqual(again["job"]["jobId"], job_id)

        final = self.wait_state(job_id, {"ready", "failed"})
        self.assertEqual(final["state"], "ready", final.get("error"))
        self.assertEqual(final["percent"], 100)
        self.assertIsNotNone(final["result"])
        self.assertEqual(final["result"]["codec"], "h264")
        self.assertTrue(final["result"]["faststart"])
        status, video = self.worker.call(f"/jobs/{job_id}/result")
        self.assertEqual(status, 200)
        self.assertGreater(len(video), 1000)
        self.assertEqual(video[4:8], b"ftyp")
        dirs = [p for p in (self.tmp / "work").iterdir() if p.is_dir()]
        self.assertEqual(len(dirs), 1)

    def test_resultado_so_quando_pronto(self):
        job_id = "job-0002"
        # Sem submit não há job.
        status, _ = self.worker.call(f"/jobs/{job_id}/result")
        self.assertEqual(status, 404)

    def test_cancelamento_cooperativo(self):
        job_id = "job-0003"
        status, _ = self.worker.call("/jobs", "POST", submit_body(job_id))
        self.assertEqual(status, 201)
        status, payload = self.worker.call(f"/jobs/{job_id}/cancel", "POST", {})
        self.assertEqual(status, 200)
        final = self.wait_state(job_id, {"cancelled", "ready", "failed"})
        self.assertEqual(final["state"], "cancelled", final)
        status, _ = self.worker.call(f"/jobs/{job_id}/result")
        self.assertEqual(status, 409)

    def test_entradas_invalidas(self):
        body = submit_body("job-0004")
        body["settings"]["prompt"] = ""
        status, payload = self.worker.call("/jobs", "POST", body)
        self.assertEqual(status, 400)
        self.assertEqual(payload["error"], "prompt_invalid")

        body = submit_body("job-0005")
        body["reference"]["mime"] = "image/gif"
        status, payload = self.worker.call("/jobs", "POST", body)
        self.assertEqual(status, 400)
        self.assertEqual(payload["error"], "reference_type_invalid")

        body = submit_body("job-0006")
        body["limits"]["durationSeconds"] = 99
        status, payload = self.worker.call("/jobs", "POST", body)
        self.assertEqual(status, 400)
        self.assertEqual(payload["error"], "duration_invalid")


@unittest.skipIf(SKIP, SKIP)
class RecoveryTest(unittest.TestCase):
    def test_reinicio_marca_interrupted(self):
        tmp = Path(tempfile.mkdtemp(prefix="wangp-recover-"))
        work = tmp / "work"
        job_id = "job-recover"
        d = work / job_id
        d.mkdir(parents=True)
        (d / "receipt.json").write_text(json.dumps({"jobId": job_id, "settings": {}}))
        (d / "state.json").write_text(
            json.dumps({"jobId": job_id, "state": "running", "phase": "inference"})
        )
        worker = Worker(work, free_port())
        try:
            worker.start()
            status, payload = worker.call(f"/jobs/{job_id}")
            self.assertEqual(status, 200)
            self.assertEqual(payload["job"]["state"], "interrupted")
            self.assertEqual(payload["job"]["error"], "worker_restarted")
        finally:
            worker.stop()
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
