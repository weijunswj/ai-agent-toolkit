"""Runs Python unittest units for the test-split engine's unittest piece (unittest.cjs).

    python unittest-runner.py --results <file> --jobs <n> <unit>...

Each unit (a test*.py file, repo-relative) runs in its own Python process, at most <n> at a time,
with the unit's folder first on the import path, as `python -m unittest discover -s <folder>` puts
it. A unit process writes one JSON record per line to its own stdout, which this runner collects
into <file>; the tests' own output goes to stderr. Records:

    {"file": unit, "counts": {...}, "duration_ms": n}            one per unit that loaded
    {"skipped_test": {"file", "name", "kind": "skip", "suite"}}  one per skipped test

A unit that does not import writes no record, so the engine reports it as missing. The runner
exits 0 only when every unit process exited 0.
"""

import argparse
import concurrent.futures
import importlib
import json
import os
import subprocess
import sys
import threading
import time
import traceback
import unittest


def run_unit(unit, record_out):
    """Runs one unit in this process and writes its records to record_out."""
    started = time.monotonic()
    folder = os.path.dirname(os.path.abspath(unit))
    name = os.path.splitext(os.path.basename(unit))[0]
    sys.path.insert(0, folder)
    try:
        module = importlib.import_module(name)
    except BaseException:  # noqa: BLE001 - any import failure means the unit did not load
        traceback.print_exc()
        return 1
    suite = unittest.defaultTestLoader.loadTestsFromModule(module)
    result = unittest.TextTestRunner(stream=sys.stderr, verbosity=2).run(suite)
    failed = {id(test) for test, _ in result.failures + result.errors}
    failed.update(id(test) for test in result.unexpectedSuccesses)
    skipped = len(result.skipped)
    tests = result.testsRun
    counts = {
        "tests": tests,
        "passed": max(0, tests - len(failed) - skipped),
        "failed": len(failed),
        "skipped": skipped,
        "todo": 0,
        "cancelled": 0,
    }
    for test, _reason in result.skipped:
        method = getattr(test, "_testMethodName", None)
        record = {
            "file": unit,
            "name": method or str(test),
            "kind": "skip",
            "suite": [type(test).__name__] if method else [],
        }
        record_out.write(json.dumps({"skipped_test": record}) + "\n")
    duration_ms = round((time.monotonic() - started) * 1000)
    record_out.write(json.dumps({"file": unit, "counts": counts, "duration_ms": duration_ms}) + "\n")
    record_out.flush()
    return 0 if result.wasSuccessful() else 1


def unit_main(unit):
    # Records go to the stdout this process was given; everything the tests print goes to stderr.
    record_out = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    try:
        return run_unit(unit, record_out)
    finally:
        record_out.close()


def main(argv):
    parser = argparse.ArgumentParser()
    parser.add_argument("--results", required=True)
    parser.add_argument("--jobs", type=int, required=True)
    parser.add_argument("--unit")
    parser.add_argument("units", nargs="*")
    options = parser.parse_args(argv)
    if options.unit is not None:
        return unit_main(options.unit)
    if options.jobs < 1 or not options.units:
        parser.error("needs --jobs of at least 1 and one or more units")
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8")
    lock = threading.Lock()

    def launch(unit):
        child = subprocess.run(
            [sys.executable, os.path.abspath(__file__), "--results", options.results, "--jobs", "1", "--unit", unit],
            stdout=subprocess.PIPE,
            env=env,
        )
        with lock:
            with open(options.results, "a", encoding="utf-8") as out:
                out.write(child.stdout.decode("utf-8"))
        return child.returncode

    with concurrent.futures.ThreadPoolExecutor(max_workers=options.jobs) as pool:
        codes = list(pool.map(launch, options.units))
    return 0 if all(code == 0 for code in codes) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
