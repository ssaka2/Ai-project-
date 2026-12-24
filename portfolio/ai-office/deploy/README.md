# Private Azure/Linux pilot

This package keeps the office on localhost and runs discovery while the service is up. It is for a trusted operator using SSH, not a public candidate portal. It does not provision a VM, open Azure firewall ports, install an AI model or submit applications. Use synthetic candidate data until live integrations and access controls are verified. Hosting and local inference may consume credits/resources.

## Fresh Linux VM setup

Requires systemd, `/usr/bin/python3` version 3.11+, and an existing SSH account. Copy the repository's `portfolio/ai-office` directory to the VM and run these commands from that directory. These commands are for a fresh installation; do not overwrite a running deployment.

```sh
/usr/bin/python3 --version
sudo useradd --system --user-group --home-dir /var/lib/ai-office --shell /usr/sbin/nologin ai-office
sudo install -d -m 0755 /opt/ai-office
sudo install -m 0644 office.py recruiting.py lever_source.py ai_staff.py application_learning.py staff_chat.py worker_store.py worker_registry.py worker_runtime.py app.js workflow.js workers.js index.html style.css verify_pilot.py verify_workers.py /opt/ai-office/
sudo install -d -m 0755 /opt/ai-office/staffing
sudo install -m 0644 staffing/__init__.py staffing/service.py staffing/intake.py staffing/pipeline.py staffing/sourcing.py staffing/index.html staffing/app.js staffing/style.css /opt/ai-office/staffing/
sudo install -D -m 0644 staffing/web/public/export.mjs /opt/ai-office/staffing/web/public/export.mjs
sudo install -m 0600 deploy/ai-office.env.example /etc/ai-office.env
sudo install -m 0644 deploy/ai-office.service /etc/systemd/system/ai-office.service
sudo systemctl daemon-reload
sudo systemctl enable --now ai-office
sudo systemctl status ai-office --no-pager
```

The service user owns the private database directory created by systemd. Code remains root-owned and read-only to the service. Install and run Ollama separately on the same VM if model drafts are required. Set `AI_OFFICE_MODEL` in `/etc/ai-office.env` to an installed model name using `sudoedit`, then restart `ai-office`. The package does not choose hardware or automatically download models.

## Updating an existing installation

Do not rerun the fresh-install user/configuration steps over an existing service.
Stop the service and create a private SQLite backup before replacing runtime files.
Preserve the existing database path and /etc/ai-office.env; do not replace that
file with the example. Copy every runtime file from both installation commands
above, including staffing, all three worker modules and workers.js, from the same pinned
repository commit. Restart the service, check its journal, and verify that the
existing candidate/task records remain. Automatic document work remains disabled
until explicitly enabled for a candidate.

The repository test test_deploy_package.py builds a temporary directory from the
exact documented file list, starts its HTTP server, and verifies the state API,
worker capability API, and workers.js. This catches missing runtime files before
a deployment; it is not a live VM or model test.

## Private access

From your computer, replace `YOUR_SSH_USER` and `YOUR_VM_ADDRESS` with the actual deployment details:

```sh
ssh -N -L 4521:127.0.0.1:4521 YOUR_SSH_USER@YOUR_VM_ADDRESS
```

Open `http://127.0.0.1:4521` on that computer. Keep ports 4521 and 11434 closed to public traffic. Do not change the app's localhost binding: candidate login and per-user access isolation are not implemented. The SSH account controls operator access.

## Verify before adding real candidate data

On the VM, first run:

```sh
python3 /opt/ai-office/verify_pilot.py
```

For the persistent document worker, also run the synthetic-data check after
configuring the installed local model:

```sh
sudo -u ai-office env AI_OFFICE_MODEL=YOUR_INSTALLED_MODEL python3 /opt/ai-office/verify_workers.py
```

This uses a temporary database and calls the local model once for each document
role: CV, portfolio, and cover letter. It checks all three drafts after reopening
the database and confirms their tasks still require review. The JSON report lists
each executor separately. It does not contact job portals or use candidate records.
A missing model or any unsuccessful worker exits nonzero; it must not be reported
as verified. The three serialized model calls can take several minutes. Passing
checks storage and execution, not factual accuracy or application submission.

For verify_pilot.py, exit 2 means incomplete or blocked checks, not success. To test live feeds and one synthetic inference, supply real employer board tokens:

```sh
python3 /opt/ai-office/verify_pilot.py --test-model --board YOUR_GREENHOUSE_TOKEN --board lever:YOUR_LEVER_TOKEN
```

The report prints statuses and counts, never CV text, tokens or generated text. It reads the local state API for its session token but does not modify records. Inference uses only fixed fictional input; no candidate profile is sent to the model. Feed checks do not write campaigns or mark openings as new. Exit 0 verifies connectivity only: it does not certify AI accuracy, autonomy, submissions, status tracking or placement.

For restart persistence, create a fictional candidate in the UI, restart with `sudo systemctl restart ai-office`, reconnect and verify that record remains. For ongoing operation, inspect `journalctl -u ai-office` and campaign last-scan/error fields. SQLite persists across restarts but an off-VM backup and a tested restore procedure are still required before real candidate use. The provided unit has not been exercised on your Azure VM until that deployment is available.

## Prepared HTTPS operator gateway (not deployed)

`Caddyfile` serves the existing page and API from one HTTPS origin and requires
one operator's credentials on **every** route, including exports and `/api/state`.
The Python server and Ollama remain loopback-only. The gateway rejects foreign
Origin headers before proxying and removes the authentication header before it
reaches Python. The app's existing write token is still mandatory. This is a
single trusted operator deployment, not isolated accounts for multiple candidates.

Before enabling it, choose a DNS hostname pointing to the VM and approve the
network exposure and VM running budget. Install Caddy from its official package
source. Use `caddy hash-password` interactively to create a new operator password
hash; do not reuse passwords shared in chat. Populate the three values in
`caddy.env.example` in `/etc/ai-office-caddy.env` (root-owned, mode 0600).
Install `caddy-env.conf` under `/etc/systemd/system/caddy.service.d/`, then install
`Caddyfile` as `/etc/caddy/Caddyfile`. Validate using the same environment before
starting Caddy. Caddy must be allowed to obtain and renew a certificate for that
hostname. Open only the needed HTTPS and certificate-validation ports; never
expose 4521 or 11434. Preserve existing unrelated gateway configuration.

Acceptance checks before real candidate use: unauthenticated page/API/export
requests return 401; a valid operator can load the workspace, create a synthetic
case, and reload it; wrong-origin writes return 403; missing write tokens return
403; persisted data survives an office restart. Check HTTPS certificate validity
from a real browser. Configure a tested backup/restore and an Azure deallocation
schedule before enabling unattended use. Retained disks/networking may still
consume credits when compute is deallocated.

The gateway alone does not implement AI model quality, automated submissions,
inbox tracking, or independent candidate accounts. Do not describe those features
as working after gateway installation.

### Reproduce the gateway test

Download/install Caddy from its official source, then run:

```sh
python portfolio/ai-office/verify_gateway.py --caddy /path/to/caddy
```

The test uses temporary synthetic data and random credentials, a temporary local
certificate authority trusted only by its Python test client, and ephemeral
ports. It does not install a trust root on the computer or change cloud resources.
On October 8, 2026, this test passed with the actual Caddy executable: TLS
certificate validation, authentication on page/API/export/assets, foreign-origin
rejection, missing-token rejection, and an authenticated database write/read.
It does not verify public DNS, Azure firewall rules, or a live deployment.

## Background-worker supervision

The command-line server checks that the job-discovery and document-dispatcher
threads remain alive. If either loop exits unexpectedly, the server shuts down
with a nonzero exit and a `Background worker stopped` message naming the component.
The supplied systemd unit then applies its existing `Restart=on-failure` policy.
Normal shutdown discards unfinished generated output and leaves eligible document
work on the bounded retry path instead of marking its unchanged inputs invalid.

Use `systemctl status ai-office` and `journalctl -u ai-office` to inspect failures.
Repeated faults still require investigation; systemd may stop restarting after its
start limit. This checks thread exit, not a live-but-stalled thread, persistent
storage degradation, model accuracy, or external provider availability. It is active
only after this code is installed and the service is running. The entrypoint tests
use synthetic model output and do not establish live-model readiness.
