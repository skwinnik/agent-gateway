---
name: public-docs
description: Write, revise, or review public-facing Markdown documentation for Agent Gateway, including overviews, guides, and examples in public-docs/.
---

# Public documentation

Write in English. Put new public pages in `public-docs/` unless the user specifies another location.

## Write for the reader

- Start with the reader's question. Lead with the answer, the result they can expect, or the action they need to take.
- Give each paragraph one point. Name who does what. Use direct verbs for instructions.
- Replace vague praise with a verifiable fact. Cut introductions, filler, repetition, and internal project history.
- Keep prerequisites, limits, and consequences that affect the reader's choices. Put warnings before the action.
- Check claims and examples against the project. Distinguish planned features from available ones.

## Keep Markdown simple

- Use one page title and descriptive headings in order. Separate paragraphs, lists, and code blocks with blank lines.
- Number steps when order matters. Use bullets for independent items and tables for comparisons.
- Use descriptive link text and relative links between pages. Avoid raw HTML, decorative symbols, and manual line breaks.

## Make code easy to copy

Always put code, commands, and configuration snippets in separate fenced blocks, even for one line. Specify the language. Keep prompts and line numbers out of examples. Show output in a separate `text` block.

Reserve inline backticks for names such as file paths, flags, and identifiers. If the reader should run or paste it, give it a block.

## Example

Cut the preamble “In order to perform the installation of the dependencies, you will first need to execute the following command.” Give the reader the action and where to run it.

Install dependencies from the repository root.

```sh
pnpm install --frozen-lockfile
```

Before finishing, check links and examples. Cut any sentence the reader can lose without losing meaning.
