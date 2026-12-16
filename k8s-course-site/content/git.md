---
title: Every cluster change goes into git
lede: Before or immediately after you make it. Short-lived weekly branches, a pull request to yourself, a tag at every gate, and `main` always rebuildable.
tags: Used in every phase | Repo: k8s-lab (private)
links: gbook grevert gbisect
---

## Concepts: The ideas behind the commands

### A commit is a snapshot
Each commit records the whole tree plus a message and a parent. Small, frequent commits make history readable and make `bisect` precise.
Docs: grec

### A branch is just a pointer
Creating `phase-02/week-05-networking` costs nothing: it is a movable label on a commit. Merging joins its work back into `main`.
Docs: gbr

### Tags mark milestones
An annotated tag such as `phase-03-complete` pins a commit forever. Later you can rebuild exactly what passed a gate.
Docs: gtag

### revert versus reset
`git revert` adds a new commit that undoes an old one, so shared history stays intact: this is your GitOps rollback. `git reset` moves the branch pointer and rewrites history: only for local, unpushed work.
Docs: grevert greset

### bisect finds the breaking commit
Mark one commit good and one bad; git checks out the midpoint each time you test, so 100 commits take about 7 tests.
Docs: gbisect

### rebase -i tidies a branch
Squash "wip" commits and reword messages before the pull request, so `main` reads as a clean story. Never rebase commits already on `main`.
Docs: grebase grw

### stash and worktree
`git stash` shelves uncommitted changes for a moment. `git worktree` checks out a second branch in another folder, so you can fix `main` without disturbing half-done work.
Docs: gstash gwt

### Secrets never enter history
Deleting a file later does not remove it from old commits. Ignore kubeconfigs and keys from the start and let gitleaks block mistakes at commit time.
Docs: gleaks precommit

## Rules: House rules for k8s-lab

### Branches and tags
- One short-lived branch per week, such as `phase-02/week-05-networking`, merged into `main` through a pull request to yourself. Write what you learned in the description.
- Tag the commit at the end of each phase gate: `phase-02-complete`, then `cka-passed` after the exam.
- Never leave `main` in a state you couldn't rebuild a cluster from.

### Commits
- Commit at the end of every session, even if it's small.
- Prefix messages so history is searchable: `feat:` something new, `fix:` a repair, `drill:` exam practice, `notes:` write-ups.
- Commit your failures too. Keep a running `notes/mistakes.md` of what broke and why.

### Keep secrets out
- Add kubeconfig files, keys and any real Secret manifest to `.gitignore` before your first commit.
- Add a pre-commit secret scanner such as gitleaks.
- Real secrets come back in phase 7, encrypted with SOPS or Sealed Secrets.

## Checklist: Skills to practise
- git-create: Create k8s-lab with the layout, .gitignore and gitleaks
- git-branch: Branch, PR to yourself, merge and tag a week
- git-revert: Undo a pushed commit with git revert
- git-reset: Throw away local commits with git reset
- git-bisect: Find a broken deployment with git bisect
- git-rebase: Squash a messy branch with git rebase -i
- git-stash: Switch tasks with git stash and git worktree

## Commands: Commands

```yaml Create the repo with secrets kept out
mkdir k8s-lab && cd k8s-lab && git init -b main
mkdir -p notes clusters apps infra drills phase-01-foundations

cat > .gitignore <<'EOF'
kubeconfig*
*.kubeconfig
*.key
*.pem
.env
secrets/
EOF

# .pre-commit-config.yaml  (then: pip install pre-commit && pre-commit install)
cat > .pre-commit-config.yaml <<'EOF'
repos:
  - repo: https://github.com/gitleaks/gitleaks
    rev: v8.24.2   # use the latest release tag
    hooks:
      - id: gitleaks
EOF

git add -A && git commit -m "feat: repo skeleton"
```

```bash One week, one branch, one PR
git switch -c phase-02/week-05-networking
# ...labs...
git add -A && git commit -m "feat: deny-all NetworkPolicy with one open path"
git push -u origin phase-02/week-05-networking
# open a PR to yourself, write what you learned, merge it
git switch main && git pull
git tag -a phase-02-complete -m "Phase 2 gate passed"
git push origin phase-02-complete
```

```bash Roll back: revert (shared) versus reset (local)
git log --oneline -5
git revert 3f2a9c1          # new commit undoing 3f2a9c1; safe on main
git push

git reset --soft HEAD~2     # un-commit 2 local commits, keep changes staged
git reset --hard HEAD~1     # discard the last local commit and its changes
```

```bash bisect a broken deployment
git bisect start
git bisect bad HEAD
git bisect good phase-02-complete
# git checks out a midpoint: test it
kubectl apply -k apps/shop/overlays/lab-k3s && kubectl rollout status deploy/web
git bisect good             # or: git bisect bad
# repeat until git names the first bad commit, then
git bisect reset
# or automate: git bisect run ./drills/check.sh
```

```bash Tidy a branch before merging
git rebase -i main
# in the editor: keep "pick" on the first line,
# change later "wip" lines to "squash" or "fixup", "reword" to edit messages
git push --force-with-lease   # only on your own branch
```

```bash Switch tasks without losing work
git stash push -m "half-done ingress"
git switch main               # fix something urgent
git switch - && git stash pop

git worktree add ../k8s-lab-hotfix main   # a second checkout in another folder
git worktree remove ../k8s-lab-hotfix
```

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
