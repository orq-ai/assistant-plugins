"""Tests for scripts/arena_rank.py: per-judge drops, intervals, and ties."""

import importlib.util
import random
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

SKILL_DIR = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('arena_rank', SKILL_DIR / 'scripts' / 'arena_rank.py')
arena_rank = importlib.util.module_from_spec(spec)
sys.modules['arena_rank'] = arena_rank  # dataclass resolution needs the module registered
spec.loader.exec_module(arena_rank)

MODELS = ['m-best', 'm-mid', 'm-low']
JUDGES = ['j1', 'j2', 'j3']


def vote(judge, verdict, flipped=False):
    return SimpleNamespace(model=judge, vote=verdict, flipped=flipped)


def judged(datapoints, verdict_for):
    """Every pair of MODELS on every datapoint, each judged by all JUDGES."""
    rows = []
    for index in range(datapoints):
        for a in range(len(MODELS)):
            for b in range(a + 1, len(MODELS)):
                votes = [vote(j, verdict_for(index, MODELS[a], MODELS[b], j)) for j in JUDGES]
                rows.append((index, MODELS[a], MODELS[b], votes))
    return rows


def test_collect_counts_drops_per_judge():
    rows = [(0, 'm-best', 'm-mid', [vote('j1', 'A'), vote('j2', None), vote('m-mid', 'B'), vote('j2', None)])]
    votes = arena_rank.collect(rows, datapoints=1)
    assert votes.kept() == 1
    assert votes.by_datapoint[0][0].p_a == 1.0
    assert votes.dropped == {('j2', 'no verdict'): 2, ('m-mid', 'self-vote'): 1}
    text = arena_rank.format_ranking([], votes)
    assert 'votes counted: 1 of 4' in text
    assert 'dropped 2 from j2 (no verdict)' in text
    assert 'dropped 1 from m-mid (self-vote)' in text


def test_flipped_judge_is_counted_apart_from_no_verdict():
    rows = [(0, 'm-best', 'm-mid', [vote('j1', None, flipped=True), vote('j2', None), vote('j3', 'A')])]
    votes = arena_rank.collect(rows, datapoints=1)
    assert votes.dropped == {('j1', 'flipped'): 1, ('j2', 'no verdict'): 1}
    assert 'dropped 1 from j1 (flipped)' in arena_rank.format_ranking([], votes)


def test_tie_vote_counts_as_half():
    rows = [(0, 'm-best', 'm-mid', [vote('j1', 'tie')])]
    assert arena_rank.collect(rows, datapoints=1).by_datapoint[0][0].p_a == 0.5


def test_candidate_with_no_counted_votes_is_named_unranked():
    # Every judge fails on the pairs holding m-low; the other pair is decided.
    def verdict(index, a, b, judge):
        return None if b == 'm-low' else 'A'

    votes = arena_rank.collect(judged(6, verdict), datapoints=6)
    ranked, _ = arena_rank.rank(votes, rounds=50)
    assert 'm-low' not in [r.model for r in ranked]
    assert 'unranked (no counted votes): m-low' in arena_rank.format_ranking(ranked, votes)


def test_tier_holds_only_models_overlapping_its_best():
    # B overlaps A and C, but A and C do not overlap: C starts tier 2.
    ranked = [
        arena_rank.Ranked('a', 1.5, 1.0, 2.0, 0),
        arena_rank.Ranked('b', 1.0, 0.5, 1.5, 0),
        arena_rank.Ranked('c', 0.4, 0.0, 0.8, 0),
    ]
    assert [r.tier for r in arena_rank.assign_tiers(ranked)] == [1, 1, 2]


def test_clear_order_gets_three_tiers():
    # A model listed earlier wins 9 of 10 datapoints against a later one.
    def verdict(index, a, b, judge):
        return 'B' if index == 0 else 'A'

    votes = arena_rank.collect(judged(10, verdict), datapoints=10)
    ranked, _ = arena_rank.rank(votes, rounds=200)
    assert [r.model for r in ranked] == MODELS
    assert [r.tier for r in ranked] == [1, 2, 3]
    for above, below in zip(ranked, ranked[1:]):
        assert below.high < above.low
    assert all(r.low <= r.skill <= r.high for r in ranked)


def test_coin_flips_are_one_tied_tier():
    rng = random.Random(1)

    def verdict(index, a, b, judge):
        return rng.choice(['A', 'B'])

    votes = arena_rank.collect(judged(10, verdict), datapoints=10)
    ranked, _ = arena_rank.rank(votes, rounds=200)
    assert {r.tier for r in ranked} == {1}
    assert 'tier 1 (tied)' in arena_rank.format_ranking(ranked, votes)


def test_close_neighbours_tie_and_a_clear_gap_does_not():
    # m-best and m-mid split their pair; both beat m-low every time.
    def verdict(index, a, b, judge):
        if b == 'm-low':
            return 'A'
        return 'A' if (index + JUDGES.index(judge)) % 2 else 'B'

    votes = arena_rank.collect(judged(10, verdict), datapoints=10)
    ranked, _ = arena_rank.rank(votes, rounds=200)
    assert [r.tier for r in ranked] == [1, 1, 2]
    assert ranked[2].model == 'm-low'


def test_too_few_datapoints_refuses_to_rank():
    votes = arena_rank.collect(judged(arena_rank.MIN_DATAPOINTS - 1, lambda *_: 'A'), datapoints=10)
    with pytest.raises(ValueError, match='need at least 5'):
        arena_rank.rank(votes)


def test_same_seed_same_intervals():
    votes = arena_rank.collect(judged(8, lambda i, a, b, j: 'A' if (i + len(j)) % 3 else 'B'), datapoints=8)
    first, _ = arena_rank.rank(votes, rounds=100, seed=7)
    again, _ = arena_rank.rank(votes, rounds=100, seed=7)
    assert first == again


def test_arena_template_imports_exist():
    """Every name the template in resources/arena-path.md imports is real, and it parses."""
    import ast
    import importlib
    import re

    text = (SKILL_DIR / 'resources' / 'arena-path.md').read_text()
    code = re.search(r'```python\n(.*?)```', text, re.S).group(1)
    tree = ast.parse(code)
    imports = [node for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)]
    assert {node.module for node in imports} == {'arena_rank', 'evaluatorq', 'evaluatorq.pairwise_run'}
    for node in imports:
        module = arena_rank if node.module == 'arena_rank' else importlib.import_module(node.module)
        for alias in node.names:
            assert hasattr(module, alias.name), f'{node.module}.{alias.name}'
