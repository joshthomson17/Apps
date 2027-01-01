# How the games fit together

One look, one way of doing things. If two games do the same thing differently, that's a bug.

## Files

```
shared/page.html   the page every game is built from
shared/theme.css   colours, type, buttons, sheets, bars, results
shared/shell.js    home, setup, top bar, menu, results, messages, sound
shared/lobby.js    playing with friends: name, start, join, invite, rejoin, leave
shared/room.js     the game log every phone keeps (net.js, mesh.js and bytes.js sit under it)

<game>/src/app.html    <section id="game">: the board and nothing else
<game>/src/app.css     only what that board needs
<game>/src/app.js      draws the board, starts the shell
<game>/src/engine.js   the rules, with no screen or network
<game>/src/bot.js      the computer players (Scrabble's are in its engine and worker)
<game>/src/rules.js    the engine in the shape room.js wants
<game>/src/art.svg     the picture on the home screen and the icon
```

Poker has its own `table.js` and `deck.js` in place of `room.js` and `rules.js`, because its
cards are encrypted and its table keeps going when several people act at once. It plugs into
the same lobby and shell.

## Every game goes like this

1. **Home**: picture, title, one line. Cards for games to resume or rejoin. **Play solo**,
   **Play with friends**. How to play, Refresh app.
2. **Play solo** opens *New game*: that game's choices, then **Start game**. Levels are always
   Easy, Medium, Hard. The last choices are remembered.
3. **Play with friends** asks for **your name**, there and only there (or on opening an invite
   link, if it isn't known yet). It is remembered. Then **Start a game** or **Join a game**.
4. Starting shows the **invite**: QR code, code, share link, who's here. Joining is by camera,
   code or link. Anyone can press **Start game**.
5. **During a game**: back arrow (your game or seat is kept), where we are, menu. The menu is
   always Invite friends, this game's own items, How to play, Sound, Vibration (where the phone can),
   Refresh app, then New game or Leave game.
6. **Your turn** is always the same gold cue, sound and buzz. Someone going quiet is always the
   same line under the top bar.
7. **Results**: who won, everyone ranked, **Play again**, see the board, Home.

Every button ticks under your finger, and turns, deals and wins buzz. That comes with
`shell.js`; a board only lists what it has to tap that isn't a `<button>`.

Nothing jumps. A control keeps its place and size whatever else changes: something that comes and
goes has its space kept, or is greyed out, or lies over the top. Notices such as “Ben is away”
stand in for the title. A sheet stands on its bottom edge, so its buttons stay under your thumb.
`node tools/still_test.mjs` plays every game and names anything that moved.

A refresh always comes back to the same place.

## Look

- Green felt, cream paper for sheets, gold for the thing to press, red only for card suits,
  warnings and leaving. Use the variables in `theme.css`; don't invent new greens and golds.
- Titles in the serif, everything else in the system font.
- Buttons, chips, sheets and segmented choices come from `theme.css`. Corners are 11 to 14px on
  controls and 22px on sheets.
- A board may have its own colours where the real game does (Scrabble's squares, a chip).
- The player whose turn it is gets gold.
- Poker's table is in 3D. Everything you press or read is still the same flat page on top of it,
  in the same places, and hidden only while the camera comes down.

## Words

Short and plain. Sentence case. "Start game", "Join game", "Leave game", "Play again", "Back to
the game" mean the same thing everywhere. No talk of servers, encryption or checking.
