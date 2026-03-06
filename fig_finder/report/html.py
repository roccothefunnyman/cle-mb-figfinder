"""HTML report generation."""

import webbrowser
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Dict

from jinja2 import Environment, PackageLoader, select_autoescape

from ..api.endpoints import BrickLinkAPI

if TYPE_CHECKING:
    from ..core.allocator import AllocationResult


class HTMLReportGenerator:
    """Generates HTML reports for buildable minifigures."""

    def __init__(self, api: BrickLinkAPI):
        """Initialize the generator.

        Args:
            api: BrickLinkAPI instance for fetching prices.
        """
        self.api = api
        self.env = Environment(
            loader=PackageLoader("fig_finder.report", "templates"),
            autoescape=select_autoescape(["html", "xml"]),
        )

    def generate(
        self,
        all_info: Dict[str, Dict],
        output_path: Path = Path("minifig_parts_list.html"),
        open_browser: bool = True,
    ) -> Path:
        """Generate an HTML report (without allocation).

        Args:
            all_info: Dict mapping minifig_id to dict of parts info.
            output_path: Path to write the HTML file.
            open_browser: Whether to open the report in a browser.

        Returns:
            Path to the generated HTML file.
        """
        # Get minifig prices
        minifig_prices = {}
        for mid in all_info:
            minifig_prices[mid] = self.api.get_minifig_price(mid)

        # Sort by price (highest first)
        sorted_mids = sorted(minifig_prices, key=minifig_prices.get, reverse=True)

        # Calculate totals
        total_value = sum(minifig_prices.values())

        # Render template
        template = self.env.get_template("report.html")
        html = template.render(
            sorted_minifigs=sorted_mids,
            all_info=all_info,
            minifig_prices=minifig_prices,
            minifig_count=len(all_info),
            total_value=total_value,
            generated_at=datetime.now().strftime("%B %d, %Y at %I:%M %p"),
        )

        # Write file
        output_path.write_text(html, encoding="utf-8")
        print(f"HTML report generated: {output_path}")

        if open_browser:
            webbrowser.open_new_tab(str(output_path.absolute()))

        return output_path

    def generate_allocated(
        self,
        result: "AllocationResult",
        output_path: Path = Path("minifig_parts_list.html"),
        open_browser: bool = True,
    ) -> Path:
        """Generate an HTML report with allocation (build order).

        This report shows minifigures in the order they should be built,
        accounting for inventory depletion.

        Args:
            result: AllocationResult from InventoryAllocator.
            output_path: Path to write the HTML file.
            open_browser: Whether to open the report in a browser.

        Returns:
            Path to the generated HTML file.
        """
        # Build the data structure for the template
        build_order = []
        running_total = 0.0

        for idx, candidate in enumerate(result.buildable, start=1):
            running_total += candidate.price

            # Get part details for display
            parts_display = {}
            for req in candidate.required_parts:
                # Look up details from part_details if available
                details = candidate.part_details.get(req.part_no, {})
                color_name = "Unknown"

                # Try to get color name
                if req.color_id is not None:
                    colors = self.api.get_colors()
                    color_name = colors.get(req.color_id, f"Color {req.color_id}")

                parts_display[req.part_no] = {
                    "description": details.get("description", self.api.get_part_description(req.part_no)),
                    "color_id": req.color_id,
                    "color_name": details.get("color_name", color_name),
                    "quantity": req.quantity,
                    "remarks": details.get("remarks", "N/A"),
                    "average_price": details.get("average_price", 0.0),
                }

            # Get price guide with sales count
            price_guide = self.api.get_minifig_price_guide(candidate.minifig_id)

            build_order.append({
                "build_number": idx,
                "minifig_id": candidate.minifig_id,
                "price": candidate.price,
                "running_total": running_total,
                "parts": parts_display,
                "times_sold": price_guide.qty_sold,
                "avg_sold_price": price_guide.avg_price,
            })

        # Render template
        template = self.env.get_template("allocated_report.html")
        html = template.render(
            build_order=build_order,
            minifig_count=len(result.buildable),
            total_value=result.total_value,
            skipped_count=result.skipped_count,
            generated_at=datetime.now().strftime("%B %d, %Y at %I:%M %p"),
        )

        # Write file
        output_path.write_text(html, encoding="utf-8")

        if open_browser:
            webbrowser.open_new_tab(str(output_path.absolute()))

        return output_path
