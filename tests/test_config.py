"""Tests for configuration loading."""

import os
import pytest
from pathlib import Path

from fig_finder.config import load_config, BrickLinkConfig, CacheConfig, AppConfig
from fig_finder.exceptions import ConfigError


class TestBrickLinkConfig:
    """Tests for BrickLinkConfig dataclass."""

    def test_default_values(self):
        """Test that defaults are applied correctly."""
        config = BrickLinkConfig(
            consumer_key="key",
            consumer_secret="secret",
            access_token="token",
            token_secret="token_secret",
        )

        assert config.base_url == "https://api.bricklink.com/api/store/v1"
        assert config.timeout == 10

    def test_custom_values(self):
        """Test that custom values override defaults."""
        config = BrickLinkConfig(
            consumer_key="key",
            consumer_secret="secret",
            access_token="token",
            token_secret="token_secret",
            base_url="https://custom.url/api",
            timeout=30,
        )

        assert config.base_url == "https://custom.url/api"
        assert config.timeout == 30


class TestCacheConfig:
    """Tests for CacheConfig dataclass."""

    def test_default_values(self):
        """Test that defaults are applied correctly."""
        config = CacheConfig()

        assert config.enabled is True
        assert config.ttl_seconds == 86400
        assert ".fig_finder" in str(config.directory)

    def test_custom_values(self):
        """Test that custom values are applied."""
        custom_dir = Path("/custom/cache/dir")
        config = CacheConfig(
            enabled=False,
            directory=custom_dir,
            ttl_seconds=3600,
        )

        assert config.enabled is False
        assert config.directory == custom_dir
        assert config.ttl_seconds == 3600


class TestLoadConfig:
    """Tests for load_config function."""

    def test_load_config_success(self, monkeypatch):
        """Test loading config from environment variables."""
        monkeypatch.setenv("BRICKLINK_CONSUMER_KEY", "test_key")
        monkeypatch.setenv("BRICKLINK_CONSUMER_SECRET", "test_secret")
        monkeypatch.setenv("BRICKLINK_ACCESS_TOKEN", "test_token")
        monkeypatch.setenv("BRICKLINK_TOKEN_SECRET", "test_token_secret")

        config = load_config()

        assert config.bricklink.consumer_key == "test_key"
        assert config.bricklink.consumer_secret == "test_secret"
        assert config.bricklink.access_token == "test_token"
        assert config.bricklink.token_secret == "test_token_secret"

    def test_load_config_missing_required(self, monkeypatch, tmp_path):
        """Test that missing required variables raise ConfigError."""
        # Clear all BrickLink env vars
        for var in ["BRICKLINK_CONSUMER_KEY", "BRICKLINK_CONSUMER_SECRET",
                    "BRICKLINK_ACCESS_TOKEN", "BRICKLINK_TOKEN_SECRET"]:
            monkeypatch.delenv(var, raising=False)

        # Use a nonexistent .env file to prevent loading from real .env
        fake_env = tmp_path / ".env.nonexistent"

        with pytest.raises(ConfigError) as exc_info:
            load_config(env_path=fake_env)

        assert "BRICKLINK_CONSUMER_KEY" in str(exc_info.value)

    def test_load_config_optional_values(self, monkeypatch):
        """Test that optional values use defaults when not set."""
        monkeypatch.setenv("BRICKLINK_CONSUMER_KEY", "key")
        monkeypatch.setenv("BRICKLINK_CONSUMER_SECRET", "secret")
        monkeypatch.setenv("BRICKLINK_ACCESS_TOKEN", "token")
        monkeypatch.setenv("BRICKLINK_TOKEN_SECRET", "token_secret")
        # Don't set optional values

        config = load_config()

        assert config.bricklink.timeout == 10
        assert config.cache.enabled is True
        assert config.max_concurrent_requests == 5

    def test_load_config_custom_optional(self, monkeypatch):
        """Test that optional values can be customized."""
        monkeypatch.setenv("BRICKLINK_CONSUMER_KEY", "key")
        monkeypatch.setenv("BRICKLINK_CONSUMER_SECRET", "secret")
        monkeypatch.setenv("BRICKLINK_ACCESS_TOKEN", "token")
        monkeypatch.setenv("BRICKLINK_TOKEN_SECRET", "token_secret")
        monkeypatch.setenv("BRICKLINK_TIMEOUT", "30")
        monkeypatch.setenv("CACHE_ENABLED", "false")
        monkeypatch.setenv("MAX_CONCURRENT_REQUESTS", "10")

        config = load_config()

        assert config.bricklink.timeout == 30
        assert config.cache.enabled is False
        assert config.max_concurrent_requests == 10
