import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))


def run(script, *args):
    return subprocess.run([sys.executable, os.path.join(HERE, script), *args], capture_output=True, text=True, check=True)


class Fixture:
    def __init__(self, debs=("Floe", "Floe-polars"), matrix=None, md=True):
        self.dir = tempfile.TemporaryDirectory()
        self.dist = os.path.join(self.dir.name, "dist")
        os.makedirs(self.dist)
        for name in ("Floe_1.2.0-alpha.1_x64-setup.exe", "Floe-polars_1.2.0-alpha.1_x64-setup.exe"):
            open(os.path.join(self.dist, name), "w").write("x")
        for prefix in debs:
            for suffix in ("", ".sha256"):
                open(os.path.join(self.dist, "%s_1.2.0-alpha.1_amd64.deb%s" % (prefix, suffix)), "w").write("x")
        self.matrix = os.path.join(self.dir.name, "matrix.json")
        self.md = os.path.join(self.dir.name, "matrix.md")
        if matrix is not None:
            json.dump({"legs": [], "variants": matrix}, open(self.matrix, "w"))
        if md:
            open(self.md, "w").write("## Linux packages: what was run\n\n| table |\n")
        self.out = os.path.join(self.dir.name, "notes.md")

    def notes(self, **options):
        args = ["--dist", self.dist, "--version", "1.2.0-alpha.1", "--prerelease", "true", "--out", self.out, "--matrix-md", self.md]
        if os.path.exists(self.matrix):
            args += ["--matrix-json", self.matrix]
        run("release_notes.py", *args)
        return open(self.out).read()

    def files(self):
        return sorted(os.listdir(self.dist))


class ReleaseNotes(unittest.TestCase):
    def test_both_passed_are_attached_and_named(self):
        f = Fixture(matrix={"builtin": {"pass": 4, "fail": 0, "not_tested": 0}, "polars": {"pass": 4, "fail": 0, "not_tested": 0}})
        notes = f.notes()
        self.assertIn("`Floe_1.2.0-alpha.1_amd64.deb`", notes)
        self.assertIn("`Floe-polars_1.2.0-alpha.1_amd64.deb`", notes)
        self.assertNotIn("not attached", notes)
        self.assertEqual(len([x for x in f.files() if x.endswith(".deb")]), 2)

    def test_a_failed_package_is_not_attached_and_not_named_as_attached(self):
        f = Fixture(matrix={"builtin": {"pass": 4, "fail": 0, "not_tested": 0}, "polars": {"pass": 2, "fail": 2, "not_tested": 0}})
        notes = f.notes()
        self.assertEqual([x for x in f.files() if "polars" in x and ".deb" in x], [])
        self.assertIn("`Floe-polars_1.2.0-alpha.1_amd64.deb` is **not attached**: 2 of 4 test legs failed", notes)
        self.assertIn("- `Floe_1.2.0-alpha.1_amd64.deb` — built-in engine (recommended).", notes)
        self.assertNotIn("Both are the package", notes)

    def test_nothing_tested_keeps_the_package_and_says_so(self):
        f = Fixture(matrix={"builtin": {"pass": 0, "fail": 0, "not_tested": 4}, "polars": {"pass": 3, "fail": 0, "not_tested": 1}})
        notes = f.notes()
        self.assertIn("**`Floe_1.2.0-alpha.1_amd64.deb` was not tested:** none of its 4 test legs could run", notes)
        self.assertNotIn("`Floe-polars_1.2.0-alpha.1_amd64.deb` was not tested", notes)
        self.assertEqual(len([x for x in f.files() if x.endswith(".deb")]), 2)

    def test_missing_results_keep_both_and_mark_them_untested(self):
        f = Fixture(matrix=None, md=False)
        notes = f.notes()
        self.assertIn("was not tested:** the Linux test results were not produced", notes)
        self.assertIn("treat the Linux packages as untested", notes)

    def test_no_linux_build_says_so(self):
        f = Fixture(debs=(), matrix=None, md=False)
        notes = f.notes()
        self.assertIn("Linux packages were not built for this release.", notes)

    def test_only_one_variant_built_is_named_alone(self):
        f = Fixture(debs=("Floe",), matrix={"builtin": {"pass": 1, "fail": 0, "not_tested": 0}})
        notes = f.notes()
        self.assertIn("Floe_1.2.0-alpha.1_amd64.deb", notes)
        self.assertNotIn("Floe-polars_1.2.0-alpha.1_amd64.deb", notes)
        self.assertNotIn("Both are the package", notes)


class Report(unittest.TestCase):
    def test_summary_counts_legs_per_package_and_warns(self):
        with tempfile.TemporaryDirectory() as root:
            for name, status in (("smoke-22.04-x11-builtin", "pass"), ("smoke-22.04-x11-polars", "fail"), ("smoke-24.04-wayland-polars", "not-tested")):
                folder = os.path.join(root, name)
                os.makedirs(folder)
                json.dump({"status": status, "reason": "r"}, open(os.path.join(folder, "result.json"), "w"))
                json.dump({"checks": [{"name": "a", "ok": status == "pass", "detail": ""}]}, open(os.path.join(folder, "checks.json"), "w"))
            out_md, out_json = os.path.join(root, "m.md"), os.path.join(root, "m.json")
            run("linux_report.py", root, out_md, out_json)
            summary = json.load(open(out_json))
            self.assertEqual(summary["variants"], {"builtin": {"pass": 1, "fail": 0, "not_tested": 0}, "polars": {"pass": 0, "fail": 1, "not_tested": 1}})
            self.assertIn("**Not every test leg passed:** 1 of 3 FAILED and 1 of 3 could not run", open(out_md).read())


if __name__ == "__main__":
    unittest.main()
