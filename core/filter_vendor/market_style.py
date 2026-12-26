"""NeverSink category colors for both unpriced and market-ranked labels."""


def rgb(token):
    return tuple(map(int, token.split()[:3]))


def rank_map(ctx, cfg):
    th = cfg["price_thresholds"]
    dc = ctx["divine_chaos"]
    limits = (th["t3_mid_chaos"], th["t2_chaos"], th["t1_chaos"],
              dc * th["t0_divine"], dc * th["t0_mega_divine"])
    values = {name: item["chaos"] for name, item in ctx["by_en"].items()}
    # Market providers omit the three quote currencies.
    values.update({"Divine Orb": dc, "Chaos Orb": 1, "Exalted Orb": 1 / ctx["chaos_exalted"]})
    return {name: sum(v >= bound for bound in limits) for name, v in values.items()}


def styled(key, base, rank):
    """Keep category fills at ordinary prices and highlight high-value drops."""
    if rank is None or key.startswith("t4_gold"):
        return base
    if rank >= 4:
        return dict(base, text="207 16 29", border="241 32 40", bg="255 255 255 255", beam="Red")
    if rank == 3:
        return dict(base, border="204 52 27", beam="Orange Temp")
    return base
