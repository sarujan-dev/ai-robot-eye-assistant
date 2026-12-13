"""Rebuilds the chemistry knowledge base from scratch (all documents extracted and embedded again).

Run from the project folder:  ai-service/.venv/bin/python chemistry/scripts/rebuild_index.py
"""

import sys

from _common import run

if __name__ == "__main__":
    sys.exit(run(rebuild=True))
