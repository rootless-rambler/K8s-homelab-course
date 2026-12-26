# Kubernetes course: CKA, Istio, KubeVirt, GitOps and Terraform

A self-paced, 34-week study site for a home-lab Kubernetes course. It runs from first K3s deployments through the CKA exam, then Istio, KubeVirt, a GitOps capstone and infrastructure as code with Terraform and Terragrunt. All work is committed to one git repo.

The site is a single self-contained [`k8s-course-site/index.html`](k8s-course-site/index.html). It needs no server and no install: open it in a browser. It is laid out to work at half-screen width, so it can sit beside a terminal or editor.

## The course

| Phase | Weeks | Topic | Gate tag |
|---|---|---|---|
| 1 | 1–2 | Foundations: K3s on Rocky Linux 10, git, kubectl, Helm, Kustomize | `phase-01-complete` |
| 2 | 3–7 | CKA core: workloads, scheduling, networking, storage, RBAC | `phase-02-complete` |
| 3 | 8–12 | Cluster admin: kubeadm on KVM, etcd backup, upgrades, troubleshooting | `phase-03-complete` |
| 4 | 13–15 | CKA exam: timed drills and mock exams | `cka-passed` |
| 5 | 16–21 | Istio: ambient and sidecar modes, traffic, security, observability, upgrades | `phase-05-complete` |
| 6 | 22–26 | KubeVirt: VMs, storage, networking, live migration | `phase-06-complete` |
| 7 | 27–30 | GitOps capstone: Argo CD, Flux, Sealed Secrets | `phase-07-complete` |
| 8 | 31–34 | Infrastructure as code: Terraform, OpenTofu, Terragrunt, libvirt | `phase-08-complete` |

Each week has 5 evening sessions and 1 weekend session (week 1 has 8, Days 0 to 7, because Day 0 creates the `k8s-lab` repo). Each session has a goal, a plain-English explanation of the idea (with an analogy and an annotated example), steps with copyable commands that say what you should see and how to read it, "break it" exercises, collapsed answers to check-yourself questions, and a git commit. Every session says at the top, in a box, whether you need to read anything on another website ("Outside reading needed today"); the doc links at the bottom are optional extras.

The site also has:
- a git page;
- a homelab baseline page (`#baseline`): host sizing, networks and CIDRs, the NFS export and the nested virtualisation check;
- a CKA practice timer on the phase 4 page;
- quizzes and gate checklists for each phase;
- a progress tracker.

Progress is saved in the browser's localStorage only.

The site has light and dark themes. It follows the system setting by default; the theme button in the header switches between system, light and dark, and the choice is saved in localStorage under `k8s-course-theme`.

## Project layout

```
Kubernetes course CKA, Istio and KubeVirt.md   the original course outline
k8s-course-site/
  build.py            builds index.html from content/ and src/ (Python standard library only)
  index.html          generated site: do not edit by hand
  content/
    week-01.md …      one file per week, Markdown with front matter
    phase-1.md …      phase pages: goal, concepts, commands, gate, quiz
    git.md            the git page
    baseline.md       the homelab baseline page
    sources.md        source and documentation list
    links.md          every doc URL, by short key
  src/
    template.html     page shell and home page
    style.css         styles, light and dark themes
    app.js            routing, progress, timer, quizzes, diagrams
    git-art.svg       git branch diagram
  static/
    _headers          Cloudflare response headers (CSP filled in by build.py)
  wrangler.toml       Cloudflare Worker settings: name and assets folder
```

## Editing

Edit the Markdown in `k8s-course-site/content/` (or the files in `src/`), then rebuild:

```bash
cd k8s-course-site
python3 build.py            # write index.html; exits non-zero (and leaves it alone) on any problem
python3 build.py --check    # build in memory only and report problems
python3 build.py --out dist # build into dist/ with static/ files, for Cloudflare or another static host
```

The build is deterministic: the same inputs give a byte-identical `index.html`. It is also strict, and prints every problem it finds before exiting with status 1:
- an unknown or malformed link key in `content/links.md`;
- an unclosed code fence or `:::` block;
- a day without a `Goal:` line or a `### Learn` section;
- an internal `#link` that does not match a page route, or a `claude.ai/artifact` URL anywhere in the page;
- a missing week file or missing front matter.

With `--out`, the page is still written when there are problems so that you can look at it, but the exit status is 1.

### Week files

Each week file starts with front matter:

```yaml
---
week: 2
phase: 1
title: Tools and habits
short: Tools and habits
cluster: lab-k3s
branch: phase-01/week-02-tools
summary: One-line summary shown on the phase page.
lede: What you will have by the end of the week.
links: gbook qref compl helm kust
---
```

Below the front matter, each `## Day N: …` heading starts a session with its own checkbox. Within a session:
- `### Learn`, `### Do` and the other `###` headings become its sections.
- A line like `Docs: helm kust` turns keys from `content/links.md` into links. A broken URL only needs fixing once, in `links.md`.

### Progress ids

Progress lives in localStorage under `k8s-course-progress`. Checkbox ids:
- sessions: `wk<week>-d<day>`, for example `wk12-d3`;
- phase weeks: `p<phase>-w<week>`;
- gates: `p<phase>-gate`.

Keep existing ids stable when editing, or ticked progress is lost.

### The `k8s-lab` repo and drills

The course tells you to build one private repo, `k8s-lab`, on week 1 day 0, with this layout:

```
k8s-lab/
  README.md
  notes/        one markdown file per week
  phase-01-foundations/ … phase-07-gitops/
  clusters/     config for lab-k3s, lab-kubeadm and lab-iac
  apps/         Kustomize base and overlays per app
  infra/        cloud-init, Ansible or scripts for the VMs
  iac/          Terraform modules and Terragrunt units (phase 8)
  drills/       tasks and break/fix scenarios, in drills/<domain>/
    solutions/  your solutions, in drills/solutions/<domain>/
```

Hands-on practice uses the course's own labs (lab-k3s, lab-kubeadm and lab-iac, set up as described on the baseline page) and that repo. Week pages should not point to outside lab platforms.

## Publishing

`index.html` loads nothing remote except Google Fonts. It works from `file://`, on any static host, or as a hosted artifact.

### Cloudflare

The site deploys as a Cloudflare Worker that serves static files. Under **Workers & Pages → Create → Import a repository**, pick this repo and use these settings:

| Setting | Value |
|---|---|
| Project name | `k8s-homelab-course` (must match `name` in `wrangler.toml`) |
| Path (under Advanced settings) | `k8s-course-site` |
| Build command | `python3 build.py --out dist` |
| Deploy command | `npx wrangler deploy` |
| Non-production branch deploy command | `npx wrangler versions upload` |

The build needs only the Python 3 in Cloudflare's build image; there is nothing to install. Pushes to the production branch (`main`) go live, and other branches upload a preview version with its own URL.

`static/_headers` becomes the site's response headers, including a Content-Security-Policy. The build fills in the sha256 hash of each inline script, so only the page's own scripts run. If you add an outside resource, add its host to the policy there.

To deploy by hand instead of connecting git:

```bash
cd k8s-course-site
python3 build.py --out dist
npx wrangler deploy
```

## Caveats

- The lab commands are written from the official documentation for the versions current in December 2026. They have not all been run end to end on a real lab.
- Version numbers in examples (KubeVirt, Istio, Argo CD, Terraform providers, Helm charts) go out of date. Check the current release before installing.
- Exam details for the CKA change over time. Check the official Linux Foundation pages before booking.

## Licence

[MIT](LICENSE) © 2026 The k8s-homelab-course authors.

Kubernetes, Istio, KubeVirt, Terraform and the other product names here are trademarks of their respective owners. This course is not affiliated with or endorsed by any of them.
