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
# Upstream matches single words, but its words also name products, trades and publications
# ("game console retailer", "Columbus Dispatch newspaper", "ERP consulting firm"). A Toolkit change
# reads the head noun of the main phrase (its last word before "for", "about", "of", a comma and
# similar, after any trailing design words such as "UI" or "template") instead:
# "store operations dashboard" is a dashboard, "woodworking workbench store" is a store. When other words
# follow a tool phrase, it reads the phrase up to its tool noun (or a console with a second tool word)
# unless a site word follows or a content piece ends the query ("admin dashboard sidebar" is a dashboard,
# "admin dashboard theme shop" is a shop, "admin dashboard buying guide" is a guide).
_ALWAYS_INTERNAL_TOOL_PHRASES = ("internal tool", "internal tools", "back-office", "back office", "backoffice")
# A tool in its own right when it heads the phrase ("ERP for a shoe shop", "claims workbench").
_SYSTEM_HEAD_WORDS = ("admin", "erp", "workbench")
# Name a tool only beside a second tool word or a staff or workplace word ("operations console",
# "shop console for managers", "warehouse dispatch"); alone they also name products ("PlayStation console").
_TOPIC_HEAD_WORDS = ("operations", "dispatch", "console")
# Tool nouns: a tool when an internal-tool word is in the query ("machine shop dispatch board"); a
# "console" away from the noun needs a staff or workplace word too ("console warranty lookup tool").
_TOOL_HEAD_WORDS = (
    "dashboard", "panel", "system", "software", "tool", "portal", "app", "application",
    "interface", "backend", "board", "screen", "center", "centre", "platform", "hub", "area",
    "suite", "workspace", "module",
)
# These also name job boards, TV screens, venues and consumer platforms, so they need a tool word
# right before them ("dispatch board", "operations center", "ERP platform", "admin area").
_ADJACENT_ONLY_HEAD_WORDS = ("board", "screen", "center", "centre", "platform", "hub", "area")
# Apps and portals are also consumer products ("game console shop app"): they need a tool word right
# before them, or a tool word and a staff or workplace word ("dispatch app for field technicians").
_APP_HEAD_WORDS = ("app", "application", "portal")
# Words that may sit between that tool word and the head ("admin status board", "IT admin web app").
_ADJACENT_SKIP_WORDS = ("control", "command", "status", "web", "mobile", "desktop", "saas")
# Design words that trail the noun and are dropped before reading it ("admin dashboard UI").
_TRAILING_DESIGN_WORDS = (
    "ui", "ux", "design", "designs", "redesign", "template", "templates", "theme", "themes", "mode",
    "dark", "light", "style", "styles", "layout", "layouts", "mockup", "mockups", "wireframe",
    "wireframes", "kit", "concept", "concepts", "prototype", "minimal", "minimalist", "modern", "clean",
    "professional", "page", "pages", "view", "views", "built", "designed", "made", "version", "responsive",
)
# Site and business words: anywhere after a tool phrase they name what the query is ("admin panel blog
# website"). Any word on none of these lists is read as part of the tool ("admin dashboard sidebar").
_SITE_NOUNS = (
    "site", "website", "webpage", "storefront", "marketplace", "company", "firm", "agency",
    "consultancy", "consulting", "startup", "studio", "reseller",
    "blog", "podcast", "newsletter", "magazine", "academy", "school", "tutorial",
    "ebook", "author", "conference", "meetup", "webinar", "forum",
    "portfolio", "gallery", "showcase", "museum", "charity", "career",
)
# Site words that also name what a tool manages ("admin panel product catalog", "admin panel job queue"):
# they name the query only as its last word ("admin dashboard theme shop").
_OBJECT_SITE_NOUNS = (
    "store", "shop", "product", "listing", "job", "event", "service", "review", "partner", "vendor",
    "course", "class", "book", "channel", "community", "directory", "news", "brand", "business", "series",
)
# Content pieces: as the last word, and singular, they name the query ("admin dashboard buying guide");
# plural or followed by other words, they are what a tool manages ("admin panel guides", "article editor").
_CONTENT_NOUNS = (
    "guide", "article", "comparison", "roundup", "recap", "walkthrough", "whitepaper", "explainer",
    "giveaway", "story", "video", "study", "sheet", "tip", "trick",
    "sale", "deal", "seller", "freelancer", "bundle",
)
_INTERNAL_TOOL_WORDS = _SYSTEM_HEAD_WORDS + _TOPIC_HEAD_WORDS
_HEAD_VOCABULARY = _INTERNAL_TOOL_WORDS + _TOOL_HEAD_WORDS
_STAFF_AND_WORKPLACE_MARKERS = (
    "staff", "employee", "employees", "internal", "team", "teams", "manager", "managers",
    "editor", "editors", "driver", "drivers", "agent", "agents", "operator", "operators",
    "dispatcher", "dispatchers", "courier", "couriers", "technician", "technicians",
    "warehouse", "warehouses", "newsroom", "fleet", "depot", "logistics",
    "developer", "developers", "devops", "ops", "cloud", "server", "network",
)
# Words that make a console a game console ("game console app"); "Black Ops" and "Spec Ops" are game titles.
# "switch" is left out: it also names a network switch; "genesis", "vita" and "nes" too, as they also
# start company and product names ("Genesis billing console app").
_GAMING_WORDS = (
    "game", "games", "gaming", "gamer", "gamers", "retro", "handheld", "xbox", "playstation",
    "ps4", "ps5", "nintendo", "esports", "arcade", "wii", "gamecube", "gameboy", "videogame",
    "videogames", "sega", "atari", "steam deck", "play station", "ps vita", "n64",
    "snes", "dreamcast", "ouya", "neo geo",
    "black ops", "spec ops", "black-ops", "spec-ops", "blackops", "specops",
)
# "retro" or "arcade" describing the look is a design word, not a game ("console app with a retro look").
# "PSP" and "3DS" also name a payment service provider and 3-D Secure: gaming only right before console.
_GAMING_BEFORE_CONSOLE = re.compile(r"\b(?:psp|3ds)(?: xl)?[ -]console\b")
_GAMING_LOOK = re.compile(r"\b(?:retro|arcade)[ -](?:look|style|styled|theme|themed|feel|aesthetic|vibe)s?\b")
# Staff and department words after a name-cased tool word say it is a department ("the Operations team",
# "the Dispatch office").
_DEPARTMENT_FOLLOWERS = _STAFF_AND_WORKPLACE_MARKERS + (
    "department", "departments", "division", "divisions", "office", "offices", "unit", "units",
    "crew", "crews", "desk",
)
# Publication words after a name-cased tool word say it is a name ("the Dispatch newspaper", "Dispatch readers").
_PUBLICATION_WORDS = (
    "newspaper", "newspapers", "paper", "magazine", "gazette", "journal", "times", "herald", "tribune",
    "post", "press", "daily", "weekly", "chronicle", "digest", "news", "readers", "subscribers",
)
# Records a tool keeps: after a site word they say the site is what the tool manages ("admin panel blog posts").
_RECORD_NOUNS = (
    "posts", "comments", "drafts", "entries", "submissions", "subscribers", "members", "users",
    "accounts", "students", "attendees", "registrations", "enrolments", "enrollments", "episodes",
    "uploads", "images", "files", "orders", "invoices", "payments", "reports", "tickets", "threads",
    "messages", "campaigns", "projects", "records", "approvals", "timesheets", "bookings", "signups",
)
_MAIN_PHRASE_ENDS = (
    "for", "about", "with", "to", "in", "on", "at", "by", "from", "that", "which", "where",
    "using", "via", "of",
)
_LANDING_QUERY_MARKERS = (
    "landing", "landing page", "marketing", "homepage", "home page",
    "waitlist", "coming soon",
)
_BLUR_HEAVY_STYLE_MARKERS = (
    "glassmorphism", "liquid glass", "spatial ui", "frosted glass",
    "backdrop blur", "backdrop-blur", "optical glass",
)
# How many ranked styles an internal tool's search looks through before dropping glass and blur ones.
_STYLE_SEARCH_POOL = 100
_DENSE_APP_STYLE_PRIORITY = [
    "Data-Dense Dashboard",
    "Flat Design",
    "Minimalism & Swiss Style",
    "Real-Time Monitoring",
]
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


def _words(text):
    return re.findall(r"[a-z0-9]+", (text or "").lower())


def _singular(word):
    """The word, or its singular when that is a tool word ("dashboards", "workbenches")."""
    for suffix in ("es", "s"):
        if word.endswith(suffix) and word[: -len(suffix)] in _HEAD_VOCABULARY:
            return word[: -len(suffix)]
    return word


def _main_phrase_words(query):
    """The query's words before the first comma, "for", "about" and similar, without trailing design
    words: "ERP for a shoe shop" -> ["erp"], "admin dashboard UI" -> ["admin", "dashboard"]."""
    words, joined = [], set()
    for chunk in re.findall(r"[a-z0-9]+(?:-[a-z0-9]+)*", (query or "").split(",", 1)[0].lower()):
        parts = chunk.split("-")
        if len(parts) > 1:
            joined.update(range(len(words), len(words) + len(parts)))
        words.extend(parts)
    # A first word, or one inside a hyphenated word, never ends the phrase ("an in-house admin dashboard").
    for index, word in enumerate(words):
        if index > 0 and index not in joined and word in _MAIN_PHRASE_ENDS:
            words = words[:index]
            break
    while words and words[-1] in _TRAILING_DESIGN_WORDS:
        words = words[:-1]
    return words


def _tool_word_before_head(words):
    """True when a tool word stands right before the head, skipping words like "status" or "web"."""
    index = len(words) - 2
    while index >= 0 and words[index] in _ADJACENT_SKIP_WORDS:
        index -= 1
    return index >= 0 and _singular(words[index]) in _INTERNAL_TOOL_WORDS


def _is_listed_noun(word, nouns):
    """True for a listed word or its plural ("stores", "agencies")."""
    if word in nouns:
        return True
    if word.endswith("ies"):
        return word[:-3] + "y" in nouns
    return word.endswith("s") and (word[:-1] in nouns or word[:-2] in nouns)


def _tool_word_is_a_name(tokens, index):
    """True when the token at index is a tool word written as a publication or brand name: name-cased, not
    the first word, no department word after it, and "the" before it, a capitalised word beside it or a
    publication word after it (past an "and"). "the Dispatch newspaper", "Columbus Dispatch" and "Dispatch
    and Gazette readers" are names; "managers in Operations" and "Admin and Finance staff" are departments."""
    token = tokens[index]
    if index == 0 or not (token[0].isupper() and token[1:].islower()) or token.lower() == "console":
        return False
    lowered = [word.lower() for word in tokens] + ["", ""]
    if _singular(lowered[index]) not in _INTERNAL_TOOL_WORDS or lowered[index + 1] in _DEPARTMENT_FOLLOWERS:
        return False
    stops = _MAIN_PHRASE_ENDS + ("the", "and")
    neighbours = (tokens[index - 1], tokens[index + 1] if index + 1 < len(tokens) else "")
    if lowered[index - 1] == "the" or any(word[:1].isupper() and word.lower() not in stops for word in neighbours):
        return True
    after = lowered[index + 2] if lowered[index + 1] == "and" else lowered[index + 1]
    return after in _PUBLICATION_WORDS


def _phrase_names_a_tool(words, query):
    """True when the main phrase's head (its last word) names an internal tool."""
    head = _singular(words[-1])
    if head in _SYSTEM_HEAD_WORDS:
        return True
    query_words = [_singular(word) for word in _words(query)]
    control_panel = _matches_phrase(query, ("control panel", "control panels"))
    tool_words = sum(word in _INTERNAL_TOOL_WORDS for word in query_words) + control_panel
    staff = _matches_phrase(query, _STAFF_AND_WORKPLACE_MARKERS)
    if head in _TOPIC_HEAD_WORDS:
        # The head counts itself, so a second tool word makes two.
        return tool_words > 1 or staff
    if head in _ADJACENT_ONLY_HEAD_WORDS:
        return _tool_word_before_head(words)
    # "console" also names a game console ("console warranty lookup tool", "game console app"): right
    # before an app, past words like "web" or "mobile", it counts unless a gaming word is in the query,
    # and then only with another tool word or a staff or workplace word; away from the head it counts
    # for a tool noun only with a staff or workplace word, and never for an app.
    other_tool_words = sum(word in _INTERNAL_TOOL_WORDS and word != "console" for word in query_words) + control_panel
    if _tool_word_before_head(words):
        before = len(words) - 2
        while words[before] in _ADJACENT_SKIP_WORDS:
            before -= 1
        if head in _APP_HEAD_WORDS and _singular(words[before]) == "console":
            unlooked = _GAMING_LOOK.sub(" ", (query or "").lower())
            if not (_matches_phrase(unlooked, _GAMING_WORDS) or _GAMING_BEFORE_CONSOLE.search(unlooked)):
                return True
            # A game title holds "ops" ("Black Ops console app"): it is no staff word there.
            unplayed = re.sub(r"\b(?:black|spec)[ -]ops\b", " ", (query or "").lower())
            return other_tool_words > 0 or _matches_phrase(unplayed, _STAFF_AND_WORKPLACE_MARKERS)
        return head in _TOOL_HEAD_WORDS
    if head in _APP_HEAD_WORDS:
        # A tool word written as a name ("for the Dispatch newspaper") is no tool word; a capitalised
        # department ("for the Operations team", "for managers in Operations") still is.
        tokens = re.findall(r"[A-Za-z0-9]+", query or "")
        named = sum(_tool_word_is_a_name(tokens, index) for index in range(len(tokens)))
        return other_tool_words - named > 0 and staff
    if head in _TOOL_HEAD_WORDS:
        return other_tool_words > 0 or (tool_words > 0 and staff)
    return False


def _query_wants_app_shell(query):
    """True when the query names an internal tool and does not ask for a landing page."""
    if _matches_phrase(query, _LANDING_QUERY_MARKERS):
        return False
    if _matches_phrase(query, _ALWAYS_INTERNAL_TOOL_PHRASES):
        return True
    words = _main_phrase_words(query)
    if not words:
        return False
    if _phrase_names_a_tool(words, query):
        return True
    # Other words may follow a tool phrase ("admin dashboard sidebar", "admin panel Bootstrap"): read the
    # phrase up to its last tool noun instead, unless a site or business word follows that noun
    # ("admin panel plugin store website") or ends the query ("admin dashboard theme shop"), or the
    # query ends in a content piece ("admin dashboard setup guide").
    if _is_listed_noun(words[-1], _OBJECT_SITE_NOUNS) or words[-1] in _CONTENT_NOUNS:
        return False
    for end in range(len(words) - 1, 0, -1):
        # A site word before the records a tool keeps is what the tool manages ("admin panel blog posts").
        if _is_listed_noun(words[end], _SITE_NOUNS) and not (end < len(words) - 1 and words[-1] in _RECORD_NOUNS):
            return False
        anchor = _singular(words[end - 1])
        if anchor in _TOOL_HEAD_WORDS and _phrase_names_a_tool(words[:end], query):
            return True
        # A console, operations or dispatch with a second tool word before it ends a tool phrase too
        # ("admin console sidebar navigation").
        if anchor in _TOPIC_HEAD_WORDS and sum(_singular(word) in _INTERNAL_TOOL_WORDS for word in words[:end]) > 1:
            return True
    return False


def _style_is_blur_heavy(style):
    """True when a style row relies on glass or blur translucency, unsuited to dense tables."""
    if not style:
        return False
    haystack = " ".join(
        str(style.get(field, "") or "")
        for field in ("Style Category", "Style ID", "Keywords", "Effects & Animation")
    ).lower()
    return any(marker in haystack for marker in _BLUR_HEAVY_STYLE_MARKERS)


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


def _select_best_match(rows, priority_keywords=None, name_field="Style Category"):
    if not rows:
        return {}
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


def _search_domains(query, style_priority, dense_app=False):
    searches = {}
    for domain, max_results in SEARCH_CONFIG.items():
        domain_query = query
        if domain == "style" and style_priority:
            domain_query = f"{query} {' '.join(style_priority[:2])}"
        if domain == "style" and dense_app:
            searches[domain] = _search_styles_without_blur(domain_query, max_results)
        else:
            searches[domain] = search(domain_query, domain=domain, max_results=max_results)
    return searches


def _search_styles_without_blur(domain_query, max_results):
    """The top style results once glass and blur styles are dropped, so three glass styles ranked first
    cannot fill the shortlist; the glass styles stay only when every ranked style is one."""
    found = search(domain_query, domain="style", max_results=_STYLE_SEARCH_POOL)
    rows = _results(found)
    kept = [row for row in rows if not _style_is_blur_heavy(row)] or rows
    return {**found, "results": kept[:max_results], "count": len(kept[:max_results])}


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
    search_results = _search_domains(query, style_priority, dense_app)
    search_results["product"] = product_result

    best_style = _select_best_match(
        _results(search_results["style"]),
        style_priority,
        name_field="Style Category",
    )
    best_color = _select_best_match(_results(search_results["color"]), [reasoning.get("color_mood", "")], "Product Type")
    best_landing = _select_best_match(_results(search_results["landing"]), [reasoning.get("pattern", "")], "Pattern Name")
    # Every landing.csv row is a public page structure, and with no row the output falls back to
    # "Hero > Features > CTA", so an internal tool always takes the app shell (a Toolkit change: the
    # upstream #633 port swapped only rows with landing words, which kept "Horizontal Scroll Journey").
    if dense_app:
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
