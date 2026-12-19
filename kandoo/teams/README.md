# Kandoo agent teams

A team is a folder here with a `team.json` and one skill file per member. `teams.mjs` installs it into a
brand, live: each member becomes a Rakazo bot (its instructions are the team playbook plus its own
skill) and a Paperclip agent on the `rakazo` adapter, wired as one pipeline.

```sh
cd kandoo
docker compose --env-file ../../kandoo/.env up -d          # after ./setup.sh
docker compose --env-file ../../kandoo/.env exec paperclip node /opt/kandoo/teams.mjs gtm Mayava
```

Re-run it after editing a skill: the bots' instructions are updated in place, nothing is duplicated.

## What gets created per brand

| | |
|---|---|
| Rakazo bots | `GTM Lead`, `GTM Scout`, `GTM Researcher`, `GTM Writer`, `GTM Editor`, `GTM Scorer`, `GTM Content`, `GTM AI Search`, `GTM Follow-up` in the brand's Space |
| Paperclip agents | the same names, the Lead reporting to the brand's CEO agent, the rest to the Lead; one run at a time each |
| Project | `GTM` |
| Brief | task «بریف برند — تیم GTM»: its description is the brand brief, its comments are the team's lessons. Every member sees both on every task. Seed it from `teams/gtm/brands/<brand>.md` or let the Lead write it. |
| Skills | each member's skill and the shared playbook in the company skill library |
| Routines (Tehran time) | Scout daily 08:00, Follow-up daily 09:30, Lead pipeline review daily 13:00 (Sat–Wed); Content Saturday 10:00, AI Search Sunday 11:00, Lead weekly report Saturday 09:00. With these and the handoffs the team runs with no one starting it. |
| Kickoff | first install only: a task for the Lead to write the brief and hand out the first work |

## How the pipeline moves

The bot has no Paperclip token. It acts on the team through blocks in its reply, which the adapter
carries out (`packages/adapters/rakazo/src/server/team.ts`):

```
>>> HANDOFF: Researcher          -> new task for that teammate, child of the current task
عنوان: پرونده‌ی شرکت X
اولویت: high
...everything the teammate needs...
<<<
>>> LESSON                       -> comment on the brief; every member sees it from then on
...
<<<
>>> BRIEF                        -> replaces the brief (Lead only)
...
<<<
```

Scout → Researcher → Writer → Editor → Scorer (under 80 goes back to Writer with fixes, 80+ goes to the
board for approval and to Follow-up). Content and AI Search run on their own routines. Nothing is sent
outside the company without the board's approval: messages end as `in_review` drafts.
