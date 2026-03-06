"""High-level BrickLink API methods."""

from typing import Dict, List, Optional

from .client import BrickLinkClient
from .models import Color, Minifig, Part, PriceGuide


class BrickLinkAPI:
    """High-level interface to BrickLink API."""

    def __init__(self, client: BrickLinkClient):
        """Initialize with a client.

        Args:
            client: BrickLinkClient instance.
        """
        self.client = client

        # In-memory caches
        self._color_cache: Dict[int, str] = {}
        self._part_desc_cache: Dict[str, str] = {}
        self._price_cache: Dict[str, float] = {}

    def get_supersets(self, part_no: str, color_id: Optional[int] = None) -> List[Minifig]:
        """Find minifigures containing a specific part.

        Args:
            part_no: Part number to search for.
            color_id: Optional color ID to filter by.

        Returns:
            List of Minifig objects.
        """
        params = {"color_id": color_id} if color_id is not None else None
        data = self.client.get(f"/items/part/{part_no}/supersets", params=params)

        minifigs = []
        for superset in data.get("data", []):
            for entry in superset.get("entries", []):
                item = entry.get("item", {})
                if item.get("type") == "MINIFIG":
                    minifigs.append(Minifig(no=item.get("no")))

        return minifigs

    def get_minifig_parts(self, minifig_id: str) -> List[dict]:
        """Get all parts for a minifigure.

        Args:
            minifig_id: Minifigure ID.

        Returns:
            List of part subset data from API.
        """
        data = self.client.get(f"/items/minifig/{minifig_id}/subsets")
        return data.get("data", [])

    def get_colors(self) -> Dict[int, str]:
        """Get all color mappings.

        Returns:
            Dict mapping color_id to color_name.
        """
        if self._color_cache:
            return self._color_cache

        data = self.client.get("/colors")
        for color in data.get("data", []):
            self._color_cache[color["color_id"]] = color["color_name"]

        return self._color_cache

    def get_part_description(self, part_no: str) -> str:
        """Get part description/name.

        Args:
            part_no: Part number.

        Returns:
            Part description string.
        """
        if part_no in self._part_desc_cache:
            return self._part_desc_cache[part_no]

        data = self.client.get(f"/items/part/{part_no}")
        desc = data.get("data", {}).get("name") or "(description unavailable)"
        self._part_desc_cache[part_no] = desc

        return desc

    def get_part_price(self, part_no: str, color_id: Optional[int] = None) -> float:
        """Get average sold price for a part.

        Args:
            part_no: Part number.
            color_id: Optional color ID.

        Returns:
            Average price as float (0.0 if unavailable).
        """
        cache_key = f"{part_no}_{color_id}"
        if cache_key in self._price_cache:
            return self._price_cache[cache_key]

        params = {"guide_type": "sold", "new_or_used": "U"}
        if color_id is not None:
            params["color_id"] = color_id

        data = self.client.get(f"/items/part/{part_no}/price", params=params)
        avg = self._parse_price(data.get("data", {}).get("avg_price"))
        self._price_cache[cache_key] = avg

        return avg

    def get_minifig_price(self, minifig_id: str) -> float:
        """Get average sold price for a minifigure.

        Args:
            minifig_id: Minifigure ID.

        Returns:
            Average price as float (0.0 if unavailable).
        """
        cache_key = f"{minifig_id}_U"
        if cache_key in self._price_cache:
            return self._price_cache[cache_key]

        params = {"guide_type": "sold", "new_or_used": "U"}
        data = self.client.get(f"/items/minifig/{minifig_id}/price", params=params)
        avg = self._parse_price(data.get("data", {}).get("avg_price"))
        self._price_cache[cache_key] = avg

        return avg

    def get_minifig_price_guide(self, minifig_id: str) -> PriceGuide:
        """Get full price guide for a minifigure (used, sold in last 6 months).

        Args:
            minifig_id: Minifigure ID.

        Returns:
            PriceGuide with avg_price and qty_sold.
        """
        params = {"guide_type": "sold", "new_or_used": "U"}
        data = self.client.get(f"/items/minifig/{minifig_id}/price", params=params)
        info = data.get("data", {})

        return PriceGuide(
            avg_price=self._parse_price(info.get("avg_price")),
            min_price=self._parse_price(info.get("min_price")),
            max_price=self._parse_price(info.get("max_price")),
            qty_sold=int(info.get("unit_quantity", 0) or 0),
        )

    def get_inventory(self) -> List[dict]:
        """Get user's BrickLink store inventory.

        Returns:
            List of inventory item dicts from API.
        """
        data = self.client.get("/inventories")
        return data.get("data", [])

    def update_inventory_quantity(self, inventory_id: int, new_quantity: int) -> dict:
        """Update the quantity of an inventory item.

        Args:
            inventory_id: BrickLink inventory ID.
            new_quantity: New quantity value.

        Returns:
            API response data.
        """
        data = self.client.put(
            f"/inventories/{inventory_id}",
            json_data={"quantity": new_quantity},
        )
        return data.get("data", {})

    def delete_inventory_item(self, inventory_id: int) -> dict:
        """Delete an inventory item entirely.

        Args:
            inventory_id: BrickLink inventory ID.

        Returns:
            API response data.
        """
        data = self.client.delete(f"/inventories/{inventory_id}")
        return data.get("data", {})

    @staticmethod
    def _parse_price(raw) -> float:
        """Parse a price value safely."""
        try:
            return float(raw) if raw is not None else 0.0
        except (TypeError, ValueError):
            return 0.0
