# Piitier UI
## Artefacts
- **Specs live in:** `specs/`
- **Spec approval:** a human sets status: approved.
- **Branch naming:** ai/<TICKET>-<slug>
- **Pull request label:** ai-sdlc
- **Default base ref:** master
- **Briefs live in:** specs/briefs/
## Issue tracker
- **Kind:** local
- **Tracker descriptor:** .claude/trackers/local.md
- **Pipeline labels:** review, changes-requested, merge-ready, blocked
- **Claim label:** in-progress
- **Ticket id pattern:** [A-Z]+-[0-9]+
- **When the tracker is unreachable:** report and use supplied text only.
## Browser
- **Browser descriptor:** .claude/browsers/playwright-python.md
## Archive
- **Archive:** off
## Runtime verification
- **Verification map:** none
## Change budget
- **Added lines:** 400
- **Files:** 15
- **Modules:** 3
- **Hard ceiling:** 3000
- **Tolerance:** 0%
- **Erosion delta max:** 0.05
- **New hotspots max:** 0
## Contracts and decisions
- **API contract directory:** none
- **Architecture decision records:** none
- **Domain glossary skill:** none
## Review
- **review-adversarial:** false
## Stacks and verification
| Stack | Paths | Lint / format | Types / static | Tests |
|---|---|---|---|---|
| Python | **/*.py | make lint | make types | make test |
| Web | static/ | none | node --check static/app.js | manual |

- **One command that runs everything:** make check
## Test conventions
- **Test file naming:** test_*.py
- **Test location:** tests/
- **Use case ids in test names:** yes for specs
- **Integration tests need:** ../piitier/.venv
- **End-to-end runner:** uv run e2e/locales.py
## Repo-wide out of bounds
- Sibling engine sources, weights and training data.
## Definition of Ready
- none
