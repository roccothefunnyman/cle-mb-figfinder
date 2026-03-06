"""Parser for BrickLink inventory XML files."""

import xml.etree.ElementTree as ET
from pathlib import Path
from typing import List, Union

from ..api.models import InventoryItem
from ..exceptions import ParseError


def parse_inventory_xml(path: Union[str, Path]) -> List[InventoryItem]:
    """Parse a BrickLink inventory XML file.

    Handles missing COLOR, MINQTY, REMARKS tags gracefully.

    Args:
        path: Path to the XML file.

    Returns:
        List of InventoryItem objects.

    Raises:
        ParseError: If the file cannot be parsed.
    """
    path = Path(str(path).strip('"').strip("'"))

    if not path.exists():
        raise ParseError(f"File not found: {path}")

    try:
        root = ET.parse(path).getroot()
        inventory = []

        for item in root.findall("ITEM"):
            color_text = item.findtext("COLOR", default="0")
            color_id = int(color_text) if color_text and color_text != "0" else None

            inventory.append(
                InventoryItem(
                    part_no=item.findtext("ITEMID"),
                    color_id=color_id,
                    quantity=int(item.findtext("MINQTY", default="1")),
                    remarks=item.findtext("REMARKS", default="N/A") or "N/A",
                )
            )

        return inventory

    except ET.ParseError as e:
        raise ParseError(f"Invalid XML in {path}: {e}") from e
    except Exception as e:
        raise ParseError(f"Error parsing {path}: {e}") from e
