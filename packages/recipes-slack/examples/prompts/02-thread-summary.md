# Summarize a Slack thread and post the summary as a reply

**For:** anyone returning to a 200-message thread who needs a TL;DR
**Apps used:** Slack
**Tools used:** `app_attach_by_name`, `slack_search`, `slack_read_channel`, `slack_send_message`

## The prompt

> Attach to Slack via `app_attach_by_name { name: "Slack" }`. Find the thread in `acme` workspace's `#product` channel that started with the message containing "Q3 roadmap proposal" — use `slack_search { workspace: "acme", query: "Q3 roadmap proposal", in: "#product" }` to locate the thread root. Read the entire thread with `slack_read_channel { workspace: "acme", channel: "#product", threadTs: <root ts>, limit: 500 }`. Summarize into 5 bullets: decisions made, open questions, action items with owners, dissent, links shared. Then post the summary as a reply to the thread with `slack_send_message { workspace: "acme", channel: "#product", threadTs: <root ts>, text: <summary>, mode: "write" }`. Show me the summary first and ask for OK before posting.

## What it does

Locates a thread by content, reads the whole conversation, summarizes into a structured TL;DR, and posts it back as a thread reply for everyone else. PII redaction scrubs emails / phone numbers before posting.

## Variations

- Cross-post the summary to a Notion "Decision Log" database via `notion_create_page`
- Add `slack_react { emoji: "memo" }` on the root message so people know the thread has a TL;DR
- Skip the human OK gate after you trust the output for routine standups
