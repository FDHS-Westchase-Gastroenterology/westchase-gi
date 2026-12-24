# Working in this repo

@AGENTS.md

## Browser (Claude Code)

For checking the portal, inspecting computed styles, or taking screenshots, use the in-app Browser pane (`mcp__Claude_Browser__*`), not the Chrome extension or macOS `screencapture`. `.claude/launch.json` attaches to the owner's local dev server on `http://localhost:3000` (`portal-dev`) via `preview_start`. Never start a second Next dev server, never kill the owner's, and never enter local dev credentials—if signed out, say so and wait.
