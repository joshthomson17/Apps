#!/usr/bin/env python3
"""Put each game together as one self-contained page, ready for GitHub Pages.

  shared/page.html + shared/theme.css + <game>/src  -> <game>/index.html
  shared/sw.js                                      -> <game>/sw.js                (offline)
  GAMES below                                       -> <game>/manifest.webmanifest (installable)
  shared/menu.html + GAMES                          -> index.html                  (the list of games)

Every game has the same layout in <game>/src: app.html (the board), app.css, app.js,
engine.js (the rules) and art.svg (the picture for the home screen and the icon; tools/icons.mjs
draws the icons), plus the extra files listed below. Each script gets the id
"src-<file name>" so that a game can hand its source to a worker.
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
COLOUR = "#0a3527"

# Loaded before each game's own files, in this order.
SHARED = ["vendor/qrcode.js", "vendor/jsQR.js", "vendor/noble.min.js", "shared/bytes.js", "shared/mesh.js",
          "shared/net.js", "shared/room.js", "shared/shell.js", "shared/lobby.js"]

GAMES = {
    "cribbage": {
        "name": "Cribbage", "about": "First to 121. Two players.",
        "scripts": ["engine.js", "bot.js", "solo.js", "rules.js", "friends.js", "app.js"],
    },
    "poker": {
        "name": "Poker", "about": "Texas Hold’em, tournament or cash. Two to eight players.",
        "scripts": ["deck.js", "engine.js", "table.js", "bot.js", "solo.js", "fx.js", "letters.js", "paint.js", "table3d.js", "friends.js", "app.js"], "texts": ["../vendor/three.min.js"],
    },
    "scrabble": {
        "name": "Scrabble", "about": "The classic word game. Two to four players.",
        "scripts": ["engine.js", "rules.js", "app.js"], "texts": ["words.txt", "src/worker.js"],
    },
    "yahtzee": {
        "name": "Yahtzee", "about": "Thirteen rounds, five dice. One to six players.",
        "scripts": ["engine.js", "rules.js", "bot.js", "app.js"],
    },
}


def read(*path):
    with open(os.path.join(ROOT, *path), encoding="utf-8") as f:
        return f.read()


def write(text, *path):
    with open(os.path.join(ROOT, *path), "w", encoding="utf-8") as f:
        f.write(text)


def script(path, kind=""):
    body = re.sub(r"^//# sourceMappingURL=.*$", "", read(path), flags=re.M).strip("\n")
    if "</script" in body.lower():
        sys.exit(f"refusing to inline {path}: contains </script>")
    name = re.sub(r"(\.min)?\.\w+$", "", os.path.basename(path))
    return f'<script{kind} id="src-{name}">\n{body}\n</script>'


def fill(page, **parts):
    return re.sub(r"@([A-Z]+)@", lambda m: parts[m.group(1)], page)


def build(game, spec):
    src = f"{game}/src/"
    scripts = [script(f"{game}/{t}", ' type="text/plain"') for t in spec.get("texts", [])]
    scripts += [script(p) for p in SHARED + [src + s for s in spec["scripts"]] + ["shared/pwa.js"]]
    page = fill(read("shared", "page.html"), NAME=spec["name"], ABOUT=spec["about"], BODY=f'<template id="art">{read(src, "art.svg").strip()}</template>\n' + read(src, "app.html").strip("\n"),
                CSS="\n" + read("shared", "theme.css") + read(src, "app.css"), SCRIPTS="\n".join(scripts))
    write(page, game, "index.html")
    write(read("shared", "sw.js").replace("@APP@", game), game, "sw.js")
    # No "id": it would resolve against the site root and could make the games clash.
    # It defaults to start_url, which is different for each one.
    write(json.dumps({
        "name": spec["name"], "short_name": spec["name"], "start_url": "./", "scope": "./",
        "display": "standalone", "background_color": COLOUR, "theme_color": COLOUR,
        "icons": [{"src": f"icon-{s}.png", "sizes": f"{s}x{s}", "type": "image/png", "purpose": p}
                  for s in (192, 512) for p in ("any", "maskable")],
    }, ensure_ascii=False, indent=2) + "\n", game, "manifest.webmanifest")
    print(f"{game}/ written ({len(page.encode()) / 1024:.0f} KB)")


def menu():
    items = "\n".join(
        f'    <li><a href="{g}/"><img src="{g}/icon-192.png" alt="" width="68" height="68">'
        f'<span><b>{s["name"]}</b><small>{s["about"]}</small></span></a></li>' for g, s in GAMES.items())
    write(fill(read("shared", "menu.html"), CSS="\n" + read("shared", "theme.css"), GAMES=items), "index.html")


if __name__ == "__main__":
    for game, spec in GAMES.items():
        build(game, spec)
    menu()
