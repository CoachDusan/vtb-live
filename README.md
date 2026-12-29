# Live board

A small page that follows a basketball game live from the VTB United League's public game feed
(org.infobasket.su, the system behind vtb-league.com's game pages) and shows four factors, runs, fouls,
timeouts, the matchups at centre, power forward and point guard, and what each player brings.

The game to follow, and any targets for it, are passed in the link after `#`; that part of a link is never
sent to a server, so nothing about a team's plans lives in this repository.

Files: `index.html` (layout), `app.js` (matchups, breaks and paper views, polling every 10 s), `half.js` (what hurt and what worked in the first half), `endgame.js` (the last minutes of a close game), `sources.js` (where the points come from), `engine.js` (the feed walk).
All numbers are our own count from the feed, not official statistics.
