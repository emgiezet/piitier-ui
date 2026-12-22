# Piitier UI

Local Polish web interface to the adjacent Piitier checkout.

## Task Router
Read only the playbook named by the matching row.

| Task | Read |
| --- | --- |
| Change the anonymisation workspace or its engine integration | `.claude/playbooks/ui-feature.md` |

## Layout
- server.py: loopback HTTP adapter; static/: browser UI.
- tests/: integration checks; specs/: approved ticket workflow.
- .claude/sdlc.md: pipeline profile.

## Invariants
1. Keep documents on the user's machine.
2. Do not retain source text in history or logs.
3. Use synthetic data for verification.
4. Delegate detection to Piitier. Mask suspect values too.
5. Do not edit the sibling engine when changing the UI.
6. Run the checks in the affected stack rules; never weaken tests.

Run locally with make run.
