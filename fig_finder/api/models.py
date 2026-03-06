"""Data models for BrickLink API responses."""

from dataclasses import dataclass
from typing import Optional


@dataclass
class Minifig:
    """A LEGO minifigure."""

    no: str
    name: Optional[str] = None


@dataclass
class Part:
    """A LEGO part."""

    no: str
    name: Optional[str] = None
    color_id: Optional[int] = None
    quantity: int = 1


@dataclass
class Color:
    """A BrickLink color."""

    id: int
    name: str


@dataclass
class PriceGuide:
    """Price guide data for an item."""

    avg_price: float
    min_price: float = 0.0
    max_price: float = 0.0
    qty_sold: int = 0


@dataclass
class InventoryItem:
    """An item in the user's inventory."""

    part_no: str
    color_id: Optional[int]
    quantity: int
    remarks: str = "N/A"
