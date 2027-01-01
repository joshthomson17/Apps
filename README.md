# Games

Four small browser games with one look and one way of doing things. Each installs to the
home screen as its own app, plays offline against the computer, and plays with friends
phone to phone with nobody hosting.

| Game | Route | Players |
| --- | --- | --- |
| Cribbage | `cribbage/` | 2 |
| Poker | `poker/` | 2 to 8 |
| Scrabble | `scrabble/` | 2 to 4 |
| Yahtzee | `yahtzee/` | 1 to 6 |

[DESIGN.md](DESIGN.md) says what every game shares: the files, the screens, the look and the
words. The root page lists the games. GitHub Pages publishes `main` as is, so run
`python3 build.py` and commit the results after changing anything in `src/` or `shared/`.

```bash
python3 build.py             # rebuild every page
node tools/icons.mjs         # redraw the icons from each game's src/art.svg
node tools/shell_test.mjs    # the shared screens, driven by a toy game
node tools/same_test.mjs     # holds every game to the same screens, words and places
node tools/still_test.mjs    # plays every game and names anything that jumped
node tools/room_test.cjs     # the shared friends game under bad networks
node tools/pwa_test.mjs      # installing, refreshing and offline play, every game
```

---

## Cribbage (`cribbage/`)

Cribbage against the computer or a friend, in a **single HTML file**. The home screen,
inviting, menus and results are the ones every game shares: see [DESIGN.md](DESIGN.md).

<p align="center"><img src="cribbage/icon-192.png" width="90" alt="app icon"></p>

### How it works

- **Nobody is the host.** With a friend, both phones hold the whole game as a signed log
  of moves (`shared/room.js`), so either can reload, drop out or go home and **Rejoin**.
- **Only choices are moves:** discards and cards played. The cut, Go, the count and the
  next deal happen by themselves, so the game never waits for a tap on Continue, and each
  player reads the show at their own pace.
- **Both discard at once.** The log takes the non-dealer's first; a dealer who is quicker
  has their choice kept on their phone and sent when it can be.
- **No skipping.** If one player is away the game waits. If they leave for good, the
  other is told and can play whoever joins next.
- **Friendly trust.** Each phone could work out the other hand from the log. The app
  never shows it.

### Playing the computer

- **Easy** often settles for a middling discard or a random card. **Medium** keeps the
  best hand it can see and pegs sensibly. **Hard** averages each discard over every
  possible starter and the likely crib, and plays its cards out against many hands you
  might hold. Hard beats Medium about 60% of the time, and Medium beats Easy about 90%.
- **It plays fair.** The bot gets the same filtered view a second phone would:
  never your cards, the crib or the deck.
- The game saves after every card. Close it, reload it or go home, then **Resume**.

### Full cribbage rules

Cut for deal, six-card deal, discards to the crib, the starter cut ("his heels"),
the play to 31 with fifteens, pairs, runs, gos and last card, then the show —
counted in proper order (pone, dealer, crib) with an itemized breakdown of every
fifteen, pair, run, flush and his nobs. First to 121 wins on the spot, and yes,
skunks are called out.

### Development

```
cribbage/src/app.html   the table
cribbage/src/app.css    the score track, table and cards
cribbage/src/app.js     draws the table, starts the shell
cribbage/src/engine.js  pure rules engine (no DOM); same seed + same actions = same state
cribbage/src/bot.js     the computer's decisions (pure)
cribbage/src/solo.js    session: a saved game against the computer
cribbage/src/rules.js   the engine as moves in a shared log (pure)
cribbage/src/friends.js session: a game with a friend, over shared/room.js
```

A *session* drives the game and is all the screens know about: `start()`, `act(action)`
and `leave()`, reporting back through `draw(v)` (see `app.js`).

```bash
python3 build.py                    # rebuild every app
node tools/cribbage_test.mjs        # engine tests
node tools/cribbage_bot_test.mjs    # the bot: legal, fair, and Hard > Medium > Easy (about a minute)
node tools/cribbage_rules_test.mjs  # whole games through the shared log, replayed exactly
node tools/cribbage_e2e.mjs         # two phones over WebRTC, about 2 min (needs playwright + chromium)
node tools/cribbage_solo_e2e.mjs    # against the computer: reload, resume, offline
node tools/cribbage_crib_table.mjs  # recalculate the bot's table of average crib values
```

---

## Poker (`poker/`)

No-limit Texas Hold'em, tournament or cash game: **Play solo** against one to seven computer
players, or **Play with friends**, two to eight. Screens, theme, inviting and joining are the
shared ones described in `DESIGN.md`. Underneath, poker keeps its own table: no phone hosts
it, so once a game is running any player, including whoever started it, can vanish without
taking the game with them.

### The table

The game opens above a hall of tables, drops through the lamp and tilts down into your seat. The
felt, the chips and the cards are drawn in 3D by `table3d.js`, which is told what the table looks
like now and works out what must have moved. It only ever hears of cards that are already face up
for you. Names, amounts and buttons are ordinary parts of the page, moved to match. Every texture,
from the wool to the gold on the court cards, is painted by `paint.js` when a game opens, so
nothing extra is loaded. Drag the table to look round it.

It draws at full speed only while something moves, and stops once the table has been left alone.
On a phone that can't keep up it draws more simply, then goes back to the flat table, which is also
there for browsers without 3D graphics and for anyone who turns **3D table** off in the menu.
People who have asked for less motion get no camera moves.

### What makes it hostless

| Problem | How it's solved |
| --- | --- |
| **Who holds the game?** | Everyone. Each phone has the full signed log and works out the same state from it. |
| **Who decides?** | A majority, for every single entry (`table.js`: single-decree Paxos per log entry, signed votes). The player to act proposes directly, so a bet settles in one round trip. |
| **Who deals?** | Nobody. Every player shuffles and re-encrypts the deck in turn and proves the shuffle honest in zero knowledge (`deck.js`: threshold ElGamal with Terelius-Wikström proofs). Any majority can open a card together; fewer cannot. |
| **Finding each other** | Encrypted hellos over eight public relays on three unrelated networks (MQTT, Nostr, PeerJS). One working relay is enough. With none, two phones can pair by QR code. |
| **Broken links** | Two roads between any two phones. If the direct link is missing or quiet for 3.5 seconds, the game carries on over the same public relays, signed and encrypted under the table code (anything for one player only is sealed to them), while a new direct link is built. Sockets that look open but died while the phone slept are replaced on waking, so rejoining takes about as long as opening a socket. |
| **No relays either** | Messages route through mutual peers, and new links are negotiated through them, so a running table survives losing every relay. |

The next deck is shuffled in the background while players read the last result, so a new
hand normally appears within a moment. Its name is fixed by the previous hand and the
line-up, and no card in it can be opened until that hand has begun.

### What happens when...

- **someone's signal blips**: a replacement link is lined up after 5s of silence.
- **someone reloads or their phone sleeps**: same seat, same cards, normally within a couple of seconds.
- **someone disappears**: their clock runs, they check or fold, and after 25s they are marked away and not dealt in. If they were already all in, their hand still plays.
- **players go one after another**: fine, right down to the last two.
- **too many go at once for a majority** (or one of two): the rest are offered **Carry on** after 15s. Absent players fold; if the cards can't be opened, bets are returned.
- **everyone goes at once**: reopen the page; the hand resumes from storage.
- **the group splits and both halves carry on**: when they meet again, the history with more votes behind it wins.

### Choosing ahead

While others play you can pick **Check / fold**, **Check**, **Call** at the price shown, or
**Call any**, and it is done when your turn comes. If someone changes the price, a plain check
or call is dropped and you decide as usual. Nobody else can see what you picked.

### Tournament mode

Choose **Tournament** when starting a game: one stack each, no buying back in, and
blinds that rise every 2, 3, 5, 10 or 20 hands, either
steadily (5/10, 10/20, 15/30, 25/50...) or fast, doubling each time. Entry closes when the first hand is dealt;
anyone who joins later watches and plays in the next one.
Two players out in the same hand are ranked by the chips they started it with (equal
stacks tie). Idle players are still dealt in, on a five-second clock. Someone who loses
their connection keeps their chips but isn't dealt in; if that leaves too few to play,
the others can finish without them.

### Playing solo

It works with no
connection at all, and there is no clock unless you choose one. The game is saved after
every move, so closing the app or refreshing loses nothing; the home screen offers to
resume it. When you fold you can skip to the next hand, and if you're knocked out of a
tournament you can skip to the result. Computer players buy back into cash games by
themselves.

- **Easy** plays too many hands, calls too much and rarely bets.
- **Medium** plays sound poker by rule of thumb: position, stack sizes, pot odds, what your
  betting suggests, and the odd bluff.
- **Hard** keeps a weight on every hand each opponent could hold and adjusts them all after
  each thing they do. Then it plays the rest of the hand out a few thousand times for each
  choice it has and takes the best, mixing near ties so it can't be read. It learns how you
  play: how often you raise, re-raise, bet and back down. In tests it beats Medium, sound
  steady play, and someone who just keeps betting, by a wide margin.

Computer players only ever see what someone in their seat would: their own two cards, the
board and the betting. `bot.js` is never given the deck.

### Limits worth knowing

- More than half of a hand's players colluding with modified apps could see cards. That is the price of surviving dropouts.
- Once someone is out of the game for good, the other phones show them their cards, so they can watch the rest face up. A late arrival never sees them. Someone who is out could still whisper.
- Heads-up, both phones are needed to open a card.
- Two phones on networks that both block direct connections play through the public relays, which see only encrypted traffic, its size and its timing.
- Clearing browser data loses your seat (you rejoin as a new player). Play chips only.

### Development

```
poker/src/engine.js  rules, pots and the log's state machine (pure)
poker/src/table.js   agreement, recovery, sync (no networking or timers of its own)
poker/src/deck.js    the encrypted deck (runs in Web Workers)
poker/src/friends.js the table in the shape the shared lobby wants
poker/src/solo.js    you against the computer: stands in for table.js, no networking
poker/src/bot.js     how the computer players decide (pure)
poker/src/app.js     draws the table, starts the shell
poker/src/table3d.js the table in 3D
poker/src/paint.js   paints its textures and shapes its parts
poker/src/fx.js      chip and card animation on the flat table (decorative only)
shared/mesh.js       gossip and relaying between players
shared/net.js        WebRTC links, the public relays as a second road, QR pairing
vendor/noble.min.js  @noble/curves 2.5.2, hashes and ciphers (MIT, Paul Miller), bundled with esbuild
vendor/three.min.js  the parts of three.js 0.170 the 3D table uses (MIT); made by tools/three.mjs
```

```bash
node tools/poker_engine_test.cjs     # rules, side pots, 20,000-hand soak
node tools/poker_deck_test.cjs       # dealing, and that cheating is rejected
node tools/poker_sim.cjs 1 40 10     # chaos: seed, runs, simulated minutes each
node tools/poker_e2e.mjs             # real browsers and WebRTC (needs Playwright)
node tools/poker_e2e.mjs asleep moved apart   # only the ways a phone's connection dies
APART=1 node tools/yahtzee_friends_e2e.mjs     # any friends test, with no direct links at all
node tools/poker_solo_test.cjs       # computer players: legal, fair, and better at each level
node tools/poker_solo_e2e.mjs        # playing the computer, offline, in a real browser
```

Add `?relays=mqtt+wss://...,nostr+wss://...` to use your own relays.

---

## Scrabble (`scrabble/`)

The classic board, **against the computer or with 2 to 4 friends on their own phones**.
One file of about 1.7 MB, word list included. Home, setup, inviting, the menu and results
are the shared ones described in [DESIGN.md](DESIGN.md).

- **Playing.** Drag tiles or tap them, shuffle, take them back. The Play button shows what the
  word would score. Tiles can be tried out while waiting for a turn, and stay where they are
  after a refresh.
- **Real rules.** Standard 100-tile bag, premium squares, blanks, 50-point bingos, swaps and
  passes. It ends when someone uses their last tile, or after six scoreless turns in a row
  (eight with four players; being skipped while away doesn't count). Every word is checked
  against a 267,751-word Collins-style (SOWPODS) list.
- **The computer.** *Hard* finds the highest-scoring word on the board every turn (an
  Appel–Jacobson generator over a trie of the word list). *Medium* and *Easy* pick weaker
  ones. **Hint** shows the best word for your tiles.
- **With friends.** Nobody is the host (`shared/room.js`). Racks are hidden by the screen
  only, so play with people you trust.
- **Same words for everyone.** Each game carries a short fingerprint of its word list, and a
  phone with a different one is told to refresh. The list is front-coded to about 1.1 MB and
  unpacked in a Web Worker, so the screen never stalls.

```
scrabble/words.txt      the word list
scrabble/src/app.html   the board, rack and buttons
scrabble/src/app.css    the board's own colours and layout
scrabble/src/app.js     drawing, moving tiles about, and starting the shell
scrabble/src/engine.js  board, scoring, dictionary, move generator
scrabble/src/rules.js   a whole game as pure rules, for solo and friends alike
scrabble/src/worker.js  the word list and the computer player, off the main thread
```

```bash
python3 tools/scrabble_words.py <wordlist.txt>   # regenerate the word list
node tools/scrabble_test.mjs                     # engine
node tools/scrabble_rules_test.cjs               # 360 whole games between bots, illegal moves, endings
node tools/scrabble_e2e.mjs                      # against the computer in a browser, offline too (needs Playwright)
node tools/scrabble_friends_e2e.mjs              # up to four phones over real WebRTC
```

---

## Yahtzee (`yahtzee/`)

Yahtzee on your own, against the computer, or with up to five friends on their own
phones. It looks and works like the other games: see [DESIGN.md](DESIGN.md) for the
screens, the theme and how friends games fit together.

- **The whole card.** Thirteen rounds, three rolls, tap dice to hold. Open boxes show what
  they would score, and the card says how the upper-section 35 bonus is going. It is one
  column like the real thing, or its two halves side by side where that fits better.
- **Multiple Yahtzees done properly.** Every Yahtzee after a 50 in the Yahtzee box adds a
  **100-point bonus**, ticked on the card. The **Joker** rule is enforced: the matching
  upper box if open, otherwise any open lower box at full value (25 / 30 / 40 / dice total),
  otherwise a zero in an upper box. A zeroed Yahtzee box gives Joker scoring but no bonus.
- **Play solo** without opponents is for a best score: **Undo** the last box until you roll
  again, and statistics in the menu. Only these games count towards them.
- **Play solo** against one to three opponents. Alone, *Easy* averages about 165, *Medium*
  215 and *Hard* 253 (perfect play is 254.6). Tap the dice to hurry them along.
- **Play with friends**: everyone sees each roll, hold and score as it happens; tap a name
  to see that card. If someone disappears for 20 seconds the others can skip them: the dice
  they had rolled, or one fresh roll, go in the box that gives up least.
- Keyboard: space or enter rolls, 1 to 5 hold dice, Z undoes.

```
yahtzee/src/app.html   the board: player strip, score card, dice
yahtzee/src/app.css    the card and the dice
yahtzee/src/app.js     draws the board, acts out every move, starts the shell
yahtzee/src/engine.js  scoring, joker rules and totals (pure)
yahtzee/src/rules.js   turns for any number of players (pure; every kind of game uses it)
yahtzee/src/bot.js     the computer players (pure)
```

```bash
node tools/yahtzee_test.mjs           # scoring, rules, and how well each level plays
node tools/yahtzee_e2e.mjs            # solo games in a browser (needs Playwright)
node tools/yahtzee_friends_e2e.mjs    # three phones over real WebRTC, dropouts included
node tools/yahtzee_values.cjs         # solve the game again to retune the hard player
```

---

## Third-party code

jsQR (Apache 2.0), qrcode-generator (MIT) and the noble cryptography libraries (MIT)
are bundled; see
[THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).
