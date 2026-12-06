export const SAMPLE_RATE = 16_000;
const TARGET = 25 * SAMPLE_RATE;
const SEARCH = 3 * SAMPLE_RATE;
const FRAME = SAMPLE_RATE / 20;
const VALLEY_FRAMES = 4;
const MIN_SPLIT = 3 * SAMPLE_RATE;

export function hasSpeechInput(samples) {
  let energy = 0;
  for (const sample of samples) energy += sample * sample;
  return energy > samples.length * 1e-6;
}

function quietCut(samples, target, min, max) {
  const halfValley = FRAME * VALLEY_FRAMES / 2;
  let best = target;
  let lowest = Infinity;
  let energy = 0;
  const frames = new Float64Array(VALLEY_FRAMES);
  let count = 0;
  const limit = Math.min(samples.length, max + halfValley);
  for (let start = min - halfValley; start + FRAME <= limit; start += FRAME) {
    let frameEnergy = 0;
    for (let i = start; i < start + FRAME; i++) frameEnergy += samples[i] * samples[i];
    const slot = count % VALLEY_FRAMES;
    energy += frameEnergy - frames[slot];
    frames[slot] = frameEnergy;
    if (++count < VALLEY_FRAMES) continue;
    // All valleys span 200 ms. Ranking the sum of squares is equivalent to ranking their RMS.
    const cut = start + FRAME - halfValley;
    if (energy < lowest || (energy === lowest && Math.abs(cut - target) < Math.abs(best - target))) {
      best = cut;
      lowest = energy;
    }
  }
  return best;
}

export function planSegments(samples) {
  const segments = [];
  for (let start = 0; start < samples.length;) {
    const target = start + TARGET;
    const end = samples.length <= target + SEARCH ? samples.length
      : quietCut(samples, target, target - SEARCH, target + SEARCH);
    segments.push({start, end});
    start = end;
  }
  return segments;
}

export function splitSegment(samples, {start, end, child}) {
  if (child || end - start < 2 * MIN_SPLIT) return null;
  const midpoint = Math.floor((start + end) / 2);
  const cut = quietCut(samples, midpoint, Math.max(start + MIN_SPLIT, midpoint - SEARCH),
    Math.min(end - MIN_SPLIT, midpoint + SEARCH));
  return [{start, end: cut, child: true}, {start: cut, end, child: true}];
}

export function mergeSegments(segments) {
  const lines = [];
  let previous;
  for (const segment of segments) {
    let text = segment.degraded ? "[该段识别异常]" : segment.text;
    if (text && previous && segment.start < previous.end && !segment.degraded && !previous.degraded) {
      const left = previous.text.trimEnd();
      for (let length = Math.min(128, left.length, text.length); length >= 2; length--) {
        if (left.endsWith(text.slice(0, length))) {
          text = text.slice(length).trimStart();
          break;
        }
      }
    }
    if (text) lines.push(text);
    previous = segment;
  }
  return lines.join("\n");
}
