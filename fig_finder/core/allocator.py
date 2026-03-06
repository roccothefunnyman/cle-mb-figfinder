"""Part allocation with inventory depletion tracking.

This module implements a greedy allocation algorithm that:
1. Sorts minifigures by value (highest first)
2. Allocates parts to each minifig in order
3. Tracks inventory depletion across all allocations
4. Only includes minifigs that can actually be built
"""

from collections import defaultdict
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from ..api.endpoints import BrickLinkAPI
from ..api.models import Color, InventoryItem


@dataclass
class PartRequirement:
    """A single part requirement for a minifig."""
    part_no: str
    color_id: Optional[int]
    quantity: int


@dataclass
class MinifigCandidate:
    """A minifig candidate with its requirements and value."""
    minifig_id: str
    price: float
    required_parts: List[PartRequirement]
    part_details: Dict[str, dict] = field(default_factory=dict)


@dataclass
class AllocationResult:
    """Result of the allocation process."""
    buildable: List[MinifigCandidate]  # Minifigs that can be built (in build order)
    total_value: float  # Total value of buildable minifigs
    parts_used: Dict[Tuple[str, Optional[int]], int]  # (part_no, color_id) -> qty used
    skipped_count: int  # Number of minifigs skipped due to depletion


class InventoryAllocator:
    """Allocates parts to minifigures using greedy value-first strategy."""

    def __init__(self, api: BrickLinkAPI, inventory: List[InventoryItem]):
        """Initialize the allocator.

        Args:
            api: BrickLink API for fetching prices.
            inventory: List of inventory items.
        """
        self.api = api
        self.original_inventory = inventory
        self._build_inventory_index()

    def _build_inventory_index(self) -> None:
        """Build a lookup index for inventory by (part_no, color_id)."""
        self.inventory_index: Dict[Tuple[str, Optional[int]], InventoryItem] = {}
        for item in self.original_inventory:
            key = (item.part_no, item.color_id)
            if key in self.inventory_index:
                # Combine quantities if same part/color appears multiple times
                existing = self.inventory_index[key]
                self.inventory_index[key] = InventoryItem(
                    part_no=item.part_no,
                    color_id=item.color_id,
                    quantity=existing.quantity + item.quantity,
                    remarks=existing.remarks,
                )
            else:
                self.inventory_index[key] = item

    def _get_available_quantity(
        self,
        remaining: Dict[Tuple[str, Optional[int]], int],
        part_no: str,
        color_id: Optional[int],
    ) -> int:
        """Get remaining quantity for a part/color combo."""
        key = (part_no, color_id)
        return remaining.get(key, 0)

    def _can_build(
        self,
        candidate: MinifigCandidate,
        remaining: Dict[Tuple[str, Optional[int]], int],
    ) -> bool:
        """Check if a minifig can be built with remaining inventory."""
        for req in candidate.required_parts:
            available = self._get_available_quantity(remaining, req.part_no, req.color_id)
            if available < req.quantity:
                return False
        return True

    def _subtract_parts(
        self,
        candidate: MinifigCandidate,
        remaining: Dict[Tuple[str, Optional[int]], int],
    ) -> None:
        """Subtract parts for a minifig from remaining inventory."""
        for req in candidate.required_parts:
            key = (req.part_no, req.color_id)
            remaining[key] -= req.quantity

    def allocate(
        self,
        candidates: List[MinifigCandidate],
        color_map: Dict[int, Color],
    ) -> AllocationResult:
        """Allocate parts to minifigs using greedy value-first strategy.

        Args:
            candidates: List of minifig candidates with requirements.
            color_map: Mapping of color IDs to Color objects.

        Returns:
            AllocationResult with buildable minifigs in build order.
        """
        # Sort by price descending (highest value first)
        sorted_candidates = sorted(candidates, key=lambda c: c.price, reverse=True)

        # Initialize remaining inventory counts
        remaining: Dict[Tuple[str, Optional[int]], int] = {
            key: item.quantity for key, item in self.inventory_index.items()
        }

        # Track results
        buildable: List[MinifigCandidate] = []
        total_value = 0.0
        parts_used: Dict[Tuple[str, Optional[int]], int] = defaultdict(int)
        skipped_count = 0

        # Greedy allocation
        for candidate in sorted_candidates:
            if self._can_build(candidate, remaining):
                # Build this minifig
                self._subtract_parts(candidate, remaining)
                buildable.append(candidate)
                total_value += candidate.price

                # Track parts used
                for req in candidate.required_parts:
                    key = (req.part_no, req.color_id)
                    parts_used[key] += req.quantity
            else:
                skipped_count += 1

        return AllocationResult(
            buildable=buildable,
            total_value=total_value,
            parts_used=dict(parts_used),
            skipped_count=skipped_count,
        )


def build_candidates_from_parts_data(
    minifig_parts: Dict[str, List[dict]],
    minifig_prices: Dict[str, float],
    part_details: Dict[str, dict],
) -> List[MinifigCandidate]:
    """Build MinifigCandidate objects from raw parts data.

    Args:
        minifig_parts: Dict mapping minifig_id to list of part subsets.
        minifig_prices: Dict mapping minifig_id to price.
        part_details: Dict mapping part_no to part info (description, etc).

    Returns:
        List of MinifigCandidate objects.
    """
    candidates = []

    for minifig_id, subsets in minifig_parts.items():
        if not subsets:
            continue

        price = minifig_prices.get(minifig_id, 0.0)
        required_parts = []

        for subset in subsets:
            for entry in subset.get("entries", []):
                part_no = entry.get("item", {}).get("no")
                if not part_no:
                    continue

                required_parts.append(PartRequirement(
                    part_no=part_no,
                    color_id=entry.get("color_id"),
                    quantity=entry.get("quantity", 1),
                ))

        if required_parts:
            candidates.append(MinifigCandidate(
                minifig_id=minifig_id,
                price=price,
                required_parts=required_parts,
                part_details={p.part_no: part_details.get(p.part_no, {}) for p in required_parts},
            ))

    return candidates
