# Ace.Tennis — 23 December competitive sprint

Version: 1.7.9 experimental candidate, based on the isolated v1.7.8 reliability candidate. Production remains v1.7.7 until the original release gates pass. This is not a claim of parity with TorqAI, validation, or readiness for public launch.

## Scope

- Extract conservative possible-serve windows from stored 2D landmark time series. Do not claim authoritative serve counts or ball contact.
- Present timestamp-linked body movement observations; avoid scoring skill, prescribing target angles, inferring injury or making claims about performance improvement.
- Keep existing recording, replay, video-only fallback and user-controlled clip storage. No new data transfers, accounts, paywalls or external AI calls.
- Keep each algorithm's uncertainty visible, especially for poor tracking, side/behind camera perspective and unsupported clips.

## Evidence-driven roadmap

| Milestone | Acceptance evidence |
|---|---|
| Today: experiment | Isolated candidate, syntactic/unit regressions, browser lifecycle checks where available, private staging, explicit limitations. |
| Controlled beta | Original device and real-player UAT gates from RELEASE-CANDIDATE.md; no unresolved P0 defects. |
| Serve segmentation | Coach-labelled recordings with consent, a held-out evaluation split by player, precision/recall and timing error; target negotiated from pilot data before public count claims. |
| Useful feedback | Coach-reviewed observation taxonomy; score correctness, coverage/abstention, and recommendation consistency; retain links to actual clips. |
| Expanded motion signals | Evaluate racket detection and calibrated speed against independently labelled footage; do not infer these from wrist motion alone. |
| AI coaching | Compare constrained multimodal AI plus reviewed handbook against deterministic baseline; pass safety/privacy review before transmitting real video. |
| Commercial validation | Recruit 10–20 recreational players and 2 coaches; measure first session saved+replayed, repeat use, usefulness and willingness to pay; no paid acquisition or subscription until evidence supports it. |

## GTM

Focus: solo recreational players practising serves between coaching sessions. Promise: record and review your serve, see movement and compare over time. Do not advertise an AI diagnosis, a guaranteed improvement, a professional player score or ball/racket speed. Test first through clubs, coach referrals and opt-in participant outreach. Build original serve education content using real demonstrations and reviewed coaching knowledge; no competitor asset or interface copying.

## Costs and privacy

The experiment uses saved local pose data, not a generative AI request. If remote processing is ever added, document vendor terms, data retention, permissions, deletion and unit economics before release. No new tracking analytics or video collection was added in this sprint. Coach annotation must use consented recordings and an opt-in process, not automatic export from a player's device.
