# Arena mode: rank candidates head to head

The alternative to steps 4 and 5 of [SKILL.md](../SKILL.md) when the mode is `arena`: there is no single right answer, but a judge can pick the better of two answers. Steps 1 to 3 are the same, except that the rubric judge is replaced by the pairwise panel below and `expected_output` may stay empty.

Each candidate answers every datapoint. A panel of judges compares every pair of answers on every datapoint, both ways round (`swap=True`) to cancel position bias. `scripts/arena_rank.py` in this skill turns the votes into one Bradley-Terry ranking (`fit_bt`), refits it on datapoints drawn with replacement to get a 95% interval per model, and groups models into tiers: a model joins a tier only if its interval overlaps the interval of that tier's best model. Report a tier as a tie, not as an order.

Results do not go to orq Experiments: an experiment column holds one score per row, and an arena verdict belongs to a pair of candidates. Each pair is saved as an evaluatorq pairwise run instead, which `evaluatorq dashboard` opens with the question, both answers and every judge's explanation.

## Before running

- Use 3 judges, or another odd number, all outside `CANDIDATES`. A judge rating its own answer prefers it, and nothing downstream corrects for that. An odd panel cannot split evenly on a pair.
- Use at least 5 datapoints (`MIN_DATAPOINTS` in `arena_rank.py`). Below that, resampling them gives intervals that look narrower than they are, and `rank` refuses.
- State the call count in the plan (step 1 of SKILL.md): `datapoints x candidates` candidate calls, plus `datapoints x pairs x judges x 2` judge calls, where `pairs` is `candidates x (candidates - 1) / 2`. With 3 candidates, 3 judges and 10 datapoints that is 30 candidate calls and 180 judge calls. With the models in the template below and two-sentence answers, that run cost about $0.31 on 8 December 2026; longer answers cost more.
- Install evaluatorq as in [evaluatorq-path.md](evaluatorq-path.md), and copy `scripts/arena_rank.py` from this skill next to the script below. Ranking takes about 30 seconds for 3 candidates and 10 datapoints.

## Run

```python
import asyncio

from arena_rank import collect, format_ranking, rank
from evaluatorq import llm_jury_pairwise
from evaluatorq.pairwise_run import new_run

CANDIDATES = ['openai/gpt-6-sol', 'anthropic/claude-sonnet-5-5', 'google/gemini-3.5-flash']
# Verify every id with list_models (v3: models_list_by_type; on `orq mcp` without legacy: models_list)
# before running; do not invent ids.
JUDGES = ['openai/gpt-6.1-terra', 'anthropic/claude-haiku-5-5', 'google/gemini-3.7-flash']
if set(JUDGES) & set(CANDIDATES):  # raise, not assert: `python -O` strips an assert
    raise SystemExit(f'judges overlap candidates: {sorted(set(JUDGES) & set(CANDIDATES))}')
if len(JUDGES) % 2 == 0:
    raise SystemExit('use an odd number of judges, so a pair cannot split evenly')

CRITERIA = 'Prefer the answer that ... <the better/worse observations from intake>'
comparator = llm_jury_pairwise(judges=JUDGES, criteria=CRITERIA, swap=True)


async def main():
    # load_datapoints and call_model: define these yourself, as in evaluatorq-path.md.
    # load_datapoints fetches the step 2 dataset; call_model returns one candidate's
    # text answer. The prompt is the 'text' input column (step 2 of SKILL.md).
    datapoints = load_datapoints('<orq_dataset_id>')
    answers = {m: [await call_model(m, dp.inputs['text']) for dp in datapoints] for m in CANDIDATES}

    judged = []
    for a in range(len(CANDIDATES)):
        for b in range(a + 1, len(CANDIDATES)):
            model_a, model_b = CANDIDATES[a], CANDIDATES[b]
            run = new_run(run_name=f'{model_a} vs {model_b}', label_a=model_a, label_b=model_b,
                          judges=JUDGES, criteria=CRITERIA, swap=True)
            for i, dp in enumerate(datapoints):
                comparison = await comparator.compare(
                    question=dp.inputs['text'], response_a=answers[model_a][i], response_b=answers[model_b][i]
                )
                run.add(comparison, question=dp.inputs['text'],
                        response_a=answers[model_a][i], response_b=answers[model_b][i])
                judged.append((i, model_a, model_b, comparison.votes))
            print('saved', run.save())

    votes = collect(judged, datapoints=len(datapoints))
    ranked, warnings = rank(votes)
    print(format_ranking(ranked, votes))
    for warning in warnings:
        print('fit warning:', warning)


asyncio.run(main())
```

## Read the results

- Read the vote counts first. `format_ranking` prints how many votes counted and, per judge, how many were dropped and why: `no verdict`, `self-vote`, or `flipped` (the judge picked different answers when the two were swapped, which is position bias). A candidate listed as `unranked` got no counted votes, so the ranking says nothing about it. A judge that drops many votes skews the ranking toward the pairs it could decide, so check it before trusting the tiers.
- Report the ranking by tier. Models in one tier are tied with the tier's best model: say so, with their intervals, and do not name a winner between them. A clear winner is alone in tier 1.
- Treat a `fit warning` as a reason to say the ranking is weak.
- Open the saved pairwise runs with `evaluatorq dashboard` to read the judges' explanations for the pairs that decided the tiers, and report where the winner is weak.
