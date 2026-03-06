"""Parser for BrickLink parts list XML files."""

import xml.etree.ElementTree as ET
from pathlib import Path
from typing import List, Union

from ..api.models import Part
from ..exceptions import ParseError


def parse_parts_xml(path: Union[str, Path]) -> List[Part]:
    """Parse a BrickLink parts list XML file.

    Args:
        path: Path to the XML file.

    Returns:
        List of Part objects.

    Raises:
        ParseError: If the file cannot be parsed.
    """
    path = Path(str(path).strip('"').strip("'"))

    if not path.exists():
        raise ParseError(f"File not found: {path}")

    try:
        root = ET.parse(path).getroot()
        parts = []

        for item in root.findall("ITEM"):
            if item.findtext("ITEMTYPE") == "P":
                color_text = item.findtext("COLOR", default="0")
                color_id = int(color_text) if color_text and color_text != "0" else None

                parts.append(
                    Part(
                        no=item.findtext("ITEMID"),
                        color_id=color_id,
                    )
                )

        return parts

    except ET.ParseError as e:
        raise ParseError(f"Invalid XML in {path}: {e}") from e
    except Exception as e:
        raise ParseError(f"Error parsing {path}: {e}") from e
