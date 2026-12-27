# VOLTLINE FERRY

[![make.fun](https://make.fun/badge/u-kaji-titi-neon-arcade-sprint-best-60-second-arcade-ff334e31.svg)](https://make.fun/c/u-kaji-titi-neon-arcade-sprint-best-60-second-arcade-ff334e31)
[![rank](https://make.fun/badge/u-kaji-titi-neon-arcade-sprint-best-60-second-arcade-ff334e31/Abkhas/neon-voltline-entry-20261228/rank.svg)](https://make.fun/c/u-kaji-titi-neon-arcade-sprint-best-60-second-arcade-ff334e31)
[![reward](https://make.fun/badge/u-kaji-titi-neon-arcade-sprint-best-60-second-arcade-ff334e31/Abkhas/neon-voltline-entry-20261228/reward.svg)](https://make.fun/c/u-kaji-titi-neon-arcade-sprint-best-60-second-arcade-ff334e31)

A 60-second one-button neon arcade game. You pilot a river ferry carrying
**12 passengers** across **5 hazard lanes** at night. **TAP / SPACE** switches
one lane toward the lit dock (arrow keys / W / S move directly). Thread a
near miss past a hazard and the fare multiplier climbs **x2 → x8**; one crash
throws **3 passengers overboard** and resets it to x1. Bank safe in the dock
lane for tide fares, or thread the gap for x8 and risk the twelve aboard.

Six 10-second districts raise the current and traffic: Lantern Reach, Violet
Cut, Bargemarket, Minefall, the Fog Bank, and Dawn Dock. Four hazard kinds —
barges, mines, whirlpools, and lane-drifting patrol skiffs. Collect **18 dock
fares** (worth 40 × multiplier), grab **3 rescue buoys** (+2 passengers each),
and earn **9 medal stamps** shown on the game-over screen with passengers
saved/lost, fare total, best score, and one-tap restart. The run ends at
60 seconds or when the ferry is emptied.

Counts reconcile: 6 districts × 10s = 60s; 18 fares spawn across the run;
3 buoys at ~14s/32s/49s; 12 passengers, 3 thrown per crash, so four crashes
empty the ferry.

Built as a lit 2D depth-stack scene (skyline, bridge, moon reflection, five
neon lanes, foreground reeds and lantern posts, one glowing dock + ferry
lantern) with a WebGL fragment post-pass (split-tone, vignette, glow) and a
pure-2D fallback; HUD is drawn above the shader. Sound is optional WebAudio
synth. Fully offline, no external assets: open `game/index.html` in a browser,
or serve locally with `node serve.ts`.

Entry for the make.fun Neon Arcade Sprint competition:
https://make.fun/c/u-kaji-titi-neon-arcade-sprint-best-60-second-arcade-ff334e31

MIT licensed; see LICENSE.
