"""Command-line interface for Fig Finder."""

import argparse
import asyncio
import sys
from pathlib import Path
from typing import List, Optional

from tqdm import tqdm

from .api.client import BrickLinkClient
from .api.endpoints import BrickLinkAPI
from .api.models import InventoryItem
from .cache.disk import DiskCache
from .config import AppConfig, load_config
from .core.allocator import (
    InventoryAllocator,
    MinifigCandidate,
    PartRequirement,
    build_candidates_from_parts_data,
)
from .core.async_finder import AsyncMinifigFinder
from .core.finder import MinifigFinder
from .core.inventory_check import InventoryChecker
from .exceptions import ConfigError, FigFinderError
from .parsers.inventory import parse_inventory_xml
from .parsers.parts import parse_parts_xml
from .report.html import HTMLReportGenerator


def prompt_yes_no(question: str) -> bool:
    """Prompt user for yes/no answer."""
    while True:
        ans = input(question + " (y/n): ").strip().lower()
        if ans.startswith("y"):
            return True
        if ans.startswith("n"):
            return False
        print("Please answer y or n.")


def prompt_filepath(question: str) -> Path:
    """Prompt user for a file path."""
    while True:
        path_str = input(question + ": ").strip().strip('"').strip("'")
        path = Path(path_str)
        if path.is_file():
            return path
        print("File not found. Try again.")


def run_interactive(config: AppConfig) -> None:
    """Run Fig Finder in interactive mode."""
    # Get parts file
    parts_path = prompt_filepath("Enter the path to your BrickLink parts XML")
    parts = parse_parts_xml(parts_path)

    if not parts:
        print("No parts found in the file.")
        return

    print(f"Loaded {len(parts)} parts from {parts_path.name}")

    # Setup API and cache
    client = BrickLinkClient(config.bricklink)
    api = BrickLinkAPI(client)
    cache = DiskCache(config.cache)

    # Find minifigures
    finder = MinifigFinder(api, cache)
    print("\nSearching for minifigures containing these parts...")
    all_minifigs = finder.find_minifigs_for_parts(parts)

    if not all_minifigs:
        print("No minifigures found containing the specified parts.")
        return

    print(f"Found {len(all_minifigs)} potential minifigures.")

    # Get inventory
    if prompt_yes_no("\nUse a local inventory file"):
        inv_path = prompt_filepath("Path to your inventory XML")
        inventory = parse_inventory_xml(inv_path)
    else:
        print("Fetching inventory from BrickLink...")
        raw_inv = api.get_inventory()
        inventory = [
            InventoryItem(
                part_no=item["item"]["no"],
                color_id=item.get("color_id"),
                quantity=item.get("quantity", 1),
                remarks=item.get("remarks", "N/A") or "N/A",
            )
            for item in raw_inv
        ]

    if not inventory:
        print("Unable to obtain inventory.")
        return

    print(f"Loaded {len(inventory)} inventory items.")

    # Get color mapping
    print("\nFetching color data...")
    color_map = api.get_colors()

    # Check each minifigure
    checker = InventoryChecker(api, inventory)
    all_info = {}

    print("\nChecking which minifigures can be built...")
    for mid in tqdm(all_minifigs, desc="Processing minifigs"):
        req_parts = finder.get_minifig_parts(mid)
        if req_parts:
            available = checker.check_minifig_parts(req_parts, color_map)
            if available:
                all_info[mid] = available

    # Generate report
    if all_info:
        print(f"\n{len(all_info)} minifigures can be built!")
        report_gen = HTMLReportGenerator(api)
        report_gen.generate(all_info)
    else:
        print("\nNo complete minifigures can be built with current inventory.")

    # Show errors if any
    errors = finder.get_errors()
    if errors:
        print(f"\nEncountered {len(errors)} errors during processing.")


async def run_cli_async(
    parts_file: Path,
    inventory_file: Optional[Path],
    output_file: Path,
    config: AppConfig,
    no_browser: bool = False,
    max_concurrent: int = 5,
) -> int:
    """Run Fig Finder with async/concurrent processing.

    Returns:
        Exit code (0 for success).
    """
    try:
        # Parse parts
        parts = parse_parts_xml(parts_file)
        if not parts:
            print(f"No parts found in {parts_file}")
            return 1

        print(f"Loaded {len(parts)} parts")

        # Setup
        cache = DiskCache(config.cache)
        finder = AsyncMinifigFinder(config.bricklink, cache, max_concurrent)

        # Find minifigures (async)
        print("Finding minifigures (async)...")
        all_minifigs = await finder.find_minifigs_for_parts(parts)
        if not all_minifigs:
            print("No minifigures found.")
            return 0

        print(f"Found {len(all_minifigs)} potential minifigures")

        # Get parts for all minifigs (async)
        print("Fetching minifig parts (async)...")
        minifig_parts = await finder.get_minifig_parts_batch(list(all_minifigs))

        # Get inventory (sync - typically one call)
        client = BrickLinkClient(config.bricklink)
        api = BrickLinkAPI(client)

        if inventory_file:
            inventory = parse_inventory_xml(inventory_file)
        else:
            raw_inv = api.get_inventory()
            inventory = [
                InventoryItem(
                    part_no=item["item"]["no"],
                    color_id=item.get("color_id"),
                    quantity=item.get("quantity", 1),
                    remarks=item.get("remarks", "N/A") or "N/A",
                )
                for item in raw_inv
            ]

        if not inventory:
            print("No inventory available.")
            return 1

        # Get color mapping
        color_map = api.get_colors()

        # First pass: check which minifigs have all parts available (without depletion)
        checker = InventoryChecker(api, inventory)
        candidates_data = {}

        print("Checking initial availability...")
        for mid in tqdm(all_minifigs, desc="Checking inventory"):
            req_parts = minifig_parts.get(mid, [])
            if req_parts:
                available = checker.check_minifig_parts(req_parts, color_map)
                if available:
                    candidates_data[mid] = {
                        "parts": req_parts,
                        "details": available,
                    }

        if not candidates_data:
            print("No buildable minifigures found.")
            return 0

        print(f"Found {len(candidates_data)} candidates before allocation")

        # Get prices for all candidates
        print("Fetching minifig prices...")
        minifig_prices = {}
        for mid in tqdm(candidates_data.keys(), desc="Getting prices"):
            minifig_prices[mid] = api.get_minifig_price(mid)

        # Build candidate objects for allocator
        candidates = []
        for mid, data in candidates_data.items():
            required_parts = []
            for subset in data["parts"]:
                for entry in subset.get("entries", []):
                    part_no = entry.get("item", {}).get("no")
                    if part_no:
                        required_parts.append(PartRequirement(
                            part_no=part_no,
                            color_id=entry.get("color_id"),
                            quantity=entry.get("quantity", 1),
                        ))

            if required_parts:
                candidates.append(MinifigCandidate(
                    minifig_id=mid,
                    price=minifig_prices.get(mid, 0.0),
                    required_parts=required_parts,
                    part_details=data["details"],
                ))

        # Run allocation with inventory depletion
        print("Allocating parts (highest value first)...")
        allocator = InventoryAllocator(api, inventory)
        result = allocator.allocate(candidates, color_map)

        print(f"\nAllocation complete:")
        print(f"  Buildable: {len(result.buildable)} minifigures")
        print(f"  Skipped (parts depleted): {result.skipped_count}")
        print(f"  Total value: ${result.total_value:.2f}")

        # Report
        if result.buildable:
            report_gen = HTMLReportGenerator(api)
            report_gen.generate_allocated(
                result,
                output_file,
                open_browser=not no_browser,
            )
            print(f"\nReport generated: {output_file}")
        else:
            print("No buildable minifigures after allocation.")

        return 0

    except FigFinderError as e:
        print(f"Error: {e}")
        return 1


def run_cli(
    parts_file: Path,
    inventory_file: Optional[Path],
    output_file: Path,
    config: AppConfig,
    no_browser: bool = False,
) -> int:
    """Run Fig Finder with command-line arguments.

    Returns:
        Exit code (0 for success).
    """
    try:
        # Parse parts
        parts = parse_parts_xml(parts_file)
        if not parts:
            print(f"No parts found in {parts_file}")
            return 1

        print(f"Loaded {len(parts)} parts")

        # Setup
        client = BrickLinkClient(config.bricklink)
        api = BrickLinkAPI(client)
        cache = DiskCache(config.cache)
        finder = MinifigFinder(api, cache)

        # Find minifigures
        all_minifigs = finder.find_minifigs_for_parts(parts)
        if not all_minifigs:
            print("No minifigures found.")
            return 0

        print(f"Found {len(all_minifigs)} potential minifigures")

        # Get inventory
        if inventory_file:
            inventory = parse_inventory_xml(inventory_file)
        else:
            raw_inv = api.get_inventory()
            inventory = [
                InventoryItem(
                    part_no=item["item"]["no"],
                    color_id=item.get("color_id"),
                    quantity=item.get("quantity", 1),
                    remarks=item.get("remarks", "N/A") or "N/A",
                )
                for item in raw_inv
            ]

        if not inventory:
            print("No inventory available.")
            return 1

        # Process
        color_map = api.get_colors()
        checker = InventoryChecker(api, inventory)
        all_info = {}

        for mid in tqdm(all_minifigs, desc="Processing"):
            req_parts = finder.get_minifig_parts(mid)
            if req_parts:
                available = checker.check_minifig_parts(req_parts, color_map)
                if available:
                    all_info[mid] = available

        # Report
        if all_info:
            report_gen = HTMLReportGenerator(api)
            report_gen.generate(all_info, output_file, open_browser=not no_browser)
            print(f"Found {len(all_info)} buildable minifigures")
        else:
            print("No buildable minifigures found.")

        return 0

    except FigFinderError as e:
        print(f"Error: {e}")
        return 1


def create_parser() -> argparse.ArgumentParser:
    """Create the argument parser."""
    parser = argparse.ArgumentParser(
        prog="fig_finder",
        description="Find LEGO minifigures you can build from your parts inventory.",
    )

    parser.add_argument(
        "parts_file",
        nargs="?",
        type=Path,
        help="Path to BrickLink parts XML file (interactive mode if not provided)",
    )

    parser.add_argument(
        "-i", "--inventory",
        type=Path,
        help="Path to inventory XML file (fetches from BrickLink if not provided)",
    )

    parser.add_argument(
        "-o", "--output",
        type=Path,
        default=Path("minifig_parts_list.html"),
        help="Output HTML file path (default: minifig_parts_list.html)",
    )

    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Don't open the report in a browser",
    )

    parser.add_argument(
        "--no-cache",
        action="store_true",
        help="Disable disk caching",
    )

    parser.add_argument(
        "--clear-cache",
        action="store_true",
        help="Clear the disk cache and exit",
    )

    parser.add_argument(
        "--async",
        dest="use_async",
        action="store_true",
        help="Use async/concurrent processing (faster)",
    )

    parser.add_argument(
        "-c", "--concurrency",
        type=int,
        default=5,
        help="Max concurrent API requests when using --async (default: 5)",
    )

    parser.add_argument(
        "--version",
        action="version",
        version="%(prog)s 2.0.0",
    )

    return parser


def main(argv: Optional[List[str]] = None) -> int:
    """Main entry point.

    Args:
        argv: Command-line arguments (uses sys.argv if None).

    Returns:
        Exit code.
    """
    parser = create_parser()
    args = parser.parse_args(argv)

    # Load config
    try:
        config = load_config()
    except ConfigError as e:
        print(f"Configuration error: {e}")
        print("Please set the required environment variables or create a .env file.")
        return 1

    # Handle cache clearing
    if args.clear_cache:
        cache = DiskCache(config.cache)
        count = cache.clear()
        print(f"Cleared {count} cached items.")
        return 0

    # Override cache setting if --no-cache
    if args.no_cache:
        config.cache.enabled = False

    # Run in appropriate mode
    if args.parts_file:
        if args.use_async:
            return asyncio.run(
                run_cli_async(
                    args.parts_file,
                    args.inventory,
                    args.output,
                    config,
                    args.no_browser,
                    args.concurrency,
                )
            )
        else:
            return run_cli(
                args.parts_file,
                args.inventory,
                args.output,
                config,
                args.no_browser,
            )
    else:
        try:
            run_interactive(config)
            return 0
        except KeyboardInterrupt:
            print("\nInterrupted by user")
            return 130


if __name__ == "__main__":
    sys.exit(main())
