"""Custom exceptions for Fig Finder."""


class FigFinderError(Exception):
    """Base exception for all FigFinder errors."""

    pass


class ConfigError(FigFinderError):
    """Configuration is missing or invalid."""

    pass


class APIError(FigFinderError):
    """BrickLink API request failed."""

    pass


class OfflineError(APIError):
    """BrickLink API is not reachable."""

    pass


class ParseError(FigFinderError):
    """XML parsing failed."""

    pass


class InventoryError(FigFinderError):
    """Error with inventory operations."""

    pass
