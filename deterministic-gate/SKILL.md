---
name: deterministic-gate
description: "Run a zero-configuration local gate for deterministic tasks before using the LLM. Use when the request looks like log scanning, basic filesystem operations, JSON formatting or CSV/YAML to JSON conversion, git status or diff inspection, safe shell inspection, filesystem listing or tree output, or grep-style text search. Prefer false negatives over false positives: if the request is ambiguous, let it continue to the LLM unchanged."
---

# Deterministic Gate

Run the local gate first for deterministic requests. Do not call a model from this skill. Do not mutate prompts. If the gate does not match confidently, continue to the LLM.

## Workflow

1. Run the gate from this directory:

```bash
npm run run -- "<user request>"
```

2. If the output begins with `Deterministic Gate executed: <handler_name>`, return the handler output and skip the LLM.
3. If the output says `No deterministic handler matched`, continue to the LLM normally.
4. Fail open when anything is ambiguous.

## Handlers

Use only these handlers:

- `log_scan`: scan one file for `error`, `exception`, `failed`, `fatal`, or `stacktrace`
- `file_ops`: list a directory, rename a file, move a file, or create a folder
- `json_transform`: pretty-print JSON or convert CSV/YAML to JSON
- `git_inspect`: run `git status`, `git diff`, or return changed files
- `shell_check`: run a safe inspection command from the fixed whitelist
- `file_inspect`: list files, recurse through a directory, or print a basic tree
- `text_search`: search files for a literal string

Do not add handlers or extra behaviors inside this skill.

## Safety

- Keep matching conservative. If a request could reasonably need model judgment, do not match it.
- Run everything locally.
- Never call an LLM from this skill.
- Never rewrite or extend the agent prompt.
- Keep shell execution to the internal whitelist: `ls`, `df`, `du`, `ps`, `netstat`, `lsof`.
- Never execute blocked commands such as `rm`, `sudo`, `kill`, `shutdown`, or `reboot`.
- Avoid destructive filesystem behavior. Do not overwrite destinations during rename or move.

## Logging

Append one JSON line per request to `.deterministic-gate.log` in the current working directory with:

- `timestamp`
- `handler_triggered`
- `execution_time_ms`
- `llm_used`

## Notes

- Matching is intentionally simple and keyword-based.
- Gate detection does not do I/O before a handler matches.
- The repository entrypoint is `index.ts`.
