"""Price operations and compatibility entry for existing launchers."""
from __future__ import annotations

import argparse
from pathlib import Path
import sys

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from core import price_engine


def sync(game: Path, args: argparse.Namespace, paths: dict) -> dict:
    def check_market(price):
        if price.get("mode") != "online" or not price.get("prices_csv_sha256"):
            raise RuntimeError("未取得完整在线行情，保留现有标价。")

    result = price_engine.update_daily_prices(
        game, **paths, prices_only=True, proxy=args.proxy, no_proxy=args.no_proxy,
        before_write=check_market,
    )
    if result.get("status") != "ok":
        raise RuntimeError(result.get("online_error") or result.get("reason") or "未取得可用行情")
    return result


def clear(game, paths):
    return price_engine.clear_price_layer_only(
        game, prices_only=True, cache_root=paths["cache_root"], backup_root=paths["backup_root"],
    )


def main(argv=None):
    from core.cli import main as toolbox_main
    return toolbox_main(argv)


if __name__ == "__main__":
    raise SystemExit(main())
