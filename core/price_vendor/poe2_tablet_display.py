"""Shared POE2 E/C/D display policy and paired tablet sample medians."""
from decimal import Decimal
from fractions import Fraction
import json
import math
import os
from pathlib import Path

UNITS = {'exalted': 'E', 'chaos': 'C', 'divine': 'D'}
# 物价单位默认采用简写 "abbr"（D / C / E），"cn"（神圣 / 崇高 / 混沌）仅保留历史解析兼容
UNITS_CN = {'exalted': '崇高', 'chaos': '混沌', 'divine': '神圣'}
UNIT_STYLE_CN = 'cn'
UNIT_STYLE_ABBR = 'abbr'
UNIT_STYLES = (UNIT_STYLE_CN, UNIT_STYLE_ABBR)
DEFAULT_UNIT_STYLE = UNIT_STYLE_ABBR
_UNIT_STYLE = DEFAULT_UNIT_STYLE
NOISE = Decimal('1e-9')


def normalize_unit_style(style):
    s = str(style or '').strip().lower()
    return s if s in UNIT_STYLES else None


def set_unit_style(style):
    global _UNIT_STYLE
    s = normalize_unit_style(style)
    if s:
        _UNIT_STYLE = s
    return _UNIT_STYLE


def get_unit_style():
    return _UNIT_STYLE


def resolve_unit_style(config_value=None, config_path=None):
    """解析生效单位风格：显式值 > config.json 的 price_unit_style > 默认 "abbr"（D/C/E）。"""
    s = normalize_unit_style(config_value)
    if s:
        return s
    candidates = []
    if config_path:
        candidates.append(Path(config_path))
    else:
        data_dir = (os.environ.get('POE2_DATA_DIR') or '').strip()
        if data_dir:
            candidates.append(Path(data_dir) / 'config.json')
        local_app = (os.environ.get('LOCALAPPDATA') or '').strip()
        if local_app:
            candidates.append(Path(local_app) / 'POE2-ToolBox' / 'config.json')
    for path in candidates:
        try:
            if path.is_file():
                data = json.loads(path.read_text(encoding='utf-8-sig'))
                s = normalize_unit_style((data or {}).get('price_unit_style'))
                if s:
                    return s
        except Exception:
            continue
    return DEFAULT_UNIT_STYLE


def unit_label(unit, style=None):
    s = normalize_unit_style(style) or _UNIT_STYLE
    return (UNITS_CN if s == UNIT_STYLE_CN else UNITS)[unit]


def percentile(values, fraction):
    ordered = sorted(values)
    position = Decimal(len(ordered) - 1) * fraction
    index = int(position)
    return ordered[index] + (ordered[min(index + 1, len(ordered) - 1)] - ordered[index]) * (position - index)


def market_anchors(pairs):
    if not pairs or any(min(pair) <= 0 for pair in pairs):
        raise ValueError('valid paired medians are required for the market anchors')
    highs = [max(pair) for pair in pairs]
    low = percentile(highs, Decimal('.75'))
    high = max(percentile(highs, Decimal('.95')), 2 * low)
    return low, high


def merge_threshold(high, anchors):
    low_anchor, high_anchor = anchors
    if low_anchor <= 0 or high_anchor <= low_anchor:
        raise ValueError('invalid tablet market anchors')
    progress = min(1, max(0, math.log(float(high / low_anchor)) / math.log(float(high_anchor / low_anchor))))
    return Decimal('.2') - Decimal('.1') * Decimal(str(progress))


def display_number(value):
    value = Fraction(value)
    if value <= 0:
        raise ValueError('positive price required')
    places = 2
    truncated = value.numerator * 100 // value.denominator
    while not truncated:
        places += 1
        truncated = value.numerator * 10 ** places // value.denominator
    digits = str(truncated).zfill(places + 1)
    return (digits[:-places] + '.' + digits[-places:]).rstrip('0').rstrip('.')


def choose_currency(value, rates, counts=None):
    # Prices and rates use the same reference unit; Fraction avoids rounding
    # during conversion and makes exact boundaries independent of precision.
    valid = {unit: Fraction(rates[unit]) for unit in UNITS
             if rates.get(unit, 0) > 0}
    if not valid:
        raise ValueError('valid display exchange rates are required')
    if 'chaos' in valid and (
        'exalted' in valid and valid['chaos'] <= valid['exalted']
        or 'divine' in valid and valid['chaos'] >= valid['divine']
    ):
        del valid['chaos']
    eligible = [unit for unit in valid if Fraction(value) >= valid[unit]]
    return (max(eligible, key=lambda unit: (valid[unit], unit)) if eligible
            else min(valid, key=lambda unit: (valid[unit], unit)))


def format_value(value, rates, style=None):
    unit = choose_currency(value, rates)
    return display_number(Fraction(value) / Fraction(rates[unit])) + unit_label(unit, style)


def format_pair(rare, magic, rates, anchors, counts=None, style=None):
    low, high = sorted((rare, magic))
    if low <= 0 or not low.is_finite() or not high.is_finite():
        raise ValueError('both tablet medians must be finite and positive')
    threshold = merge_threshold(high, anchors)
    merged = (high - low) / low <= threshold + NOISE
    values = [(Fraction(low) + Fraction(high)) / 2] if merged else [low, high]
    unit = choose_currency(values[0], rates)
    labels = [display_number(Fraction(value) / Fraction(rates[unit])) for value in values]
    if len(labels) == 2 and labels[0] == labels[1]:
        labels = labels[:1]
    return '~'.join(labels) + unit_label(unit, style), {
        'threshold': str(threshold), 'merged': merged, 'currency': unit,
        'low_anchor_divine': str(anchors[0]), 'high_anchor_divine': str(anchors[1]),
    }
