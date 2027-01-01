# US staffing desk

Run from the repository root with Python 3.11 or newer.

```sh
python portfolio/ai-office/office.py --open
```

Select **Staffing desk** or visit http://127.0.0.1:4521/staffing/ on the same device. This is a single-operator pilot. Keep the server running for scans. Use **Explore sample cases** with an empty desk to practice. Sample records are isolated from real matches. Delete the sample candidate to remove the examples.

## Operating procedure

1. **Intake** records the candidate's verified history, skills, contact details, preferred locations, work authorization answers and consent. Avoid identity documents, credentials and sensitive identifiers. Pausing consent stops new matches and clears pending drafts. Profile edits reset unsubmitted approvals.
2. **Sourcing** accepts a US job or a Greenhouse or Lever employer board identifier. Use Sync now or wait for the hourly worker. Confirm location, availability and sponsorship directly with each employer. Each board returns up to 100 US listings per scan. Only the first 250 Lever rows and first 1,000 Greenhouse rows are considered. Existing canonical URLs are skipped, including on repeat scans. Changed or closed postings are not automatically refreshed. Cross-posts with distinct URLs can still duplicate.
3. **Matching and drafting** prepares a packet for every consenting candidate and listing. Overlap measures the fraction of supplied skills explicitly mentioned. It does not determine qualification. Read the description and download the plain-text résumé and letter. Optional local AI briefs use the existing AI_OFFICE_MODEL configuration and pass role, skills, listing, match details and feedback to local Ollama. Inspect every draft. Never infer missing qualifications.
4. **QA** records verified answers to questions. A known sponsorship conflict blocks approval. Record per-job approval only after the candidate reviews the packet. The Applications role opens an employer link for the operator. A person submits, completes attestations and records the receipt. No portal login, message or automatic submission is performed.
5. **Follow-up and interviews** assign due dates by weekday in UTC, with no holiday adjustment. Log employer replies and interview rounds. Record rejection feedback or enter reason unknown. Use verified feedback to revise future work. The desk never infers employer motives.
6. **Offers and onboarding** require evidence for an offer and acceptance. Record a confirmed first day as `Started work on YYYY-MM-DD`. A future date is rejected. Retention receives a first-week reminder. Evidence is operator-entered, without independent employer verification.

## Deployment boundary

The desk uses the local AI Office SQLite database and its own staffing table. The older project board, exports, and campaign workflows remain independent. The application reads the whole staffing workspace per request. Use a small pilot with synthetic data before introducing candidate records. Store the database and backups on a protected device. Erasure removes a profile and linked cases from the active desk. It cannot remove downloaded files or backup copies. Do not expose this localhost server publicly. Multi-tenant authentication, access controls, retention policies, production hosting, employer integrations and business compliance review remain separate launch work.

## Checks

```sh
python -m unittest discover -s portfolio/ai-office/staffing -t portfolio/ai-office
python -m pip install -r portfolio/booking-web-api/requirements-browser.txt
python -m playwright install chromium
python portfolio/ai-office/verify_staffing.py
```

## Hosted pilot

The standalone Vercel project uses the directory `staffing/web` as its root. Deploy with no framework preset. Keep Vercel Authentication enabled and use sample data. Run `node portfolio/ai-office/staffing/web/verify.mjs` to check the browser workflow decisions with Node 24. The Chromium script above exercises both versions.

This pilot stores profiles, job descriptions, drafts and history in IndexedDB in the current browser and origin. Clearing site data removes records. Use the same URL, browser and device. In local mode only the provider and board slug go to the feed API. Local mode uses on-demand Sync now, deterministic matching and templates, with no Ollama service, unattended scanner, external submission or shared database. It is for personal evaluation before a commercial launch.

## Cloud desk

Select Cloud desk on the canonical Vercel domain. Open Supabase Vault and copy the decrypted value of staffing_operator. The pilot generates a 48-character hexadecimal operator key. The form trims surrounding spaces, normalizes letter case and checks the format before sending a request. It switches workspaces only after the server confirms cloud access. The separate staffing_worker secret is for the scheduler. Do not distribute either key. The operator key grants full workspace rights. Use a trusted device and select Lock cloud after a session. Local browser records stay separate. Cloud is a small pilot, with no independent employer verification of status changes. Do not put identity documents or account passwords in the records.

The deployed Supabase code is in cloud/. The database was provisioned with schema.sql, mail.sql and cron.sql. These are initial schema migrations. Do not rerun against an existing database. The staffing Edge Function uses its own Vault-backed authorization on every request. Package index.ts with its imported modules, including matching.mjs and fit.mjs. The Vercel frontend only allows the canonical Supabase function origin. Update project-specific hosts for any new installation.

At minute 1 of each hour the scan imports configured boards, prepares drafts and ranks a batch of pending roles with gte-small. Check current job availability before applying. The cloud record limit is 5.5 million JSON characters. The queue is reconciled every ten minutes. Only use Queue email for verification on an approved application where the posting accepts email. The separate Gmail automation checks every two hours. It requires verified self-delivery and a current posting, claims an approved case once and permits one follow-up after five weekdays without a reply. Mailbox errors block sending. A queued item is not a sent application. Review ambiguous delivery manually and do not blindly retry. The placement date and employer responses require operator verification. Automated placement is not guaranteed.

### Reading cloud fit scores

Open a case in the work queue to see shared technologies, other technologies mentioned in the posting, and explicit seniority or years of experience. The original skill overlap remains the fraction of supplied skills mentioned literally. Until AI scoring finishes, the queue uses this overlap for sorting.

AI similarity contributes 40% of role fit. The other 60% normally comes from technology coverage, the fraction of recognized technologies in the posting that appear in the supplied skills. Preferred terms carry half weight and repeated terms count once. If exactly one technology is recognized and matched, the score uses 30% coverage and 30% literal skill overlap. This keeps a single common tool from earning all the technical points on a broad profile. If no recognized requirements remain, all 60% comes from literal overlap. Waived terms are excluded when calculating fit. Original overlap stays visible. The worker computes fit on read, so this weighting change reuses current AI comparisons. A high score cannot resolve a question, override a blocker, confirm eligibility or authorize outreach.

The matcher scans the stored description (up to 20,000 characters), selects technical terms and up to three relevant passages, and prioritizes qualifications over introductions. Each model input is limited to 900 characters. The candidate input uses the target role, skills, technical names and an explicit duration from the experience field. It excludes the experience narrative and separate contact and authorization fields. Years may refer to different kinds of work, so compare them in context.

Each scan rotates between consenting candidates and tries up to eight prepared cases with up to twelve serial model calls. It reuses embeddings during the scan and waits up to eight seconds for scoring, stopping by 33 seconds into the 40-second request. Errors remain pending for retry. Near the workspace limit, the scanner defers AI work to preserve listing updates. The discovery cursor is independent.

Existing unversioned scores disappear on read. Profile edits and changed or closed postings clear saved comparisons. The worker also checks a versioned fingerprint of the matching fields. Verification timestamps alone do not trigger rescoring. No database migration is needed for matching. Run `node --test portfolio/ai-office/staffing/cloud/*-test.mjs` from the repository root with Node 24. Model tests use synthetic vectors and make no live calls.

### Mailbox safety and mobile fallback

Apply sender.sql after the original database migrations. Set mail_sender privately to the authorized account and reset mail_verified_at to NULL on sender changes. Keep the scheduled worker pinned to that same sender. Until inbox self-delivery is confirmed, automatic queueing and delivery claims are blocked. The operator account and outgoing address are independent. The data migration does not move any account credentials.

Open an approved case and use the copy controls to fill the official employer portal. If the posting contains an application email and accepts this channel, open the application draft in your own mail app. Verify the address, sender, application instructions and attachments. For long drafts use Copy full draft before sending. Check for a receipt and log the application. Check the thread before any follow-up. Never send manually and queue the same case. The browser draft does not submit anything.

### Dedicated mailbox

The deployment uses AgentMail. The legacy Gmail task is paused. The operator must activate the dedicated mailbox before any approved employer deliveries. In Cloud desk choose Verify mailbox, confirm receipt of the self-test and enter the provider code. Never enter a mailbox API key in that field. Incoming previews appear in Mailbox. Use the provider console for full conversation management.

Before claiming a delivery, the worker checks up to 10 pages of 100 messages each. It follows page tokens even on empty pages. A follow-up also requires a complete thread with only the original sent message. Mailbox reads share a 20-second budget. Inbox previews and idle polls still read only the first page.

If a read fails or times out, the next poll can check again without having claimed or sent the message. A repeated token, a page limit reached with more history pending, or an incomplete thread puts the case on hold for review. Check the sent folder and conversation before retrying. This change does not requeue existing holds.

Provision a free AgentMail inbox for a verified owner. Store its API key in Vault as staffing_agentmail with the inbox ID as the secret description. Apply agentmail.sql after sender.sql and deploy the Edge Function with transport.mjs and outreach.mjs before applying mail_schedule.sql. Keep the provider secret server-side. The mail job checks every 15 minutes. Only explicitly queued and approved email applications are eligible. The live desk requires active candidate consent, employer application instructions, address confirmation, and a matching packet. It does not submit portal forms. The worker holds uncertain sends, requires a matching original message before one follow-up, and suppresses follow-ups when the conversation changes. Review any exceptions and respect employer requests. The five-weekday timer excludes weekends only. Test the dispatch decisions offline with node staffing/cloud/mail-test.mjs from portfolio/ai-office.

### Listing revalidation

A sync updates each known canonical URL in place. The first matching board owns subsequent scans. A missing role, empty description, unavailable board or removed source pauses outreach. A capped feed cannot prove closure. Only an explicit closed row (closed=true or status=closed) or an operator's recorded employer confirmation closes a job. Some boards omit closed roles entirely. Use Jobs → View job → Record listing check to confirm these, verify manual or legacy jobs, or record reopening. Check the original employer page and update the description before confirming an opening.

The 24-hour window starts at the last positive check. Verification also requires open status. A failed scan retains the previous timestamp. A fresh unchanged match can resume a paused packet. Changes to normalized posting fields, closure and reopening cancel pending approval and mail authorization. Review the replacement packet and confirm any new questions. Submitted cases retain their history. The desk cannot revoke material already copied, exported or handed to a mail provider.

For cloud upgrades pause dispatch, apply cloud/revalidation.sql after the sender and AgentMail migrations, then update the function and client together. Verify the queue in staging before enabling dispatch. Only never-claimed cancelled packets can be queued again. Keep the existing case ID and review uncertain sends manually.

Run offline from portfolio/ai-office with Python unittest discovery (-s staffing), node staffing/revalidation-test.mjs, node staffing/web/verify.mjs, node staffing/cloud/verify.mjs node staffing/cloud/mail-test.mjs and node staffing/cloud/queue-test.mjs (Node 24).
