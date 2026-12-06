#!/usr/bin/env python3
"""Local design-system generator built from bundled CSV data."""

import argparse
import csv
import json
import re

from core import DATA_DIR, search


REASONING_FILE = "ui-reasoning.csv"
SEARCH_CONFIG = {
    "product": 1,
    "style": 3,
    "color": 2,
    "landing": 2,
    "typography": 2,
}

# Dense internal tools (upstream #633): an app-shell layout instead of a marketing landing
# pattern, and no glass or blur-heavy style over data tables.
# Upstream's internal-tool words, split in two (a Toolkit change): strong words always mean an
# internal tool; weak words also name products and topics ("game console store", "news dispatch
# newsletter"), so beside a public-site word they count only with a second weak word or a staff word.
_STRONG_INTERNAL_TOOL_MARKERS = (
    "admin", "back-office", "back office", "backoffice", "erp",
    "internal tool", "workbench", "control panel",
)
_WEAK_INTERNAL_TOOL_MARKERS = ("operations", "dispatch", "console")
_PUBLIC_SITE_MARKERS = (
    "store", "shop", "e-commerce", "ecommerce", "newsletter", "magazine", "blog", "news",
)
_STAFF_MARKERS = ("staff", "employee", "employees", "internal")
_LANDING_QUERY_MARKERS = (
    "landing", "landing page", "marketing", "homepage", "home page",
    "waitlist", "coming soon",
)
_BLUR_HEAVY_STYLE_MARKERS = (
    "glassmorphism", "liquid glass", "spatial ui", "frosted glass",
    "backdrop blur", "backdrop-blur", "optical glass",
)
_DENSE_APP_STYLE_PRIORITY = [
    "Data-Dense Dashboard",
    "Flat Design",
    "Minimalism & Swiss Style",
    "Real-Time Monitoring",
]
_LANDING_PATTERN_MARKERS = (
    "landing", "hero", "cta", "conversion", "funnel", "waitlist",
    "lead magnet", "webinar", "pricing",
)
_APP_SHELL_PATTERN = {
    "Pattern Name": "App Shell (Sidebar + Filterable Data Table + Detail Panel)",
    "Section Order": (
        "Sidebar / Top Navigation > Filter & Search Bar > KPI / Status Strip > "
        "Primary Data Table > Detail Panel"
    ),
    "Primary CTA Placement": "Toolbar action buttons (no marketing hero or trial CTA)",
    "Color Strategy": "High-contrast neutral surfaces, crisp 1px borders, semantic status badges",
    "Conversion Optimization": (
        "Internal application workflow: optimise for scan speed, keyboard navigation "
        "and data density rather than marketing conversion."
    ),
}


def _matched_phrases(text, markers):
    lower = (text or "").lower()
    return [marker for marker in markers if re.search(r"\b" + re.escape(marker) + r"\b", lower)]


def _matches_phrase(text, markers):
    return bool(_matched_phrases(text, markers))


def _query_wants_app_shell(query):
    """True when the query names an internal tool and does not ask for a landing page."""
    if _matches_phrase(query, _LANDING_QUERY_MARKERS):
        return False
    if _matches_phrase(query, _STRONG_INTERNAL_TOOL_MARKERS):
        return True
    weak = _matched_phrases(query, _WEAK_INTERNAL_TOOL_MARKERS)
    if not weak:
        return False
    plural_public = tuple(f"{marker}s" for marker in _PUBLIC_SITE_MARKERS)
    if not _matches_phrase(query, _PUBLIC_SITE_MARKERS + plural_public):
        return True
    return len(weak) > 1 or _matches_phrase(query, _STAFF_MARKERS)


def _style_is_blur_heavy(style):
    """True when a style row relies on glass or blur translucency, unsuited to dense tables."""
    if not style:
        return False
    haystack = " ".join(
        str(style.get(field, "") or "")
        for field in ("Style Category", "Style ID", "Keywords", "Effects & Animation")
    ).lower()
    return any(marker in haystack for marker in _BLUR_HEAVY_STYLE_MARKERS)


def _pattern_is_landing(pattern_row, fallback_name=""):
    """True when a landing.csv row (or the fallback name) describes a marketing structure."""
    row = pattern_row or {}
    haystack = f"{row.get('Pattern Name', fallback_name)} {row.get('Section Order', '')}".lower()
    return any(marker in haystack for marker in _LANDING_PATTERN_MARKERS)


def _load_reasoning():
    filepath = DATA_DIR / REASONING_FILE
    if not filepath.exists():
        return []
    with filepath.open("r", encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def _find_reasoning_rule(category, reasoning_rows):
    category_lower = category.lower()
    for row in reasoning_rows:
        candidate = row.get("UI_Category", "").lower()
        if candidate == category_lower:
            return row
    for row in reasoning_rows:
        candidate = row.get("UI_Category", "").lower()
        if candidate and (candidate in category_lower or category_lower in candidate):
            return row
    return {}


def _reasoning_for(category):
    rule = _find_reasoning_rule(category, _load_reasoning())
    if not rule:
        return {
            "pattern": "Hero + Features + CTA",
            "style_priority": ["Minimalism", "Flat Design"],
            "color_mood": "Professional",
            "typography_mood": "Clean",
            "key_effects": "Subtle hover transitions",
            "anti_patterns": "",
            "decision_rules": {},
            "severity": "MEDIUM",
        }

    try:
        decision_rules = json.loads(rule.get("Decision_Rules", "{}"))
    except json.JSONDecodeError:
        decision_rules = {}

    return {
        "pattern": rule.get("Recommended_Pattern", ""),
        "style_priority": [item.strip() for item in rule.get("Style_Priority", "").split("+") if item.strip()],
        "color_mood": rule.get("Color_Mood", ""),
        "typography_mood": rule.get("Typography_Mood", ""),
        "key_effects": rule.get("Key_Effects", ""),
        "anti_patterns": rule.get("Anti_Patterns", ""),
        "decision_rules": decision_rules,
        "severity": rule.get("Severity", "MEDIUM"),
    }


def _results(search_result):
    return search_result.get("results", [])


def _select_best_match(rows, priority_keywords=None, name_field="Style Category", exclude_blur=False):
    if not rows:
        return {}
    if exclude_blur:
        rows = [row for row in rows if not _style_is_blur_heavy(row)] or rows
    if not priority_keywords:
        return rows[0]

    scored = []
    for row in rows:
        text = " ".join(str(value) for value in row.values()).lower()
        score = 0
        for keyword in priority_keywords:
            keyword_lower = keyword.lower()
            if keyword_lower in row.get(name_field, "").lower():
                score += 10
            elif keyword_lower in text:
                score += 1
        scored.append((score, row))

    scored.sort(key=lambda item: item[0], reverse=True)
    return scored[0][1] if scored[0][0] > 0 else rows[0]


def _search_domains(query, style_priority):
    searches = {}
    for domain, max_results in SEARCH_CONFIG.items():
        domain_query = query
        if domain == "style" and style_priority:
            domain_query = f"{query} {' '.join(style_priority[:2])}"
        searches[domain] = search(domain_query, domain=domain, max_results=max_results)
    return searches


def generate_design_system(query, project_name=None):
    product_result = search(query, domain="product", max_results=1)
    product_rows = _results(product_result)
    category = product_rows[0].get("Product Type", "General") if product_rows else "General"

    reasoning = _reasoning_for(category)
    dense_app = _query_wants_app_shell(query)
    style_priority = list(reasoning.get("style_priority", []))
    if dense_app:
        # Keep the product's own non-blur priorities ahead of the dense-app fallbacks.
        style_priority = [
            name for name in style_priority if not _style_is_blur_heavy({"Style Category": name})
        ] + _DENSE_APP_STYLE_PRIORITY
    search_results = _search_domains(query, style_priority)
    search_results["product"] = product_result

    best_style = _select_best_match(
        _results(search_results["style"]),
        style_priority,
        name_field="Style Category",
        exclude_blur=dense_app,
    )
    best_color = _select_best_match(_results(search_results["color"]), [reasoning.get("color_mood", "")], "Product Type")
    best_landing = _select_best_match(_results(search_results["landing"]), [reasoning.get("pattern", "")], "Pattern Name")
    # With no landing row the output falls back to "Hero > Features > CTA", so an internal tool
    # takes the app shell then too (a Toolkit addition to upstream #633).
    if dense_app and (not best_landing or _pattern_is_landing(best_landing, reasoning.get("pattern", ""))):
        best_landing = _APP_SHELL_PATTERN
    best_typography = _select_best_match(
        _results(search_results["typography"]),
        [reasoning.get("typography_mood", "")],
        "Font Pairing Name",
    )

    style_effects = best_style.get("Effects & Animation", "")
    return {
        "project_name": project_name or query.title(),
        "query": query,
        "category": category,
        "pattern": {
            "name": best_landing.get("Pattern Name", reasoning.get("pattern", "Hero + Features + CTA")),
            "sections": best_landing.get("Section Order", "Hero > Features > CTA"),
            "cta_placement": best_landing.get("Primary CTA Placement", "Above fold"),
            "color_strategy": best_landing.get("Color Strategy", ""),
            "conversion": best_landing.get("Conversion Optimization", ""),
        },
        "style": {
            "name": best_style.get("Style Category", "Minimalism"),
            "type": best_style.get("Type", "General"),
            "keywords": best_style.get("Keywords", ""),
            "effects": style_effects or reasoning.get("key_effects", ""),
            "best_for": best_style.get("Best For", ""),
            "performance": best_style.get("Performance", ""),
            "accessibility": best_style.get("Accessibility", ""),
            "rtl_level": best_style.get("rtl_level", ""),
        },
        "colors": {
            "primary": best_color.get("Primary", "#2563EB"),
            "secondary": best_color.get("Secondary", "#3B82F6"),
            "accent": best_color.get("Accent", "#F97316"),
            "background": best_color.get("Background", "#F8FAFC"),
            "foreground": best_color.get("Foreground", "#1E293B"),
            "border": best_color.get("Border", ""),
            "notes": best_color.get("Notes", ""),
        },
        "typography": {
            "heading": best_typography.get("Heading Font", "Inter"),
            "body": best_typography.get("Body Font", "Inter"),
            "mood": best_typography.get("Mood/Style Keywords", reasoning.get("typography_mood", "")),
            "best_for": best_typography.get("Best For", ""),
            "google_fonts_url": best_typography.get("Google Fonts URL", ""),
            "css_import": best_typography.get("CSS Import", ""),
        },
        "anti_patterns": reasoning.get("anti_patterns", ""),
        "decision_rules": reasoning.get("decision_rules", {}),
        "severity": reasoning.get("severity", "MEDIUM"),
    }


def format_markdown(design_system):
    pattern = design_system["pattern"]
    style = design_system["style"]
    colors = design_system["colors"]
    typography = design_system["typography"]

    lines = [
        f"# Design System: {design_system['project_name']}",
        "",
        f"- Category: {design_system['category']}",
        f"- Pattern: {pattern['name']}",
        f"- Sections: {pattern['sections']}",
        f"- Style: {style['name']}",
        f"- Effects: {style['effects']}",
        f"- Primary color: {colors['primary']}",
        f"- Accent color: {colors['accent']}",
        f"- Typography: {typography['heading']} / {typography['body']}",
    ]
    if style.get("rtl_level"):
        lines.append(f"- Right-to-left support: {style['rtl_level']}")
    if design_system.get("anti_patterns"):
        lines.append(f"- Avoid: {design_system['anti_patterns']}")
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description="Search local CSV data and generate a design-system recommendation.")
    parser.add_argument("query", help="Design context, such as 'SaaS dashboard'.")
    parser.add_argument("--project-name", "-p", default=None, help="Optional project name for the result.")
    parser.add_argument("--format", "-f", choices=["json", "markdown"], default="json", help="Print format.")
    args = parser.parse_args(argv)

    result = generate_design_system(args.query, args.project_name)
    if args.format == "markdown":
        print(format_markdown(result), end="")
    else:
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
