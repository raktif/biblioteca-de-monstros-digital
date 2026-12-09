# Fultimator fixtures

`orc-hero-original.json` is the original user-provided Fultimator JSON. `orc-hero-expected.json` records its canonical BMD conversion, including unresolved fields retained with warnings. Platform identifiers and publication/search metadata remain only in the user-provided fixture and are filtered from imported documents and portable ZIP packages.

`fultimator_samples/` contains seven additional user-supplied exports copied only as importer regression fixtures. The copies omit external `id`, `uid`, creator, publication, and search-index fields, and blank the remote image URL. They exercise champion ranks encoded as `champion1`/`champion2`/`champion3`, both supported level boundaries, multiple species, attacks without a weapon entry, spells, and an empty affinity map. The original files remain outside this repository and were not modified.

Unmapped spell arrays are retained in bounded `sourceMetadata.unmapped` with a review warning. They are not converted to canonical `spells` or used by calculations until their source grammar and semantics are documented.

The game-text and redistribution rights for these user-supplied samples have not been independently documented or verified. Keep the FU-5 external distribution decision at NO-GO until that review is complete; these files are test inputs and are not canonical portable packages or product content.
