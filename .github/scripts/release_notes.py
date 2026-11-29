import argparse
import json
import os

VARIANTS = (("builtin", "Floe", "built-in engine (recommended)"), ("polars", "Floe-polars", "adds the native Polars engine"))


def load(path):
    try:
        with open(path) as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return None


def decide(matrix, variant):
    if matrix is None:
        return "untested", "the Linux test results were not produced"
    counts = matrix.get("variants", {}).get(variant)
    if not counts:
        return "untested", "no test leg ran for this package"
    failed, passed, total = counts.get("fail", 0), counts.get("pass", 0), sum(counts.get(key, 0) for key in ("pass", "fail", "not_tested"))
    if failed:
        return "failed", "%d of %d test legs failed" % (failed, total)
    if passed == 0:
        return "untested", "none of its %d test legs could run" % total
    return "passed", ""


def remove(path):
    for name in (path, path + ".sha256"):
        if os.path.exists(name):
            os.remove(name)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dist", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--prerelease", default="false")
    parser.add_argument("--matrix-json", default="")
    parser.add_argument("--matrix-md", default="")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    version = args.version
    matrix = load(args.matrix_json) if args.matrix_json else None

    attached, untested, skipped = [], [], []
    for variant, prefix, description in VARIANTS:
        name = "%s_%s_amd64.deb" % (prefix, version)
        path = os.path.join(args.dist, name)
        if not os.path.exists(path):
            continue
        state, reason = decide(matrix, variant)
        if state == "failed":
            remove(path)
            skipped.append((name, reason))
            continue
        attached.append((name, description))
        if state == "untested":
            untested.append((name, reason))

    lines = []
    if args.prerelease == "true":
        lines += ["**Pre-alpha — for testing only.** Expect bugs.", ""]
    lines += [
        "Windows installers:",
        "- `Floe_%s_x64-setup.exe` — built-in engine (recommended)." % version,
        "- `Floe-polars_%s_x64-setup.exe` — adds the native Polars engine (about 10 MB larger)." % version,
        "",
        "Builds are **not code-signed**, so Windows SmartScreen will show a warning. Choose *More info* then *Run anyway*. SHA-256 checksums are attached. There is no auto-update yet.",
        "",
    ]
    if attached or skipped:
        lines.append("Linux packages (Debian and Ubuntu, 64-bit, built on Ubuntu 22.04):")
        for name, description in attached:
            lines.append("- `%s` — %s." % (name, description))
        for name, reason in skipped:
            lines.append("- `%s` is **not attached**: %s. See the table below." % (name, reason))
        lines.append("")
        if len(attached) > 1:
            lines.append("Both are the package `floe`, so installing one replaces the other. Install with `sudo apt install ./%s`; apt pulls in WebKitGTK 4.1 and GTK 3." % attached[0][0])
            lines.append("")
        elif attached:
            lines.append("Install with `sudo apt install ./%s`; apt pulls in WebKitGTK 4.1 and GTK 3." % attached[0][0])
            lines.append("")
        for name, reason in untested:
            lines.append("**`%s` was not tested:** %s." % (name, reason))
            lines.append("")
        if args.matrix_md and os.path.exists(args.matrix_md):
            with open(args.matrix_md) as handle:
                lines += [handle.read().rstrip(), ""]
        else:
            lines += ["The Linux test table was not produced for this release, so treat the Linux packages as untested.", ""]
    else:
        lines += ["Linux packages were not built for this release.", ""]
    lines.append("Floe runs entirely on your PC. Files are never uploaded.")
    with open(args.out, "w") as handle:
        handle.write("\n".join(lines) + "\n")
    print("attached: %s; skipped: %s; untested: %s" % ([n for n, _ in attached], [n for n, _ in skipped], [n for n, _ in untested]))


if __name__ == "__main__":
    main()
