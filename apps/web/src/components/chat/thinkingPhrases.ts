import { msg } from "gt-react";

const COMMON = [
  msg("Dribbling…"),
  msg("Noodling…"),
  msg("Pondering…"),
  msg("Scheming…"),
  msg("Doodling…"),
  msg("Cooking…"),
  msg("Daydreaming…"),
  msg("Brainstorming…"),
  msg("Untangling…"),
  msg("Rummaging…"),
  msg("Connecting the dots…"),
  msg("Turning the gears…"),
  msg("Brewing something…"),
  msg("Following a hunch…"),
  msg("Consulting the neurons…"),
  msg("Shuffling thoughts…"),
  msg("Putting two and two together…"),
  msg("Warming up the brain…"),
  msg("Finding the right words…"),
  msg("Doing some wizardry…"),
  msg("Scratching my head…"),
  msg("Making sense of things…"),
  msg("Chasing a thought…"),
  msg("Having a lightbulb moment…"),
  msg("Working some magic…"),
];

const RARE = [
  msg("Going around the world…"),
  msg("Asking the universe…"),
  msg("Consulting the council…"),
  msg("Looking under the couch…"),
  msg("Waking up the hamsters…"),
  msg("Checking the back of my brain…"),
  msg("Reticulating splines…"),
  msg("Summoning a Theo crashout…"),
  msg("Downloading more RAM…"),
  msg("Asking the Magic 8 Ball…"),
  msg("Adding a couple em dashes…"),
];

const SUPER_RARE = [
  msg("Deleting another million lines…"),
  msg("Thinking outside the squircle…"),
  msg("Stealing RAM from Sam Altman…"),
  msg("Killing a couple startups…"),
];

/** Each tier's share of all picks; its phrases split that share evenly. */
const RARE_CHANCE = 0.09;
const SUPER_RARE_CHANCE = 0.01;

function pickPhrase(previous: string | null): string {
  const roll = Math.random();
  const tier =
    roll < SUPER_RARE_CHANCE ? SUPER_RARE : roll < SUPER_RARE_CHANCE + RARE_CHANCE ? RARE : COMMON;
  const options = tier.filter((phrase) => phrase !== previous);
  return options[Math.floor(Math.random() * options.length)]!;
}

/** One stretch of thinking can move between timeline rows; within this gap it keeps its phrase. */
const SAME_STRETCH_MS = 1_000;

let current: string | null = null;
let shownBy = 0;
let lastShownAt = 0;

export function currentThinkingPhrase(): string {
  const now = Date.now();
  if (current === null || (shownBy === 0 && now - lastShownAt > SAME_STRETCH_MS)) {
    current = pickPhrase(current);
  }
  lastShownAt = now;
  return current;
}

export function holdThinkingPhrase(): () => void {
  shownBy += 1;
  return () => {
    shownBy -= 1;
    lastShownAt = Date.now();
  };
}
