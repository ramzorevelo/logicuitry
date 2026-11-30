import type { BandColor } from '../theme';

const DIGITS: readonly BandColor[] = [
  'black',
  'brown',
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'violet',
  'grey',
  'white',
];

const MAX_EXPONENT = 9;

/**
 * Four-band code for a value: two digits, a multiplier, then a gold 5% tolerance.
 * A value that does not fit two digits is rounded to the nearest that does, as a
 * real E24 part is marked.
 */
export function resistorBands(ohms: number): [BandColor, BandColor, BandColor, BandColor] {
  if (!(ohms > 0)) return ['black', 'black', 'black', 'gold'];
  let exponent = Math.floor(Math.log10(ohms));
  let digits = Math.round(ohms / 10 ** (exponent - 1));
  if (digits >= 100) {
    digits = Math.round(digits / 10);
    exponent += 1;
  }
  const multiplier = Math.min(MAX_EXPONENT, exponent - 1);
  const mult: BandColor =
    multiplier >= 0 ? DIGITS[multiplier]! : multiplier === -1 ? 'gold' : 'silver';
  return [DIGITS[Math.floor(digits / 10)]!, DIGITS[digits % 10]!, mult, 'gold'];
}
