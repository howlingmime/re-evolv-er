# Re-Evolver

**[▶ Play Re-Evolver](https://howlingmime.github.io/re-evolv-er/)** in your
browser. There is nothing to install.

From the first cell to the first fire, and on to whatever comes after us. A
third-person game about evolving: you begin as a protocell in a warm pool by a
volcanic vent and, six ages later, stand on the savanna as an early human with
night coming on. Three ages after that you have been a cyborg and an uploaded
mind, and are about to join a hive mind singing round a star. Plain ES modules
and three.js, no build step, no dependencies. Every mesh, texture and sound is
generated in code.

It takes its premise from the 1983 Commodore 64 game *Evolution* (live through
a chain of creatures, each stage a little game of its own, from amoeba to
human). It is built in the style of its sibling projects (*The Quiet
Hours*, *Dungeon Delve*, *Escape from Hellcatraz*): SoliStation's toon
renderer, and **three ways through every stage**.

| | Age | You are | Ways on |
|---|---|---|---|
| 1 | **The Primordial Pool**, 3.8 billion years ago | Protocell | ◆ Engulf the Great Gulper · ◐ Ride the vent current · ✦ Take a guest (the mitochondrion) |
| 2 | **The Cambrian Reef**, 520 million years ago | Finling | ◆ Grow jaws, take the Raker · ◐ Through the kelp to the open sea · ✦ Gulp air and rise over the reef |
| 3 | **The Devonian Shore**, 375 million years ago | Fishapod | ◆ Take the beach from the Sea Scorpion · ◐ Past the Lurker, up the river · ✦ Ride the high tide up the channel |
| 4 | **The Last Night**, 66 million years ago | Night-shrew | ◆ Take Old Scar’s burrow · ◐ Creep to the hollow log · ✦ Sniff out soft earth and dig |
| 5 | **The Thinning Forest**, 7 million years ago | Forest ape | ◆ Face down Big Brow · ◐ Downwind of the Cat to where the trees end · ✦ Crack a nut with a stone |
| 6 | **The First Fire**, 300,000 years ago | Early human | ◆ Make a spear, face the lion · ◐ Carry fire home through the grass · ✦ Leave your handprint on the cave wall |
| 7 | **The Chrome City**, a hundred years from now | Cyborg | ◆ Bolt on upgrades, break the Warden · ◐ Through the steam and up the uplink mast · ✦ Splice the power, fit a neural lace |
| 8 | **The Lattice**, the afternoon of the singularity | Uploaded mind | ◆ Overwrite the Old Daemon · ◐ Through the firewalls to the back door · ✦ Copy yourself and be in two places at once |
| 9 | **The Chorus**, after anyone was counting | Swarmling | ◆ Sing the Great Silence down · ◐ Ride the star-dust to the heart and let go · ✦ Find the chord. Every way ends in the hive mind |

Each way suits a different temperament: **Tooth** (◆, take it by force),
**Shadow** (◐, slip past unseen) and **Spark** (✦, work out what the world
wants). **The Lineage** (Tab) records the way you took through each age, and
at the end it reads your line back to you: the Hunter, the Survivor, the
Thinker, or one of the mixes in between (the Ambusher, the Engineer, the
Trickster, the Balanced).

## Playing

To run it locally:

```
npm run dev        # http://localhost:5173 (node serve.js, no dependencies)
```

Pick an age on the title screen (any of them is open), click **Begin**, then
click the scene to capture the mouse.

| Key | |
|---|---|
| W A S D, mouse | move (relative to the camera), look around; wheel zooms |
| Click / Space | bite, strike, jab |
| Shift | dash: fast and loud, costs stamina |
| C (toggle) / Ctrl (hold) | creep; in kelp, weed, ferns, grass, steam, static or dust, **hide** |
| E | use, take, put down, listen; hold to dig |
| Q | **Sense**: reveals what’s hidden nearby and marks every hunter for a few seconds (in the forest, the wind arrow on the map lights up) |
| Tab | the Lineage |
| N | sound on or off |
| R / F | swim up / down (the reef). Too near the surface and the Skimmer, a seabird, circles and plunges: dive when it folds its wings |
| V | **Look**: switch between the toon look and the Natural look (also on the title screen; remembered) |
| Esc | pause |

- **Growing.** Eat (motes, trilobites, millipedes, beetles, fruit) to fill
  GROWTH. A fully grown body is bigger and bites harder, and the Tooth way
  through each age needs it. After the first fire the bar is called UPGRADES,
  MEMORY and then VOICES, and in the city you can see each upgrade on you.
- **Being hunted.** Hunters notice you by sight (a cone in front of them, shorter
  in the dark), by sound (walking, and more so dashing), and in the forest by
  smell, carried downwind. A `?` over one means it's suspicious and will stop
  and stare; `!` means it's coming. A creature that can't see you gives up after
  a while. Crouch in cover and it can't see you unless it is on top of you.
- **Fighting.** Hunters wind up before they strike, so step back out of reach
  and bite after. A bite on something that hasn't noticed you does triple damage.
- **Dying.** When you die your line goes on: a brother or sister wakes at the
  start of the age. What you killed stays dead, and the bosses lick their
  wounds but don't heal completely.
- **Breath** (the shore): out of water it runs down, and in the drained
  channel's mud it runs down twice as fast. The tide comes in every 48 seconds.
- **The trees** (the forest): climb up and down at trunks (E). You can't step
  off a branch, and the Cat can't follow you up.
- **The ember** (the savanna) burns down in 75 seconds.
- **Brownouts** (the city): every 36 seconds the grid fails for about 14, and
  the drones see half as far until the lights come back.
- **The firewalls** (the lattice): each has two gates that take turns, seven
  seconds each. The Sentinels can't follow you through. A copy of yourself stays
  yours for 70 seconds, unless you leave it at a lock.
- **The dust** (the Chorus) orbits the heart in three rings and hides you only
  while you keep up with it. The heart lets you in only if you creep.

Progress is kept in your browser: the title screen offers **Continue** at the
age you reached, and the Lineage keeps every way you've found, your best times
and your current line. An age always starts fresh; there are no mid-age saves.

URL flags: `?stage=4` starts the title screen on that age, `?debug` exposes
`window.__evo`, `?autoplay=<route>` lets the bot play (try
`?stage=2&autoplay=kelp`).

## Looks

The game has two looks, switched with V or the LOOK button.

- **Toon**, the default, has ink outlines and halftone shading.
- **Natural** is more lifelike but keeps a faint ink line. Each age has its own skin:
  - the pool is murky and green
  - the reef has sunlit sand and moving caustics
  - the Devonian coast is grey and muddy
  - the fern forest is moonlit
  - the forest has dappled shade
  - the savanna is golden
  - the city is wet and lit by neon
  - the lattice is cold and blue
  - the shell round the star is dusty and warm

  It uses lit materials with procedural surfaces: scales, fur, chitin, bark, rock, leaf litter, sand ripples, cracked mud, dry grass and panelled metal. There are also sun shadows that follow you and a colour grade per age. It's all in `src/skins.js`, with no image files. Add `?skin=natural` to the URL to start in it.

## Tests

```
npm run check      # syntax-checks every module
npm run test:sim   # unit tests + the bot plays all 27 ways through, headless
npm test           # ...and then in headless Chrome, with screenshots if asked:
node test/browser.mjs --screenshots shots [--route 0|1|2]
```

`test/routes.mjs` plays every way through every age with a scripted bot
(`src/bot.js`) that uses the same input as the keyboard, with real movement,
collisions, hunters and hunger, so each route is proven playable.

## How it's made

| | |
|---|---|
| `src/game.js` | the simulation of one age: movement, cover, perception, fighting, eating, items, goals. No three.js, so it runs headless |
| `src/stages/*.js` | the nine ages: layout as data, plus a little logic and the bot's script for each way through |
| `src/geom.js` | shapes, collision, line of sight, grid A* |
| `src/models.js` | every creature, from primitives, hand-animated |
| `src/world.js` | terrain, scenery, swaying cover, water, skies and effects |
| `src/builder.js`, `src/post.js` | the toon renderer (halftone shading, ink outlines, bloom), from SoliStation |
| `src/lineage.js` | the persistent record and the temperament reading |
| `src/audio.js` | procedural Web Audio beds and sounds |

The renderer is derived from [SoliStation](https://github.com/atomantic/solistation)
(MIT, see `LICENSE-SOLISTATION`); three.js is vendored under `vendor/three` (MIT).
