# AGENTS.md

Guidance for AI coding agents working in this repository. Read `README.md` for
the full layout, build and generated-page tables.

## What this repository is

The source of [docs.sui.io](https://docs.sui.io). Pages are in `content/sui/`,
and the Docusaurus site that renders them is in `sites/sui/`. The code the pages
describe lives in other repositories, mainly `MystenLabs/sui`, `MystenLabs/ts-sdks`
and `MystenLabs/deepbookv3`. `node scripts/fetch-sources.js --code` fetches
those into `.cache/code/`.

## The one rule

Check a page against the source it describes, never against another docs page,
an agent skill, or a PR description. Docs and skills drift on the same schedule.

| Claim about | Verify against |
| --- | --- |
| Move framework functions, structs, error constants | `.cache/code/sui/crates/sui-framework/packages/**/sources/*.move` |
| Compiler errors and lints | `external-crates/move/crates/move-compiler/src/sui_mode/` in `MystenLabs/sui` |
| CLI flags and output | `crates/sui/src/` in `MystenLabs/sui`, then run the command |
| TypeScript SDK | `MystenLabs/ts-sdks` `packages/` or the published npm package |
| DeepBook | `MystenLabs/deepbookv3` at the commit the page pins |
| What a network runs today | the `mainnet`, `testnet` and `devnet` branches of `MystenLabs/sui`, not `main` |

Run `git fetch` before trusting a cached checkout. If an API exists only on
`main`, the page must say so or wait.

## Commands

```bash
cd sites/sui
pnpm install
pnpm start                                    # local dev server
pnpm build                                    # full build, then link and import checks
node scripts/validate-frontmatter.mjs <files> # pass files; no arguments crashes
node scripts/audit-docs.mjs --summary         # site-wide audit (exit 1 = issues found)
```

The build needs Node 24, network access and ideally `GITHUB_TOKEN`.

## Do not edit generated output

Most reference pages are generated (see the README's **Generated pages**
table), and most are gitignored. Run `git check-ignore -v <path>` before
editing a file you didn't expect to be generated. Fix the generator or its
source instead.

- Pages listed as `mirrored` in `sources.json` (walrus, suins, hashi, move-book,
  ts-sdks, oyster, walrus-memory) are edited in their source repos.
- `sites/sui/src/data/skills.json` is generated from `MystenLabs/skills` but
  tracked.
- Bot PRs that come from a generator (for example, the regenerated error
  reference) need the fix in the generator too, or the next run reverts it.

## Writing rules

Follow the [Sui Documentation Style Guide](https://docs.sui.io/references/contribute/style-guide).
The rules reviews catch most often:

- Second person, present tense, active voice, US English. No Latin
  abbreviations, em dashes, exclamation marks or quotation marks in prose.
- Numerals for counts ("2 kinds"). "might", not "may". "through", not "via".
- Task headings are usually questions ("How do I request SUI from the faucet?"),
  which is about 5 times as common here as "How to …".
- Frontmatter values are plain text. Keep `keywords` to a handful, and keep
  `description` and goals limited to what the page actually covers.
- Pull code from source with `<ImportContent>` instead of pasting it. Every
  name in `fun="…"` must exist at the pinned commit (matching is exact), and
  `[source]` links should pin the same commit as the snippet.
- Use 4 or more items as a list, not a sentence.

## Editing existing pages

- Don't remove `#anchor` fragments from links without checking the target. Most
  pages declare explicit `{#id}` anchors, and a "broken" anchor is usually fine.
  `grep -rn '{#the-id}' content/sui` before changing it.
- Read the surrounding paragraph before adding a sentence. Edits often repeat a
  sentence already on the page, or a number stated a few lines away.
- Keep list indentation consistent (2 spaces), or the list breaks.
- When two PRs make the same edit, keep it in one of them.
- `ToolCard` `website` values are external URLs, with no tracking parameters.
  Put a blank line before each card.
- RPC provider rows need evidence for each capability claimed. Test endpoints
  (a GraphQL chain identifier query needs no key). Sui no longer serves
  JSON-RPC, so JSON-RPC-only providers don't qualify.
- Common-errors entries use the full error message as the heading. Wrap a
  message that contains backticks in double-backtick delimiters, and separate
  entries with `---`. Check that the error can still be raised in current source.

## Facts that are easy to get wrong

- `public_random` and `public_entry` are compiler lints. They warn; they don't
  reject. No bytecode verifier rule rejects `public` functions that take `Random`.
- `@mysten/sui` 3.x removed JSON-RPC: `SuiJsonRpcClient` throws.
  `tx.pure(value, "address")` throws, so use `tx.pure.address(value)`. Companion
  SDKs (deepbook-v3, suins, walrus, seal, kiosk, zksend) require `@mysten/sui` ^3.
- Display V1 creation functions abort with `ENoLongerSupported`. Use
  `display_registry::new_with_publisher`.
- An upgrade publishes a new package ID. Types keep their defining ID.
- Write "publish N" for a package publish and "version N" for a protocol version.

## Pull requests

- Use conventional commit prefixes (`docs:`, `fix:`, `chore:`).
- Don't link internal dashboards or private tools in PR descriptions; this repo
  is public.
- Report what you verified, what you couldn't check (for example, an endpoint
  that didn't respond), and whether you built the site.
