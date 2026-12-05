const GAP_MS = 30 * 60_000;

export const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
export const increment = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
export const sum = (values) => values.reduce((total, value) => total + value, 0);

export function counts(map, limit = 6) {
  return [...map]
    .sort(([left, a], [right, b]) => b - a || left.localeCompare(right))
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

export function shares(map, limit = 6) {
  const total = sum([...map.values()]);
  return total ? counts(map, limit).filter(({ count }) => count > 0).map(({ name, count }) => ({ name, share: count / total })) : [];
}

export function longestSession(events, prompts) {
  if (!events.length) return null;
  events.sort((a, b) => a - b);
  prompts.sort((a, b) => a - b);
  let best = null;
  let first = events[0];
  let promptIndex = 0;
  for (let index = 0; index < events.length; index++) {
    const last = events[index];
    if (events[index + 1] - last <= GAP_MS) continue;
    while (promptIndex < prompts.length && prompts[promptIndex] < first) promptIndex++;
    const start = promptIndex;
    while (promptIndex < prompts.length && prompts[promptIndex] <= last) promptIndex++;
    best = longerSession(best, { minutes: Math.round((last - first) / 60_000), prompts: promptIndex - start });
    first = events[index + 1];
  }
  return best;
}

export function longerSession(best, candidate) {
  if (!candidate) return best;
  if (!best || candidate.minutes > best.minutes || (candidate.minutes === best.minutes && candidate.prompts > best.prompts)) return candidate;
  return best;
}
