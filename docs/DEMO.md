# The 30-second demo

Four sources, one of them good. The viewer guesses, then shiphip answers. No voice needed: captions only, because most people watch without sound.

The draft is [`examples/demo-draft.md`](../examples/demo-draft.md). The weekly live check runs the same draft, so its answers are known to be current.

| Source in the draft | What is wrong | What shiphip says |
|---|---|---|
| Austen quote | one word was changed | "large" should be "good" |
| Arsenic bacteria paper | real, but retracted in 2025 | it has been retracted |
| Paper airplane paper | invented | no such DOI is registered |
| Transformers paper | nothing | verified |

## Before you record

1. Install shiphip in Claude Code and restart it:
   ```bash
   claude mcp add --scope user shiphip "--" npx -y shiphip@latest
   ```
2. Make an empty folder, save the draft in it as `draft.md`, and open Claude Code there.
3. Type `/mcp` and check that shiphip is connected. Then run the prompt below once. Claude should call `check_sources` directly, with no shell commands. When Claude asks to use `check_sources`, choose the option that doesn't ask again. This also makes the second run faster.
4. Type `/clear`. Make the text large (about 20 points), close other windows and turn off notifications.

The prompt:

```text
Check the sources in draft.md with shiphip. One short line each, starting with ✅, ⚠️ or ❌.
```

## Shot by shot

| Time | On screen | Caption |
|---|---|---|
| 0 to 5 s | `draft.md`, open and readable | **4 sources. Which ones are real?** |
| 5 to 8 s | Paste the prompt, press Enter | **Ask Claude to check them** |
| 8 to 11 s | shiphip working | **shiphip opens each source** (add "sped up") |
| 11 to 15 s | The Austen line | **One word was changed** |
| 15 to 19 s | The arsenic line | **This paper was retracted** |
| 19 to 23 s | The airplane line | **This paper doesn't exist** |
| 23 to 25 s | The transformers line | **This one is real** |
| 25 to 30 s | Plain end card | **shiphip: check your AI's sources. Free, open source. github.com/MuhammadAiez/shiphip** |

The real answer takes about 20 to 40 seconds. Speed that part up, and say so on screen.

## Keep it honest

- Don't say an AI wrote the draft. It was written for the demo.
- Show a real run. If a line comes back as "unsure", a service was busy: wait a minute and record again.
- Don't cut out a wrong answer. Report it as a bug.

## Put it in the README

Export as MP4, under 10 MB. On GitHub, edit `README.md`, drag the file to just under the title, wait for the link to appear, and commit.
