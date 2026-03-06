"""Minifigure finding logic."""

from typing import Dict, List, Optional, Set

from tqdm import tqdm

from ..api.endpoints import BrickLinkAPI
from ..api.models import Part
from ..cache.disk import DiskCache


class MinifigFinder:
    """Finds minifigures that can be built from available parts."""

    def __init__(self, api: BrickLinkAPI, cache: Optional[DiskCache] = None):
        """Initialize the finder.

        Args:
            api: BrickLinkAPI instance.
            cache: Optional disk cache for persistence.
        """
        self.api = api
        self.cache = cache
        self.errors: List[str] = []

    def find_minifigs_for_parts(
        self, parts: List[Part], show_progress: bool = True
    ) -> Set[str]:
        """Find all minifigures containing any of the given parts.

        Args:
            parts: List of parts to search for.
            show_progress: Whether to show progress bar.

        Returns:
            Set of minifigure IDs.
        """
        all_minifigs: Set[str] = set()

        iterator = tqdm(parts, desc="Finding minifigs") if show_progress else parts

        for part in iterator:
            cache_key = f"supersets_{part.no}_{part.color_id}"

            # Try cache first
            if self.cache:
                cached = self.cache.get(cache_key)
                if cached is not None:
                    all_minifigs.update(cached)
                    continue

            # Fetch from API
            try:
                minifigs = self.api.get_supersets(part.no, part.color_id)
                minifig_ids = [m.no for m in minifigs]

                if self.cache:
                    self.cache.set(cache_key, minifig_ids)

                all_minifigs.update(minifig_ids)

            except Exception as e:
                self.errors.append(f"Error finding minifigs for {part.no}: {e}")

        return all_minifigs

    def get_minifig_parts(self, minifig_id: str) -> List[dict]:
        """Get parts required for a minifigure.

        Args:
            minifig_id: Minifigure ID.

        Returns:
            List of part subset data.
        """
        cache_key = f"minifig_parts_{minifig_id}"

        # Try cache first
        if self.cache:
            cached = self.cache.get(cache_key)
            if cached is not None:
                return cached

        # Fetch from API
        try:
            parts = self.api.get_minifig_parts(minifig_id)

            if self.cache:
                self.cache.set(cache_key, parts)

            return parts

        except Exception as e:
            self.errors.append(f"Error fetching parts for {minifig_id}: {e}")
            return []

    def get_errors(self) -> List[str]:
        """Get list of errors encountered.

        Returns:
            List of error messages.
        """
        return self.errors.copy()

    def clear_errors(self) -> None:
        """Clear the error list."""
        self.errors.clear()
