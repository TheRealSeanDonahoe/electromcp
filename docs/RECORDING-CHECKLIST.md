# Recording Checklist for ElectroMCP Demo Asset

## Tools (pick one)

| Tool | Pros | Cons |
|---|---|---|
| **QuickTime Player** (mac) | Built in, free, clean UI | No webcam overlay, manual trim |
| **Loom** | Easy share link, instant transcript | Free tier has limits |
| **OBS Studio** | Total control, scenes, multi-source | Steeper setup |
| **CleanShot X** (mac) | Best GIF quality, scroll-capture | Paid |

**Recommendation:** QuickTime for the initial recording, then convert to GIF using `ffmpeg` (see below).

## Pre-flight

- [ ] Quit all apps except Claude Desktop + Slack
- [ ] Set Mac display to Default (no scaling) — `System Settings -> Displays`
- [ ] Hide menu bar clutter (BetterTouchTool / Bartender if installed)
- [ ] Turn on Do Not Disturb (no notification toasts)
- [ ] Clear clipboard
- [ ] Close all browser windows
- [ ] Make sure ElectroMCP is at the version you're demoing — `npx electromcp --version`
- [ ] Open `~/.electromcp/audit.log` in a small terminal window for the community-ops segment

## Recording

- [ ] 1920x1080 source resolution
- [ ] 30fps minimum
- [ ] Record audio narration on a separate track if you want voiceover (or do silent + caption)
- [ ] Two takes minimum — one is always wrong

## Post-production

### Convert mp4 -> optimized GIF for README

```bash
# Step 1: extract palette
ffmpeg -i assets/demo-60s.mp4 -vf "fps=15,scale=1280:-1:flags=lanczos,palettegen" assets/palette.png

# Step 2: encode using palette
ffmpeg -i assets/demo-60s.mp4 -i assets/palette.png -lavfi "fps=15,scale=1280:-1:flags=lanczos [x]; [x][1:v] paletteuse" assets/demo-60s.gif

# Step 3: verify size (must be <10MB for GitHub README inline embed)
ls -lh assets/demo-60s.gif
```

### Embedding

In `README.md` hero (after the title, before "What it is"):
```markdown
![ElectroMCP demo](assets/demo-60s.gif)
```

For social cards (npm, Twitter), use the .mp4 — generally renders better than gif on those platforms.

## When to re-record

- Major UI changes to Claude Desktop (refresh roughly quarterly)
- v1.1+ adds new flagship tools that should be in the demo (e.g., `slack_bulk_invite`)
- README hero rewrite changes the narrative thread
