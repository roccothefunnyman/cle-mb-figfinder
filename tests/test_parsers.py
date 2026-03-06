"""Tests for XML parsers."""

import pytest
from pathlib import Path

from fig_finder.parsers.parts import parse_parts_xml
from fig_finder.parsers.inventory import parse_inventory_xml
from fig_finder.exceptions import ParseError


class TestParsePartsXML:
    """Tests for parse_parts_xml function."""

    def test_parse_valid_parts_file(self, sample_parts_xml: Path):
        """Test parsing a valid parts XML file."""
        parts = parse_parts_xml(sample_parts_xml)

        assert len(parts) == 3
        assert parts[0].no == "973c27"
        assert parts[0].color_id == 11
        assert parts[1].no == "3626cpb1234"
        assert parts[1].color_id == 90
        assert parts[2].no == "3001"
        assert parts[2].color_id is None  # No color specified

    def test_parse_empty_file(self, tmp_path: Path):
        """Test parsing an empty XML file."""
        empty_file = tmp_path / "empty.xml"
        empty_file.write_text('<?xml version="1.0"?><INVENTORY></INVENTORY>')

        parts = parse_parts_xml(empty_file)
        assert parts == []

    def test_parse_invalid_xml(self, tmp_path: Path):
        """Test parsing invalid XML raises ParseError."""
        bad_file = tmp_path / "bad.xml"
        bad_file.write_text("not valid xml <><>")

        with pytest.raises(ParseError):
            parse_parts_xml(bad_file)

    def test_parse_nonexistent_file(self, tmp_path: Path):
        """Test parsing nonexistent file raises ParseError."""
        with pytest.raises(ParseError):
            parse_parts_xml(tmp_path / "nonexistent.xml")

    def test_filters_non_part_items(self, tmp_path: Path):
        """Test that non-part items are filtered out."""
        xml_content = '''<?xml version="1.0"?>
        <INVENTORY>
            <ITEM>
                <ITEMTYPE>P</ITEMTYPE>
                <ITEMID>3001</ITEMID>
            </ITEM>
            <ITEM>
                <ITEMTYPE>M</ITEMTYPE>
                <ITEMID>sw0001</ITEMID>
            </ITEM>
            <ITEM>
                <ITEMTYPE>S</ITEMTYPE>
                <ITEMID>75192</ITEMID>
            </ITEM>
        </INVENTORY>
        '''
        xml_file = tmp_path / "mixed.xml"
        xml_file.write_text(xml_content)

        parts = parse_parts_xml(xml_file)
        assert len(parts) == 1
        assert parts[0].no == "3001"


class TestParseInventoryXML:
    """Tests for parse_inventory_xml function."""

    def test_parse_valid_inventory_file(self, sample_inventory_xml: Path):
        """Test parsing a valid inventory XML file."""
        inventory = parse_inventory_xml(sample_inventory_xml)

        assert len(inventory) == 4
        assert inventory[0].part_no == "973c27"
        assert inventory[0].color_id == 11
        assert inventory[0].quantity == 5
        assert inventory[0].remarks == "Bin A1"

    def test_handles_missing_optional_fields(self, tmp_path: Path):
        """Test that missing COLOR, MINQTY, REMARKS are handled."""
        xml_content = '''<?xml version="1.0"?>
        <INVENTORY>
            <ITEM><ITEMID>3001</ITEMID></ITEM>
        </INVENTORY>
        '''
        xml_file = tmp_path / "minimal.xml"
        xml_file.write_text(xml_content)

        inventory = parse_inventory_xml(xml_file)

        assert len(inventory) == 1
        assert inventory[0].part_no == "3001"
        assert inventory[0].color_id is None
        assert inventory[0].quantity == 1
        assert inventory[0].remarks == "N/A"

    def test_parse_invalid_xml(self, tmp_path: Path):
        """Test parsing invalid XML raises ParseError."""
        bad_file = tmp_path / "bad.xml"
        bad_file.write_text("<<<invalid>>>")

        with pytest.raises(ParseError):
            parse_inventory_xml(bad_file)

    def test_handles_empty_remarks(self, tmp_path: Path):
        """Test that empty REMARKS tag becomes 'N/A'."""
        xml_content = '''<?xml version="1.0"?>
        <INVENTORY>
            <ITEM>
                <ITEMID>3001</ITEMID>
                <REMARKS></REMARKS>
            </ITEM>
        </INVENTORY>
        '''
        xml_file = tmp_path / "empty_remarks.xml"
        xml_file.write_text(xml_content)

        inventory = parse_inventory_xml(xml_file)
        assert inventory[0].remarks == "N/A"
