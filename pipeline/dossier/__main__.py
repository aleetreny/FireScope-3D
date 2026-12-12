"""Extract a single Dossier from a built store."""

import argparse
import json
from pathlib import Path

from . import DEFAULT_STORE, extract


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("id")
    parser.add_argument("--year", type=int, help="Required for numeric GlobFire IDs")
    parser.add_argument("--web", type=Path, default=DEFAULT_STORE)
    parser.add_argument("--verify", action="store_true", help="Check the shard against the store manifest")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    try:
        obj = extract(args.id, args.year, args.web, args.verify)
    except KeyError:
        parser.error("Record unavailable in this store or year.")
    except (ValueError, OSError) as e:
        parser.error(str(e))
    output = json.dumps(obj, ensure_ascii=False, allow_nan=False, indent=2)
    if args.out:
        args.out.write_text(output + "\n", encoding="utf-8")
    else:
        print(output)


if __name__ == "__main__":
    main()
