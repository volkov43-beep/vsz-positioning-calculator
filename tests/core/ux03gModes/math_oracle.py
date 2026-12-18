"""Synthetic Work 9 oracle, Python stdlib only, no application imports.

python -B tests/core/ux03gModes/math_oracle.py < plans.json > references.json
Input is a list of {kind, edition, targets}, with exact decimal strings.
No metadata or readings from a real machine are needed.
"""
import json
import sys
from decimal import Decimal as D, localcontext

DIRECTIONS = ('up', 'down')
MODES = ('linear-short', 'linear-long', 'linear-section', 'rotary-short', 'rotary-multi', 'rotary-section')


def span(values):
    return max(values) - min(values)


def mean(values):
    return sum(values, D(0)) / len(values)


def series(values):
    mu = mean(values)
    if len(values) == 1:
        return dict(mean=mu)
    variance = sum((v - mu) ** 2 for v in values) / (len(values) - 1)
    sd = variance.sqrt()
    return dict(mean=mu, variance=variance, sd=sd, twoSd=sd*2, lower=mu-2*sd,
                upper=mu+2*sd, range=span(values), repeatability=sd*4)


def position(up, down):
    u, d = series(up), series(down)
    b = u['mean'] - d['mean']
    result = dict(up=u, down=d, reversal=b, meanBoth=(u['mean'] + d['mean'])/2)
    if len(up) == 5:
        cross = u['twoSd'] + d['twoSd'] + abs(b)
        options = dict(cross=cross, up=u['repeatability'], down=d['repeatability'])
        ri = max(options.values())
        envelope = max(u['upper'], d['upper']) - min(u['lower'], d['lower'])
        assert abs(ri - envelope) < D('1e-100')
        result.update(crossCandidate=cross, repeatabilityBoth=ri,
                      activeCandidates=[key for key, value in options.items() if value == ri])
    return result


def reference(rows, n, binary):
    cast = (lambda x: D.from_float(float(x))) if binary else (lambda x: x)
    points = [position(**{k: list(map(cast, r[k])) for k in DIRECTIONS}) for r in rows]

    # Build a complete table first, then select all ties in each family independently.
    sources = {}

    def choose(key, select, field, dirs, transform=lambda x: x):
        values = [(transform((p if k == 'both' else p[k])[field]), i, k)
                  for i, p in enumerate(points) for k in dirs]
        best = select(v for v, _, _ in values)
        sources[key] = [(i, k) for v, i, k in values if v == best]
        return best

    metrics = {'B': choose('B_abs_max', max, 'reversal', ['both'], abs),
               'Bbar': mean([p['reversal'] for p in points]),
               'M': (choose('mean_both_max', max, 'meanBoth', ['both'])
                     - choose('mean_both_min', min, 'meanBoth', ['both']))}
    for suffix, dirs in [('', DIRECTIONS), ('_up', ['up']), ('_down', ['down'])]:
        metrics['E'+suffix] = (choose('mean_max'+suffix, max, 'mean', dirs)
                               - choose('mean_min'+suffix, min, 'mean', dirs))
        if n == 5:
            metrics['A'+suffix] = (choose('upper_max'+suffix, max, 'upper', dirs)
                                   - choose('lower_min'+suffix, min, 'lower', dirs))
            metrics['R'+suffix] = (choose('R'+suffix+'_max', max, 'repeatability', dirs) if suffix
                                   else choose('R_max', max, 'repeatabilityBoth', ['both']))
    return dict(metrics=metrics, positions=points, extrema=sources)


def specimen(kind, edition, targets):
    assert kind in MODES and edition in ('2006', '2016') and 1 <= len(targets) <= 2048
    n = 1 if kind in ('linear-long', 'rotary-multi') else 5
    factor = 3600 if kind.startswith('rotary') else 1000
    seed = 3 * MODES.index(kind) + int(edition)
    original, achieved, delta = [], [], []
    changed = 0
    for i, raw in enumerate(targets):
        target = D(raw)
        readings, coordinates, errors = {}, {}, {}
        # First position is a three-way tie for R_i for n=5. Remaining pairs are asymmetric.
        for k, shift in [('up', -11), ('down', 16)]:
            ticks = [((seed + i**2 + 7*j + (3 if k == 'up' else 4)*i*j) % 37 - 18 + shift)
                     if i else 0 for j in range(n)]
            errors[k] = [D(v).scaleb(-4) for v in ticks]
            coordinates[k] = [target+x for x in errors[k]]
            readings[k] = [(x-target)*factor for x in coordinates[k]]
            changed += sum(D.from_float(float(x)) != x for x in readings[k])
        delta.append(errors)
        original.append(readings)
        achieved.append(coordinates)
    d = reference(original, n, False)
    b = reference(original, n, True)
    assert d['metrics']['Bbar'] < 0 or len(targets) == 1
    return dict(kind=kind, edition=edition, targets=targets, n=n, deviation=original, achieved=achieved,
                delta=delta, changed=changed, decimal=d, represented=b)


if __name__ == '__main__':
    plans = json.load(sys.stdin)
    with localcontext() as ctx:
        ctx.prec = 150
        cases = [specimen(**plan) for plan in plans]
    json.dump(cases, sys.stdout, default=str, allow_nan=False, ensure_ascii=False, indent=2)
    print()
