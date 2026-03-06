"""Async minifigure finding with concurrent API calls."""

import asyncio
from typing import Dict, List, Optional, Set

import aiohttp
from tqdm.asyncio import tqdm as async_tqdm

from ..api.async_client import AsyncBrickLinkClient
from ..api.models import Part
from ..cache.disk import DiskCache
from ..config import BrickLinkConfig


class AsyncMinifigFinder:
    """Async minifigure finder with concurrent processing."""

    def __init__(
        self,
        config: BrickLinkConfig,
        cache: Optional[DiskCache] = None,
        max_concurrent: int = 5,
    ):
        """Initialize the async finder.

        Args:
            config: BrickLink configuration.
            cache: Optional disk cache.
            max_concurrent: Maximum concurrent API requests.
        """
        self.config = config
        self.cache = cache
        self.max_concurrent = max_concurrent
        self.errors: List[str] = []

    async def find_minifigs_for_parts(
        self,
        parts: List[Part],
        show_progress: bool = True,
    ) -> Set[str]:
        """Find all minifigures containing any of the given parts.

        Args:
            parts: List of parts to search for.
            show_progress: Whether to show progress bar.

        Returns:
            Set of minifigure IDs.
        """
        all_minifigs: Set[str] = set()
        client = AsyncBrickLinkClient(self.config, self.max_concurrent)

        # Separate cached vs uncached
        to_fetch = []
        for part in parts:
            cache_key = f"supersets_{part.no}_{part.color_id}"
            if self.cache:
                cached = self.cache.get(cache_key)
                if cached is not None:
                    all_minifigs.update(cached)
                    continue
            to_fetch.append(part)

        if not to_fetch:
            return all_minifigs

        # Fetch uncached in batches
        async with aiohttp.ClientSession() as session:
            tasks = []
            for part in to_fetch:
                endpoint = f"/items/part/{part.no}/supersets"
                params = {"color_id": part.color_id} if part.color_id else None
                tasks.append(self._fetch_supersets(client, session, part, endpoint, params))

            if show_progress:
                results = await async_tqdm.gather(*tasks, desc="Finding minifigs")
            else:
                results = await asyncio.gather(*tasks, return_exceptions=True)

            for part, result in zip(to_fetch, results):
                if isinstance(result, Exception):
                    self.errors.append(f"Error for {part.no}: {result}")
                    continue

                minifig_ids = result
                cache_key = f"supersets_{part.no}_{part.color_id}"

                if self.cache:
                    self.cache.set(cache_key, minifig_ids)

                all_minifigs.update(minifig_ids)

        return all_minifigs

    async def _fetch_supersets(
        self,
        client: AsyncBrickLinkClient,
        session: aiohttp.ClientSession,
        part: Part,
        endpoint: str,
        params: Optional[dict],
    ) -> List[str]:
        """Fetch supersets for a single part."""
        data = await client.get(session, endpoint, params)

        minifig_ids = []
        for superset in data.get("data", []):
            for entry in superset.get("entries", []):
                item = entry.get("item", {})
                if item.get("type") == "MINIFIG":
                    minifig_ids.append(item.get("no"))

        return minifig_ids

    async def get_minifig_parts_batch(
        self,
        minifig_ids: List[str],
        show_progress: bool = True,
    ) -> Dict[str, List[dict]]:
        """Get parts for multiple minifigures concurrently.

        Args:
            minifig_ids: List of minifigure IDs.
            show_progress: Whether to show progress bar.

        Returns:
            Dict mapping minifig_id to parts list.
        """
        client = AsyncBrickLinkClient(self.config, self.max_concurrent)
        results = {}

        # Separate cached vs uncached
        to_fetch = []
        for mid in minifig_ids:
            cache_key = f"minifig_parts_{mid}"
            if self.cache:
                cached = self.cache.get(cache_key)
                if cached is not None:
                    results[mid] = cached
                    continue
            to_fetch.append(mid)

        if not to_fetch:
            return results

        # Fetch uncached
        async with aiohttp.ClientSession() as session:
            tasks = [
                client.get(session, f"/items/minifig/{mid}/subsets")
                for mid in to_fetch
            ]

            if show_progress:
                responses = await async_tqdm.gather(*tasks, desc="Fetching minifig parts")
            else:
                responses = await asyncio.gather(*tasks, return_exceptions=True)

            for mid, resp in zip(to_fetch, responses):
                if isinstance(resp, Exception):
                    self.errors.append(f"Error fetching parts for {mid}: {resp}")
                    results[mid] = []
                    continue

                parts = resp.get("data", [])
                results[mid] = parts

                if self.cache:
                    self.cache.set(f"minifig_parts_{mid}", parts)

        return results

    def get_errors(self) -> List[str]:
        """Get list of errors encountered."""
        return self.errors.copy()

    def clear_errors(self) -> None:
        """Clear the error list."""
        self.errors.clear()


async def run_async_search(
    parts: List[Part],
    config: BrickLinkConfig,
    cache: Optional[DiskCache] = None,
    max_concurrent: int = 5,
) -> tuple[Set[str], Dict[str, List[dict]]]:
    """Run a complete async search.

    Args:
        parts: Parts to search for.
        config: BrickLink configuration.
        cache: Optional disk cache.
        max_concurrent: Max concurrent requests.

    Returns:
        Tuple of (minifig_ids, minifig_parts_dict).
    """
    finder = AsyncMinifigFinder(config, cache, max_concurrent)

    # Find minifigs
    minifig_ids = await finder.find_minifigs_for_parts(parts)

    if not minifig_ids:
        return set(), {}

    # Get parts for all minifigs
    minifig_parts = await finder.get_minifig_parts_batch(list(minifig_ids))

    return minifig_ids, minifig_parts
