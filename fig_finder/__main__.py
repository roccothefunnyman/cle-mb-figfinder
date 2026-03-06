"""Entry point for python -m fig_finder."""

import sys

from .cli import main

if __name__ == "__main__":
    sys.exit(main())
