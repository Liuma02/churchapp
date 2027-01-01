# KJV dataset

| | |
| --- | --- |
| Source | eBible.org `eng-kjv2006`, USFM, source dated 2026-11-15, downloaded 23 December 2026 |
| Apocrypha | eBible.org `eng-kjv`, USFM, source dated 2026-11-15, downloaded 23 December 2026: `source/eng-kjv_usfm.zip`, SHA-256 `2d88d0a00a0af0862457416c15656f617cfa64fe4c52b68cd8c4127302385508` |
| Archive | `source/eng-kjv2006_usfm.zip`, SHA-256 `78f16ccdd16a03866285e103a0bb147480efaab6466d345e6de26a6cf0486d92` |
| Licence | Public Domain, as stated by eBible.org. UK printing is subject to Crown letters patent |
| Result | `kjv.json`: 66 books, 1,189 chapters, 31,102 verses, 116 psalm headings; Apocrypha 14 books, 173 chapters, 5,720 verses |

Checks, repeated by `scripts/build-kjv-dataset.mjs` and `kjv:import --validate-only`:

1. **Structure**: every book, chapter and verse present once, none empty (`validation-report.json`).
2. **Conversion**: all 31,102 verses equal eBible.org's separate verse-per-line export, ignoring its marks for
   supplied words and paragraphs. No differences.
   The same holds for all 5,720 verses of the Apocrypha. Both files come from eBible.org, so this checks the
   conversion and not eBible.org's own text.
3. **Independent copy** (66 books only): against github.com/aruljohn/Bible-kjv (MIT), numbering is identical and 59 verses differ in
   wording or spelling, such as *throughly* and *thoroughly*, or *Zerah* and *Zarah*. These are listed in
   `cross-check.json`. The eBible.org text was kept in every case.
