---
title: Every cluster change goes into git
lede: Before or immediately after you make it. Short-lived weekly branches, a pull request to yourself, a tag at every gate, and `main` always rebuildable.
tags: Used in every phase | Repo: k8s-lab (private)
links: gbook grevert gbisect
---

## Concepts: The ideas behind the commands

### A commit is a snapshot
Think of a save-game. Each commit saves the whole folder as it is right now, adds a note saying what you did, and remembers which save came just before it. Because every save points back at the one before, history is a chain you can walk backwards. Small, frequent commits make the chain easy to read, and they let `bisect` (below) pin down a problem precisely.

Look inside the newest commit to see exactly what git stored:

```bash
git show --stat HEAD
git cat-file -p HEAD
```

```text
tree 9f1c...
parent 74c5cdf...
author You <you@example.com> 1766100000 +0000
committer You <you@example.com> 1766100000 +0000

feat: repo skeleton
```

The `tree` line is the snapshot of the folder, `parent` is the save before it, and the rest is your note. The first commit in a repo has no `parent` line.

**Taught in:** [Week 1, Day 0](#week-1) (first commit) and [Week 2, Day 1](#week-2) (reading history).

Docs: grec

### A branch is just a pointer
A branch is a sticky note stuck on one commit. Creating `phase-02/week-05-networking` does not copy anything. It just adds a second sticky note on the commit you are standing on. When you commit, the note you are holding moves forward and the other note stays behind. A merge later joins the two lines of work back together.

```bash
git switch -c phase-02/week-05-networking
git commit --allow-empty -m "feat: start week 5"
git log --oneline --graph --all
```

```text
* 3b8e0d2 (HEAD -> phase-02/week-05-networking) feat: start week 5
* 74c5cdf (main) feat: repo skeleton
```

You should see your branch one commit ahead of `main`. When the work is done, go back and join it:

```bash
git switch main
git merge phase-02/week-05-networking
```

**Taught in:** [Week 2, Day 2](#week-2).

Docs: gbr

### Tags mark milestones
A tag is a permanent sticker on one commit. Unlike a branch note it never moves. You put one at the end of each phase, so you can always rebuild exactly what passed that gate. An annotated tag (`-a`) also stores a message and a date.

```bash
git tag -a phase-02-complete -m "Phase 2 gate passed"
git push origin phase-02-complete
git tag -n
```

```text
phase-02-complete   Phase 2 gate passed
```

To look at the old state, check the tag out. Git warns you that you are in "detached HEAD" state: that only means you are standing on a commit, not on a branch, so do not commit here. Go back with `git switch -`.

```bash
git switch --detach phase-02-complete
git switch -
```

**Taught in:** [Week 2, Day 2](#week-2).

Docs: gtag

### revert versus reset
Imagine a shared notebook. `git revert` is writing a new page that says "ignore the previous page". The old page stays, so everyone who already read it can simply read the correction. This is your rollback for anything already pushed, and it is what GitOps tools such as Argo CD can follow. `git reset` is tearing pages out of your own copy. That is fine for pages nobody else has seen, and a disaster for pages you already shared.

```bash
git log --oneline -5
git revert 3f2a9c1
git push
```

Use your own commit ID in place of `3f2a9c1`. Git opens your editor for the message: save and close it. You should see a new commit named `Revert "..."` on top of the log.

For local, unpushed commits only:

```bash
git reset --soft HEAD~2
git reset --hard HEAD~1
```

`--soft` un-commits but keeps your changes staged. `--hard` throws the commit and its changes away for good, so read `git status` first.

**Taught in:** [Week 1, Day 0](#week-1) (the `reset --soft` fix), [Week 2, Day 1](#week-2) (why you never rewrite pushed history) and [Week 2, Day 2](#week-2) (revert).

Docs: grevert greset

### bisect finds the breaking commit
It worked last week and is broken now, with 40 commits in between. `bisect` plays the number-guessing game ("higher or lower?") on your history. You name one commit that was good and one that is bad. Git checks out the middle one, you test it and say good or bad, and the range halves each time. A hundred commits take about 7 tests.

```bash
git bisect start
git bisect bad HEAD
git bisect good phase-02-complete
```

Git checks out a midpoint. Test it (for example `kubectl apply -k apps/web/overlays/lab-k3s`, then `kubectl -n web rollout status deploy/web`) and tell git what you saw:

```bash
git bisect good
```

Say `git bisect bad` instead if it was broken. Repeat until git prints `<id> is the first bad commit`, then leave bisect mode:

```bash
git bisect reset
```

To let git do the testing, give it a script that exits 0 for good and non-zero for bad (125 means "cannot test this one, skip it"):

```bash
git bisect run ./drills/check-web.sh
```

**Taught in:** [Week 2, Day 3](#week-2).

Docs: gbisect

### rebase -i tidies a branch
While working you make messy commits called "wip" and "oops". Before you open the pull request, `rebase -i` lets you tidy them, like editing a rough draft before sending it: merge small commits into one and fix wording, so `main` reads as a clean story. It rewrites commits, so only do it to your own branch, and never to commits already on `main`.

```bash
git rebase -i main
```

Git opens a list of your branch's commits, oldest first. Keep `pick` on the first line and change `pick` to `squash` (merge into the line above, keep both messages) or `fixup` (merge, drop the message) on the wip lines. Use `reword` to change a message. Save and close the editor. You should see `Successfully rebased and updated refs/heads/...`. Because the commits are new, pushing a branch that was already pushed needs a force, and `--force-with-lease` is the careful kind that refuses if someone else pushed meanwhile:

```bash
git push --force-with-lease
```

This is not practised in a week day yet, so try it once on a scratch branch (make three "wip" commits, squash them, read `git log --oneline`) before you rely on it.

Docs: grebase grw

### stash and worktree
`git stash` is a drawer for a half-finished edit: you need a clean desk for a moment, so you put the work in the drawer and take it out later. `git worktree` is a second desk. It checks out another branch in another folder, so you can fix `main` there without disturbing the first desk.

```bash
git stash push -m "half-done ingress"
git switch main
git switch -
git stash pop
```

The first line shelves your edits, the next two go away and come back, and `pop` takes the edits out of the drawer. `git stash list` shows what is shelved.

```bash
git worktree add ../k8s-lab-hotfix main
git worktree remove ../k8s-lab-hotfix
```

You should see a new folder `../k8s-lab-hotfix` with `main` checked out, and it is gone after the `remove`.

**Taught in:** stash in [Week 2, Day 1](#week-2). Worktree is not in a day yet, so try it once on a scratch branch.

Docs: gstash gwt

### Secrets never enter history
Git is a filing cabinet that never shreds. If you commit a password and delete the file next week, the old snapshot still holds it, and so does every copy of the repo. So the protection has to come first. A `.gitignore` refuses files by name, and gitleaks (run by pre-commit just before each commit) reads the contents for things that look like credentials. If a secret does get in, treat it as leaked: rotate it first, then add the ignore rule.

To see how history keeps everything, search the old snapshots:

```bash
git log -p --all -S"BEGIN OPENSSH PRIVATE KEY" --oneline
```

If a deleted key shows up, the history still has it.

**Taught in:** [Week 1, Day 0](#week-1), where you break both guards on purpose.

Docs: gleaks precommit

## Rules: House rules for k8s-lab

### Branches and tags
- One short-lived branch per week, such as `phase-02/week-05-networking`, merged into `main` through a pull request to yourself. Write what you learned in the description. (Week 1 and week 2 day 1 commit straight to `main` while you learn git; the weekly branch starts on week 2 day 2.)
- Tag the commit at the end of each phase gate: `phase-02-complete`, then `cka-passed` after the exam.
- Never leave `main` in a state you couldn't rebuild a cluster from.

### Commits
- Create the repo on week 1 day 0, before any manifest exists, and commit at the end of every session, even if it's small.
- Prefix messages so history is searchable: `feat:` something new, `fix:` a repair, `drill:` exam practice, `notes:` write-ups. A scope is fine too, as in `feat(week-01): nginx deployment and service`.
- Commit your failures too. Keep a running `notes/mistakes.md` of what broke and why.

### Keep secrets out
- Add kubeconfig files, keys and any real Secret manifest to `.gitignore` before your first commit.
- Add a pre-commit secret scanner such as gitleaks.
- Real secrets come back in phase 7, encrypted with SOPS or Sealed Secrets.

## Checklist: Skills to practise
- git-create: Create k8s-lab with the layout, .gitignore and gitleaks (week 1 day 0)
- git-branch: Branch, PR to yourself, merge and tag a week
- git-revert: Undo a pushed commit with git revert
- git-reset: Throw away local commits with git reset
- git-bisect: Find a broken deployment with git bisect
- git-rebase: Squash a messy branch with git rebase -i
- git-stash: Switch tasks with git stash and git worktree

## Commands: Commands

The full set in one place, so you can copy from here once each idea makes sense.

```bash Create the repo with secrets kept out
mkdir ~/k8s-lab && cd ~/k8s-lab && git init -b main
mkdir -p notes clusters/lab-k3s clusters/lab-kubeadm apps infra drills/breakfix drills/solutions \
  phase-01-foundations/week-01 phase-01-foundations/week-02
find . -type d -empty -not -path './.git*' -exec touch {}/.gitkeep \;

cat > .gitignore <<'EOF'
kubeconfig*
*.kubeconfig
k3s.yaml
*.key
*.pem
*.crt
.env
secrets/
*-secret.yaml
!*-sealed-secret.yaml
*.tfstate
*.tfstate.*
EOF

cat > .pre-commit-config.yaml <<'EOF'
repos:
  - repo: https://github.com/gitleaks/gitleaks
    rev: v8.30.1   # or the latest release tag
    hooks:
      - id: gitleaks
EOF
```

Install the hook before the first commit, so that commit is scanned too. `GOFIPS140=off` avoids a gitleaks build error when Go is set to use its FIPS module:

```bash
pip install --user pre-commit && pre-commit install
GOFIPS140=off pre-commit install-hooks
git add -A && git commit -m "feat: repo skeleton"
```

```bash One week, one branch, one PR
git switch -c phase-02/week-05-networking
git add -A && git commit -m "feat: deny-all NetworkPolicy with one open path"
git push -u origin phase-02/week-05-networking
```

Open a pull request to yourself on GitHub, write what you learned, and merge it. Then:

```bash
git switch main && git pull
git tag -a phase-02-complete -m "Phase 2 gate passed"
git push origin phase-02-complete
```

```bash Roll back: revert (shared) versus reset (local)
git log --oneline -5
git revert 3f2a9c1
git push
```

```bash
git reset --soft HEAD~2
git reset --hard HEAD~1
```

The first block makes a new commit that undoes `3f2a9c1`, which is safe on `main`. The second block is for local commits only: `--soft` un-commits 2 commits and keeps the changes staged, `--hard` discards the last commit and its changes.

```bash bisect a broken deployment
git bisect start
git bisect bad HEAD
git bisect good phase-02-complete
kubectl apply -k apps/web/overlays/lab-k3s && kubectl -n web rollout status deploy/web
git bisect good
```

Run `git bisect bad` instead of `git bisect good` if the test failed. Repeat the last two commands until git names the first bad commit, then:

```bash
git bisect reset
```

Or automate it:

```bash
git bisect run ./drills/check-web.sh
```

```bash Tidy a branch before merging
git rebase -i main
git push --force-with-lease
```

In the editor, keep `pick` on the first line and change later `wip` lines to `squash` or `fixup`; use `reword` to edit a message. Force-push only your own branch.

```bash Switch tasks without losing work
git stash push -m "half-done ingress"
git switch main
git switch - && git stash pop
```

```bash
git worktree add ../k8s-lab-hotfix main
git worktree remove ../k8s-lab-hotfix
```

The worktree gives you a second checkout of `main` in another folder, so you can fix something urgent without touching your half-done work.

## Quiz: Check yourself
1. A bad commit is already on main and synced by Argo CD. How do you roll back?
   - [x] git revert the commit and push
   - [ ] git reset --hard and force-push
   - [ ] Delete the file in the cluster by hand
   - [ ] Delete the tag
   Why: revert keeps shared history intact and gives GitOps a new commit to sync. A force-push rewrites history others (and Argo CD) have seen.
2. What does git bisect need from you to start?
   - [x] A known-good commit and a known-bad commit
   - [ ] The commit message of the bug
   - [ ] A clean working tree on a new branch
   - [ ] A tag on every commit
   Why: It binary-searches between a good and a bad commit, checking out a midpoint each time you mark one.
3. You committed a kubeconfig last week, then deleted it. Is it safe?
   - [x] No: it is still in the old commit, so rotate the credentials
   - [ ] Yes: deleting it removes it from history
   - [ ] Yes, if the repo is private
   - [ ] Only if you also ran git stash
   Why: History keeps every snapshot. Treat the credential as leaked, rotate it, and add a .gitignore rule plus gitleaks.
4. When is git rebase -i appropriate?
   - [x] To tidy your own branch before its PR
   - [ ] To clean up commits already merged to main
   - [ ] To undo a pushed commit on main
   - [ ] To move a tag
   Why: Rebasing rewrites commits, so only do it to work nobody else has based anything on.
