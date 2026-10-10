# The two delivery decisions of voice.py, without its model dependencies (so they can be tested
# anywhere with plain Python):
#   - which take to keep: the one a recogniser understands best, then (only if his own measured
#     pace range is known) the one closest to it; no reward for pitch width;
#   - whether to time-stretch a unit: never by default, never in a hook.
MAX_TEMPO = 1.15


def score(take, top_sim, pace=None):
    outside = 0.0 if not pace else max(0.0, pace[0] - take['rate'], take['rate'] - pace[1]) / max(pace[0], 0.1)
    return (take['sim']
            - 0.25 * outside
            - (0.3 if take['gap'] > 0.9 else 0.0)
            - (0.3 if take['rate'] < 1.2 or take['rate'] > 5.5 else 0.0)
            - (1.0 if take['sim'] < top_sim - 0.06 else 0.0))


def choose_take(takes, pace=None):
    top = max(t['sim'] for t in takes)
    for t in takes:
        t['score'] = score(t, top, pace)
    return max(takes, key=lambda t: t['score'])


def stretch_tempo(rate, hook, allow_speed_up, pace, max_tempo=MAX_TEMPO):
    """1.0 (untouched) unless speed-up was asked for, his pace range is known, the unit is not a
    hook and it is clearly slower than his own slowest measured pace."""
    if hook or not allow_speed_up or not pace or rate >= pace[0] * 0.97:
        return 1.0
    return min(pace[0] / max(rate, 0.1), max_tempo)
