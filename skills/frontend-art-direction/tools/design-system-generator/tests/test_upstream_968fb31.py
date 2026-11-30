"""The data and search changes adopted from upstream ui-ux-pro-max at 968fb31.

The colour cases pick their hex codes from colors.csv itself (read here with the csv module, not
through core.py), so they keep testing the same thing when the palettes change.
"""

import csv
import importlib
import sys
import unittest
from pathlib import Path


sys.dont_write_bytecode = True
TOOL_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS_DIR = TOOL_ROOT / "scripts"
DATA_DIR = TOOL_ROOT / "data"
NOT_COLOURS = ("No", "Product Type", "Notes")


def read_rows(relative_path):
    with (DATA_DIR / relative_path).open("r", encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


class Upstream968fb31Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(SCRIPTS_DIR))
        cls.core = importlib.import_module("core")
        cls.design_system = importlib.import_module("design_system")
        cls.colors = read_rows("colors.csv")
        cls.colour_columns = [column for column in cls.colors[0] if column not in NOT_COLOURS]
        cls.notes = " ".join(row["Notes"] for row in cls.colors).lower()

    def holders(self, hex_code):
        """The rows (by No) whose colour columns hold hex_code, in file order."""
        wanted = hex_code.lower()
        return [row["No"] for row in self.colors if any(row[column].strip().lower() == wanted for column in self.colour_columns)]

    def colour_search(self, query, max_results=50):
        return self.core.search(query, domain="color", max_results=max_results)

    def primary_hex_in_no_notes(self):
        for row in self.colors:
            hex_code = row["Primary"].strip()
            if hex_code.lower() not in self.notes and self.holders(hex_code)[0] == row["No"]:
                return row, hex_code
        self.fail("no Primary hex free of Notes mentions in colors.csv")

    def test_01_a_primary_hex_finds_its_row_first(self):
        row, hex_code = self.primary_hex_in_no_notes()
        result = self.colour_search(hex_code, max_results=3)
        self.assertEqual("exact-color", result.get("match"))
        self.assertEqual(row["No"], result["results"][0]["No"])
        self.assertEqual(self.holders(hex_code)[:3], [found["No"] for found in result["results"]])

    def test_02_a_hex_held_outside_primary_finds_every_holder_and_no_notes_mention(self):
        primaries = {row["Primary"].strip().lower() for row in self.colors}
        mentioned = [
            hex_code for hex_code in sorted({row[column].strip() for row in self.colors for column in self.colour_columns})
            if hex_code.lower() not in primaries and hex_code.lower() in self.notes
        ]
        self.assertTrue(mentioned, "a non-Primary hex that some Notes mention")
        hex_code = mentioned[0]
        result = self.colour_search(hex_code)
        self.assertEqual("exact-color", result.get("match"))
        self.assertEqual(self.holders(hex_code), [found["No"] for found in result["results"]])

    def test_03_letter_case_does_not_matter(self):
        _, hex_code = self.primary_hex_in_no_notes()
        upper = [found["No"] for found in self.colour_search(hex_code.upper())["results"]]
        lower = [found["No"] for found in self.colour_search(hex_code.lower())["results"]]
        self.assertEqual(self.holders(hex_code), upper)
        self.assertEqual(upper, lower)

    def test_04_a_hex_no_palette_holds_finds_nothing_and_says_so(self):
        absent = "#0a0b0c"
        self.assertEqual([], self.holders(absent))
        self.assertNotIn(absent, self.notes)
        result = self.colour_search(absent)
        self.assertEqual(0, result["count"])
        self.assertEqual("no-exact-color", result.get("match"))

    def test_05_a_hex_in_the_query_routes_to_colour(self):
        self.assertEqual("color", self.core.detect_domain("dashboard #2563eb"))
        self.assertEqual("color", self.core.detect_domain("#fff"))
        self.assertEqual("color", self.core.search("#FFF")["domain"])
        # Not a hex code: a word joined to it, or too long.
        self.assertEqual("product", self.core.detect_domain("dashboard x#2563eb"))
        self.assertEqual("product", self.core.detect_domain("dashboard #2563eb0a9"))

    def test_06_other_colour_queries_keep_the_ranked_search(self):
        config = self.core.CSV_CONFIG["color"]
        for query in ["fintech", "#2563eb blue", "2563eb", "#25"]:
            result = self.colour_search(query, max_results=5)
            ranked = self.core._search_csv(self.core.DATA_DIR / config["file"], config["search_cols"], query, 5)
            self.assertEqual(ranked, result["results"], query)
            self.assertNotIn("match", result, query)

    def test_07_form_error_guidance_ranks(self):
        results = self.core.search("form error message", domain="ux", max_results=5)["results"]
        self.assertTrue(any(131 <= int(row["No"]) <= 141 for row in results), [row.get("Issue") for row in results])

    def test_08_map_guidance_ranks(self):
        results = self.core.search("web map attribution", domain="ux", max_results=5)["results"]
        self.assertIn("Maps", [row["Category"] for row in results])

    def test_09_gis_web_map_dashboard_is_a_product_type(self):
        result = self.core.search("GIS web map dashboard", domain="product", max_results=1)["results"]
        self.assertTrue(result)
        self.assertIn("GIS", result[0]["Product Type"])
        self.assertIn("GIS", self.design_system.generate_design_system("GIS web map dashboard", "Map Test")["category"])


if __name__ == "__main__":
    unittest.main()
