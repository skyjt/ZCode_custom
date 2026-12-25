"""Official Hindsight as an on-demand semantic index for curated Markdown cases."""
import asyncio
import hashlib
import json
import math
import os
import re
import random
import signal
import subprocess
import sys
import tempfile
import urllib.parse

# 本机已有对话模型整理过的笔记，使用原文分块。禁止云端默认模型和自动下载。
os.environ.update(OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", NUMEXPR_MAX_THREADS="1",
                  HF_HUB_OFFLINE="1", LITELLM_LOCAL_MODEL_COST_MAP="True", AWS_EC2_METADATA_DISABLED="true")
os.environ.update({"HINDSIGHT_API_"+k: v for k, v in dict(
    LLM_PROVIDER="none", RETAIN_EXTRACTION_MODE="chunks", EMBEDDINGS_PROVIDER="openai",
    RERANKER_PROVIDER="rrf", ENABLE_OBSERVATIONS="false", ENABLE_AUTO_CONSOLIDATION="false",
    WORKER_ENABLED="false", MCP_ENABLED="false", ENABLE_KB="false", KB_EMBEDDINGS_PROVIDER="text",
    ENABLE_SESSIONS="false", ENABLE_FILE_UPLOAD_API="false", DB_POOL_MIN_SIZE="1", DB_POOL_MAX_SIZE="5",
    ADMISSION_RECALL_MAX_IN_FLIGHT="1", ADMISSION_RETAIN_MAX_IN_FLIGHT="1",
).items()})


class ModelError(Exception):
    def __init__(self, status):
        self.status = status


async def request(model, path, fields, kind):
    import aiohttp
    url = model["baseUrl"].strip().rstrip("/")
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username is not None or parts.fragment or parts.query:
        raise ModelError(kind)
    headers = {k.lower(): v for k, v in (model.get("headers") or {}).items()
               if k.lower() not in {"host", "content-length", "connection", "transfer-encoding",
                                    "cookie", "proxy-authorization", "content-type"}}
    if model.get("apiKey"):
        headers.setdefault("authorization", "Bearer " + model["apiKey"].strip())
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=12)) as client:
            async with client.post(url+path, json=dict(fields, model=model["modelId"]),
                                   headers=headers, allow_redirects=False) as reply:
                if reply.status in (401, 403):
                    raise ModelError("auth")
                if reply.status != 200:
                    raise ModelError(kind)
                body = bytearray()
                async for part in reply.content.iter_chunked(65536):
                    body.extend(part)
                    if len(body) > 4*1024*1024:
                        raise ModelError("format")
                return json.loads(body)
    except TimeoutError:
        raise ModelError("timeout") from None
    except (aiohttp.ClientError, ValueError, OSError):
        raise ModelError(kind) from None


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


async def vectors(model, texts):
    payload = await request(model, "/embeddings", {"input": texts}, "embedding")
    try:
        rows = sorted(payload["data"], key=lambda row: row["index"])
        if [row["index"] for row in rows] != list(range(len(texts))):
            raise ModelError("embedding")
        result = [row["embedding"] for row in rows]
        if any(not isinstance(v, list) or not 1 <= len(v) <= 8192 or not all(map(number, v))
               or not any(v) or len(v) != len(result[0]) for v in result):
            raise ModelError("embedding")
        return result
    except (KeyError, TypeError, IndexError):
        raise ModelError("embedding") from None


async def scores(model, pairs):
    docs = [text for _, text in pairs]
    raw = await request(model, "/rerank", {"query": pairs[0][0], "documents": docs, "top_n": len(docs)}, "rerank")
    try:
        result = [None]*len(docs)
        for row in raw["results"]:
            i = row["index"]
            score = row.get("relevance_score", row.get("score"))
            if type(i) is not int or not 0 <= i < len(docs) or result[i] is not None or not number(score):
                raise ModelError("rerank")
            result[i] = score
        if None in result:
            raise ModelError("rerank")
        return result
    except (KeyError, TypeError, AttributeError):
        raise ModelError("rerank") from None


def providers(owner, width):
    # pgvector 的 HNSW 索引最多 2000 维。高维模型采用同一个确定的稀疏投影，
    # 每个原始维度都参与计算，保留对原文进行重排的能力。
    size = width if width <= 2000 else 1536
    if size != width:
        rng = random.Random(42)
        buckets = list(range(size)) * math.ceil(width / size)
        rng.shuffle(buckets)
        projection = [(i, rng.choice((-1, 1))) for i in buckets[:width]]

    def project(vector):
        if len(vector) != width:
            raise ModelError("embedding")
        if size == width:
            return vector
        result = [0.0] * size
        for x, (i, sign) in zip(vector, projection):
            result[i] += sign*x
        if not any(result):
            raise ModelError("embedding")
        return result

    from hindsight_api.engine.embeddings import Embeddings
    from hindsight_api.engine.cross_encoder import CrossEncoderModel

    class VectorModel(Embeddings):
        provider_name = "buddy"
        model_name = "cases"
        dimension = size

        async def initialize(self):
            pass

        async def encode(self, texts):
            result = []
            for offset in range(0, len(texts), 8):
                batch = await vectors(owner.embedding, texts[offset:offset+8])
                result.extend(project(v) for v in batch)
            return result

    class RankModel(CrossEncoderModel):
        provider_name = "buddy"
        traces_calls = False

        async def initialize(self):
            pass

        async def _predict(self, pairs):
            if not pairs or not owner.rerank:
                return [0.5]*len(pairs)
            owner.rank_calls += 1
            try:
                return await scores(owner.rerank, pairs)
            except ModelError as error:
                # 重排不可用时普通查询仍可使用 Hindsight 的融合排序，试连必须明确提示。
                owner.rank_error = error.status
                return [0.5]*len(pairs)

    return VectorModel(), RankModel()


class MemoryIndex:
    def __init__(self, state, bin_dir):
        self.state = state
        self.bin = bin_dir
        self.database = None
        self.engine = None
        self.temp = None
        self.space = None
        self.rank_calls = 0
        self.clear_providers()

    def clear_providers(self):
        self.embedding = self.rerank = self.rank_error = None

    async def start_db(self):
        if self.database:
            return
        data = self.state/"data"
        if not data.exists():
            with tempfile.TemporaryDirectory(dir=self.state) as tmp:
                staged = os.path.join(tmp, "fresh")
                await asyncio.to_thread(subprocess.run, [
                    self.bin/"initdb", "-D", staged, "-U", "postgres", "--no-locale", "-E", "UTF8",
                    "--auth-local=trust", "--auth-host=reject",
                ], check=True, timeout=40)
                os.rename(staged, data)
        self.temp = tempfile.TemporaryDirectory(prefix="buddy-pg-", dir="/tmp")
        self.database = subprocess.Popen([
            sys.executable, "-I", "-B", str(self.bin.parents[1]/"client.py"),
            "--database", str(os.getpid()), "-D", data, "-k", self.temp.name,
            "-c", "listen_addresses=", "-c", "unix_socket_permissions=0700",
            "-c", "shared_buffers=16MB", "-c", "max_connections=24", "-c", "work_mem=2MB",
            "-c", "maintenance_work_mem=32MB", "-c", "max_parallel_workers=0",
            "-c", "fsync=on", "-c", "jit=off", "-c", "max_wal_size=128MB", "-c", "min_wal_size=32MB",
        ])
        for _ in range(300):
            if self.database.poll() is not None:
                raise RuntimeError("database stopped")
            if os.path.exists(self.temp.name+"/.s.PGSQL.5432"):
                check = await asyncio.create_subprocess_exec(
                    self.bin/"pg_isready", "-q", "-U", "postgres", "-h", self.temp.name)
                if await check.wait() == 0:
                    return
            await asyncio.sleep(.05)
        raise TimeoutError()

    async def open_engine(self, fingerprint):
        from hindsight_api.engine.memory_engine import MemoryEngine
        if self.engine and self.space == fingerprint:
            return
        size = len((await vectors(self.embedding, ["Buddy vector size"]))[0])
        await self.start_db()
        if self.engine:
            await self.engine.close()
            self.engine = None
        # 该集群仅存派生索引。维度变化时重建专用库，永不修改原始笔记。
        schema = self.state/"dimension"
        if not schema.exists() or schema.read_text() != str(size):
            for cmd, flags in (("dropdb", ["--if-exists"]), ("createdb", [])):
                proc = await asyncio.create_subprocess_exec(
                    self.bin/cmd, "-U", "postgres", "-h", self.temp.name, *flags, "buddy")
                if await proc.wait():
                    raise RuntimeError("index init failed")
            schema.write_text(str(size))
        embed, rank = providers(self, size)
        url = "postgresql://postgres@/buddy?host="+self.temp.name
        engine = MemoryEngine(db_url=url, embeddings=embed, cross_encoder=rank, skip_llm_verification=True)
        try:
            await engine.initialize()
        except BaseException:
            await engine.close()
            raise
        self.engine = engine
        self.space = fingerprint

    async def execute(self, message):
        from hindsight_api.engine.response_models import Budget
        from hindsight_api.models import RequestContext
        probe = message["op"] == "probe"
        if probe:
            query = "Buddy weekly report"
            docs = [{"id": "test", "text": "Buddy weekly report is prepared on Friday."}]
        else:
            query = message["query"]
            docs = message["documents"]
            if message["op"] != "recall" or not isinstance(query, str) or len(query) > 8192 or len(docs) > 200:
                raise ModelError("format")
            for doc in docs:
                if not re.fullmatch(r"[0-9a-f]{64}", doc["id"]) or not 0 < len(doc["text"].encode()) <= 4096:
                    raise ModelError("format")
        self.embedding = message["embedding"]
        self.rerank = message.get("rerank")
        fingerprint = self.embedding["baseUrl"] + "\0" + self.embedding["modelId"]
        await self.open_engine(fingerprint)
        ctx = RequestContext()
        bank = "buddy-test" if probe else "buddy"
        await self.engine.ensure_bank_profile(bank, request_context=ctx)
        # 版本标识让改动、模型切换及中断后重试共用同一条对账路径。
        current = {hashlib.sha256((fingerprint+"\0"+d["id"]+"\0"+d["text"]).encode()).hexdigest(): d
                   for d in docs}
        page = await self.engine.list_documents(bank, limit=250, request_context=ctx)
        stored = {row["id"] for row in page["items"]}
        for key in stored - current.keys():
            await self.engine.delete_document(key, bank, request_context=ctx)
        if not current:
            return {"status": "ok", "ids": []}
        additions = [{"document_id": key, "content": doc["text"]} for key, doc in current.items()
                     if key not in stored]
        for start in range(0, len(additions), 8):
            await self.engine.retain_batch_async(bank, additions[start:start+8], request_context=ctx)
        before = self.rank_calls
        found = await self.engine.recall_async(bank, query, budget=Budget.LOW, max_tokens=2048,
                                               fact_type=["world"], request_context=ctx)
        hits = [current[r.document_id]["id"] for r in found.results if r.document_id in current]
        if probe:
            if self.rank_error:
                raise ModelError(self.rank_error)
            if self.rerank and before == self.rank_calls:
                await scores(self.rerank, [(query, docs[0]["text"])])
            return {"status": "ok" if hits else "storage"}
        return {"status": "ok", "ids": list(dict.fromkeys(hits))}

    async def close(self):
        try:
            if self.engine:
                await self.engine.close()
        finally:
            if self.database and self.database.poll() is None:
                self.database.send_signal(signal.SIGINT)
                await asyncio.to_thread(self.database.wait)
            if self.temp:
                self.temp.cleanup()
