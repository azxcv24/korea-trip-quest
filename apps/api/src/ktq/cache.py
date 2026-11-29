"""Small persistent TTL cache (SQLite) for upstream data we are allowed to keep.

Only public timetable data (TAGO 등) goes here. Kakao·ODsay forbid storing their results, so their
adapters never touch this cache.
"""

from __future__ import annotations

import asyncio
import json
import sqlite3
import threading
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any


class Cache:
    def __init__(self, path: str | Path = ":memory:") -> None:
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(str(path), check_same_thread=False)
        self._lock = threading.Lock()
        self._inflight: dict[str, asyncio.Lock] = {}
        with self._lock:
            self._db.execute(
                "CREATE TABLE IF NOT EXISTS cache "
                "(key TEXT PRIMARY KEY, value TEXT NOT NULL, expires REAL NOT NULL)"
            )
            self._db.execute("DELETE FROM cache WHERE expires < ?", (time.time(),))
            self._db.commit()

    def get(self, key: str) -> Any | None:
        with self._lock:
            row = self._db.execute(
                "SELECT value, expires FROM cache WHERE key = ?", (key,)
            ).fetchone()
        if row is None or row[1] < time.time():
            return None
        return json.loads(row[0])

    def set(self, key: str, value: Any, ttl_s: float) -> None:
        with self._lock:
            self._db.execute(
                "INSERT OR REPLACE INTO cache (key, value, expires) VALUES (?, ?, ?)",
                (key, json.dumps(value, ensure_ascii=False), time.time() + ttl_s),
            )
            self._db.commit()

    async def get_or_fetch(
        self, key: str, ttl_s: float, fetch: Callable[[], Awaitable[Any]]
    ) -> Any:
        """Cached value, or fetch it once even when many coroutines ask at the same moment."""
        cached = self.get(key)
        if cached is not None:
            return cached
        lock = self._inflight.setdefault(key, asyncio.Lock())
        try:
            async with lock:
                cached = self.get(key)
                if cached is not None:
                    return cached
                value = await fetch()
                self.set(key, value, ttl_s)
                return value
        finally:
            if not lock.locked() and self._inflight.get(key) is lock:
                del self._inflight[key]

    def close(self) -> None:
        with self._lock:
            self._db.close()
