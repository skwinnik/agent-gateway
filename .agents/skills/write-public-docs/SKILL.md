---
name: write-public-docs
description: Write, revise, or review public Markdown documentation for Agent Gateway in public-docs/. Use for user guides, administrator instructions, reference pages, and troubleshooting. Keep internal design notes and OpenSpec artifacts separate.
---

# Write public documentation

Write in English for someone who has never seen the repository. Start with
the question they came to answer or the task they want to finish. Decide
whether the reader uses a chat, manages the gateway, or builds an integration.
If an action requires an administrator, say so before the reader tries it.

## Check what readers can do

- Check commands, defaults, permissions, and expected results against the
  implementation and tests for the version you are documenting.
- Treat `docs/` and OpenSpec proposals as design context. If a feature only
  exists in a proposal, label it as planned and avoid giving instructions
  that imply readers can use it today.
- Use fictional names and synthetic data. Replace credentials, chat IDs,
  private URLs, and local paths with clear placeholders. Explain what to
  substitute without asking readers to share secrets.

## Give each section its own Markdown file

Keep `public-docs/README.md` as a short table of contents. Use one
`.md` file per section directly under `public-docs/`. Use lowercase
filenames with hyphens between words. Group related questions or tasks
under headings in the same file.

- `overview.md` explains what the product does, who uses it, and how its
  main concepts fit together.
- `quickstart.md` takes a new reader from the minimum prerequisites to
  one visible result. Link to guides for variations.
- `guides.md` covers specific tasks. Give each task a descriptive heading.
- `reference.md` collects details readers look up, such as commands,
  options, and defaults.
- `access.md` explains who can see conversations or approve actions.

Extend this list when readers need a distinct section, such as
`troubleshooting.md` or `installation.md`. Add it to the table of contents
and link to it from related sections. Keep the full explanation in one
place. Avoid empty files for future topics.

## Choose a structure that fits the question

- **How-to guide** — State the outcome and prerequisites. Give numbered
  steps in order, then show what success looks like. Put warnings about
  shared access or data loss before the action that causes it.
- **Explanation** — Give the short answer first. Use a familiar example
  to show how a choice affects the reader.
- **Reference** — Use exact command or setting names. Explain when to use
  each one, what it accepts, and what happens if the reader omits it.
- **Troubleshooting** — Start with the symptom or exact error. Give a
  check the reader can perform, the fix, and a way to confirm it worked.

## Make each sentence useful

Address the reader as “you”. Name who takes each action. Prefer words the
reader sees in the product. Explain unfamiliar terms when they first matter.
Keep paragraphs short and give sections headings readers can scan.

For example, “A topic inherits the access policy of its parent chat”
leaves the reader to work out the consequence. Write “Every topic in a
Telegram group has the same agents as the group. Creating a topic won't
give you a private agent.”

## Check the page in context

Use descriptive relative links, one title per file, inline code for
literal values, and fenced code blocks with a language tag for examples.

Read the page from the reader's starting point. Can they tell whether it
applies to them, what to do next, and how to recognize the result? Follow
the links and try safe examples when possible. Flag any unverified steps
in your handoff.
