"""Adds new and changed documents to the chemistry knowledge base and drops removed ones.

Run from the project folder:  ai-service/.venv/bin/python chemistry/scripts/index_documents.py
"""

import sys

from _common import run

if __name__ == "__main__":
    sys.exit(run(rebuild=False))
