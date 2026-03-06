"""Persistent disk cache for API responses."""

import hashlib
import json
import time
from pathlib import Path
from typing import Any, Optional

from ..config import CacheConfig


class DiskCache:
    """File-based cache with TTL support."""

    def __init__(self, config: CacheConfig):
        """Initialize the cache.

        Args:
            config: Cache configuration.
        """
        self.config = config
        self.cache_dir = config.directory

        if config.enabled:
            self.cache_dir.mkdir(parents=True, exist_ok=True)

    def _key_to_path(self, key: str) -> Path:
        """Convert a cache key to a file path."""
        hashed = hashlib.sha256(key.encode()).hexdigest()[:16]
        return self.cache_dir / f"{hashed}.json"

    def get(self, key: str) -> Optional[Any]:
        """Get a value from cache.

        Args:
            key: Cache key.

        Returns:
            Cached value or None if not found/expired.
        """
        if not self.config.enabled:
            return None

        path = self._key_to_path(key)
        if not path.exists():
            return None

        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if time.time() - data["timestamp"] > self.config.ttl_seconds:
                path.unlink()  # Expired
                return None
            return data["value"]
        except (json.JSONDecodeError, KeyError, OSError):
            return None

    def set(self, key: str, value: Any) -> None:
        """Set a value in cache.

        Args:
            key: Cache key.
            value: Value to cache (must be JSON-serializable).
        """
        if not self.config.enabled:
            return

        path = self._key_to_path(key)
        data = {"timestamp": time.time(), "value": value}

        try:
            path.write_text(json.dumps(data), encoding="utf-8")
        except OSError:
            pass  # Silently fail on write errors

    def delete(self, key: str) -> bool:
        """Delete a cached value.

        Args:
            key: Cache key.

        Returns:
            True if deleted, False if not found.
        """
        if not self.config.enabled:
            return False

        path = self._key_to_path(key)
        if path.exists():
            path.unlink()
            return True
        return False

    def clear(self) -> int:
        """Clear all cached data.

        Returns:
            Number of deleted cache files.
        """
        if not self.config.enabled:
            return 0

        count = 0
        for path in self.cache_dir.glob("*.json"):
            try:
                path.unlink()
                count += 1
            except OSError:
                pass

        return count
