#!/usr/bin/env python3
"""Compact a plain word list into scrabble/words.txt.

Input: one word per line (any case). Output: sorted, upper-case, words of
2..15 letters, front-coded: each line starts with one character giving how
many leading letters are shared with the previous word ('0'-'9', then
'a'-'f' for 10..15), followed by the remaining letters.

    python3 tools/scrabble_words.py sowpods.txt
"""
import sys
import os

SRC = sys.argv[1] if len(sys.argv) > 1 else "sowpods.txt"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scrabble", "words.txt")

words = set()
with open(SRC, encoding="utf-8") as f:
    for line in f:
        w = line.strip().upper()
        if 2 <= len(w) <= 15 and w.isalpha() and w.isascii():
            words.add(w)

words = sorted(words)
out = []
prev = ""
for w in words:
    k = 0
    m = min(len(prev), len(w), 15)
    while k < m and prev[k] == w[k]:
        k += 1
    out.append("0123456789abcdef"[k] + w[k:])
    prev = w

with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    f.write("\n".join(out))
print(f"{len(words)} words -> {OUT} ({os.path.getsize(OUT)//1024} KB)")
