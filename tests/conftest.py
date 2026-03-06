"""Pytest configuration and shared fixtures."""

import pytest
from pathlib import Path

from fig_finder.config import AppConfig, BrickLinkConfig, CacheConfig


@pytest.fixture
def fixtures_dir() -> Path:
    """Return the path to the test fixtures directory."""
    return Path(__file__).parent / "fixtures"


@pytest.fixture
def sample_parts_xml(fixtures_dir: Path) -> Path:
    """Return the path to sample_parts.xml."""
    return fixtures_dir / "sample_parts.xml"


@pytest.fixture
def sample_inventory_xml(fixtures_dir: Path) -> Path:
    """Return the path to sample_inventory.xml."""
    return fixtures_dir / "sample_inventory.xml"


@pytest.fixture
def mock_bricklink_config() -> BrickLinkConfig:
    """Return a mock BrickLink configuration."""
    return BrickLinkConfig(
        consumer_key="test_consumer_key",
        consumer_secret="test_consumer_secret",
        access_token="test_access_token",
        token_secret="test_token_secret",
    )


@pytest.fixture
def mock_cache_config(tmp_path: Path) -> CacheConfig:
    """Return a mock cache configuration using a temp directory."""
    return CacheConfig(
        enabled=True,
        directory=tmp_path / "cache",
        ttl_seconds=3600,
    )


@pytest.fixture
def disabled_cache_config(tmp_path: Path) -> CacheConfig:
    """Return a disabled cache configuration."""
    return CacheConfig(
        enabled=False,
        directory=tmp_path / "cache",
        ttl_seconds=3600,
    )


@pytest.fixture
def mock_config(mock_bricklink_config: BrickLinkConfig, mock_cache_config: CacheConfig) -> AppConfig:
    """Return a complete mock application configuration."""
    return AppConfig(
        bricklink=mock_bricklink_config,
        cache=mock_cache_config,
        max_concurrent_requests=2,
    )
