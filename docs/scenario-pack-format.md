# Scenario pack format

A pack is one assessment: a set of scenarios, each with its options and the
dimension weights those options carry. Packs are uploaded from Master Admin and
assigned per client account, so authoring a new one never disturbs a pack that
is already running.

There is no fixed length. A pack may hold 5 scenarios or 200; the assessment
runs whatever it contains, and scores are normalised against what was actually
achievable in that session, so packs of different sizes stay comparable.

## JSON

```json
{
  "package": {
    "name": "Fleet Operations Crisis",
    "code": "FLEET_OPS_V1",
    "description": "High-tempo naval crisis command simulation",
    "version": "1.0.0"
  },
  "scenarios": [
    {
      "sequenceOrder": 1,
      "externalRef": "FLEET-001",
      "title": "The Outdoor Store",
      "narrativeText": "The full briefing the candidate reads...",
      "decisionPoint": "You're holding the $500 credit. What do you buy?",
      "timeLimitSec": 90,
      "options": [
        {
          "label": "A",
          "title": "The Hiking Upgrade",
          "text": "You grab professional-grade boots and trekking poles...",
          "scores": { "RISK_TOLERANCE": 8, "DECISION_VELOCITY": 5 }
        },
        {
          "label": "B",
          "title": "Shared Shelter",
          "text": "You put the credit toward a four-season tent...",
          "scores": { "TEAM_FOCUS": 10, "RISK_TOLERANCE": -5 }
        }
      ]
    }
  ]
}
```

### Fields

| Field | Required | Notes |
|---|---|---|
| `package.name` | yes | Shown in Master Admin and on reports |
| `package.code` | yes | Unique identifier, uppercase with underscores |
| `package.description`, `package.version` | no | Defaults to empty and `1.0.0` |
| `sequenceOrder` | no | Order within the pack. Omit it and file order is used; must be unique within a pack |
| `externalRef` | no | Your own id for the scenario. Include it and re-importing an edited pack updates those scenarios instead of creating duplicates |
| `title` | no | Short name for the scenario |
| `narrativeText` | yes | The situation the candidate reads |
| `decisionPoint` | no | The question itself, shown under the narrative |
| `timeLimitSec` | no | Decision time in seconds; defaults to 90. Never shown to the candidate: Decisiveness counts it from the time needed to read the scenario (story, question and option texts) at 200 words a minute |
| `options[].label` | yes | `A`, `B`, `C`… Two or more per scenario; four is not a limit |
| `options[].title` | no | Short name for the choice |
| `options[].text` | yes | The choice as the candidate reads it |
| `options[].scores` | yes | Dimension code → weight |

### Scores

Keys are dimension codes. An option only lists the dimensions it actually
moves — three or four is typical, and listing all of them is not required.

Weights may be negative. A negative weight is how you penalise a choice on a
dimension, and it is used in scoring, not ignored.

The scale is yours, as long as it is consistent within a pack. A pack scored
−10…+10 and a pack scored 0…100 both work, because normalisation is computed
per dimension from the range the pack itself makes achievable.

### Give every dimension enough coverage

A dimension is only as reliable as the number of scenarios that can move it.
If one scenario is the only place a dimension is scored, the candidate's result
on it is a single choice - they will score 0 or 100 and nothing in between.

Reports show the count next to any dimension drawn from fewer than three
scenarios, and leave those out of the headline figure, so a thinly covered
dimension is visible rather than misleading. Aim to score each dimension you
declare across a good spread of the pack; drop the ones you do not want to
measure rather than declaring them and scoring them once.

If a pack needs dimensions that do not exist yet, declare them:

```json
{
  "package": { "name": "...", "code": "..." },
  "dimensions": [
    { "code": "SELF_RELIANCE", "name": "Self Reliance", "category": "Disposition" }
  ],
  "scenarios": [ ... ]
}
```

## CSV

One row per option. Repeat the narrative only on the first row of each
scenario; blank cells inherit from the row above.

```csv
sequence,title,narrative,decision_point,time_limit_sec,option_label,option_title,option_text,RISK_TOLERANCE,TEAM_FOCUS
1,The Outdoor Store,"The full briefing...","What do you buy?",90,A,The Hiking Upgrade,"You grab professional-grade boots...",8,
1,,,,,B,Shared Shelter,"You put the credit toward a tent...",-5,10
```

Every column after `option_text` is a dimension code. Leave a cell empty when
that option does not touch that dimension.

## Uploading

Master Admin → Scenarios → Import. Drop the file in, and the uploader reports
what it found — scenario and option counts, and any row that failed — before
anything is written. Nothing is saved until the preview is accepted.

A newly imported pack is not live until it is assigned: to the public sandbox,
as the global client default, or to a specific client account.

---

## Authoring a pack with an LLM

JSON is the format to target. CSV exists for packs that start life in a
spreadsheet, but it flattens to one row per option and cannot express a
scenario cleanly, so a model writing a pack from scratch should emit JSON.

Paste the prompt below and replace the three bracketed lines. It states the
constraints the importer actually enforces, which is what keeps a generated
pack from being rejected on upload.

````text
You are authoring a behavioural assessment pack as a single JSON document.

SUBJECT: [what the pack assesses, e.g. "fleet crisis command for naval officers"]
SCENARIOS: [how many, e.g. 50]
TRAITS: [the trait codes this pack measures, e.g. RISK_TOLERANCE, DECISION_VELOCITY,
         TEAM_FOCUS, RESOURCE_STEWARDSHIP, SYSTEMS_THINKING]

Output one JSON object and nothing else. No prose, no markdown fence.

{
  "package": {
    "name": "Human readable name",
    "code": "UPPER_SNAKE_CASE_UNIQUE",
    "description": "One sentence.",
    "version": "1.0.0"
  },
  "dimensions": [
    { "code": "RISK_TOLERANCE", "name": "Risk Tolerance", "category": "Decision Style" }
  ],
  "scenarios": [
    {
      "sequenceOrder": 1,
      "externalRef": "PACK-001",
      "title": "Short scenario name",
      "narrativeText": "The situation the candidate reads. At least 40 characters, and in practice two to five sentences.",
      "decisionPoint": "The question itself.",
      "timeLimitSec": 90,
      "options": [
        {
          "label": "A",
          "title": "Short name for the choice",
          "text": "The choice as the candidate reads it.",
          "scores": { "RISK_TOLERANCE": 8, "DECISION_VELOCITY": 5 }
        }
      ]
    }
  ]
}

RULES
- Trait codes: A-Z, digits and underscores, starting with a letter, 2 to 49
  characters. Use exactly the codes listed under TRAITS and no others.
- Declare every code once in "dimensions". A code that appears only in a score
  is still imported, but it will be named from the code rather than by you.
- Every scenario needs at least 2 options. Four is usual; more is allowed.
- Every option needs a "scores" object with at least one trait in it. Score
  three or four traits per option, not all of them.
- Weights are integers from -10 to 10. Negative means the choice counts
  against that trait. Negatives are worth using where a choice genuinely shows
  less of a trait, but they are not required for a trait to be measured:
  scoring normalises each trait against the worst and best choice available in
  each scenario, so an all-positive pack measures fine as long as the options
  differ.
- Within one scenario, the options must differ on the traits being measured.
  If every option scores a trait the same, that scenario cannot tell anything
  about it and the trait is excluded from the result.
- Each trait should be moved by at least 3 scenarios across the pack. Fewer
  and the report marks it as thin evidence.
- "sequenceOrder" is unique and consecutive from 1.
- "externalRef" is unique and stable. It is how a re-upload updates a scenario
  in place instead of duplicating it.
- No option may be obviously correct. Each should be defensible, and the
  difference between them should be what the candidate values, not what they
  know.
````

### Before you upload

The importer runs a dry run first and writes nothing until you confirm. It
reports the scenario, option and score counts, which trait codes are new, the
weight range it found, and every problem with the row it came from. A pack
with errors cannot be imported; warnings import as they are.

Two things worth checking on that preview rather than afterwards:

- **New traits.** The preview lists codes the platform has not seen before.
  One unexpected entry usually means a typo — `RISK_TOLERENCE` imports happily
  as a new trait and quietly splits your data across two.
- **Weight range.** If it reads `0 to 10`, the model used no negatives. That
  still scores correctly, but it is worth a second look: a choice that should
  count against a trait reads the same as one that is merely neutral about it.

Scales do not need to match between packs. Scoring normalises each trait
against the range that pack makes achievable, so a -10..10 pack and a 0..100
pack both produce comparable 0-100 results.

### Updating a pack that candidates are using

Uploading a new copy of a pack, editing a scenario in the scenario editor, or
moving one to the trash never changes anything for a candidate who has already
started. Each assessment keeps the version of the pack it started with to the
end: the same wording, the same options, and the same weights for scoring.
Finished reports keep showing exactly what each candidate answered.

How that works:

- A scenario nobody has seen yet is updated where it is.
- A scenario candidates have answered, or that is part of an assessment under
  way, is not changed. Your edit is saved as a new version, and the earlier
  one is kept, unchanged, for those candidates and their reports.
- Scenarios that haven't changed are left alone. Uploading the same file
  twice writes nothing.
- Every change raises the pack's revision number. Each assessment records the
  revision it started on, and the admin report shows it ("Pack revision 2
  (now 3)"). New assessments always get the latest revision.
- Scenarios that candidates depend on can't be deleted permanently from the
  trash, and neither can a pack that assessments were taken on. Deleting them
  would delete those candidates' answers.
