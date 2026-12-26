# Addendum — the one permitted development revision

Written and hashed after the first development scores were seen and before arm R was run.

- First development scores: no arm met the +4 rule, so nothing advanced.
- Diagnosis: for 33 of the 36 tasks that no arm solved, no planned K, A or B query had all of its
  words in the accepted repository's name, description and topics. GitHub searches only those
  fields unless told otherwise.
- Revision, arm **R (README search)**: A's three queries, unchanged, each with
  `in:name,description,topics,readme` appended. It is mechanical because the development answers
  have now been seen, so newly written queries would not be blind.
- The same rule applies: net wins over A of at least +4 of 50 on dev to advance; then one holdout
  run of A and R, needing net at least +3 of 50 and wins at least twice losses.
- No further revision will be made. If R fails, the outcome is negative and the holdout stays unused.
