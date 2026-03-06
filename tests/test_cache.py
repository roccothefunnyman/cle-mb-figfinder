"""Tests for disk cache."""

import time
import pytest
from pathlib import Path

from fig_finder.cache.disk import DiskCache
from fig_finder.config import CacheConfig


class TestDiskCache:
    """Tests for DiskCache class."""

    def test_set_and_get(self, mock_cache_config: CacheConfig):
        """Test basic set and get operations."""
        cache = DiskCache(mock_cache_config)

        cache.set("test_key", {"foo": "bar", "num": 42})
        result = cache.get("test_key")

        assert result == {"foo": "bar", "num": 42}

    def test_get_nonexistent_key(self, mock_cache_config: CacheConfig):
        """Test getting a key that doesn't exist."""
        cache = DiskCache(mock_cache_config)

        result = cache.get("nonexistent_key")

        assert result is None

    def test_cache_expiration(self, tmp_path: Path):
        """Test that expired cache entries are not returned."""
        config = CacheConfig(
            enabled=True,
            directory=tmp_path / "cache",
            ttl_seconds=1,  # 1 second TTL
        )
        cache = DiskCache(config)

        cache.set("test_key", "test_value")

        # Should work immediately
        assert cache.get("test_key") == "test_value"

        # Wait for expiration
        time.sleep(1.5)

        # Should be expired now
        assert cache.get("test_key") is None

    def test_cache_disabled(self, disabled_cache_config: CacheConfig):
        """Test that disabled cache doesn't store or return values."""
        cache = DiskCache(disabled_cache_config)

        cache.set("test_key", "test_value")
        result = cache.get("test_key")

        assert result is None

    def test_delete(self, mock_cache_config: CacheConfig):
        """Test deleting a cached value."""
        cache = DiskCache(mock_cache_config)

        cache.set("test_key", "test_value")
        assert cache.get("test_key") == "test_value"

        deleted = cache.delete("test_key")

        assert deleted is True
        assert cache.get("test_key") is None

    def test_delete_nonexistent(self, mock_cache_config: CacheConfig):
        """Test deleting a nonexistent key returns False."""
        cache = DiskCache(mock_cache_config)

        deleted = cache.delete("nonexistent_key")

        assert deleted is False

    def test_clear(self, mock_cache_config: CacheConfig):
        """Test clearing all cached data."""
        cache = DiskCache(mock_cache_config)

        cache.set("key1", "value1")
        cache.set("key2", "value2")
        cache.set("key3", "value3")

        count = cache.clear()

        assert count == 3
        assert cache.get("key1") is None
        assert cache.get("key2") is None
        assert cache.get("key3") is None

    def test_cache_different_types(self, mock_cache_config: CacheConfig):
        """Test caching different JSON-serializable types."""
        cache = DiskCache(mock_cache_config)

        cache.set("string", "hello")
        cache.set("number", 42)
        cache.set("float", 3.14)
        cache.set("list", [1, 2, 3])
        cache.set("dict", {"a": 1, "b": 2})
        cache.set("bool", True)
        cache.set("null", None)

        assert cache.get("string") == "hello"
        assert cache.get("number") == 42
        assert cache.get("float") == 3.14
        assert cache.get("list") == [1, 2, 3]
        assert cache.get("dict") == {"a": 1, "b": 2}
        assert cache.get("bool") is True
        assert cache.get("null") is None

    def test_overwrite_existing_key(self, mock_cache_config: CacheConfig):
        """Test that setting an existing key overwrites the value."""
        cache = DiskCache(mock_cache_config)

        cache.set("key", "original")
        assert cache.get("key") == "original"

        cache.set("key", "updated")
        assert cache.get("key") == "updated"

    def test_creates_cache_directory(self, tmp_path: Path):
        """Test that cache directory is created if it doesn't exist."""
        cache_dir = tmp_path / "nested" / "cache" / "dir"
        config = CacheConfig(
            enabled=True,
            directory=cache_dir,
            ttl_seconds=3600,
        )

        cache = DiskCache(config)
        cache.set("test", "value")

        assert cache_dir.exists()
        assert cache.get("test") == "value"
