"""Configuration management for Fig Finder."""

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

from .exceptions import ConfigError


@dataclass
class BrickLinkConfig:
    """BrickLink API configuration."""

    consumer_key: str
    consumer_secret: str
    access_token: str
    token_secret: str
    base_url: str = "https://api.bricklink.com/api/store/v1"
    timeout: int = 10


@dataclass
class CacheConfig:
    """Cache configuration."""

    enabled: bool = True
    directory: Path = field(default_factory=lambda: Path.home() / ".fig_finder" / "cache")
    ttl_seconds: int = 86400  # 24 hours


@dataclass
class AppConfig:
    """Application configuration."""

    bricklink: BrickLinkConfig
    cache: CacheConfig
    max_concurrent_requests: int = 5


def load_config(env_path: Optional[Path] = None) -> AppConfig:
    """Load configuration from environment variables.

    Args:
        env_path: Optional path to .env file. If None, searches default locations.

    Returns:
        AppConfig with all settings loaded.

    Raises:
        ConfigError: If required environment variables are missing.
    """
    load_dotenv(env_path)

    required_vars = [
        "BRICKLINK_CONSUMER_KEY",
        "BRICKLINK_CONSUMER_SECRET",
        "BRICKLINK_ACCESS_TOKEN",
        "BRICKLINK_TOKEN_SECRET",
    ]

    missing = [var for var in required_vars if not os.getenv(var)]
    if missing:
        raise ConfigError(f"Missing required environment variables: {', '.join(missing)}")

    cache_dir_str = os.getenv("CACHE_DIR")
    cache_dir = Path(cache_dir_str) if cache_dir_str else Path.home() / ".fig_finder" / "cache"

    return AppConfig(
        bricklink=BrickLinkConfig(
            consumer_key=os.environ["BRICKLINK_CONSUMER_KEY"],
            consumer_secret=os.environ["BRICKLINK_CONSUMER_SECRET"],
            access_token=os.environ["BRICKLINK_ACCESS_TOKEN"],
            token_secret=os.environ["BRICKLINK_TOKEN_SECRET"],
            base_url=os.getenv("BRICKLINK_BASE_URL", "https://api.bricklink.com/api/store/v1"),
            timeout=int(os.getenv("BRICKLINK_TIMEOUT", "10")),
        ),
        cache=CacheConfig(
            enabled=os.getenv("CACHE_ENABLED", "true").lower() == "true",
            directory=cache_dir,
            ttl_seconds=int(os.getenv("CACHE_TTL", "86400")),
        ),
        max_concurrent_requests=int(os.getenv("MAX_CONCURRENT_REQUESTS", "5")),
    )
