"""Adds new and changed documents to the chemistry knowledge base and drops removed ones.

Run from the project folder:  ai-service/.venv/bin/python chemistry/scripts/update_knowledge_base.py
"""

import sys

from _common import run

if __name__ == "__main__":
    sys.exit(run(rebuild=False))
