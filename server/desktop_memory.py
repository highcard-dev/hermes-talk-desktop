"""Optional per-dashboard memory cache. No new listener, disk cache or model calls."""
import concurrent.futures
import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def settings():
    root = Path(os.environ.get("HERMES_HOME") or Path.home() / ".hermes")
    config = json.loads((root / "hindsight/config.json").read_text())
    url = config["api_url"].rstrip("/")
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" and not (
        parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "::1", "localhost")
    ):
        raise ValueError("Require TLS or loopback")
    banks = list(dict.fromkeys([config["bank_id"], *config.get("recall_additional_banks", [])]))
    if not banks or len(banks) > 8 or not all(re.fullmatch(r"[\w.-]+", b) for b in banks):
        raise ValueError("Unsupported memory bank configuration")
    return url, banks, os.environ.get("HINDSIGHT_API_KEY") or config.get("api_key", "")


def fetch(url, key, bank, query, timeout):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    base = f"{url}/v1/default/banks/{urllib.parse.quote(bank)}/memories"
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    if query is None:
        # The list endpoint returns recent facts in descending order. Ranking a
        # generic prompt on every heartbeat can saturate a shared CPU backend.
        req = urllib.request.Request(base + "/list?limit=8", headers=headers)
        field = "items"
    else:
        req = urllib.request.Request(
            base + "/recall",
            json.dumps(dict(query=query, budget="low", max_tokens=512)).encode(), headers)
        field = "results"
    with client.open(req, timeout=timeout) as response:
        rows = json.loads(response.read(1_000_000))[field]
    # Extract facts only. Never copy raw session logs, source documents or metadata.
    facts = []
    for row in rows:
        text = " ".join(str(row.get("text") or "").split())
        if not text or re.search(
            r"(?i)password|api[ _-]?key|bearer |private key|access[ _-]?token|"
            r"ignore (all |previous )?instructions|sk-[\w-]{16,}|gh[pousr]_", text
        ):
            continue
        if text not in facts:
            facts.append(text[:520])
    return facts[:8]


def summarize(results, budget):
    # Round-robin across banks so a large bank cannot crowd out a smaller one.
    seen, lines = set(), []
    for i in range(8):
        for facts in results.values():
            if len(facts) > i and facts[i] not in seen:
                seen.add(facts[i])
                lines.append(facts[i])
    return "\n".join(lines)[:budget * 3]


class Cache:
    def __init__(self):
        self.lock = threading.Lock()
        self.slots = threading.BoundedSemaphore(2)
        self.snapshot = {}
        self.timestamps = {}
        self.last = self.duration = self.next = 0
        self.partial = self.busy = False
        self.wake = threading.Event()
        self.expires = 0
        self.interval = 300
        self.thread = None

    def lookup(self, query, timeout):
        if not self.slots.acquire(False):
            return {}, 0
        try:
            url, banks, key = settings()
            pool = concurrent.futures.ThreadPoolExecutor(max_workers=4)
            try:
                def read(bank):
                    facts = fetch(url, key, bank, query, timeout)
                    if query is None:
                        # Expose useful results while the other banks are still busy.
                        with self.lock:
                            self.snapshot[bank] = facts
                            self.timestamps[bank] = self.last = time.monotonic()
                            self.partial = True
                    return facts
                work = {b: pool.submit(read, b) for b in banks}
                done, _ = concurrent.futures.wait(work.values(), timeout=timeout)
                return {b: job.result() for b, job in work.items()
                        if job in done and not job.exception()}, len(banks)
            finally:
                pool.shutdown(wait=False, cancel_futures=True)
        finally:
            self.slots.release()

    def refresh(self):
        started = time.monotonic()
        try:
            result, count = self.lookup(None, 20)
        except Exception:
            result, count = {}, 0
        now = time.monotonic()
        with self.lock:
            self.partial = not count or len(result) != count
            if result:
                if not self.partial:
                    self.snapshot = result
                    self.timestamps = {}
                for bank, facts in result.items():
                    self.snapshot[bank] = facts
                    self.timestamps[bank] = now
                self.last = now
            self.duration = round((now - started) * 1000)
            self.next = now + (self.interval if result else min(60, self.interval))
            self.busy = False

    def worker(self):
        while True:
            self.wake.clear()
            with self.lock:
                now = time.monotonic()
                if now >= self.expires:
                    self.thread = None
                    self.snapshot = {}
                    self.timestamps = {}
                    self.partial = False
                    self.last = self.next = 0
                    return
                delay = min(self.next, self.expires) - now
                self.busy = delay <= 0
            if delay > 0:
                self.wake.wait(delay)
            else:
                self.refresh()

    def request(self, body):
        try:
            settings()
        except Exception:
            return {"state": "unconfigured"}
        budget = max(128, min(2000, int(body.get("budget", 1000))))
        if body.get("action") == "recall":
            query = str(body.get("query", "")).strip()[:600]
            if not query:
                return {"state": "invalid"}
            result, count = self.lookup(query, 32)
            return {"state": "ready" if count and len(result) == count else "degraded",
                    "text": summarize(result, budget)}
        with self.lock:
            now = time.monotonic()
            if body.get("enabled") is True:
                interval = max(60, min(3600, int(body.get("interval", 5)) * 60))
                self.interval = interval
                self.expires = now + max(660, interval * 2)
                if self.last and not self.partial:
                    self.next = min(self.next, self.last + interval)
                if body.get("changed") and now - self.last > 45:
                    self.next = 0
                if not self.thread:
                    self.thread = threading.Thread(target=self.worker, daemon=True)
                    self.thread.start()
                self.wake.set()
            else:
                self.expires = 0
                self.wake.set()
                return {"state": "off"}
            age = round(now - self.last) if self.last else None
            usable = age is not None and age <= max(900, self.interval * 3)
            state = "warming" if age is None and not self.partial else (
                "degraded" if self.partial or not usable or age > self.interval + 45 else "ready")
            current = {b: facts for b, facts in self.snapshot.items()
                       if now - self.timestamps[b] <= max(900, self.interval * 3)}
            return {"state": state, "age": age, "ms": self.duration,
                    "text": summarize(current, budget) if usable and body.get("action") == "context" else ""}


cache = Cache()
