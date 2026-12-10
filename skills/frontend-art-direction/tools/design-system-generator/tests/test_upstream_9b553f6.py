"""The dense internal-tool fix adopted from upstream ui-ux-pro-max (#633), reviewed through 9b553f6.

An internal tool (admin, back-office, dispatch, ERP, console) gets an app-shell layout instead of a
marketing landing pattern, and never a glass or blur-heavy style; so does any dashboard that heads the
query. Landing-page asks and ordinary sites that only mention a tool word keep their old result.
"""

import csv
import importlib
import sys
import unittest
from pathlib import Path
from unittest import mock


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

    def test_word_parts_are_unchanged(self):
        # Markers match whole words only: "interpretive" holds "erp" and "administration" holds "admin".
        for query in ("interpretive dance studio", "school administration blog"):
            with self.subTest(query=query):
                self.assertNotEqual(self.generate(query)["pattern"]["name"], APP_SHELL)

    def test_a_dashboard_heading_the_whole_phrase_gets_the_app_shell(self):
        # A dashboard is an application whoever it is for, with no other tool word (owner decision on
        # ordinary dashboards: main gave these a marketing landing pattern).
        self.assert_reading((
            "web map dashboard", "SaaS dashboard", "analytics dashboard", "SaaS analytics dashboard",
            "energy usage dashboard for homeowners", "GIS web map dashboard for flood risk",
        ), internal=True)

    def test_a_dashboard_inside_a_longer_phrase_needs_a_tool_word(self):
        # Only a dashboard that heads the whole main phrase counts alone; one read from inside a longer phrase
        # still needs a tool word, and site, content and sale words still win.
        self.assert_reading((
            "analytics dashboard landing page", "dashboard template marketplace", "analytics dashboard buying guide",
            "BI dashboard consulting firm", "SaaS dashboard blog posts", "dashboard cleaning kit",
            "car dashboard repair shop", "hosting price panel",
        ), internal=False)
        self.assert_reading(("admin dashboard sidebar",), internal=True)

    def test_a_design_system_request_is_read_from_what_it_is_for(self):
        # "give me a design system for a ..." is the request, not what the query names (the owner's own
        # row 8 sentence kept a landing page on main).
        self.assert_reading((
            "give me a design system for a web map dashboard", "create a design-system for our fleet tracking dashboard",
            "design systems for the admin panel",
        ), internal=True)
        self.assert_reading((
            "design system for a coffee shop website", "give me a design system for my bakery",
            "landing page design system for a SaaS dashboard", "marketing design system for our analytics dashboard",
        ), internal=False)
        # The article after "for" is part of the request ("an on call admin panel" would end at "on").
        self.assert_reading(("design system for an on call admin panel",), internal=True)

    def test_only_request_words_before_design_system_for_are_dropped(self):
        # Other words before "design system for" are what the query names (G2 PR 1919 M1: dropping them lost
        # the app shell main gives tools and gave it to design-system sites).
        self.assert_reading((
            "admin dashboard design system for a SaaS product", "internal tool design system for a logistics company",
            "back-office design system for a bank", "ERP design system for a shoe shop",
            "operations dashboard design system for a warehouse", "please create a design system for an admin panel",
            "I need a design system for our fleet tracking dashboard",
        ), internal=True)
        self.assert_reading((
            "website for our design system for dashboards", "blog about design systems for dashboards",
            "documentation site for a design system for admin panels", "we sell a design system for dashboards",
            "online course on design systems for admin panels", "agency that builds design systems for SaaS dashboards",
        ), internal=False)

    def test_a_first_person_tagline_is_no_request(self):
        # "I" or "we" with a making verb and plural "design systems" describe a business, not a request
        # (G2 PR 1919 L3: these lost main's reading and got the app shell).
        self.assert_reading((
            "we build design systems for SaaS dashboards", "we create design systems for dashboards",
            "I build design systems for SaaS dashboards", "I create design systems for analytics dashboards",
            "we write design systems for dashboards", "we design systems for dashboards",
        ), internal=False)
        # A request in the first person, after a comma, or with a bare making verb is still dropped.
        self.assert_reading((
            "we need a design system for our analytics dashboard",
            "we create a design system for our analytics dashboard",
            "I make a design system for my analytics dashboard",
            "please, give me a design system for a web map dashboard",
            "make a design system for an analytics dashboard",
        ), internal=True)

    def test_a_first_person_tagline_with_can_could_or_will_is_no_request(self):
        # "can", "could" or "will" may stand between "I" or "we" and the making word (G2 PR 1930 L1: these
        # were read as requests and got the app shell, on main too).
        self.assert_reading((
            "we can build design systems for SaaS dashboards", "I can create design systems for analytics dashboards",
            "we could design systems for dashboards", "we will build design systems for SaaS dashboards",
            "we can design systems for dashboards",
        ), internal=False)
        # A request asked with "can" first, or for a single design system, is still dropped.
        self.assert_reading((
            "can we build a design system for our analytics dashboard", "can you build design systems for our dashboards",
            "we can build a design system for our analytics dashboard",
        ), internal=True)

    def test_a_site_word_before_a_making_noun_is_no_business(self):
        # A making word names a business only before a plural dashboard or an article; otherwise the words
        # name what a single dashboard covers (G2 PR 1919 L4: these lost the app shell the dashboard rule gives).
        self.assert_reading((
            "school building energy dashboard", "museum building climate dashboard", "brand building dashboard",
            "community building dashboard", "service offering dashboard", "course creating dashboard",
        ), internal=True)
        # A business making one dashboard, named with an article, still keeps its own pattern.
        self.assert_reading((
            "agency building a SaaS dashboard", "Etsy shop selling a Notion dashboard",
        ), internal=False)

    def test_a_business_making_dashboard_templates_keeps_its_own_pattern(self):
        # The plural is read before trailing design words are dropped, so "dashboard templates" counts as
        # plural (G2 PR 1930 M1: these got the app shell main did not give them).
        self.assert_reading((
            "agency selling dashboard templates", "marketplace selling dashboard templates",
            "Etsy shop selling Notion dashboard templates", "creator shop selling Notion dashboard designs",
            "store selling dashboard mockups", "agency building SaaS dashboard templates",
        ), internal=False)
        # A shop selling one template is still a shop: selling names the business whatever the number.
        self.assert_reading(("Etsy shop selling Notion dashboard template",), internal=False)
        # A single dashboard with a design word after it is still a dashboard for the building.
        self.assert_reading(("school building energy dashboard UI",), internal=True)

    def test_a_plural_dashboard_before_a_single_design_word_is_still_plural(self):
        # The plural is read from the dashboard word and every dropped design word, not the last word alone
        # (G2 PR 1930 M3: these got the app shell main and the first fix did not give them).
        self.assert_reading((
            "agency building SaaS dashboards UI", "Agency Building SaaS Dashboards UI",
            "freelance studio designing React dashboards UI", "agency building SaaS dashboards dark mode",
            "studio designing fintech dashboards UI kit", "agency crafting analytics dashboards layout",
        ), internal=False)
        # A single dashboard before a single design word is still a dashboard for the building.
        self.assert_reading(("school building energy dashboard UI kit", "brand building dashboard dark mode"), internal=True)

    def test_a_business_making_dashboards_keeps_its_own_pattern(self):
        # A business word and a making or selling word before the dashboard name the business (G2 PR 1919 L2);
        # an -ing word that says what the dashboard covers does not.
        self.assert_reading((
            "agency building SaaS dashboards", "Power BI consultancy building dashboards for retailers",
            "company selling fleet tracking dashboards", "studio designing custom dashboards",
            "startup making analytics dashboards", "freelancer creating Power BI dashboards",
            "Etsy shop selling Notion dashboards", "online course teaching Excel dashboards",
        ), internal=False)
        self.assert_reading((
            "charity fundraising dashboards", "school reporting dashboards", "blog publishing dashboards",
            "smart building dashboard", "office building energy dashboard",
        ), internal=True)

    def test_the_owners_sentence_keeps_its_map_category_with_the_app_shell(self):
        result = self.generate("give me a design system for a web map dashboard")
        self.assertEqual(result["pattern"]["name"], APP_SHELL)
        self.assertEqual(result["category"], "GIS / Web Map Dashboard")

    def test_the_app_shell_reads_as_an_application_for_anyone(self):
        # Customer and product dashboards get the app layout too, so it no longer says "Internal".
        conversion = self.generate("SaaS dashboard")["pattern"]["conversion"]
        self.assertTrue(conversion.startswith("Application workflow:"), conversion)
        self.assertNotIn("Internal", conversion)

    def test_public_sites_with_a_weak_tool_word_keep_their_pattern(self):
        # "console", "dispatch" and "operations" also name products and topics; a shop, newsletter
        # or blog named by the query is not an internal tool.
        for query in ("video game console online store", "Xbox console accessories store", "news dispatch newsletter",
                      "restaurant operations blog", "operations magazine", "console shop for retro games",
                      "retro game console e-commerce shop", "The Dispatch magazine"):
            with self.subTest(query=query):
                self.assertFalse(self.design_system._query_wants_app_shell(query))
                self.assertNotEqual(self.generate(query)["pattern"]["name"], APP_SHELL)

    def test_tool_words_still_win_where_the_tool_is_internal(self):
        # Admin and ERP count on their own; console, dispatch and operations count with a tool noun,
        # a second tool word or a staff word, even beside a shop or news word.
        for query in ("store operations console for staff", "admin panel for an online store",
                      "dispatch console for delivery drivers", "warehouse operations dashboard",
                      "news dispatch console for editors and staff", "operations console", "ERP for a shoe shop"):
            with self.subTest(query=query):
                self.assertTrue(self.design_system._query_wants_app_shell(query))
                self.assertEqual(self.generate(query)["pattern"]["name"], APP_SHELL)

    def assert_reading(self, queries, internal):
        for query in queries:
            with self.subTest(query=query):
                self.assertIs(self.design_system._query_wants_app_shell(query), internal)
                is_app_shell = self.generate(query)["pattern"]["name"] == APP_SHELL
                self.assertIs(is_app_shell, internal)

    def test_ordinary_sites_named_with_tool_words_keep_their_pattern(self):
        # The thing the query names is a newspaper, retailer, store or firm, not a tool, whatever
        # tool word sits in front of it (review probe set, 28 sites that got the app shell).
        self.assert_reading((
            "Columbus Dispatch newspaper", "The Morning Dispatch podcast", "game console retailer",
            "Xbox console marketplace", "console gaming community forum", "retro console museum",
            "console table furniture", "special operations veterans charity", "operations management online course",
            "PlayStation console", "console storefront", "console shopping site", "game console reviews website",
            "woodworking workbench store", "garage workbench shop", "ERP consulting firm",
            "ERP software company website", "virtual admin assistant services", "admin jobs board",
            "control panel manufacturer website", "solar control panel shop", "ERP news blog",
            "workbench furniture e-commerce", "Dispatch: game console news", "staff picks game console store",
            "employee-owned game console shop", "news about internal operations", "console operations blog",
        ), internal=False)

    def test_internal_tools_beside_a_shop_or_news_word_get_the_app_shell(self):
        # A dashboard, board, panel or tool for a shop or newsroom is still an internal tool
        # (review probe set, 14 tools that lost the app shell).
        self.assert_reading((
            "store operations dashboard", "Shopify store operations dashboard", "e-commerce operations dashboard",
            "ecommerce order dispatch dashboard", "order dispatch system for an online store",
            "online store dispatch panel", "shop floor operations dashboard", "machine shop dispatch board",
            "repair shop dispatch software", "news operations center dashboard", "news desk dispatch tool for editors",
            "magazine dispatch scheduling tool", "shop console for managers", "warehouse dispatch for an online shop",
        ), internal=True)

    def test_a_staff_word_alone_makes_a_console_a_tool(self):
        # One tool word and no tool noun: only the staff word ("managers") says it is internal.
        self.assert_reading(("shop console for managers",), internal=True)
        self.assert_reading(("shop console for gamers",), internal=False)

    def test_a_second_tool_word_alone_makes_a_console_a_tool(self):
        # No tool noun or staff word: only "operations" beside "console" says it is internal.
        self.assert_reading(("machine shop operations console",), internal=True)
        self.assert_reading(("machine shop game console",), internal=False)

    def test_plural_tool_words_count(self):
        self.assert_reading(("store operations dashboards", "news desk dispatch tools", "store admin consoles"), internal=True)

    def test_internal_tools_named_with_a_design_word_get_the_app_shell(self):
        # A design word, "built with", "of" or a comma after the tool noun does not hide it
        # (G2 round 1 finding 1: main gave each the app shell).
        self.assert_reading((
            "admin dashboard UI", "admin panel design", "admin page", "ERP platform", "admin panel built with React",
            "admin panel of an online store", "control panel UI", "operations dashboard dark mode",
            "ERP dashboard template", "admin status board", "operations control center", "warehouse ERP UI",
            "SaaS admin dashboard design", "ERP dashboard, clean and modern", "admin area for a bakery website",
            "ERP inventory module",
        ), internal=True)

    def test_internal_tools_with_a_glass_word_and_a_design_word_avoid_blur(self):
        for query in ("liquid glass ERP dashboard UI", "glassmorphism ERP platform"):
            with self.subTest(query=query):
                result = self.generate(query)
                self.assertEqual(result["pattern"]["name"], APP_SHELL)
                self.assert_no_blur(result)

    def test_consumer_apps_with_a_tool_word_keep_their_pattern(self):
        # An app or portal for a shop or news brand is not an internal tool because its subject
        # holds a tool word (G2 round 1 finding 2).
        self.assert_reading((
            "mobile app for a game console store", "game console shop app", "console gaming news portal",
            "Columbus Dispatch news app", "The Dispatch magazine app", "booking app for a console repair shop",
            "operations magazine reader app", "video game console store mobile app", "game console news app",
            "console accessories shop portal", "dispatch news app for commuters",
        ), internal=False)

    def test_internal_apps_and_portals_keep_the_app_shell(self):
        # A tool word right before the app or portal, or a staff word, still makes it internal.
        self.assert_reading((
            "IT admin web app", "dispatch app for field technicians", "school admin portal concept",
            "operations hub for store managers", "bookstore operations portal",
        ), internal=True)

    def test_a_staff_word_makes_an_app_with_a_tool_word_internal(self):
        # The tool word is not right before "app": only the staff word ("drivers") says it is internal.
        self.assert_reading(("dispatch scheduling app for drivers",), internal=True)
        self.assert_reading(("dispatch scheduling app for commuters",), internal=False)

    def test_workbench_counts_on_its_own(self):
        # A workbench is a tool like an admin or an ERP; a workbench store is still a store.
        self.assert_reading(("claims workbench", "underwriter workbench", "data science workbench"), internal=True)
        self.assert_reading(("woodworking workbench store",), internal=False)

    def test_control_panel_counts_as_a_tool_word(self):
        # No other tool word: only "control panel" makes the panel a tool.
        self.assert_reading(("hosting control panel",), internal=True)
        self.assert_reading(("hosting price panel",), internal=False)

    def test_plural_internal_tools_always_count(self):
        # "internal tools" names no tool word or noun the head reading counts.
        self.assert_reading(("internal tools for a bakery",), internal=True)

    def test_other_words_after_a_tool_phrase_keep_the_app_shell(self):
        # A framework, part, screen or version name after the tool phrase is not what the query
        # names ("admin dashboard sidebar" is a dashboard); plural tool nouns before it count too.
        self.assert_reading((
            "admin dashboard sidebar", "admin panel Bootstrap", "admin panel components", "operations dashboard v2",
            "ERP dashboard Tailwind", "admin dashboard screens", "admin dashboard wireframe screens",
            "ERP backend tables", "admin dashboards navigation",
        ), internal=True)

    def test_a_site_word_after_a_tool_phrase_keeps_the_site(self):
        # A shop, company, blog or review site about admin dashboards is not an internal tool.
        self.assert_reading((
            "admin dashboard theme shop", "admin panel software company", "admin panel plugin store",
            "ERP dashboard vendor reviews", "console panel discussion podcast", "admin panel template marketplace",
            "admin dashboard theme shops", "ERP dashboard consultancies", "admin panel classes",
        ), internal=False)

    def test_a_console_with_a_second_tool_word_ends_a_tool_phrase(self):
        # "admin console" is a tool phrase like "admin dashboard"; a console with no second tool word
        # before it is still a game console ("game console controller grips").
        self.assert_reading(("admin console layout grid", "ERP operations KPIs"), internal=True)
        self.assert_reading(("game console controller grips", "admin console deals shop"), internal=False)

    def test_an_internal_tool_never_keeps_a_page_structure(self):
        # "navigation" and "scroll" find the "Horizontal Scroll Journey" row, which has no landing word.
        self.assert_reading(("admin panel for scroll navigation", "ops admin panel navigation"), internal=True)

    def test_platform_and_hub_need_a_tool_word_right_before_them(self):
        # A course platform or a tournament hub that mentions a tool word stays a site.
        self.assert_reading(("ERP certification course platform", "ERP careers hub"), internal=False)
        self.assert_reading(("ERP platform", "ERP hub"), internal=True)

    def test_a_staff_word_alone_does_not_make_an_app_internal(self):
        # The staff word needs a tool word too: a tips app for drivers is a consumer app.
        self.assert_reading(("delivery driver tips app",), internal=False)

    def test_suite_and_workspace_are_tool_nouns(self):
        # Beside a tool word anywhere in the query, like dashboard or module.
        self.assert_reading(("ERP reporting suite", "admin workspace", "operations planning workspace for managers"), internal=True)

    def test_a_console_away_from_the_tool_noun_needs_a_staff_word(self):
        # "console" also names a game console: a lookup tool or a gaming app for one is a consumer
        # product, even with a team word, while a console tool for operators is internal.
        self.assert_reading((
            "console warranty lookup tool", "game console price comparison tool", "esports team console gaming app",
            "cloud gaming console store app",
        ), internal=False)
        self.assert_reading((
            "console log viewer tool for developers", "admin console export tool", "console app for server operators",
        ), internal=True)

    def test_a_site_word_used_as_the_tools_object_keeps_the_app_shell(self):
        # A product, job, store or service the tool manages is not what the query names; a site word
        # names the query only as its last word ("admin dashboard theme shop").
        self.assert_reading((
            "admin panel product catalog", "admin panel job queue", "admin dashboard store settings",
            "operations dashboard service health", "admin console service accounts", "ERP dashboard vendor invoices",
        ), internal=True)
        self.assert_reading(("admin panel product", "ERP dashboard vendor", "admin console store"), internal=False)

    def test_a_content_piece_ending_the_query_keeps_the_page(self):
        # A guide, comparison, sale or freelancer about admin dashboards is not an internal tool; plural,
        # or followed by other words, the same words are what a tool manages.
        self.assert_reading((
            "admin dashboard buying guide", "ERP dashboard comparison", "admin panel theme sale",
            "admin dashboard freelancer", "ERP dashboard cheat sheet", "admin dashboard UI kit bundle",
        ), internal=False)
        self.assert_reading((
            "admin panel guides", "admin panel article editor", "admin dashboard sales", "ERP dashboard deals pipeline",
        ), internal=True)

    def test_a_console_right_before_an_app_is_a_tool_unless_a_gaming_word_says_game(self):
        # A game console app is a consumer app; an admin console app or one for staff is internal.
        self.assert_reading(("game console app", "console app for gamers", "retro console app download"), internal=False)
        self.assert_reading((
            "admin console app", "console app for admins", "ops console app", "support console app for agents",
        ), internal=True)

    def test_a_console_app_with_no_gaming_word_is_a_tool(self):
        # Management, billing, support and SRE consoles are internal tools; no other tool word or staff
        # word is needed (G2 finding on PR 1833: main lost the app shell for the first three).
        self.assert_reading((
            "management console app", "billing console app", "support console app", "SRE console app",
        ), internal=True)

    def test_a_game_console_app_stays_a_game_app_past_web_or_mobile(self):
        # "web" or "mobile" between the console and the app does not hide the console.
        self.assert_reading((
            "game console app", "PlayStation console app", "game console mobile app", "retro game console web app",
        ), internal=False)

    def test_game_titles_holding_ops_are_no_staff_word(self):
        # "Black Ops" and "Spec Ops" are game titles; "ops" there is not a team.
        self.assert_reading(("Black Ops console app", "Spec Ops console app"), internal=False)
        self.assert_reading(("ops console app", "admin console app", "cloud ops console app"), internal=True)

    def test_a_staff_audience_makes_its_tool_words_count_in_any_case(self):
        # Who the app is for decides: staff, drivers, managers or engineers make a tool word anywhere in the
        # query count, capitalised or not (G2 PR 1851 M1: main lost the app shell for the first five).
        self.assert_reading((
            "rota app for drivers on the Dispatch floor", "Roster App For Drivers In The Dispatch Room",
            "approval app for managers in Operations EMEA", "handover notes app for the Dispatch evening crew",
            "Fault Log App For Operations Engineers",
            "dispatch app for field technicians", "mobile app for dispatch drivers", "field app for the dispatch team",
            "shift handover app for the Operations team", "timesheet app for Admin staff",
            "route planning app for Dispatch drivers", "incident app for the Dispatch team",
            "field service app for technicians in the Operations department", "Field App for the Dispatch Team",
            "scheduling app for managers in the Operations division", "roster app for drivers in the Dispatch office",
            "timesheet app for Admin and Finance staff", "shift app for the Operations crew managers",
            "route app for Dispatch's drivers", "approval app for managers in Operations",
            "Approval App For Managers In Operations", "Operations North app for drivers",
            "admin approval app for managers of the Console", "Approval App For Operations And Finance Managers",
            "app for technicians to update the ERP", "scanning app for warehouse staff in the ERP",
            "Dispatch tracker app for drivers",
        ), internal=True)

    def test_a_staff_audience_decides_even_when_the_tool_word_is_in_a_name(self):
        # Owner decision INT-TK421-1637: no publication or company-name exception. Most of these are a
        # firm's own staff app; a consumer app "for drivers" or "for staff" that names a brand is the cost.
        self.assert_reading((
            "courier app for drivers at Dispatch Records", "Columbus Dispatch delivery app for couriers",
            "news app for editors in The Dispatch group", "parcel app for drivers from Dispatch Media",
            "delivery app for couriers of the Dispatch Gazette", "quiz app for staff of the Operations magazine",
            "app for drivers featured in the Dispatch", "reader app for couriers in Dispatch magazine",
            "commuter app by the Dispatch for drivers",
            # The "for" phrase names no one, so "courier" before the app says who it is for.
            "courier app for the Dispatch newspaper", "courier app for the dispatch newspaper",
        ), internal=True)

    def test_a_public_audience_keeps_a_consumer_app(self):
        # Customers, readers, guests, kids and clients make it a consumer app whatever names it holds
        # (G2 PR 1840 L7 and PR 1851 M1: main gave the first three the app shell).
        self.assert_reading((
            "loyalty app for Dispatch customers and drivers", "parcel tracking app for Dispatch Logistics customers",
            "booking app for Operations guests and staff", "subscriber app for Columbus Dispatch cloud readers",
            "customer portal for Dispatch Logistics clients", "courier booking app for Dispatch readers",
            "courier app for Dispatch and Gazette readers", "dispatch app for drivers and customers",
        ), internal=False)

    def test_a_public_audience_outweighs_a_tool_word_and_a_staff_word_elsewhere(self):
        # The tool word and "logistics" or "courier" sit outside the audience; the customers still decide
        # (main gave the first the app shell).
        self.assert_reading((
            "Dispatch Logistics parcel tracking app for customers", "Seattle Dispatch courier tracking app for customers",
        ), internal=False)

    def test_only_the_first_for_phrase_is_the_audience(self):
        # "for customer site visits" says what the engineers do, not who the app is for.
        self.assert_reading(("dispatch app for engineers for customer site visits",), internal=True)

    def test_a_console_in_the_audience_takes_no_tool_word_away(self):
        # "console" is never counted as a tool word for an app, so it is never taken away either.
        self.assert_reading(("warehouse admin stock app for a console repair shop",), internal=True)

    def test_an_app_still_needs_a_tool_word(self):
        # A staff audience alone is not enough: a parking or navigation app for drivers is a consumer app.
        self.assert_reading((
            "parking app for drivers", "navigation app for truck drivers", "customer support app for agents",
            "fuel price app for drivers",
        ), internal=False)

    def test_tool_words_in_an_audience_that_names_no_one_do_not_count(self):
        # "for the dispatch newspaper" names what the app is for, not a tool or a staff group (main gave the
        # lower-case one the app shell).
        self.assert_reading((
            "courier tracking app for the dispatch newspaper", "courier tracking app for the Dispatch newspaper",
        ), internal=False)
        self.assert_reading(("courier app for the dispatch team",), internal=True)

    def test_the_audience_ends_at_a_linking_word(self):
        # "to", "that", "who", "with" and similar end the audience: the customers here are who the drivers
        # serve, not who the app is for.
        self.assert_reading((
            "dispatch app for drivers to message customers", "dispatch app for drivers that alerts customers",
            "dispatch app for couriers who deliver to readers",
        ), internal=True)

    def test_for_and_an_ing_word_is_a_purpose_not_an_audience(self):
        # "for tracking customer orders" says what the app does; the audience is the next "for" phrase.
        self.assert_reading((
            "operations app for tracking customer orders for warehouse staff",
            "dispatch app for scheduling customer visits for engineers",
        ), internal=True)

    def test_the_people_word_before_the_app_decides_when_the_for_phrase_names_no_one(self):
        # "Driver App for Dispatch": the "for" phrase names no one, so "Driver" says who it is for.
        self.assert_reading(("Driver App for Dispatch", "Operations engineer app for site visits"), internal=True)
        self.assert_reading(("Reader App for Dispatch",), internal=False)

    def test_a_public_audience_wins_over_staff(self):
        # A mixed audience is a consumer app.
        self.assert_reading(("booking app for Operations guests and staff", "dispatch app for staff and fans"), internal=False)
        self.assert_reading(("booking app for Operations staff",), internal=True)

    def test_a_public_audience_overrides_a_tool_word_right_before_the_app(self):
        # "The Dispatch app" and "console app" name a tool only when the audience is not public.
        self.assert_reading(("The Dispatch app for readers", "console app for kids", "console app for players"), internal=False)
        self.assert_reading(("The Dispatch app for editors", "console app for engineers"), internal=True)

    def test_a_system_word_right_before_the_app_is_a_tool_for_any_audience(self):
        # "admin", "ERP" and "workbench" name a tool in their own right, as in "admin dashboard for customers":
        # a public audience takes away only "dispatch", "operations" and "console", which also name papers
        # and game consoles (G2 PR 1887 L1: main gave these the app shell, the first head did not).
        self.assert_reading((
            "admin portal for clients", "admin app for customers", "ERP portal for suppliers and customers",
            "claims workbench app for patients",
        ), internal=True)

    def test_a_role_words_own_head_noun_decides(self):
        # "customer support staff" are staff: the last listed person word of the group decides, so a public
        # word that describes the staff takes nothing away (G2 PR 1887 M1: main gave these the app shell).
        self.assert_reading((
            "dispatch app for customer support staff", "admin app for customer service agents",
            "dispatch app for patient transport drivers", "operations app for guest services staff",
            "ERP app for client services managers", "rota app for customer service agents in Operations",
            "admin portal for customer support teams", "dispatch app for customer-facing engineers",
        ), internal=True)

    def test_who_the_staff_serve_is_not_the_audience(self):
        # Once a group has named its people, an -ing word or "of", "at", "in", "on" or "from" starts what
        # they do or where they are (G2 PR 1887 M1: main gave these the app shell).
        self.assert_reading((
            "operations app for agents handling customer calls", "dispatch app for engineers servicing customer sites",
            "dispatch app for home care workers visiting patients", "admin app for staff managing guest bookings",
            "dispatch app for technicians at customer homes", "dispatch app for drivers of passenger coaches",
            "operations app for managers in guest relations", "dispatch app for engineers on customer call-outs",
            "dispatch app for drivers from the passenger fleet",
        ), internal=True)

    def test_an_ing_word_inside_a_role_name_ends_nothing(self):
        # A singular public word followed by another word of its group describes the role, so it names no one
        # yet and the -ing word after it is part of the role (G2 PR 1887 M2: main gave these the app shell).
        self.assert_reading((
            "dispatch app for patient scheduling staff", "operations app for customer billing teams",
            "dispatch app for passenger ticketing clerks", "operations app for guest booking agents",
            "console app for customer onboarding engineers", "operations portal for client accounting staff",
            "dispatch app for student housing officers", "dispatch app for visitor parking officers",
            "dispatch app for drivers and passenger boarding agents", "dispatch app for patient booking clerks",
            "operations app for customer onboarding managers", "dispatch app for passenger boarding agents",
            "operations app for guest housekeeping staff", "dispatch app for customer ticketing agents",
            "operations app for client training coordinators",
        ), internal=True)

    def test_a_group_that_only_describes_a_role_shares_the_next_groups_people(self):
        # "customer support and billing staff" are all staff (main gave these the app shell); a group that
        # names public people still wins.
        self.assert_reading((
            "operations app for customer support and billing staff",
            "dispatch app for client onboarding and training coordinators",
            "operations app for guest relations and housekeeping teams",
        ), internal=True)
        self.assert_reading(("dispatch app for passenger transport and patients",), internal=False)

    def test_people_doing_something_still_end_the_group(self):
        # Plural people before an -ing word are the audience; staff doing something to the public stay staff.
        self.assert_reading((
            "dispatch app for customers booking taxis", "operations app for guests checking in",
            "dispatch app for passengers boarding trains", "dispatch app for parents meeting teachers",
            "operations app for patients seeing nurses", "dispatch app for passengers contacting drivers",
            "dispatch app for children meeting teachers", "dispatch app for customer and driver",
            "dispatch app for customers self-booking drivers",
        ), internal=False)
        self.assert_reading((
            "operations app for agents booking guest rooms", "dispatch app for clerks ticketing passengers",
            "operations app for staff onboarding customers",
        ), internal=True)

    def test_each_group_of_people_counts_and_public_still_wins(self):
        # "and" and "or" split the audience into groups; any public group makes it a consumer app. "to" and
        # "by" inside a hyphenated word end nothing, so the people after them are still read.
        self.assert_reading((
            "booking app for customer service staff and guests", "dispatch app for drivers or passengers",
            "delivery app for customers of Dispatch Logistics", "news app for Dispatch readers in Ohio",
            "dispatch app for door-to-door customers", "dispatch app for drop-by visitors",
        ), internal=False)

    def test_a_public_word_before_a_people_noun_names_the_public(self):
        # "family members" and "client users" are people, not a role the word describes (G2 PR 1887 L6: main
        # gave these the app shell); staff with a staff group still get it.
        self.assert_reading((
            "operations portal for family members and care staff", "dispatch app for passenger groups and drivers",
            "operations app for client users and support agents", "dispatch app for patient relatives and drivers",
            "operations portal for customer users and admin staff",
        ), internal=False)
        self.assert_reading(("dispatch app for field technicians and supervisors",), internal=True)

    def test_a_place_word_inside_a_hyphenated_word_ends_no_group(self):
        # "check-in" and "log-in" are single words, so the public group after them is still read (G2 PR 1887
        # L7: main gave these the app shell); a staff-only phrase keeps the app shell.
        self.assert_reading((
            "operations app for staff check-in and guests", "dispatch app for drivers log-in and passengers",
        ), internal=False)
        self.assert_reading(("operations app for staff check-in at the warehouse",), internal=True)
        # So is a place word as the first part ("on-site", "in-house"; G2 PR 1919 L1).
        self.assert_reading((
            "operations app for staff on-site and visitors", "dispatch app for drivers on-call and passengers",
            "operations app for staff in-house and guests", "operations portal for nurses on-duty and patients",
        ), internal=False)
        self.assert_reading(("operations app for staff on-site at the plant",), internal=True)

    def test_case_is_never_read(self):
        # The same words in any case get the same reading.
        for query in ("rota app for drivers on the Dispatch floor", "loyalty app for Dispatch customers and drivers",
                      "courier app for the Dispatch newspaper", "Driver App for Dispatch"):
            with self.subTest(query=query):
                reading = self.design_system._query_wants_app_shell(query)
                self.assertIs(self.design_system._query_wants_app_shell(query.lower()), reading)
                self.assertIs(self.design_system._query_wants_app_shell(query.upper()), reading)
                self.assertIs(self.design_system._query_wants_app_shell(query.title()), reading)

    def test_the_name_rule_is_gone(self):
        for name in ("_tool_word_is_a_name", "_DEPARTMENT_FOLLOWERS", "_PUBLICATION_WORDS", "_GAMING_LOOK"):
            with self.subTest(name=name):
                self.assertFalse(hasattr(self.design_system, name))

    def test_console_platform_names_are_gaming_words(self):
        # Platforms and spellings beyond the first gaming list make a console a game console.
        self.assert_reading((
            "Wii console app", "GameCube console app", "Gameboy console app", "videogame console app",
            "Sega console app", "Atari console app", "Steam Deck console app", "Play Station console app",
        ), internal=False)

    def test_hyphenated_and_joined_game_titles_are_game_titles(self):
        self.assert_reading(("black-ops console app", "Spec-Ops console app", "BlackOps console app"), internal=False)
        self.assert_reading(("Black Ops server ops console app",), internal=True)

    def test_retro_or_arcade_as_a_look_is_no_gaming_word(self):
        # "with a retro look" or "arcade style" describes the design, not a game console.
        self.assert_reading(("management console app with a retro look", "billing console app, arcade style"), internal=True)
        self.assert_reading(("retro console app download", "arcade console app"), internal=False)

    def test_older_and_handheld_console_platforms_are_gaming_words(self):
        # More platforms make a console a game console; "Genesis" and "NES" alone are left out, as they
        # also start company and product names.
        self.assert_reading((
            "PSP console app", "PS Vita console app", "3DS console app", "N64 console app", "SNES console app",
            "Dreamcast console app", "Ouya console app", "Neo Geo console app",
        ), internal=False)
        self.assert_reading(("Genesis billing console app", "NES energy console app"), internal=True)

    def test_psp_and_3ds_are_gaming_words_only_right_before_console(self):
        # "PSP" and "3DS" also name a payment service provider, 3-D Secure and 3ds Max (G2 finding on PR 1851).
        self.assert_reading((
            "PSP routing console app", "PSP reconciliation console app", "3DS challenge console app",
            "3DS authentication console app for merchants", "3ds Max render farm console app",
        ), internal=True)
        self.assert_reading(("PSP console app", "3DS console app", "3DS XL console app"), internal=False)

    def test_retro_or_arcade_is_a_gaming_word_only_before_a_console_or_game(self):
        # "retro styling" and "a retro 80s look" describe the design (G2 PR 1840 L10); "retro console" and
        # "arcade games" are games.
        self.assert_reading((
            "management console app with retro styling", "retro management console app",
            "billing console app with a retro 80s look", "arcade management console app",
        ), internal=True)
        self.assert_reading((
            "retro console companion app for collectors", "arcade games console app", "retro gaming console app",
            "arcade-console app",
        ), internal=False)

    def test_psp_and_3ds_before_consoles_are_gaming_words(self):
        # The plural and hyphenated forms too (G2 PR 1851 L6: main gave the first two the app shell).
        self.assert_reading(("PSP consoles app", "3DS consoles app", "PSP-console app", "3DS XL consoles app"), internal=False)

    def test_a_hyphenated_look_is_no_gaming_word(self):
        self.assert_reading(("billing console app with an arcade-style theme",), internal=True)

    def test_plural_and_joined_platform_and_title_words_are_gaming_words(self):
        self.assert_reading(("videogames console app for collectors", "specops console app"), internal=False)

    def test_a_query_starting_with_on_in_or_to_keeps_its_tool_phrase(self):
        # "on-call", "in-house" and "to-do" open the query; the phrase ends at a later "on", "in" or "to".
        self.assert_reading((
            "on-call admin panel", "in-house admin dashboard", "to-do admin dashboard", "on-call ERP dashboard",
            "on call admin panel",
        ), internal=True)
        self.assert_reading(("on-call dashboard for gamers",), internal=True)
        self.assert_reading(("to-do app",), internal=False)

    def test_on_in_or_to_inside_a_hyphenated_word_never_ends_the_phrase(self):
        # "in-house", "on-call", "to-do", "clock-in" and "sign-in" are single words, wherever they stand.
        self.assert_reading((
            "an in-house admin dashboard", "simple on-call admin panel", "modern in-house ERP dashboard",
            "our to-do admin dashboard", "clock-in app for drivers assigned to Dispatch",
            "sign-in app for technicians visiting the Operations office",
        ), internal=True)
        self.assert_reading(("check-in app for hotel guests",), internal=False)

    def test_a_site_word_before_records_is_what_the_tool_manages(self):
        # Blog posts, newsletter campaigns and webinar attendees are records an admin tool keeps; a site
        # word with no listed records after it still names a site.
        self.assert_reading((
            "admin panel blog posts", "admin dashboard newsletter campaigns", "admin panel webinar attendees",
        ), internal=True)
        self.assert_reading((
            "admin panel blog", "admin dashboard blog highlights", "admin dashboard theme marketplace",
        ), internal=False)

    def test_glass_styles_ranked_first_do_not_fill_the_style_shortlist(self):
        # The style is picked from the top 3 results; if the data ever ranks glass styles first, an
        # internal tool must still get a non-blur style. No query reaches that order on the current data,
        # so the style search is wrapped to rank every blur-heavy style first.
        design_system = self.design_system
        real_search = design_system.search
        with open(TOOL_ROOT / "data" / "styles.csv", encoding="utf-8", newline="") as handle:
            rows = [{key: value for key, value in row.items() if key and value} for row in csv.DictReader(handle)]
        glass = [row for row in rows if design_system._style_is_blur_heavy(row)]
        self.assertGreaterEqual(len(glass), 6)
        glass_names = {row.get("Style Category") for row in glass}

        def glass_first(query, domain=None, max_results=3):
            if domain != "style":
                return real_search(query, domain=domain, max_results=max_results)
            found = real_search(query, domain="style", max_results=1000)
            rest = [row for row in found["results"] if row.get("Style Category") not in glass_names]
            return {**found, "results": (glass + rest)[:max_results]}

        with mock.patch.object(design_system, "search", glass_first):
            result = self.generate("liquid glass frosted glass spatial admin dashboard")
            shortlist = design_system._search_styles_without_blur("admin dashboard data dense flat minimal", 3)["results"]
        self.assertEqual(result["pattern"]["name"], APP_SHELL)
        self.assert_no_blur(result)
        self.assertEqual(len(shortlist), 3)
        self.assertFalse(any(map(design_system._style_is_blur_heavy, shortlist)))

    def test_blur_heavy_style_check_reads_the_style_row(self):
        heavy = self.design_system._style_is_blur_heavy
        self.assertTrue(heavy({"Style Category": "Glassmorphism"}))
        self.assertTrue(heavy({"Style Category": "Soft Surfaces", "Style ID": "glassmorphism"}), "upstream reads Style ID too")
        self.assertTrue(heavy({"Style Category": "Soft UI", "Effects & Animation": "backdrop-filter, backdrop blur 10px"}))
        self.assertFalse(heavy({"Style Category": "Data-Dense Dashboard", "Keywords": "tables, KPIs"}))
        self.assertFalse(heavy({}))


if __name__ == "__main__":
    unittest.main()
