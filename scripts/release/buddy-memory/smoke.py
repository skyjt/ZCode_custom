"""Run with the installed runtime, no internet or access to the real profile."""
import collections
import hashlib
import http.server
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parent
calls = collections.Counter()
seen = []


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert self.headers["Authorization"] == "Bearer local-fixture"
        assert self.headers["X-Test"] == "yes"
        calls[self.path] += 1
        if self.path == "/v1/embeddings":
            assert body["model"] in ("fixture-vector", "fixture-large")
            width = 4096 if body["model"] == "fixture-large" else 384
            seen.extend(body["input"])
            result = {"data": [
                {"index": i, "embedding": [1.0] + [0.0]*(width-1)}
                for i in reversed(range(len(body["input"])))
            ]}
        elif self.path == "/v1/rerank":
            assert body["model"] == "fixture-rank"
            result = {"results": [
                {"index": i, "relevance_score": 0.95}
                for i in range(len(body["documents"]))
            ]}
        elif self.path == "/redirect/rerank":
            self.send_error(400)
            return
        elif self.path == "/redirect/embeddings":
            self.send_response(307)
            self.send_header("Location", "/v1/embeddings")
            self.end_headers()
            return
        else:
            self.send_error(404)
            return
        data = json.dumps(result).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(data)


def main():
    assert os.getuid() != 0
    with tempfile.TemporaryDirectory() as profile, http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler) as httpd:
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{httpd.server_port}"
        provider = {"baseUrl": url+"/v1", "apiKey": "local-fixture", "headers": {"X-Test": "yes"}}
        embedding = dict(provider, modelId="fixture-vector")
        config = dict(embedding=embedding, rerank=dict(provider, modelId="fixture-rank"))
        env = dict(os.environ, HOME=profile, AIBUDDY_DATA_BASE_DIR=profile, BUDDY_SMOKE_IDLE="3")
        def send(**message):
            t = time.monotonic()
            result = subprocess.run(
                [sys.executable, "-I", "-B", str(ROOT/"client.py")],
                env=env, input=json.dumps(config | message).encode()+b"\n", capture_output=True,
                timeout=110, check=True,
            )
            assert not result.stderr, "unexpected client log"
            response = json.loads(result.stdout)
            print(message["op"], response["status"], round(time.monotonic()-t, 2), "s", flush=True)
            assert "local-fixture" not in str(response)
            return response
        def released():
            deadline = time.monotonic()+22
            while time.monotonic() < deadline:
                if not list(Path(profile).rglob("postmaster.pid")) and not list(Path(profile).rglob("worker.pid")):
                    print("Idle shutdown verified", flush=True)
                    return
                time.sleep(.25)
            raise AssertionError("memory worker did not shut down")
        assert send(op="probe")["status"] == "ok"
        assert calls["/v1/embeddings"] and calls["/v1/rerank"]
        key = hashlib.sha256(b"case").hexdigest()
        fact = "银杉周报按付款月份汇总，金额保留三位小数。"
        request = dict(op="recall", query="银杉周报金额保留几位？", documents=[dict(id=key,text=fact)])
        assert send(**request)["ids"] == [key]
        assert any(fact in text for text in seen)
        seen.clear()
        released()
        assert send(**request)["ids"] == [key]
        assert not any(fact in text for text in seen), "unmodified case embedded twice"
        request["documents"][0]["text"] = "银杉周报金额改成两位小数。"
        assert send(**request)["ids"] == [key]
        assert any("两位" in text for text in seen)
        assert send(**(request | {"documents": []}))["ids"] == []
        before = calls["/v1/embeddings"]
        assert send(op="probe", embedding=dict(embedding,baseUrl=url+"/redirect"))["status"] != "ok"
        assert before == calls["/v1/embeddings"]
        assert send(op="probe", rerank=dict(provider,baseUrl=url+"/redirect", modelId="fixture-rank"))["status"] == "rerank"
        assert send(op="probe", embedding=dict(embedding,modelId="fixture-large"), rerank=None)["status"] == "ok"
        released()
        print("PASS real Hindsight, PostgreSQL, model bindings, updates, deletion, restart, teardown")


if __name__ == "__main__":
    main()
