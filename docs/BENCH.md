# Benchmarks

Open `bench.html` (web build only) and choose an input size; it prints the table and a copyable JSON report. The pipelines are fixed so runs stay comparable:

| Id | Pipeline |
|---|---|
| A | CSV → ChangeType (date, int, 2× number) → Filter `[quantity] > 5 and [status] = "shipped"` |
| B | A → GroupBy (2 keys; sum, mean, count) |
| C | A → Merge with 5,000 customers → Sort 2 keys |
| D | ChangeType → Select → Unpivot → Pivot (sum) |
| E | Excel sheet → PromoteHeaders → ChangeType |
| F | ChangeType → custom column `[quantity] * [unit_price] * (1 - Coalesce([discount], 0))` → Filter |

## Built-in engine, 100,000 rows (headless Chromium, editor sandbox)
Times are full-data runs. In the step columns, Source is CSV parse and Pivot is the pivot step on its own.

| | 1.1 before | 1.1 after | Change |
|---|---|---|---|
| Pipeline D, Pivot step | 161 ms | 65 ms | −60% (streaming accumulators instead of per-cell arrays) |
| Pipeline D, full | 287 ms | 176–264 ms | about −25% |
| Source step (CSV parse into columns) | 64–129 ms | 43–88 ms | about −30% (parse straight into column arrays, no transpose) |
| Preview of a CSV over 8 MB | decodes the whole file | decodes the first 4 MB only | O(preview) instead of O(file) |

Sandbox timings vary by ±30% between runs, so compare medians from your own machine. Record your runs below.

## Your machine
| Date | Machine / browser | Rows | A | B | C | D | E | F |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |

## Polars engine against the built-in engine (release build, CI)

Run from the Actions tab: Engine benchmark, Run workflow (`.github/workflows/bench.yml`). The job builds the
engine in release mode on a GitHub-hosted Ubuntu runner, runs the same pipelines as above on both engines
(the built-in engine in headless Chromium on the same machine), and checks that both return the same number of rows.
The numbers below are one run; runner speed varies, so compare the columns of one run with each other.

#### Pipelines, 1,000,000 input rows

Full-data run, cold then warm. Speed-up is built-in warm over Polars warm. Pipelines G and H are Custom SQL (G filters, groups on two keys and orders by both; H joins to a second query, filters and orders by two columns), lowered to the Polars `sql` op.

| Pipeline | Built-in cold | Built-in warm | Polars cold | Polars warm | Speed-up | Rows out |
|---|---|---|---|---|---|---|
| A · types + filter | 537 ms | 498 ms | 156 ms | 169 ms | 2.9x | 374,674 (same) |
| B · A + group by | 641 ms | 627 ms | 166 ms | 161 ms | 3.9x | 168,270 (same) |
| C · A + merge + sort | 846 ms | 723 ms | 236 ms | 220 ms | 3.3x | 374,674 (same) |
| D · unpivot + pivot | 996 ms | 1.31 s | 612 ms | 599 ms | 2.2x | 1,000,000 (same) |
| G · custom SQL group by | 1.18 s | 1.05 s | 188 ms | 173 ms | 6.1x | 168,270 (same) |
| H · custom SQL join + order by | 3.00 s | 2.65 s | 252 ms | 228 ms | 11.6x | 750,130 (same) |
| F · formula column + filter | 641 ms | 615 ms | 168 ms | 180 ms | 3.4x | 409,974 (same) |

#### Preview (first 1,000 rows)

| Pipeline | Built-in cold | Built-in warm | Polars cold | Polars warm | Speed-up | Rows out |
|---|---|---|---|---|---|---|
| A · types + filter | 537 ms | 498 ms | 156 ms | 169 ms | 2.9x | 374,674 (same) |
| B · A + group by | 641 ms | 627 ms | 166 ms | 161 ms | 3.9x | 168,270 (same) |
| C · A + merge + sort | 846 ms | 723 ms | 236 ms | 220 ms | 3.3x | 374,674 (same) |
| D · unpivot + pivot | 996 ms | 1.31 s | 612 ms | 599 ms | 2.2x | 1,000,000 (same) |
| G · custom SQL group by | 1.18 s | 1.05 s | 188 ms | 173 ms | 6.1x | 168,270 (same) |
| H · custom SQL join + order by | 3.00 s | 2.65 s | 252 ms | 228 ms | 11.6x | 750,130 (same) |
| F · formula column + filter | 641 ms | 615 ms | 168 ms | 180 ms | 3.4x | 409,974 (same) |

#### Exports and full evaluate, 4,000,000 input rows

| Run | Buffered peak | Streamed peak | Buffered time | Streamed time |
|---|---|---|---|---|
| Export csv | 390 MB | 297 MB | 1.0 s | 0.9 s |
| Export parquet | 385 MB | 299 MB | 0.4 s | 0.2 s |
| Export arrow | 605 MB | 289 MB | 0.3 s | 1.1 s |
| Full evaluate | 388 MB | 290 MB | 0.2 s | 0.1 s |

The run above is the pull request 13 branch on 2026-12-01. A second run of the same code on a slower runner (the built-in engine 1.7 times slower, Polars 1.6 times) gave speed-ups of A 3.1x, B 4.4x, C 4.0x, D 2.1x, G 5.8x, H 8.9x, F 2.9x, so compare ratios, not milliseconds, between runs.

What changed between runs. First to second: pipeline F ran at 1.53 s warm against 0.75 s for the built-in engine, because type conversion chained seven string passes per number and two regex passes plus up to seventeen date parses per date; converting numbers and dates in one native pass brought F to 265 ms and the other pipelines down by 30 to 70 percent. Then the changes that made the conversions and the CSV reader match the app (a port of the app's number and date parsers, header names, a check for blank lines, cell-error flags for formulas) cost back part of it: the run after pull request 12 had Polars warm A at 364 ms, B 286, C 401, F 418 against 235, 227, 305, 265 before, with the built-in engine moving 0 to 22 percent. The causes were a scan of the whole file for blank lines, a number parser that built a String per value, a date parser that ran a regex with captures per value, and a regex trim on every text column of every cast. They are removed (a memchr search for the blank-line candidates, allocation-free fast paths for plain numbers and ISO dates, a native blank-text test), and the run above is back at or above the earlier ratios. The conversions are checked against the app by tests on corpora generated from it (`tests/fixtures/numbers.json` and `dates.json`, written by `scripts/gen-fixtures.mjs`).

Preview runs (the first 1,000 rows) are on par: 2 to 8 ms on both engines.

## Polars build (desktop)
Run the same pipelines in the desktop `polars` build with "Prefer Polars" on and off (Engine panel → switch), and record the chip timings here. The target was at least 5× faster on full-data A–C at 1M rows. The CI run above measures 2.9× to 3.9× on A–C (A 2.9×, B 3.9×, C 3.3×; 3.1×, 4.4×, 4.0× on a slower runner), so the target is not met for them; the built-in engine was already faster than the plan assumed after the 1.1 work. Custom SQL does reach it: G 6.1× and H 11.6× (5.8× and 8.9× on the slower runner).

## Installer size

| Build | Built-in | Polars | Difference |
|---|---|---|---|
| `v1.1.0-alpha.6` (published) | 2.33 MB | 9.36 MB | 7.03 MB |
| `3120c24` (CI artifact) | 2.67 MB | 12.45 MB | 9.78 MB |
| `v1.1.0-alpha.7` (published) | 2.82 MB | 13.07 MB | 10.25 MB |
| `v1.1.0-alpha.7` Linux `.deb` (published) | 3.54 MB | 18.38 MB | 14.84 MB |
| `v1.1.0-alpha.8` (published) | 2.82 MB | 13.08 MB | 10.26 MB |
| `v1.1.0-alpha.8` Linux `.deb` (published) | 3.54 MB | 18.38 MB | 14.84 MB |
| Custom SQL branch (pull request 11, CI artifact) | 2.81 MB | 14.59 MB | 11.78 MB |
| Custom SQL branch Linux package (CI artifact) | 3.54 MB | 20.55 MB | 17.00 MB |

The Custom SQL branch adds the polars `sql` feature. Against `v1.1.0-alpha.8` it grows the Windows Polars installer by 1.51 MB (13,078,894 to 14,593,524 bytes) and the Linux Polars package by 2.17 MB (18,381,004 to 20,547,155 bytes); the built-in installers do not grow (2,823,336 to 2,809,268 bytes on Windows). The branch rows are CI artifacts, which are zip files of installers that are already compressed, so they match the installers to within a few KB. The Phase 2 budget for the Windows Polars installer is 18.9 MB (8.9 MB at the start of the plan plus 10 MB), so 14.59 MB leaves 4.3 MB.

About 3.5 MB of the growth since the start of the plan is the `panic = "unwind"` release setting that lets a Polars panic fall back instead of ending the app.

## Polars engine: streaming full runs and exports
Peak memory and wall time for the Polars engine's full runs and exports, with and without
streaming. The benchmark is `desktop/src-tauri/engine/tests/bench_stream.rs`. It writes a Parquet
file (id, region, qty, price, note), filters `qty >= 3`, rounds `price`, and either evaluates or exports
the result. Each measurement is a fresh process; peak memory is the process's maximum resident set.

```
BENCH_ROWS=12000000 BENCH_MODE=buffered BENCH_FORMAT=csv \
  /usr/bin/time -v cargo test --release --test bench_stream -- --ignored --exact bench_export --nocapture
```

`BENCH_MODE=buffered` collects the whole result and writes it with the previous writers.
`BENCH_MODE=streamed` (the default) runs the production `export` and `evaluate`.
`BENCH_FORMAT` is `csv`, `parquet` or `arrow`. The dataset is created on first use in `BENCH_DIR`
(default `/tmp/floe_bench`) and reused.

### Results

Measured on one CPU, 4 GB of memory, a debug build (opt-level 0). Memory is meaningful; absolute times are
not, and the two modes are compared on the same machine. 12 million input rows, 8.4 million output rows.

| Run | Buffered peak | Streamed peak | Buffered time | Streamed time |
|---|---|---|---|---|
| Export CSV | 1142 MB | 292 MB | 22.4 s | 23.2 s |
| Export Arrow | 1736 MB | 277 MB | 8.5 s | 9.0 s |
| Export Parquet | 1142 MB | 293 MB | 26.2 s | 24.7 s |
| Full evaluate | 1141 MB | 848 MB | 8.7 s | 9.0 s |

Run-to-run noise on this machine is up to about 10%, so the times are equal within noise; streaming is not
consistently faster or slower. The streamed CSV file is byte for byte the file the buffered writer produces
(504,429,576 bytes), and the row count it reports (8,400,000) is exact.

On 4 million input rows (2.8 million output) a streamed export peaked at 231 to 251 MB for every format, against
426 to 666 MB buffered, so the streamed peak does not grow with the data. A full evaluate keeps its result in memory,
so streaming only removes the intermediate copies.

### Notes

- The streamed CSV count of exported rows reads the written file once and counts newlines outside quotes in
  constant memory. Counting by re-reading it with the CSV reader added about 270 MB and 2 s.
- Excel exports and preview runs still collect in memory.
