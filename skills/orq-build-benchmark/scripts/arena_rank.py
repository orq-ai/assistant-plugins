"""Rank arena candidates from pairwise judge votes, with an interval per model.

The arena template in resources/arena-path.md imports this file. `fit_bt` gives
one skill per model. Refitting it on datapoints drawn with replacement gives a
95% interval per model. A model whose interval overlaps that of its tier's best
model shares the tier: they are reported as tied, not as a strict order.
"""

from __future__ import annotations

import random
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

from evaluatorq import JudgedComparison, fit_bt

VOTE_TO_P = {'A': 1.0, 'B': 0.0, 'tie': 0.5}

# Below this many datapoints, resampling them gives intervals that look narrower
# than they are. Same floor as MIN_SHARED in the graded path.
MIN_DATAPOINTS = 5


@dataclass
class Votes:
    """Counted votes grouped by datapoint, dropped votes per (judge, reason), and every compared model."""

    by_datapoint: list[list[JudgedComparison]]
    dropped: Counter[tuple[str, str]]
    candidates: set[str]

    def kept(self) -> int:
        return sum(len(records) for records in self.by_datapoint)


@dataclass
class Ranked:
    model: str
    skill: float
    low: float
    high: float
    tier: int  # 1 is best; models that share a tier are tied


def collect(judged: Iterable[tuple[int, str, str, Sequence[Any]]], datapoints: int) -> Votes:
    """Turn compared pairs into fit records.

    `judged` holds (datapoint index, model a, model b, comparison.votes) for every
    compared pair. A vote is dropped, and counted against its judge, when the judge
    rated a pair holding its own answer, picked different answers when the two were
    swapped (position bias), or returned no verdict.
    """
    by_datapoint: list[list[JudgedComparison]] = [[] for _ in range(datapoints)]
    dropped: Counter[tuple[str, str]] = Counter()
    candidates: set[str] = set()
    for index, model_a, model_b, votes in judged:
        candidates.update((model_a, model_b))
        for vote in votes:
            if vote.model in (model_a, model_b):
                dropped[(vote.model, 'self-vote')] += 1
            elif vote.flipped:
                dropped[(vote.model, 'flipped')] += 1
            elif vote.vote is None:
                dropped[(vote.model, 'no verdict')] += 1
            else:
                by_datapoint[index].append(
                    JudgedComparison(judge=vote.model, item_a=model_a, item_b=model_b, p_a=VOTE_TO_P[str(vote.vote)])
                )
    return Votes(by_datapoint, dropped, candidates)


def _fit(records: list[JudgedComparison]) -> dict[str, float]:
    return fit_bt(records, judge_sigma=True, hard=True).skills


def rank(votes: Votes, *, rounds: int = 1000, seed: int = 0) -> tuple[list[Ranked], list[str]]:
    """Ranked models, best first, and fit_bt's warnings on the full data."""
    used = [records for records in votes.by_datapoint if records]
    if len(used) < MIN_DATAPOINTS:
        msg = f'{len(used)} datapoint(s) with counted votes; need at least {MIN_DATAPOINTS} to rank'
        raise ValueError(msg)
    fit = fit_bt([r for records in used for r in records], judge_sigma=True, hard=True)
    samples: dict[str, list[float]] = {model: [] for model in fit.ranking}
    rng = random.Random(seed)
    for _ in range(rounds):
        # ponytail: a draw that lost every vote of a model still counts for the others;
        # it cannot happen when every datapoint compares every pair, as the template does.
        for model, skill in _fit([r for _ in used for r in rng.choice(used)]).items():
            samples[model].append(skill)
    ranked: list[Ranked] = []
    for model in fit.ranking:
        draws = sorted(samples[model])
        low, high = draws[int(0.025 * len(draws))], draws[int(0.975 * len(draws)) - 1]
        ranked.append(Ranked(model, fit.skills[model], low, high, tier=0))
    return assign_tiers(ranked), fit.warnings


def assign_tiers(ranked: list[Ranked]) -> list[Ranked]:
    """Set tiers on models sorted best first. A model joins the current tier only if
    its interval overlaps the interval of that tier's best model, so every model in
    a tier overlaps the top one, not just its neighbour."""
    top: Ranked | None = None
    for r in ranked:
        if top is None or r.high < top.low:
            r.tier = top.tier + 1 if top else 1
            top = r
        else:
            r.tier = top.tier
    return ranked


def format_ranking(ranked: list[Ranked], votes: Votes) -> str:
    """The ranking as plain text: tiers, skills, intervals, and vote counts per judge."""
    total = votes.kept() + sum(votes.dropped.values())
    lines = [f'votes counted: {votes.kept()} of {total}']
    for (judge, reason), count in sorted(votes.dropped.items()):
        lines.append(f'  dropped {count} from {judge} ({reason})')
    for tier in sorted({r.tier for r in ranked}):
        group = [r for r in ranked if r.tier == tier]
        label = f'tier {tier}' + (' (tied)' if len(group) > 1 else '')
        lines.append(label)
        lines.extend(f'  {r.model:<32} skill {r.skill:+.2f}  95% [{r.low:+.2f}, {r.high:+.2f}]' for r in group)
    unranked = sorted(votes.candidates - {r.model for r in ranked})
    if unranked:
        lines.append('unranked (no counted votes): ' + ', '.join(unranked))
    return '\n'.join(lines)
