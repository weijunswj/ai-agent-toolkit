"""Map products carry the Maps UX rules in the generator's output.

A plain ask, "give me a design system for a web map dashboard", got the right map category and
layout but none of the Maps rows in ux-guidelines.csv: keyboard pan, visible attribution and the
rest appeared only as constraint names, or not at all in the markdown. The expected rows are read
from ux-guidelines.csv itself (with the csv module, not through the generator), so these tests keep
testing the same thing when the rows change.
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


def maps_rows():
    with (DATA_DIR / "ux-guidelines.csv").open("r", encoding="utf-8", newline="") as handle:
        return [row for row in csv.DictReader(handle) if row["Category"] == "Maps"]


class MapRulesTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(SCRIPTS_DIR))
        cls.design_system = importlib.import_module("design_system")

    def generate(self, query):
        return self.design_system.generate_design_system(query, "Map Test")

    def test_owner_sentence_carries_every_maps_row(self):
        result = self.generate("give me a design system for a web map dashboard")
        self.assertEqual(result["category"], "GIS / Web Map Dashboard")
        expected = [
            {"rule": row["Issue"], "do": row["Do"], "avoid": row["Don't"], "severity": row["Severity"]}
            for row in maps_rows()
        ]
        self.assertGreaterEqual(len(expected), 10)
        self.assertEqual(result["map_rules"], expected)

    def test_owner_sentence_markdown_names_keyboard_pan_attribution_and_ramps(self):
        markdown = self.design_system.format_markdown(self.generate("give me a design system for a web map dashboard"))
        self.assertIn("- Map rules:\n", markdown)
        for row in maps_rows():
            self.assertIn(f"  - {row['Issue']} ({row['Severity']}): {row['Do']}\n", markdown)
        self.assertIn("arrow keys pan", markdown)
        self.assertIn("attribution control visible on load", markdown)
        self.assertIn("colorblind-safe map schemes", markdown)

    def test_other_map_products_carry_the_maps_rows(self):
        # Each category's ui-reasoning rules ask for a geographic map (attribution, a charging,
        # tracking or listing map, or a map integration).
        for query, category in (
            ("satellite imagery viewer", "Earth Observation / Satellite Imagery Viewer"),
            ("EV charging station finder", "EV/Charging Ecosystem"),
            ("parcel delivery tracking app", "Logistics/Delivery"),
            ("real estate listings site", "Real Estate/Property"),
            ("conference landing page", "Conference / Symposium Landing Page"),
        ):
            with self.subTest(query=query):
                result = self.generate(query)
                self.assertEqual(result["category"], category)
                self.assertEqual([rule["rule"] for rule in result["map_rules"]], [row["Issue"] for row in maps_rows()])

    def test_a_map_named_in_the_categorys_own_row_carries_the_maps_rows(self):
        # These categories' Decision_Rules name no map, but their own ui-reasoning row does (a map
        # colour, a map/list toggle), so they carry the Maps rows too.
        for query, category in (
            ("ride hailing app", "Ride Hailing / Transportation"),
            ("parking finder app", "Parking Finder"),
            ("public transit guide", "Public Transit Guide"),
            ("running and cycling GPS app", "Running & Cycling GPS"),
            ("food delivery app", "Food Delivery / On-Demand"),
            ("local events discovery app", "Local Events & Discovery"),
            ("road trip planner", "Road Trip Planner"),
            ("autonomous drone fleet manager", "Autonomous Drone Fleet Manager"),
            ("classifieds buy sell site", "Classifieds / Buy-Sell"),
        ):
            with self.subTest(query=query):
                result = self.generate(query)
                self.assertEqual(result["category"], category)
                self.assertEqual([rule["rule"] for rule in result["map_rules"]], [row["Issue"] for row in maps_rows()])
                self.assertIn("- Map rules:\n", self.design_system.format_markdown(result))

    def test_map_only_counts_as_a_whole_word_of_the_row_and_not_a_seat_or_heat_map(self):
        names = self.design_system._names_a_map
        self.assertTrue(names("Brand primary + map neutral"))
        self.assertTrue(names("Photo-first cards + map/list toggle"))
        self.assertTrue(names("Tactical Green + Map Dark"))
        self.assertFalse(names("Event theme colors + seat map neutral"))
        self.assertFalse(names("Seat-map hover states"))
        self.assertFalse(names("Data-Dense Dashboard + Heat Map & Heatmap Style"))
        self.assertFalse(names("Timeline roadmap + sitemap footer"))

    def test_products_without_a_geographic_map_carry_none(self):
        # A seat map is a seating chart, not a tiled geographic map: no tile attribution or choropleths.
        # A heat map is a chart style, not a geographic map.
        for query in ("concert ticketing box office", "SaaS dashboard", "coffee shop website", "analytics dashboard"):
            with self.subTest(query=query):
                result = self.generate(query)
                self.assertEqual(result["map_rules"], [])
                self.assertNotIn("Map rules", self.design_system.format_markdown(result))

    def test_map_only_counts_as_a_whole_part_of_the_constraint_name(self):
        # Rules in ui-reasoning.csv's Decision_Rules shape: a roadmap or heatmap is no geographic map.
        asks = self.design_system._asks_for_a_map
        self.assertFalse(asks({"must_have": ["constraint:roadmap-view"], "if_dashboard": ["constraint:heatmap-legend"]}))
        self.assertTrue(asks({"if_mobile": ["constraint:map-bottom-sheet"]}))
        self.assertTrue(asks({"must_have": ["constraint:charging-map"]}))


if __name__ == "__main__":
    unittest.main()
