---
name: orq-build-benchmark
description: Turn a team's own work into a custom orq benchmark. Interview the user, stage real task instances, then build an orq dataset, orq evaluators, and run candidate models graded against known answers, or ranked head to head by a judge panel (arena mode) when there is no single right answer. Use when the user says "make an eval", "build a benchmark from my codebase / docs / tickets / this chat", "which model is best at [our task]", or "turn our work into a benchmark". Do NOT use to compare existing agents or configurations on an existing or quickly generated dataset (use orq-run-experiment).
---

# orq build benchmark

Use when a user wants to know which model or agent is best at *their* task, measured on *their* work. You interview them, stage real task instances with established answers, and then build the benchmark on orq directly: an orq dataset, orq evaluators, and one native orq experiment with a column per candidate model or orq.ai agent (evaluatorq for any other candidate). There is no third-party upload; everything lands in the user's own orq workspace.

## At a glance

The skill turns work the team already did into a model benchmark that lives on orq:

```text
  team's real work            curated bundle            orq dataset
  ────────────────            ──────────────            ───────────
  chat / repo / docs   ──►    real task instances  ──►  1 datapoint
  tickets / orq Traces        + redacted stand-ins      per seed,
  (what actually shipped)     + root docs, checked       expected answer
                                    │
                                    ▼
                           benchmark design
                           (you propose, user approves)
                                    │
                                    ▼
                               graded run
                               (fixed answer:
                               rubric / exact-match)
                                    │
                                    ▼
                               orq experiment
                               1 column per model
                                    │
                                    ▼
                               orq Experiments
                               (per-category scores)
                                    │
                                    ▼
                       read results, pick the winner
```

The detailed step diagram is under [The flow](#the-flow).

Steps 1 to 5 (pick the subject, check gradeability, intake, stage sources, write
the root docs) are where most of the value is. In step 6 you design the benchmark
yourself (with user approval) and build it on orq.

## The flow

```mermaid
flowchart TD
    A[1. Pick the subject<br/>chat / repo / docs / use case] --> B[2. Gradeability check<br/>reader-verifiable answer?]
    B --> C[3. Intake<br/>task, inputs, good vs bad,<br/>categories, eval_type]
    C --> D[4. Stage sources<br/>real files, redact, declared stand-ins]
    D --> E[5. Root docs<br/>00_BRIEF / 01_SOURCES / 02_TASK_SEEDS]
    E --> F[check_bundle.py]
    F --> G[6. Propose plan<br/>get user approval]
    G --> H[Create orq dataset<br/>1 datapoint per seed]
    H --> I[Create or reuse evaluators<br/>marketplace first, then rubric / exact-match]
    I --> K[orq experiment: 1 task column per model<br/>evaluatorq if a candidate is not a prompt]
    K --> M[Read results, pick winner]
```

## Rules

- If the request names no subject, ask one question first and nothing else.
  When you are already in the user's repo, offer it as an option rather than
  asking to be pointed at one. When this conversation contains real work, name
  it and offer it as the default: "Want the benchmark built from what we did
  in this chat (the actual work)? Or from this repo, a folder of documents or
  tickets you point me at, or a use case you describe?"
- Give the benchmark concrete material: real instances paired with the outputs
  that were accepted, established answers with their evidence, and the mistakes
  people actually make. The benchmark can only be as specific as what you stage.
- Never upload or commit uncleared confidential material. Replace confidential
  documents with generated stand-ins that keep the real structure, field names,
  length, and messiness, and declare every stand-in in the manifest.
- Never name a file you did not create. If you generate a stand-in, write the
  actual file.
- You design the benchmark for now (task count, categories, rubric), but you do
  not finalize it silently. Show the plan and get approval before building on orq.

## What the grader can check

The grader is an orq evaluator. It reads the answer; it never executes it. A use
case only works if a fixed right answer can be verified by reading. Check this
before staging anything. If it fails, say so and propose the nearest gradeable
reformulation.

Two things fail it:

- Anything graded by execution ("passes the test suite", "returns the right
  rows") has to be restated toward what reading can verify, with a note on what
  is no longer measured.
- Anything needing bespoke tools or systems (an internal API, a live database)
  has to be restated around supplied files.

When no fixed answer exists but a judge can tell the better of two answers apart
(tone, clarity, the quality of a plan), offer arena mode instead of a
reformulation: candidates are ranked head to head, not graded against an answer.
It is set up in intake and run with [resources/arena-path.md](resources/arena-path.md).

An answer that moves over time is not gradeable ("what is the share price
today"). An answer that is fixed once the inputs are attached is fine
("summarise this filing" when you attach the filing and grade against it).
File-producing work is fine: a task whose answer is a spreadsheet, a document,
or code files is a normal `agentic` task, graded by a rubric judge reading the
produced artifact.

## Intake

Pin down:

1. The work: what the org does, and the one repeating task worth measuring.
2. The inputs: what a real instance arrives with, in which formats, roughly how long.
3. Good vs bad in the user's words, as concrete observations ("reviewers reject
   answers that miss the auto-renewal clause"). These become rubric criteria, so
   prefer specific and evidenced over general.
4. The answer shape: a short written answer, a filled document, a label from a
   fixed set (get the exact set), or a produced file.
5. Categories: the 2 or more meaningfully different kinds of this work.
6. Scale and confidentiality: how many tasks, and which material cannot be used as-is.
7. The evaluation type, agreed with the user:
   - `qa`: every answer is plain text with no attached inputs.
   - `document_input`: every answer is plain text about attached files.
   - `agentic`: any task's required output is anything other than plain text in a
     reply (a spreadsheet, a document, a slide deck, code files, any produced file).
   When in doubt, `qa`: it is the easiest to grade, and `agentic` is the hardest.
   Record the type; it drives how the dataset and evaluators are built below.
8. The mode: `graded` when a fixed right answer exists, `arena` when it does
   not but a judge can pick the better of two answers. In arena mode, record the
   "good vs bad" observations as "better vs worse"; they become the judges' criteria.

When working from a repo or chat, name the repeating unit of work ("review one
pull request", not "do what this conversation did"). Find more instances of that
unit in history and files; each becomes a task. Follow-up fixes are especially
useful: each points at the change that introduced a defect, so it gives you an
instance and its correct answer together. Include instances where the right
answer is "nothing to report"; without clean inputs the benchmark cannot
penalize invented findings.

## Stage the sources

Stage into a working directory (default `benchmark_bundle/`):

- Use real files where possible. Redact rather than fabricate when redaction is enough.
- Generate stand-ins for what cannot go. Write the actual file with code; never
  name a file you did not create. Keep the stand-in as long and messy as the real thing.
- Every filename says what the file is: `supplier_contract_signed_2024.pdf`, not `doc1.pdf`.
- Group into folders by kind: `contracts/`, `claims/`, `examples/`.
- Put worked examples in `examples/`: a past input paired with the output a senior
  person actually produced.
- Put outcome evidence in its own folder: follow-up fixes, post-mortems, reviewer
  rejections. These record what the right answer turned out to be without being
  answers themselves. Say in the manifest what each item is evidence of, and use
  it for grading, never as task input.
- Do the task yourself where the answer is checkable: compute the figure, find the
  clause, assign the label. Record the result in `02_TASK_SEEDS.md` with its evidence.

## Root documents

Three files at the bundle root. Numeric prefixes make them sort first.

`00_BRIEF.md` describes the work, not the benchmark. Drop empty sections rather
than padding them:

```markdown
# <What the org does, in a sentence>

## The task we want measured
<The repeating job: what arrives, what has to come out, what makes it hard.>

## What's attached
<The bundle at folder level: what is real, redacted, or generated, and why.>

## What a good answer looks like
<Concrete and evidenced, in the org's own words.>

## What a weak answer looks like
<Mistakes actually seen. "Misses the auto-renewal clause because it sits under
Termination" beats "incomplete analysis".>

## How this work divides
<The categories.>

## The shape of an answer
<Written answer / filled document / label from the exact fixed set / file.>

## Scale
<How many tasks.>
```

`01_SOURCES.md` is the manifest. One entry per file: path, what it is, provenance
(real, redacted, or generated), and what to notice about it. Where a file
establishes a right answer, cross-reference its entry in `02_TASK_SEEDS.md`.

`02_TASK_SEEDS.md` has one entry per candidate instance of the work:

- input files (bundle paths);
- the established answer or accepted output, or a pointer into `examples/`;
- the evidence, quoted or located exactly: `adjusted balance is $842,317.44
  (Reconciliation!D48 in claims/ledger_q4.xlsx)`;
- wrong answers seen, or plausible near-misses worth penalizing;
- the category.

State facts with evidence, not scoring scales. Include the clean instances where
the right answer is "nothing to report".

## Validate the bundle

Before building on orq, run the checker next to this file on the staged directory:

```bash
python <this skill's directory>/scripts/check_bundle.py <bundle-dir>
```

It confirms the three root docs are present, that `02_TASK_SEEDS.md` has seeds,
that filenames are self-describing, that no file is too large to ingest cleanly,
and it flags common uncleared-confidential markers so nothing private slips in.
Exit 0 means shippable (warnings may still print); exit 1 means fix first (including
a path that is not a directory); exit 2 means wrong usage (you did not pass exactly
one argument).

Also confirm by eye: every filename self-describing; provenance stated for every
file; nothing confidential the user has not cleared; every known answer in
`02_TASK_SEEDS.md` with its evidence; every input the brief names is in the
bundle, or the brief says the task was restated without it.

## Build on orq

Do it in order.

### 1. Propose the plan and get approval

From the seeds, propose: the task count, the categories, the grading rubric
(criteria drawn verbatim from the "good vs bad" observations in intake), and the
model-call budget so the user approves with the cost in view. For fixed label sets,
name exact-match as the grader. State the call count explicitly: about
`datapoints x candidates` candidate calls plus one judge call each. Show this to the
user and get approval before creating anything. Do not create orq objects until they say yes.

### 2. Create the orq dataset

One datapoint per task seed. Use the orq MCP tools (`create_dataset` then
`create_datapoints`; v3: `datasets_create` then `datasets_create_datapoints`, where
the `datapoints` array is named `items`) or the orq CLI.

**Legacy or v3 MCP?** `get_agent` (v3: `agents_retrieve`): call the name the session offers, whatever the server is called; with both, v3 first, legacy for what v3 lacks. `orq mcp` is v3 without `finder_search_entities`. Detection and arguments: [`mcp-versions.md`](../orq-shared/resources/mcp-versions.md).

- `inputs`: the task input. For `qa`, the question text. For `document_input`, the question plus the attached file content (or a reference the job can load). For `agentic`, the instruction plus any input files. Step 4 assumes the prompt sits in an input column named `text` and templates it as `{{text}}` (the evaluatorq path reads `dp.inputs['text']`); if you name the column differently, change both to match.
- `expected_output`: the established answer from the seed. For `agentic`
  file-producing tasks, put the acceptance criteria or a pointer to the accepted
  artifact here; the rubric judge grades the produced file against it.
- `category`, `evidence` (the exact quote or cell reference) and `eval_type`: put these in `inputs` as extra columns next to `text`. A datapoint stores only `inputs`, `expected_output` and `messages`; a `metadata` field is accepted with a 200 and then dropped, so a category kept there is gone when you read the results. The candidate columns only template `{{text}}`, so the extra columns do not reach the candidate. On the evaluatorq path, `llm_jury` renders the whole `inputs` object as JSON for the judge, so it sees `evidence` and `category` next to the prompt. Leave out of `inputs` anything the judge must not see.

### 3. Create or reuse the evaluators

Check the marketplace first, then fill the gaps.

- Reuse from the marketplace. Search existing workspace evaluators with
  `search_entities` (v3: `finder_search_entities`), type `evaluator`; on `orq mcp` without legacy,
  which has neither, `evals_list` (named `evals_all` on hosted v3 and older CLIs)
  with `search`. Or list them over the API at
  `GET /v2/evaluators`. A built-in function evaluator (for example
  `orq_pii_detection`, `valid_json`, `orq_harmful_moderation`) attaches with no
  configuration. A hub LLM-judge or Ragas template needs configuration, so it must
  be imported into the workspace first, which makes it an evaluator entity (under
  `/v2/evaluators`) you can then attach by id. Prefer reusing a marketplace evaluator over writing a new one
  when it fits the criteria.
- Rubric judge, when no marketplace evaluator fits: an LLM evaluator whose criteria
  are the "good vs bad" observations. Build it with `create_llm_eval` (v3: `evals_create`, with the
  fields inside `body` plus `type: "llm_eval"` and `mode: "single"`) on the orq MCP, or
  evaluatorq's `llm_jury` at run time. (The `orq-build-evaluator` skill in this same
  plugin set builds a judge with its own approval gates; reach for it when you want
  that flow instead of hand-writing the rubric here.)
- Exact-match for fixed label sets: the built-in `exact_match` evaluator (orq), or
  evaluatorq's `exact_match_evaluator()`.

### 4. Run the candidates as an orq experiment

Use the Experiments API through `orq experiments`, following [experiments-api.md](../orq-shared/resources/experiments-api.md). Steps 1 to 3 do not change.

- Create one experiment on the step 2 dataset, and in its first run add one `prompt` task column per candidate model. Every column gets the same messages, for example a user message of `{{text}}` (the input column from step 2), so the model is the only difference. Resolve each candidate's `refId` from `orq models list` per [model-slugs.md](../orq-shared/resources/model-slugs.md) and use it as `prompt_config.model` and as the column's `display_name`; do not invent model ids.
- Add the step 3 evaluators once, by ID. Each one scores every candidate column. The rubric judge must be an orq evaluator here (`create_llm_eval`; v3: `evals_create`), numeric, and its model must not be one of the candidates: a model scoring its own answer self-prefers and inflates its grade.
- Execute with `EXECUTE_SCOPE_FULL`, poll until terminal, and check `cell_status_counts.failed`. A failed candidate cell carries the reason in `error_message` (a deprecated model fails every cell in its column). Handle failures per [Failed cells](../orq-shared/resources/experiments-api.md#failed-cells).
- Keep every candidate in this one run. Adding a candidate later means a new column and `EXECUTE_SCOPE_PARTIAL`, which runs only the new and failed cells.

An orq.ai agent candidate fits the same run as an `agent` task column, as in `orq-run-experiment` (Comparing Agents Head-to-Head, platform path). Use evaluatorq instead when a candidate is neither a prompt nor an orq.ai agent: an external agent, a task that needs custom code to load files or produce an `agentic` artifact, or a judge only `llm_jury` can express. The template for that path is in [resources/evaluatorq-path.md](resources/evaluatorq-path.md).

In arena mode, steps 4 and 5 are replaced by [resources/arena-path.md](resources/arena-path.md): a judge panel compares every pair of candidates, and the result is a ranking in tiers, with tied candidates sharing a tier.

### 5. Read the results

A run can complete while every rubric cell failed, so read counts before scores.

Per candidate, `orq experiments get-run-metrics` gives the rubric average at `{task_column_id}_{evaluator_id}` (`.number.avg`, with `.number.count` for how many scored), Do not rank on those averages: when counts differ they are not comparable. For cost and latency, read the per-row metric cells with `query-run` (experiments-api.md step 5); `{task_column_id}_orq_cost` and `_orq_latency` include the rubric judge's calls.

Compare two candidates on the rows both scored. Fetch per-row rubric scores for each candidate column with the evaluator query in experiments-api.md step 5 (page until `has_more` is false), save them as `{row_id: score}`, and use these helpers. They take those flat dicts; the evaluatorq path has its own `paired_gap` for evaluatorq tables.

```python
import math
import statistics

MIN_SHARED = 5  # below this a standard error says little, so no gap is reported


def paired_row_gap(a, b):
    """a, b: {row_id: score} for two candidates, failed or missing rows left out.
    Mean of a minus b on shared rows, its standard error, and the shared count.
    None under MIN_SHARED."""
    diffs = [a[r] - b[r] for r in a if r in b]
    if len(diffs) < MIN_SHARED:
        return None
    return statistics.mean(diffs), statistics.stdev(diffs) / math.sqrt(len(diffs)), len(diffs)


def tied(gap):
    """True when paired_row_gap cannot separate two candidates, in either direction."""
    return gap is None or abs(gap[0]) <= 2 * gap[1]
```

Open the experiment in orq (link shape in [orq-trace-format](../orq-trace-format/SKILL.md)) and compare candidates per category, not just overall: each `query-run` row also returns a `CELL_TYPE_INPUTS` cell whose `value.category` is the step 2 column, so group the `{row_id: score}` dicts by it and run `paired_row_gap` per category. Next to each score, report that candidate's scored and failed counts.

Report the winner with its margin and where it is weak, following two rules:

- Compare two candidates with `paired_row_gap`, never by their overall means. One failed cell in fifty does not block a winner (see [Failed cells](../orq-shared/resources/experiments-api.md#failed-cells)).
- If `tied(paired_row_gap(a, b))` is true, report those candidates as tied: the absolute gap is at most twice its standard error, or fewer than `MIN_SHARED` rows were shared. Report the shared count next to the gap.

## Hard rules recap

- Never upload or commit uncleared confidential material.
- Declare every generated stand-in in `01_SOURCES.md`.
- Never name a file that was not created.
- Get user approval on the plan before creating orq objects.
- Verify every model id and evaluator against the orq platform; do not invent them.

**orq tool broken, confusing or missing something?** After the task, offer to report it with the `submit_feedback` (v3: `feedback_submit`) MCP tool: [`report-a-problem.md`](../orq-shared/resources/report-a-problem.md).
