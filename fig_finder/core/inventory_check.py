"""Inventory checking logic."""

from typing import Dict, List, Optional, Tuple

from ..api.endpoints import BrickLinkAPI
from ..api.models import InventoryItem


class InventoryChecker:
    """Checks if minifigure parts are available in inventory."""

    def __init__(self, api: BrickLinkAPI, inventory: List[InventoryItem]):
        """Initialize the checker.

        Args:
            api: BrickLinkAPI instance for fetching descriptions/prices.
            inventory: List of inventory items.
        """
        self.api = api
        self.inventory = inventory
        self._inventory_lookup = self._build_lookup()

    def _build_lookup(self) -> Dict[Tuple[str, Optional[int]], InventoryItem]:
        """Build a lookup dict for fast inventory checking."""
        lookup = {}
        for item in self.inventory:
            key = (item.part_no, item.color_id)
            if key not in lookup:
                lookup[key] = item
            else:
                # Combine quantities if same part/color appears multiple times
                existing = lookup[key]
                lookup[key] = InventoryItem(
                    part_no=item.part_no,
                    color_id=item.color_id,
                    quantity=existing.quantity + item.quantity,
                    remarks=existing.remarks,
                )
        return lookup

    def check_minifig_parts(
        self,
        required_parts: List[dict],
        color_map: Dict[int, str],
    ) -> Optional[Dict[str, dict]]:
        """Check if all parts for a minifigure are in inventory.

        Args:
            required_parts: Part subsets from API.
            color_map: Color ID to name mapping.

        Returns:
            Dict of available parts with details, or None if missing parts.
        """
        available = {}
        missing = []

        for subset in required_parts:
            for entry in subset.get("entries", []):
                part_no = entry["item"]["no"]
                color_id = entry.get("color_id")
                qty_needed = entry.get("quantity", 1)

                color_name = color_map.get(color_id, "Unknown") if color_id else "N/A"

                # Check inventory
                inv_item = self._inventory_lookup.get((part_no, color_id))

                if inv_item and inv_item.quantity >= qty_needed:
                    available[part_no] = {
                        "description": self.api.get_part_description(part_no),
                        "color_name": color_name,
                        "quantity": qty_needed,
                        "remarks": inv_item.remarks,
                        "average_price": self.api.get_part_price(part_no, color_id),
                    }
                else:
                    missing.append(part_no)

        if missing:
            return None

        return available

    def get_inventory_stats(self) -> Dict[str, int]:
        """Get inventory statistics.

        Returns:
            Dict with stats like total_items, unique_parts, etc.
        """
        total_qty = sum(item.quantity for item in self.inventory)
        return {
            "total_items": len(self.inventory),
            "unique_parts": len(self._inventory_lookup),
            "total_quantity": total_qty,
        }
