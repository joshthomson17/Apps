#!/usr/bin/env python3
"""Makes poker/src/letters.js: the outlines of the letters and numbers on a playing card, so that they
look the same on every phone. From Lora (SIL Open Font License). Needs fonttools and brotli.
    python3 tools/letters.py lora-latin-600-normal.woff2        (from the npm package @fontsource/lora)"""
import os, sys
from fontTools.ttLib import TTFont
from fontTools.pens.basePen import BasePen
from fontTools.pens.boundsPen import BoundsPen

font = TTFont(sys.argv[1]); glyphs = font.getGlyphSet(); names = font.getBestCmap()
def bounds(ch): b = BoundsPen(glyphs); glyphs[names[ord(ch)]].draw(b); return b.bounds
SCALE = 200 / bounds('H')[3]  # a capital is 200 high

class Path(BasePen):
    """An SVG path in whole steps from point to point, standing on y = 0 and centred on x = 0."""
    def __init__(self, middle): super().__init__(glyphs); self.out = ''; self.at = (0, 0); self.middle = middle
    def add(self, letter, *points):
        nums = []
        for p in points: q = (round((p[0] - self.middle) * SCALE), round(-p[1] * SCALE)); nums += [q[0] - self.at[0], q[1] - self.at[1]]
        self.at = q; self.out += letter + ''.join((' ' if i and n >= 0 else '') + str(n) for i, n in enumerate(nums))
    def _moveTo(self, p): self.add('m', p); self.start = self.at
    def _lineTo(self, p): self.add('l', p)
    def _curveToOne(self, a, b, c): self.add('c', a, b, c)
    def _qCurveToOne(self, a, b): self.add('q', a, b)
    def _closePath(self): self.out += 'z'; self.at = self.start

rows = []
for ch in 'A234567891' + '0JQKD':
    x0, _, x1, _ = bounds(ch); p = Path((x0 + x1) / 2); glyphs[names[ord(ch)]].draw(p); rows.append("  '%s': ['%s', %d]" % (ch, p.out, round((x1 - x0) * SCALE)))
with open(os.path.join(os.path.dirname(__file__), '../poker/src/letters.js'), 'w') as f:
    f.write("/* The letters and numbers on a playing card, as outlines: [path, width], 200 to the height of a capital.\n   Made by tools/letters.py from Lora (c) 2011 The Lora Project Authors, SIL Open Font License 1.1. */\nvar LETTERS = {\n" + ',\n'.join(rows) + "\n};\n")
