# Runs the daily journal digest.
# Invoked by the "Daily Journal Digest" Windows Scheduled Task at 07:00 Singapore time.
#
# Design note: fetching/DOI-resolution/dedup happens here in plain PowerShell+Python
# (not via Claude's Bash tool). Claude is only invoked to do the one step that needs
# judgment -- picking relevant papers and writing the note -- with the candidate data
# already embedded as text in its prompt. This avoids giving an unattended agent Bash
# access at all, since paper titles/abstracts are untrusted text from external feeds.
#
# The prompt is written to a UTF-8 file and piped into `claude -p` via stdin rather
# than passed as a CLI argument -- passing large/Unicode text as a direct argument to
# claude.exe was found to truncate and mangle characters (em dash, middle dot).

$logFile = Join-Path $PSScriptRoot "run_log.txt"
$python = "C:\Python314\python.exe"
$claude = "C:\Users\mewbl\.local\bin\claude.exe"
$vaultDigestDir = "C:\git\My-Vault\Research\Paper-digest"

function Log($msg) {
    Add-Content -Path $logFile -Value ("[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg)
}

Log "===== Run started ====="

$papersJson = & $python (Join-Path $PSScriptRoot "fetch_papers.py") 2>> $logFile
$papersJson = ($papersJson -join "`n").Trim()

if ([string]::IsNullOrWhiteSpace($papersJson) -or $papersJson -eq "[]") {
    Log "No new candidate papers today. Skipping (no note created)."
    exit 0
}

$topics = Get-Content (Join-Path $PSScriptRoot "research_topics.txt") -Raw
$today = Get-Date -Format "yyyy-MM-dd"
$outPath = Join-Path $vaultDigestDir "journal-digest-$today.md"

$prompt = @"
You are building today's journal digest note from data that has already been fetched.
Do not run any commands, fetch any URLs, or use tools other than writing the one file
below -- everything you need is inline here.

RESEARCH TOPICS:
$topics

CANDIDATE PAPERS (JSON -- each has title, authors, journal, published, doi, doi_url, link, abstract):
$papersJson

TASK:
1. Select up to 5 papers that best match the research topics, judging by both title
   and abstract. Prioritise Nature Sustainability / Nature Communications on ties.
   Fewer than 5 genuinely-relevant papers is fine -- never include an irrelevant one
   just to reach 5. If none are relevant, do not create a file; just say so.
2. Render this exact Markdown -- no other headings, no preamble, no closing note, no
   weather, no emoji, nothing beyond what's shown:

# Journal Digest — $today

- [ ] **{title}**
  - *{journal}* · {published}
  - {authors}
  - {doi_url, or link if doi_url is empty}

(repeat the item block for each selected paper, separated by one blank line)

3. Save the result to exactly this path (overwrite if it already exists):
   $outPath
4. Reply with the saved path and how many papers were included.
"@

$promptFile = Join-Path $PSScriptRoot "last_prompt.txt"
[System.IO.File]::WriteAllText($promptFile, $prompt, [System.Text.Encoding]::UTF8)

Get-Content $promptFile -Raw -Encoding UTF8 |
    & $claude -p --allowedTools ("Edit(" + $vaultDigestDir + "\*)") --permission-prompts none --add-dir "C:\git\My-Vault" 2>&1 |
    Add-Content -Path $logFile

Log ("===== Run finished (exit {0}) =====" -f $LASTEXITCODE)
