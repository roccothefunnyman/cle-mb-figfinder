"""Remove built minifig parts from BrickLink inventory.

Usage:
    python -m fig_finder.inventory.remove_parts <export_file.json>
    python -m fig_finder.inventory.remove_parts <export_file.json> --xml
    python -m fig_finder.inventory.remove_parts <export_file.json> --dry-run

Modes:
    (default)   Remove parts via BrickLink API (reduces quantities, deletes at zero)
    --xml       Generate BrickLink XML update file instead of calling API
    --dry-run   Show what would happen without making any changes
"""

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from ..api.client import BrickLinkClient
from ..api.endpoints import BrickLinkAPI
from ..config import load_config
from ..exceptions import APIError


def load_export_file(path: Path) -> dict:
    """Load and validate an exported built-parts JSON file."""
    if not path.exists():
        print(f"Error: File not found: {path}")
        sys.exit(1)

    with open(path, encoding="utf-8") as f:
        data = json.load(f)

    required = ["exported_at", "minifigs_built", "parts_to_remove"]
    for key in required:
        if key not in data:
            print(f"Error: Invalid export file - missing '{key}'")
            sys.exit(1)

    return data


def fetch_inventory_index(api: BrickLinkAPI) -> Dict[Tuple[str, Optional[int]], dict]:
    """Fetch current inventory and index by (part_no, color_id).

    Returns dict mapping (part_no, color_id) to inventory item dict
    with inventory_id and current quantity.
    """
    print("Fetching current BrickLink inventory...")
    raw_inventory = api.get_inventory()

    index: Dict[Tuple[str, Optional[int]], dict] = {}
    for item in raw_inventory:
        item_info = item.get("item", {})
        part_no = item_info.get("no")
        if not part_no:
            continue

        color_id = item.get("color_id")
        key = (part_no, color_id)

        # If duplicate, keep the one with higher quantity (or combine)
        if key in index:
            existing = index[key]
            # Store both inventory IDs for potential multi-lot handling
            if "extra_ids" not in existing:
                existing["extra_ids"] = []
            existing["extra_ids"].append({
                "inventory_id": item.get("inventory_id"),
                "quantity": item.get("quantity", 0),
            })
        else:
            index[key] = {
                "inventory_id": item.get("inventory_id"),
                "quantity": item.get("quantity", 0),
                "part_no": part_no,
                "color_id": color_id,
            }

    print(f"  Found {len(index)} unique part/color entries in inventory")
    return index


def plan_removals(
    parts_to_remove: List[dict],
    inventory: Dict[Tuple[str, Optional[int]], dict],
) -> List[dict]:
    """Plan inventory removals and return a list of actions.

    Returns list of action dicts with:
        action: "update" or "delete"
        inventory_id: BrickLink inventory ID
        part_no: Part number
        color_id: Color ID
        current_qty: Current quantity
        remove_qty: Quantity to remove
        new_qty: Resulting quantity (0 for delete)
    """
    actions = []
    warnings = []

    for part in parts_to_remove:
        part_no = part["part_no"]
        color_id = part.get("color_id")
        remove_qty = part["quantity"]

        key = (part_no, color_id)
        inv_item = inventory.get(key)

        if not inv_item:
            warnings.append(f"  WARNING: {part_no} (color {color_id}) not found in inventory - skipping")
            continue

        current_qty = inv_item["quantity"]
        new_qty = current_qty - remove_qty

        if new_qty < 0:
            warnings.append(
                f"  WARNING: {part_no} (color {color_id}) has {current_qty} in stock "
                f"but need to remove {remove_qty} - will remove all {current_qty}"
            )
            new_qty = 0

        if new_qty == 0:
            actions.append({
                "action": "delete",
                "inventory_id": inv_item["inventory_id"],
                "part_no": part_no,
                "color_id": color_id,
                "current_qty": current_qty,
                "remove_qty": min(remove_qty, current_qty),
                "new_qty": 0,
            })
        else:
            actions.append({
                "action": "update",
                "inventory_id": inv_item["inventory_id"],
                "part_no": part_no,
                "color_id": color_id,
                "current_qty": current_qty,
                "remove_qty": remove_qty,
                "new_qty": new_qty,
            })

    # Print warnings
    for w in warnings:
        print(w)

    return actions


def print_plan(actions: List[dict], minifigs: List[str]) -> None:
    """Print a summary of planned actions."""
    updates = [a for a in actions if a["action"] == "update"]
    deletes = [a for a in actions if a["action"] == "delete"]
    total_parts = sum(a["remove_qty"] for a in actions)

    print(f"\nRemoval plan for {len(minifigs)} built minifigure(s):")
    print(f"  Minifigs: {', '.join(minifigs[:10])}{'...' if len(minifigs) > 10 else ''}")
    print(f"  Parts to remove: {total_parts} across {len(actions)} inventory entries")
    print(f"  Quantity reductions: {len(updates)}")
    print(f"  Full deletions (qty -> 0): {len(deletes)}")

    if actions:
        print(f"\n  {'Action':<8} {'Part No':<20} {'Color':<8} {'Current':<8} {'Remove':<8} {'Result':<8}")
        print(f"  {'-'*8} {'-'*20} {'-'*8} {'-'*8} {'-'*8} {'-'*8}")
        for a in actions[:30]:
            action_str = "DELETE" if a["action"] == "delete" else "UPDATE"
            color_str = str(a["color_id"]) if a["color_id"] is not None else "N/A"
            print(
                f"  {action_str:<8} {a['part_no']:<20} {color_str:<8} "
                f"{a['current_qty']:<8} {a['remove_qty']:<8} {a['new_qty']:<8}"
            )
        if len(actions) > 30:
            print(f"  ... and {len(actions) - 30} more")


def execute_api_removal(api: BrickLinkAPI, actions: List[dict]) -> None:
    """Execute removals via BrickLink API."""
    success = 0
    errors = 0

    for i, action in enumerate(actions, 1):
        try:
            if action["action"] == "delete":
                api.delete_inventory_item(action["inventory_id"])
                print(f"  [{i}/{len(actions)}] DELETED {action['part_no']} (was {action['current_qty']})")
            else:
                api.update_inventory_quantity(action["inventory_id"], action["new_qty"])
                print(
                    f"  [{i}/{len(actions)}] UPDATED {action['part_no']} "
                    f"{action['current_qty']} -> {action['new_qty']}"
                )
            success += 1
        except APIError as e:
            print(f"  [{i}/{len(actions)}] ERROR on {action['part_no']}: {e}")
            errors += 1

    print(f"\nDone: {success} succeeded, {errors} failed")


def generate_xml(actions: List[dict], output_path: Path) -> None:
    """Generate BrickLink XML update file.

    Creates an XML file compatible with BrickLink's inventory upload tool.
    Uses the UPDATE-QUANTITY action to reduce quantities.
    """
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', "<INVENTORY>"]

    for action in actions:
        lines.append("  <ITEM>")
        lines.append("    <ITEMTYPE>P</ITEMTYPE>")
        lines.append(f"    <ITEMID>{action['part_no']}</ITEMID>")
        if action["color_id"] is not None:
            lines.append(f"    <COLOR>{action['color_id']}</COLOR>")
        # Negative quantity to reduce
        lines.append(f"    <QTY>-{action['remove_qty']}</QTY>")
        lines.append("  </ITEM>")

    lines.append("</INVENTORY>")

    output_path.write_text("\n".join(lines), encoding="utf-8")
    print(f"\nBrickLink XML written to: {output_path}")
    print("Upload this file at: BrickLink > Inventory > Upload > Update Inventory")


def main():
    parser = argparse.ArgumentParser(
        description="Remove built minifig parts from BrickLink inventory"
    )
    parser.add_argument(
        "export_file",
        type=Path,
        help="Path to exported built_parts JSON file",
    )
    parser.add_argument(
        "--xml",
        action="store_true",
        help="Generate BrickLink XML file instead of calling API",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Show what would happen without making changes",
    )
    parser.add_argument(
        "--yes", "-y",
        action="store_true",
        help="Skip confirmation prompt",
    )

    args = parser.parse_args()

    # Load export data
    export_data = load_export_file(args.export_file)

    minifigs = export_data["minifigs_built"]
    parts = export_data["parts_to_remove"]

    print(f"Loaded export from {export_data['exported_at']}")
    print(f"  {len(minifigs)} minifigure(s) built")
    print(f"  {len(parts)} unique part/color combos to remove")

    # Load config and connect to API
    config = load_config()
    client = BrickLinkClient(config.bricklink)
    api = BrickLinkAPI(client)

    # Fetch current inventory
    inventory = fetch_inventory_index(api)

    # Plan removals
    actions = plan_removals(parts, inventory)

    if not actions:
        print("\nNo actions to perform - all parts already removed or not found.")
        return 0

    # Show plan
    print_plan(actions, minifigs)

    if args.dry_run:
        print("\n[DRY RUN] No changes made.")
        return 0

    if args.xml:
        # Generate XML file
        xml_name = args.export_file.stem + "_removal.xml"
        xml_path = args.export_file.parent / xml_name
        generate_xml(actions, xml_path)
        return 0

    # API removal - confirm first
    if not args.yes:
        total_removals = sum(a["remove_qty"] for a in actions)
        deletes = sum(1 for a in actions if a["action"] == "delete")
        print(f"\nThis will remove {total_removals} parts from your BrickLink inventory.")
        if deletes:
            print(f"{deletes} entries will be DELETED entirely (quantity reaches 0).")

        confirm = input("Proceed? [y/N] ").strip().lower()
        if confirm != "y":
            print("Aborted.")
            return 1

    # Execute
    print("\nRemoving parts from inventory...")
    execute_api_removal(api, actions)

    return 0


if __name__ == "__main__":
    sys.exit(main())
