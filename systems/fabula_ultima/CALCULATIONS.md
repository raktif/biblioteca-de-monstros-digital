# FU-2 calculation contract

`web/calculations.ts` exports `calculateFabulaUltima(input)`, a pure function. It does not edit or normalize the input. The function returns calculated values, a contribution ledger with source paths, effective species defaults, power-budget components, and warnings/errors. Persisted base attributes stay distinct from optional current attributes; session conditions adjust only the current dice used for DEF and DEF.M.

## Operation order

### Rulebook cross-check (FU Basic Rulebook, p. 303)

The book's soldier formulas are PV = `2 × level + 5 × VIG`, PM = `level + 5 × VON`, initiative = `(DES + AST) / 2`, DEF = DES, and DEF.M = AST. The level-derived bonuses are Precision and Magic `floor(level / 10)`, plus damage +5 at level 20, +10 at 40, and +15 at 60. Precision/Magic bonuses remain separate from an attack's weapon modifier and damage formula.

Effective DEF/DEF.M use the selected armor rules transcribed from pp. 132-133: attribute-based values are evaluated against current DES/AST, fixed armor DEF replaces base DEF, and the armor initiative modifier applies once. A selected shield adds its catalog DEF and/or DEF.M bonus. Only the first listed armor and shield are applied; duplicates produce warnings. Unknown item codes are preserved, warned about, and contribute no inferred value.

1. Calculate soldier PV, PM, and initiative from the saved basic dice.
2. Apply rank factors: elite doubles soldier PV, adds 2 initiative, and has 2 turns per round; champion multiplies PV by `soldiersEquivalent`, doubles soldier PM, adds `N` initiative and has `N` turns per round. Soldier has 1 turn. Both non-soldier ranks add the documented power allowance. An invalid champion count emits an error; count-dependent effective PV/crisis, initiative, turns, and total power budget are `null` until the document is corrected. The independent soldier bases and champion's N-independent doubled PM remain available.
3. Derive effective DEF and DEF.M from the selected armor rules in the catalog, evaluated against current DES/AST where applicable. Fixed armor DEF replaces base DEF; armor initiative modifiers apply once. A selected shield adds its catalog DEF and/or DEF.M bonus. Only the first listed armor and shield apply; duplicates warn, and unknown item codes contribute no inferred values.
4. Add explicit manual adjustments. They are runtime inputs, carry source path/name and should include a justification.
5. Calculate villain Ultima maximum, species defaults and power budget. Villain category does not depend on rank. An optional current session Ultima value is returned separately and preserved without clamping; an out-of-range value warns.

The ledger retains base, rank, equipment and manual origins separately. This avoids applying rank-derived PV increases twice and makes armor and shield contributions auditable.

## Ambiguity and preservation

Progression is considered demonstrated only when the current four dice can be reached from one of the four level-5 presets by exactly one eligible die-step for each reached milestone (20/40/60); the engine searches all eligible choices without selecting one. Otherwise it preserves the saved dice and emits `FU_ATTRIBUTE_PROGRESSION_UNPROVEN`. The caller may provide a justification; when missing, `FU_ATTRIBUTE_PROGRESSION_JUSTIFICATION_REQUIRED` explicitly requests it.

Species-selected resistance/immunity/vulnerability choices are runtime inputs because FU-1 has no structured fields for them. Missing/invalid choices warn; invalid sets are preserved by the caller and none of their values are applied to affinities or power budget. Species defaults are returned separately from explicit non-neutral affinities. Explicit values win in the effective result, while disagreement produces a warning and leaves the default visible. Condition immunities use a separate list and do not occupy damage affinity slots. Undead special healing interaction is reported as an unresolved species rule by the editor phase; no healing multiplier is calculated here because the guideline gives no numeric rule.

Power budget is reported by source: species initial allotment, `floor(level/10)`, vulnerabilities (+2 physical, +1 each other damage type), and rank. The engine does not create, remove, rename, or count powers hidden in free-text traits. If the caller supplies an authored count, disagreement is a warning only. Beast/Humanoid equipment-use rules are returned as rule identifiers; the function does not alter acquired powers.

## Shared reference data

Vitest cases in `tests/calculations.test.ts` pin boundary outputs, presets, ranks, species, affinities, adjustments, and no-mutation behavior. Native Rust does not yet calculate these values; FU-2 keeps the Rust host validation schema-only and uses these golden reference assertions until a native calculation consumer is introduced.
