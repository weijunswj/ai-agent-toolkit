"""The dense internal-tool fix adopted from upstream ui-ux-pro-max (#633), reviewed through 9b553f6.

An internal tool (admin, back-office, dispatch, ERP, console) gets an app-shell layout instead of a
marketing landing pattern, and never a glass or blur-heavy style. Landing-page asks and other
dashboards keep their old result.
"""

import importlib
import sys
import unittest
from pathlib import Path


sys.dont_write_bytecode = True
TOOL_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = TOOL_ROOT / "scripts"
APP_SHELL = "App Shell (Sidebar + Filterable Data Table + Detail Panel)"
BLUR_WORDS = ("glass", "blur", "spatial ui")


class Upstream9b553f6Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(SCRIPTS_DIR))
        cls.design_system = importlib.import_module("design_system")

    def generate(self, query):
        return self.design_system.generate_design_system(query)

    def assert_no_blur(self, result):
        style = " ".join(str(result["style"].get(field, "")) for field in ("name", "keywords", "effects")).lower()
        for word in BLUR_WORDS:
            self.assertNotIn(word, style, f"blur-heavy style picked: {result['style']['name']}")

    def test_internal_tools_get_the_app_shell_pattern(self):
        # "fintech admin panel" finds no landing row, so it used to fall back to Hero > Features > CTA.
        for query in ("admin dashboard for dispatch operations", "internal tool back-office ERP console", "fintech admin panel"):
            with self.subTest(query=query):
                pattern = self.generate(query)["pattern"]
                self.assertEqual(pattern["name"], APP_SHELL)
                self.assertNotIn("Hero", pattern["sections"])
                self.assertTrue(pattern["cta_placement"].startswith("Toolbar action buttons"))

    def test_internal_tools_never_get_a_blur_heavy_style(self):
        for query in ("liquid glass operations workbench", "spatial ui internal tool"):
            with self.subTest(query=query):
                self.assert_no_blur(self.generate(query))

    def test_markdown_shows_the_app_shell_sections(self):
        text = self.design_system.format_markdown(self.generate("admin dashboard for dispatch operations"))
        self.assertIn(f"- Pattern: {APP_SHELL}", text)
        self.assertIn("- Sections: Sidebar / Top Navigation > Filter & Search Bar", text)

    def test_landing_page_asks_keep_a_landing_pattern(self):
        pattern = self.generate("admin dashboard landing page")["pattern"]
        self.assertNotEqual(pattern["name"], APP_SHELL)

    def test_other_dashboards_and_word_parts_are_unchanged(self):
        # "dashboard" alone is not an internal-tool word, and markers match whole words only:
        # "interpretive" holds "erp" and "administration" holds "admin".
        for query in ("SaaS analytics dashboard", "interpretive dance studio", "school administration blog"):
            with self.subTest(query=query):
                self.assertNotEqual(self.generate(query)["pattern"]["name"], APP_SHELL)

    def test_public_sites_with_a_weak_tool_word_keep_their_pattern(self):
        # "console", "dispatch" and "operations" also name products and topics; next to a shop,
        # newsletter or blog word they do not make an internal tool.
        for query in ("video game console online store", "Xbox console accessories store", "news dispatch newsletter",
                      "restaurant operations blog", "operations magazine", "console shop for retro games",
                      "retro game console e-commerce shop", "The Dispatch magazine"):
            with self.subTest(query=query):
                self.assertFalse(self.design_system._query_wants_app_shell(query))
                self.assertNotEqual(self.generate(query)["pattern"]["name"], APP_SHELL)

    def test_tool_words_still_win_where_the_tool_is_internal(self):
        # A strong word always counts; a weak word counts beside a shop word when a second weak
        # word or a staff word says the tool is for the business itself.
        for query in ("store operations console for staff", "admin panel for an online store",
                      "dispatch console for delivery drivers", "warehouse operations dashboard",
                      "news dispatch console for editors and staff", "operations console", "ERP for a shoe shop"):
            with self.subTest(query=query):
                self.assertTrue(self.design_system._query_wants_app_shell(query))
                self.assertEqual(self.generate(query)["pattern"]["name"], APP_SHELL)

    def test_blur_heavy_style_check_reads_the_style_row(self):
        heavy = self.design_system._style_is_blur_heavy
        self.assertTrue(heavy({"Style Category": "Glassmorphism"}))
        self.assertTrue(heavy({"Style Category": "Soft Surfaces", "Style ID": "glassmorphism"}), "upstream reads Style ID too")
        self.assertTrue(heavy({"Style Category": "Soft UI", "Effects & Animation": "backdrop-filter, backdrop blur 10px"}))
        self.assertFalse(heavy({"Style Category": "Data-Dense Dashboard", "Keywords": "tables, KPIs"}))
        self.assertFalse(heavy({}))


if __name__ == "__main__":
    unittest.main()
