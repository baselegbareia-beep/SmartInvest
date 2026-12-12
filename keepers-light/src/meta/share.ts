import { GAME } from '../config/game';
import type { Stars } from '../contracts/save';

/**
 * The texts a player can send to a friend. Each one is spoiler-free: a night number, counts,
 * stars and a link, and nothing about the shape of the island or the route taken. They read as an
 * invitation, never as a taunt, and carry no hashtags.
 */

const LANTERN = '\u{1F3EE}';
const STAR_EARNED = '⭐';
const STAR_NOT_EARNED = '☆';
const MAX_STARS = 3;

/** The extra line of wording 'b' of the daily text. */
const DAILY_INVITATION = 'One line, every tile. Same island for everyone tonight.';
/** The extra line of wording 'b' of the challenge text. */
const CHALLENGE_INVITATION = 'One line, every tile. Take as long as you like.';

/** '⭐⭐☆' for two stars: always three marks, so the result reads without colour. */
export function starsText(stars: Stars): string {
  return STAR_EARNED.repeat(stars) + STAR_NOT_EARNED.repeat(MAX_STARS - stars);
}

/** One lantern emoji per lantern on the board. */
export function lanternsText(lanterns: number): string {
  return LANTERN.repeat(Math.max(0, Math.floor(lanterns)));
}

/** 'Lit on the first try' or 'Lit in 3 tries'. */
export function triesText(attempts: number): string {
  return attempts <= 1 ? 'Lit on the first try' : `Lit in ${Math.floor(attempts)} tries`;
}

/** Joins the lines that have something in them, so a missing link leaves no blank line. */
function lines(...parts: string[]): string {
  return parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('\n');
}

/** The result of tonight's puzzle. Wording 'b' adds one inviting line before the link. */
export function dailyShareText(input: {
  night: number;
  lanterns: number;
  stars: Stars;
  attempts: number;
  url: string;
  wording: 'a' | 'b';
}): string {
  return lines(
    `${GAME.title} · Night ${input.night}`,
    `${lanternsText(input.lanterns)} ${starsText(input.stars)}`,
    triesText(input.attempts),
    input.wording === 'b' ? DAILY_INVITATION : '',
    input.url,
  );
}

/** An invitation to the Night Watch board the player has just lit. `url` is the challenge link. */
export function watchChallengeText(input: { stars: Stars; url: string; wording: 'a' | 'b' }): string {
  return lines(
    `${GAME.title} · Night Watch`,
    starsText(input.stars),
    'I lit this island. Would you like to try the same one?',
    input.wording === 'b' ? CHALLENGE_INVITATION : '',
    input.url,
  );
}

/** The answer to a friend's challenge: the player's own result on the friend's board. */
export function challengeReplyText(input: { stars: Stars; attempts: number; url: string }): string {
  return lines(
    `${GAME.title} · Your island`,
    starsText(input.stars),
    `${triesText(input.attempts)}. Thank you for sending it.`,
    input.url,
  );
}

/** A plain link to the game. */
export function gameLinkText(url: string): string {
  return lines(GAME.title, 'One line, every tile. A new island every night.', url);
}
