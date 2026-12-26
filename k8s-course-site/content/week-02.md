---
week: 2
phase: 1
title: Tools and habits
short: Tools and habits
cluster: lab-k3s
branch: phase-01/week-02-tools
summary: Learn everyday git on the week 1 commits in your `k8s-lab` repo, practise branch, merge, tag, `revert` and `bisect`, get fast with `kubectl` and a terminal editor, then install a Helm chart and turn one app into a Kustomize base and overlay.
lede: By the end of the week you can inspect, undo and tidy your week 1 commits in the private `k8s-lab` repo, you can generate any manifest in seconds, and you can wipe K3s and bring everything back with one `kubectl apply -k`.
links: gbook qref compl helm kust
---
Six sessions: five evenings of about 1.5 hours and a longer weekend session that ends with the phase 1 gate. Everything happens on lab-k3s and in the `k8s-lab` repo.

Week 1 taught you what the objects are. This week teaches the *tools* around them: git (so you can undo mistakes), `kubectl` shortcuts, an editor you can survive in, Helm and Kustomize. Each day has the same shape as week 1: **Learn** (plain-English teaching, read it first), **Do** (steps with what you should see), **Check yourself** (answers hidden until you click). If a day needs you to read something on another website, a bold box at the top of the day says so. Links at the bottom are optional extras.

### This week's git habit
- The repo already exists from week 1 day 0. Practise everyday git on `main` on day 1, then work on the branch `phase-01/week-02-tools` from day 2.
- Commit at the end of every session with a `feat:`, `fix:`, `drill:` or `notes:` prefix.
- On day 6, open a pull request to yourself, merge it, and tag `phase-01-complete` once the gate passes.

## Day 1: Everyday git
Goal: Read, undo and tidy your own commits with the handful of git commands you will use every day, using the week 1 history in `k8s-lab` as the material.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The links at the bottom are extra, for later.
:::

### Learn (20 min)

#### The problem: "oops" needs a safety net
In week 1 you used git as a save button: `add`, `commit`, `push`. Today you learn the other half: looking back, undoing, and tidying. You will do this every week, because you will constantly break a manifest and want to see what you changed, or throw away a half-finished edit.

To do that you need a mental picture of where your work lives. Git has three places, not one.

#### The desk, the outbox and the filing cabinet
Imagine you are mailing letters.
- The **working tree** is your desk. These are the real files you edit, in whatever state you left them.
- The **staging area** (git also calls it the *index*) is the outbox tray. When you run `git add file`, you put a copy of the file's current state in the tray. The tray holds exactly what the next commit will contain.
- The **history** is the filing cabinet. `git commit` takes everything in the tray, files it as one numbered snapshot, and empties the tray.

```text The three places and the commands that move work between them
  desk (working tree)  --git add-->  tray (staging)  --git commit-->  cabinet (history)
         ^                                  |
         |<------------ git restore --------+      (git restore --staged  = tray back to desk)
```

Where the analogy breaks down: git's "tray" holds a snapshot of the file *as it was when you ran `git add`*. If you edit the file again afterwards, the tray still has the old version and your desk has a newer one. That is the single most confusing thing about git, and step 2 below makes you see it on purpose.

#### Seeing the gaps: `status`, `diff`, `log`, `show`
- `git status` is the summary: which files differ between desk, tray and cabinet.
- `git diff` compares **desk against tray**: "what have I changed but not yet staged?"
- `git diff --staged` compares **tray against cabinet**: "what will my next commit contain?"
- `git log --oneline --graph --all` draws the cabinet as a list of snapshots, one line each, newest at the top. Each snapshot has a short ID (like `74c5cdf`).
- `git show <id>` prints one snapshot: its message and exactly what it changed.

A file can be in both `diff` lists at once: staged version differs from the cabinet, and your desk version differs from the staged one.

#### Undoing, from gentle to dangerous
| You want to... | Command | Can it lose work? |
|---|---|---|
| Take a file back out of the tray, keep my edits | `git restore --staged file` | No |
| Throw away my edits on the desk, go back to the tray/cabinet version | `git restore file` | **Yes, for good.** Git never saw those edits, so it cannot bring them back |
| Fix the last commit's message or add a forgotten file | `git commit --amend` | Rewrites history, see below |
| Put half-done work aside | `git stash push -m "name"`, later `git stash pop` | No |
| Undo an old commit that is already pushed | `git revert` (Day 2) | No |

#### Why amend is fine before a push and bad after
`git commit --amend` does not edit a commit. It makes a *new* commit with a new ID and throws the old one away. If you have not pushed, nobody else has the old one, so that is harmless. If you have pushed, GitHub still holds the old commit. Your computer's chain and GitHub's chain now disagree about what comes after the parent, and git refuses to push, saying the histories have "diverged". The rule: **never rewrite history that has already left your machine.** Make a new commit instead.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Working tree | Your real files on disk (the desk) |
| Staging area / index | What the next commit will contain (the tray) |
| Commit | A saved snapshot plus a message |
| HEAD | "The commit I am standing on right now". `HEAD~2` means two commits before that |
| Amend | Replace the latest commit with a fixed one |
| Stash | A shelf for uncommitted work |
| Diverged | Your copy and the remote's copy each have commits the other lacks |

### Do
1. **Look at what you built in week 1.**
   ```bash
   cd ~/k8s-lab
   git status
   git log --oneline --graph --all
   git show --stat HEAD~2
   git show HEAD~2:phase-01-foundations/week-01/web/deployment.yaml
   ```
   `git status` should say `Your branch is up to date with 'origin/main'` and `nothing to commit, working tree clean`. The log is a list like:
   ```text Roughly
   * 1d4e7b2 (HEAD -> main, origin/main) notes: week 1 rebuild time and gaps
   * 9f3a1c2 feat(week-01): wiki and database project with kustomize
   * c41d7e0 feat(week-01): postgres with a persistent volume claim
   * 5b2e8a9 feat(week-01): web config, limits and probes
   ...
   ```
   `HEAD~2` means "two commits before the one you are on", here the postgres commit. `--stat` lists which files a commit touched. The last command prints a file *as it was* in that commit, without changing your files. If the list is long, git shows it in a pager: press `q` to leave. Find the commit from each week 1 day and read one message per day.

2. **Staged versus unstaged.** Raise `replicas` in `phase-01-foundations/week-01/web/deployment.yaml` with your editor, then:
   ```bash
   git diff
   git add phase-01-foundations/week-01/web/deployment.yaml
   git diff                 # empty: nothing unstaged
   git diff --staged        # the change you are about to commit
   ```
   The first `diff` shows lines starting with `-` (removed) and `+` (added), like `-  replicas: 2` and `+  replicas: 4`. After `git add` the plain `git diff` prints nothing, because desk and tray now agree; `git diff --staged` shows the change instead. Now make a *second, different* edit to the same file (change another small thing) and run both diffs again. You should see the second edit under `git diff` and the first under `git diff --staged`: one file, in both lists.

3. **Undo, carefully.** Unstage the file, then discard the edits:
   ```bash
   git restore --staged phase-01-foundations/week-01/web/deployment.yaml
   git diff                 # both edits, now unstaged
   git restore phase-01-foundations/week-01/web/deployment.yaml
   git status               # clean: both edits are gone for good
   ```
   After the second restore, `git status` says the tree is clean and your edits are gone. That is the "can lose work" row in the table, and the reason to read what you are about to restore. Next, fetch an old version without moving any branch:
   ```bash
   git restore --source=HEAD~4 -- phase-01-foundations/week-01/web/
   git status
   git diff
   git restore -- phase-01-foundations/week-01/web/
   ```
   `--source=HEAD~4` means "copy the files from four commits ago onto my desk": the Day 4 commit, before Day 5 added the ConfigMap, Secret, limits and probes. `git status` shows `deployment.yaml` modified (and the Day 5 files deleted), `git diff` shows the differences, and the last command puts the desk back. If `git status` shows nothing, your history has a different number of commits: pick an older one from `git log --oneline` and use its ID instead of `HEAD~4`.

4. **Fix your last commit before pushing.** Make a small note and commit it with a deliberate typo, then repair it:
   ```bash
   echo "- git: status, diff, restore" >> notes/week-01.md
   git commit -am "notes: week 1 gitt notes"
   git commit --amend -m "notes: week 1 git notes"
   echo "- everyday git practised" >> notes/week-01.md
   git commit -a --amend --no-edit          # fold a forgotten change into the same commit
   git log --oneline -3
   ```
   `-a` means "stage every tracked file that changed", `-m` gives the message, `--no-edit` keeps the old message. You should see only **one** new commit with the corrected message, not three. (Amending keeps the commit count down; it replaced the commit each time.) If an editor opens unexpectedly, save and quit it (`:wq` in vim, `Ctrl+O` Enter `Ctrl+X` in nano).

5. **Park work with stash.** Start an edit, shelve it, check the tree is clean, and bring it back:
   ```bash
   echo "# half-done idea" >> notes/week-01.md
   git stash push -m "half-done idea"
   git status               # clean again
   git stash list
   git stash pop
   git restore notes/week-01.md
   ```
   `stash list` should show `stash@{0}: On main: half-done idea`. `pop` brings the edit back and deletes the stash entry; the last command throws the half-done line away.

6. **Push, and break it on purpose.** Push your note commit, then amend it and try to push again:
   ```bash
   git push
   git commit --amend -m "notes: week 1 git notes, rewritten"
   git push
   ```
   The second push fails with something like:
   ```text Roughly
   ! [rejected]        main -> main (non-fast-forward)
   error: failed to push some refs to 'github.com:you/k8s-lab.git'
   hint: Updates were rejected because the tip of your current branch is behind
   ```
   Read it as: "GitHub has a commit you no longer have, so I will not overwrite it." That is the safety working. Recover with the solution below, without force-pushing.

7. **Finish with a real commit.** Add one more line to `notes/week-01.md`, then:
   ```bash
   git add notes && git commit -m "notes: everyday git practice" && git push
   ```
   You should see `main -> main` with no error.

:::details Stuck? Reference solution for step 6
The remote has the original commit and your local branch now has a different one with the same parent, so the histories have diverged and git refuses a plain push. Do not use `--force` on `main`. Because the amend only changed the message, nothing is lost by throwing the amended commit away and going back to what the remote has:
```bash
git status                       # "have diverged"
git reset --hard origin/main     # discards the amended commit; safe here because the original is on the remote
git log --oneline -3
```
If the amend had also changed file contents, find the amended commit in the reflog (git's private diary of where `HEAD` has been) and bring its changes back as a new commit before you reset:
```bash
git reflog
git cherry-pick <sha>
```
Force-pushing (`--force-with-lease`) is only for your own short-lived branch that nobody else uses.
:::

### Check yourself
Try to answer out loud before opening the answer.

:::details You edited a file, ran `git add`, then edited it again. What do `git diff` and `git diff --staged` each show?
`git diff` shows the second edit only (desk versus tray). `git diff --staged` shows the first edit (tray versus last commit). The commit would contain only the first edit.
:::

:::details What is the difference between `git restore file` and `git restore --staged file`, and which one can lose work?
`--staged` only takes the file out of the tray and keeps your edits. Plain `restore` overwrites your desk copy with the saved version, so any unsaved edits are lost for good. That one loses work.
:::

:::details Why is `git commit --amend` fine before a push but a problem after it?
Amend creates a new commit and discards the old one. Before a push nobody else has the old one. After a push the remote still has it, so your histories diverge and git rejects the next push.
:::

### Extra reading (optional, not needed to finish today)
- The [Pro Git book chapter "Git Basics: Recording Changes to the Repository"](https://git-scm.com/book/en/v2/Git-Basics-Recording-Changes-to-the-Repository) is a good reference for the same commands.

Docs: grec gstash gbook

## Day 2: Branch, merge, tag, revert
Goal: Use the git operations you'll rely on every week, on real manifests, until they are muscle memory.

:::note
**Outside reading needed today: none.** The page is self-contained. There is one optional interactive game at the bottom if you want to see branches move, but you do not need it.
:::

### Learn (20 min)

#### The problem: trying something without risking `main`
You want to change your web Deployment, but you are not sure the change works. If you commit it straight to `main`, a bad commit is now part of your "known good" history. What you want is a side road: try things there, and only join them back to the main road once they work. That side road is a **branch**.

#### The comic-book analogy
Think of your project history as a comic book storyline.
- **A branch** is a bookmark in the story. `main` is the bookmark for "the real storyline". Making a branch is a second bookmark at the same page. New commits you make while standing on a bookmark move *that* bookmark forward and leave the other one behind.
- **A merge** is the editor joining two storylines into one issue.
- **A tag** is a permanent sticker on one page: "this is the page where Phase 1 ended". Unlike a branch bookmark, a tag never moves.
- **A revert** is a new page that cancels the previous page ("it was all a dream"). You never rip the old page out.

```text Two bookmarks, one story
main:            A --- B --- C
                              \
phase-01/week-02-tools:        D --- E     <- you commit here
```

A branch is not a copy of your files. It is just a name that points at one commit. That is why creating one is instant and free.

#### Merging: two outcomes
- **Fast-forward.** If `main` has not moved since you branched, git just slides the `main` bookmark forward to your latest commit. No new commit is created.
- **Merge commit.** If `main` moved too (a fix landed on it while you worked), git creates a new commit with **two parents** that joins both lines.
- **Conflict.** If both sides changed the *same lines*, git cannot decide and stops. It writes both versions into the file between markers (`<<<<<<<`, `=======`, `>>>>>>>`), and you pick the right text, delete the markers, and commit. You will do this in step 6.

A **pull request** (PR) is just a merge done through GitHub so there is a written discussion and record first. For a one-person lab it is mostly a habit.

#### Revert: undo without lying about history
Yesterday you saw that rewriting pushed history is bad. `git revert <id>` is the safe alternative: it creates a **new** commit whose changes are the exact opposite of the old one. The bad commit stays in the log, and so does the fix. Anyone who already has the bad commit can simply pull the fix.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Branch | A movable name pointing at a commit |
| `main` | The branch that holds your known-good state |
| Merge | Join two lines of history |
| Fast-forward | A merge that only moves a pointer |
| Conflict | Both sides edited the same lines; you must choose |
| Tag | A permanent label on one commit |
| Revert | A new commit that undoes an old one |
| Pull request | A merge with a written record on GitHub |

### Do
1. **Start the week's branch.**
   ```bash
   cd ~/k8s-lab
   git status                     # should be clean; commit or stash first if not
   git switch -c phase-01/week-02-tools
   ```
   You should see `Switched to a new branch 'phase-01/week-02-tools'`. `-c` means "create". From here, every commit moves this branch, not `main`.

2. **Change something real.** In your week 1 web Deployment, raise `replicas` to 3. Apply it, check the pods, then commit:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl get pods -l app=web
   git commit -am "feat: run three web replicas"
   ```
   You should see `deployment.apps/web configured` and three `Running` pods.

3. **Read history three ways** and notice what each shows:
   ```bash
   git log --oneline --graph --all
   git show HEAD
   git diff main..HEAD
   ```
   The first draws your two bookmarks, with the branch one commit ahead of `main`. The second prints the last commit and its change. The third shows everything on the branch that `main` does not have yet. (Press `q` to leave the pager.)

4. **Simulate a fix landing on `main` while your branch is open**, then merge `main` into your branch to pick it up:
   ```bash
   git switch main
   echo "- Rebuild: see README" >> notes/week-01.md
   git commit -am "notes: rebuild pointer"
   git switch phase-01/week-02-tools
   git merge main
   git log --oneline --graph --all
   ```
   Because both lines moved, git makes a merge commit and may open an editor for its message: just save and quit. The graph now shows a diamond shape where the two lines rejoin.

5. **Make a bad change on purpose.** In the same file, change the image tag from `stable` to `does-not-exist` (so the line reads `image: docker.io/library/nginx:does-not-exist`), then apply it, commit it, and watch the rollout stall:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   git commit -am "feat: try a new nginx tag"
   kubectl rollout status deploy/web --timeout=30s
   ```
   After 30 seconds you should see `error: timed out waiting for the condition`. Look at the pods. The old ones still serve, and one new pod shows `ErrImagePull` or `ImagePullBackOff`, as in week 1 Day 3:
   ```bash
   kubectl get pods
   ```

6. **Undo it the shared-history way**, then re-apply from git:
   ```bash
   git log --oneline -3
   git revert --no-edit HEAD
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl rollout status deploy/web
   git log --oneline -4
   ```
   You should see a new commit `Revert "feat: try a new nginx tag"` on top, and `deployment "web" successfully rolled out`. The bad commit is still in the log: that is the point.

7. **Cause and resolve a conflict.** This is the one git skill people avoid until it bites. Create a file on your branch, then edit the same line on two branches:
   ```bash
   echo "colour: red" > notes/conflict.md
   git add notes/conflict.md && git commit -m "notes: conflict practice"
   git switch -c scratch/other
   echo "colour: blue" > notes/conflict.md && git commit -am "notes: blue"
   git switch phase-01/week-02-tools
   echo "colour: green" > notes/conflict.md && git commit -am "notes: green"
   git merge scratch/other
   ```
   You should see `CONFLICT (content): Merge conflict in notes/conflict.md` and `Automatic merge failed`. Open the file:
   ```text What the file looks like
   <<<<<<< HEAD
   colour: green
   =======
   colour: blue
   >>>>>>> scratch/other
   ```
   The top half is your branch, the bottom half is the other. Edit the file so it holds only the line you want (say `colour: green`), delete the three marker lines, then finish:
   ```bash
   git add notes/conflict.md
   git commit --no-edit
   git branch -d scratch/other
   git rm -q notes/conflict.md && git commit -m "notes: remove conflict practice"
   ```
   If you get lost mid-conflict, this puts everything back as it was before the merge:
   ```bash
   git merge --abort
   ```

8. **Practise tags on a throwaway name**, then delete it so the real gate tag is still free:
   ```bash
   git tag -a practice-tag -m "practice"
   git show practice-tag --stat
   git tag -d practice-tag
   ```
   `-a` makes an annotated tag (with a message and author). The `show` output starts with the tag's message and then the commit it points to.

9. **Push the branch:**
   ```bash
   git push -u origin phase-01/week-02-tools
   ```
   `-u` links your local branch to the remote one so later you can type just `git push`. You should see `Branch 'phase-01/week-02-tools' set up to track ...`.

### Check yourself
:::details After `git revert`, how many commits does the bad change leave in history, and why is that a feature?
Two: the bad commit and the revert commit that cancels it. Because nothing is rewritten, anyone who already has the bad commit can pull the revert with no divergence, and you keep a record of what went wrong.
:::

:::details When does `git merge` create a merge commit, and when does it fast-forward?
It fast-forwards when the target branch has not moved since you branched, so git only slides a pointer. It makes a merge commit when both lines have new commits.
:::

:::details Why tag a gate instead of just remembering the commit hash?
A tag is a readable name that is saved in the repo and survives you forgetting. You can rebuild exactly what passed by checking the tag out:

```bash
git switch --detach phase-01-complete
```
:::

### Extra reading (optional, not needed to finish today)
- [Learn Git Branching](https://learngitbranching.js.org/) is a free in-browser game. Do the "Introduction Sequence" (about 30 min) if you want to *see* branches and merges move. Nothing today depends on it.

Docs: gbr gmerge gtag grevert

## Day 3: Find the breaking commit with bisect
Goal: Use `git bisect` to find which of many commits broke a deployment, by hand and then automatically.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (15 min)

#### The problem: it worked last week, now it is broken, and 40 commits happened in between
Reading 40 diffs to spot the culprit is slow and boring. Git has a trick that finds the guilty commit in a handful of tests, without you reading any of them.

#### The number-guessing game
You know the trick from the game "I'm thinking of a number between 1 and 100". You never guess 1, 2, 3. You guess 50, hear "higher", guess 75, and so on. Each answer throws away half the possibilities, so 100 numbers need at most 7 guesses.

`git bisect` is that game played on your commit history:
1. You tell git one commit you know is **good** (it worked) and one you know is **bad** (it is broken now).
2. Git checks out the commit **halfway between** them and says "test this one".
3. You test it and answer `good` or `bad`.
4. If good, the culprit is in the newer half. If bad, in the older half. Repeat.
5. When the range is one commit, git prints `<id> is the first bad commit`.

```text 8 commits, culprit is commit 6
good ...  1  2  3  4  5  6  7  8 ... bad(HEAD)
test 4 -> good   (culprit is 5-8)
test 6 -> bad    (culprit is 5 or 6)
test 5 -> good   -> "6 is the first bad commit"
```

200 commits take about 8 tests (since 2 to the power 8 is 256). That is why people say bisect is "logarithmic".

#### Letting git do the testing
Doing the test by hand each time is tedious, so `git bisect run <script>` runs your script at every midpoint and reads its **exit code**. In Linux, every command finishes with a number: `0` means success, anything else means failure.
- `0` means this commit is **good**.
- `1` to `127` (except `125`) means **bad**.
- `125` means "I cannot test this commit, skip it" (for example, it does not even build).

Bisect works best when commits are small. One huge "did lots of things" commit only tells you "somewhere in here".

#### Words you just met

| Word | Plain meaning |
|---|---|
| Bisect | Binary search through commits for the first bad one |
| Exit code | The number a command returns when it ends: 0 = success |
| Midpoint | The commit halfway between known good and known bad |
| `bisect reset` | Leave bisect mode and go back to where you were |

### Do
1. **Write the readiness probe out in long form.** The experiment needs something to break. Open `phase-01-foundations/week-01/web/deployment.yaml`. Week 1 Day 5 wrote the probe on one line, `httpGet: {path: /, port: 80}`. Rewrite the `readinessProbe` (only that one, leave `livenessProbe` alone) so `path: /` sits on a line of its own, because the `sed` command in step 2 looks for exactly that line:
   ```yaml
   readinessProbe:
     httpGet:
       path: /
       port: 80
     periodSeconds: 5
   ```
   Then apply and commit it on your week branch:
   ```bash
   cd ~/k8s-lab
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   git commit -am "fix: readiness probe in long form"
   ```
   A readiness probe asks "is the app ready?" using an HTTP request. A path that returns an error (like `/missing` returning 404) means the pod never becomes Ready, which is exactly the break we want.

2. **Make a scratch branch with a run of small commits**, one of which quietly breaks the probe:
   ```bash
   cd ~/k8s-lab
   git switch -c scratch/bisect
   F=phase-01-foundations/week-01/web/deployment.yaml
   for i in 1 2 3 4 5 6 7 8; do
     echo "# tweak $i" >> $F
     [ $i -eq 6 ] && sed -i 's#path: /$#path: /missing#' $F
     git commit -qam "feat: tweak $i"
   done
   git log --oneline -9
   ```
   You should see eight `feat: tweak N` lines over the commit you started from. The loop appends a harmless comment each time; on round 6 `sed` also rewrites `path: /` to `path: /missing`. If every commit looks fine later, check that the probe path really changed at commit 6:
   ```bash
   grep 'path:' $F
   ```
   `sed` only matches if the line ends right after `/`, so trailing spaces would defeat it.

3. **Write the test script.** It deploys the current checkout and reports good or bad through its exit code:
   ```bash
   mkdir -p drills
   cat > drills/check-web.sh <<'EOF'
   #!/bin/bash
   # exit 0 if the web Deployment becomes ready, 1 if not
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml >/dev/null
   kubectl rollout status deploy/web --timeout=60s >/dev/null 2>&1
   EOF
   chmod +x drills/check-web.sh
   ```
   The script's exit code is the exit code of its last line. `rollout status` returns 0 if the rollout finished and non-zero if it timed out. `>/dev/null 2>&1` hides all output. Check the script by hand on the broken HEAD. It should print `exit=1` after about a minute:
   ```bash
   ./drills/check-web.sh; echo "exit=$?"
   ```

4. **Bisect by hand first**, so you see each step:
   ```bash
   git bisect start
   git bisect bad HEAD
   git bisect good HEAD~8
   ```
   Git prints something like `Bisecting: 3 revisions left to test after this (roughly 2 steps)` and checks out a middle commit. Now test it and answer:
   ```bash
   ./drills/check-web.sh && git bisect good || git bisect bad
   ```
   (That line means: if the script exits 0 say good, otherwise say bad.) Repeat the same line until git prints `<sha> is the first bad commit` with the message `feat: tweak 6`. Then:
   ```bash
   git bisect reset
   ```
   `reset` returns you to `scratch/bisect`. If you forget it, you stay on a detached old commit, and later commits would go nowhere useful.

5. **Now let git drive:**
   ```bash
   git bisect start HEAD HEAD~8
   git bisect run ./drills/check-web.sh
   git bisect reset
   ```
   Git runs the script at each midpoint with no input from you. The script is untracked, so it stays on disk while git swaps the other files. You should land on the same `feat: tweak 6`. Compare the number of steps with the by-hand run.

6. **Break it: tell bisect to skip.** Try one skip. Start a bisect, and at the first midpoint say `skip` instead of good or bad. Git picks a neighbouring commit. Then leave bisect mode. This is what exit code 125 does automatically.
   ```bash
   git bisect start HEAD HEAD~8
   git bisect skip
   git bisect reset
   ```

7. **Clean up.** Switch back to your week branch, delete the scratch branch, and re-apply the good Deployment:
   ```bash
   git switch phase-01/week-02-tools
   git branch -D scratch/bisect
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl rollout status deploy/web
   ```
   `-D` is "delete even though it is not merged", which is what you want for throwaway work.

8. **Commit the check script** on your week branch:
   ```bash
   git add drills/check-web.sh && git commit -m "drill: rollout check script for bisect"
   ```

### Check yourself
:::details Bisecting 200 commits takes roughly how many tests?
About 8, because each test halves the range and 2 to the power 8 is 256.
:::

:::details What should your script return for a commit that does not build at all, and why?
Exit code 125. It tells bisect "I cannot judge this commit, skip it". Returning 1 would wrongly blame a commit that is merely untestable and send the search the wrong way.
:::

:::details Why does `git bisect reset` matter before you carry on working?
Bisect leaves you on a detached commit in the middle of history. Until you reset, any work you do is not on your normal branch.
:::

### Extra reading (optional, not needed to finish today)
- The [Pro Git section "Debugging with Git"](https://git-scm.com/book/en/v2/Git-Tools-Debugging-with-Git) has a second explanation of bisect (look for "Binary Search"). About 10 minutes.

Docs: gbisect gbook

## Day 4: kubectl at speed
Goal: Generate any common manifest in seconds, find any field's documentation from the terminal, and pull exactly the data you need out of the API.

:::note
**Outside reading needed today: none.** Everything is on this page. The kubectl cheat sheet linked at the bottom is an optional extra.
:::

### Learn (20 min)

#### The problem: YAML is long and you will forget the shape
A Deployment manifest has about 20 lines before it does anything. Nobody types that from memory, and in a timed exam you cannot afford to hunt for an example. The trick is that `kubectl` can *write the YAML for you*, and can look up what any field means without opening a browser.

#### Imperative versus a generator
You met two styles on week 1 Day 3. **Imperative** commands such as `kubectl create deployment web --image=nginx` act immediately: they create the object in the cluster and leave no file. **Declarative** means you keep a YAML file and `apply` it.

You can get the speed of the first with the file of the second. Add `--dry-run=client -o yaml`:
- `--dry-run=client` means "build the object on my laptop but do not send it to the cluster".
- `-o yaml` means "print it as YAML".

Redirect that into a file with `>` and you have a manifest to edit. This is the single most useful kubectl habit.

```text The generator pattern
kubectl create deployment api --image=nginx --dry-run=client -o yaml > deploy.yaml
        |                                    |                    |
   builds the object                   does not send it      saves the YAML
```

Typing `--dry-run=client -o yaml` every time is long, so you store it in a **shell variable** called `$do` and write `$do` instead. A shell variable is a name that the shell swaps for its value before running the command.

#### Asking the cluster what a field means: `kubectl explain`
`kubectl explain` prints documentation for any field, taken from the cluster's own API description, so it always matches your version. You give it a dotted path:

```text Reading explain, roughly
$ kubectl explain deployment.spec.strategy
KIND:     Deployment
VERSION:  apps/v1
FIELD:    strategy <DeploymentStrategy>
DESCRIPTION:
     The deployment strategy to use to replace existing pods with new ones.
FIELDS:
   rollingUpdate   <RollingUpdateDeployment>
   type            <string>
```
`<string>` and similar tell you the field's type. `--recursive` prints the whole tree below a field, which is perfect for "where does this block go?".

#### Choosing what to print: output formats
| Flag | What it does |
|---|---|
| `-o wide` | Adds extra columns (node, IP) |
| `-o yaml` | The whole object |
| `-o jsonpath='...'` | Picks out specific fields |
| `-o custom-columns=NAME:path,...` | Your own table |
| `--sort-by=path` | Sort rows by any field |

**jsonpath** is a mini-language for walking into the object's tree. `kubectl get pod x -o yaml` shows a tree: `metadata:` then `name:`. The path `.metadata.name` means "go into metadata, take name". For a list, `.items[*]` means "every item" and `{range .items[*]}...{end}` loops over them. `{"\t"}` and `{"\n"}` print a tab and a newline.

Short names save typing: `po`, `deploy`, `svc`, `cm`, `ns`, `no`, `pv`, `pvc`, `sa`, `ing`. `kubectl api-resources` lists them all.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Dry run | Build or check a request without really doing it |
| Shell variable | A name (`$do`) the shell replaces with text |
| `--` (double dash) | "Everything after this is the container's command, not kubectl flags" |
| jsonpath | A little path language for picking fields out of an object |
| Alias | A shortcut word for a longer command (`k` for `kubectl`) |

### Do
1. **Put the speed setup in your shell for good.** `~/.bashrc` is a file bash reads each time a terminal starts. Week 1 Day 1 already put the `k` alias and Tab-completion there; check, then add the two variables:
   ```bash
   grep -E 'alias k=|completion bash|__start_kubectl' ~/.bashrc
   cat >> ~/.bashrc <<'EOF'
   export do="--dry-run=client -o yaml"
   export now="--force --grace-period=0"
   EOF
   source ~/.bashrc
   ```
   The `grep` should print three lines. If any is missing, add it now from week 1 Day 1, step 4. `source` reloads the file. `$now` is for deleting a pod at once instead of waiting for it to shut down politely: `k delete pod tmp $now`. Test Tab-completion: type the line below, stop after `po` and press Tab. It should complete to `pods` or similar. (`complete -F ...` is what makes Tab-completion work for the short name `k`.)
   ```bash
   k get po
   ```
   Then check the variable. It should print `--dry-run=client -o yaml`:
   ```bash
   echo $do
   ```
   If Tab does nothing, install bash completion and open a new terminal:
   ```bash
   sudo dnf install -y bash-completion
   ```

2. **Generate one manifest of each common kind into a scratch folder**, and read each one:
   ```bash
   mkdir -p ~/k8s-lab/phase-01-foundations/week-02/gen && cd $_
   k create deployment api --image=nginx:stable --replicas=2 --port=80 $do > deploy.yaml
   k create service clusterip api --tcp=80:80 $do > svc.yaml
   k create configmap api-cfg --from-literal=MODE=lab $do > cm.yaml
   k create secret generic api-sec --from-literal=TOKEN=dummy $do > api-secret.yaml
   k create job once --image=busybox:stable $do -- date > job.yaml
   k create cronjob tick --image=busybox:stable --schedule="*/5 * * * *" $do -- date > cronjob.yaml
   k create ingress api --rule="api.lab.test/*=api:80" $do > ingress.yaml
   k create namespace scratch $do > ns.yaml
   k run tmp --image=busybox:stable $do -- sleep 3600 > pod.yaml
   ls; cat deploy.yaml
   ```
   `cd $_` means "go to the last argument of the previous command", the folder you just made. You should see nine `.yaml` files, and `deploy.yaml` should look like a normal Deployment with `replicas: 2`, `app: api` labels and a `status: {}` and `creationTimestamp: null` you can ignore. Nothing was created in the cluster. Check it. This should say `NotFound`:
   ```bash
   k get deploy api
   ```

3. **Notice two traps in step 2.** First, every flag (including `$do`) must come *before* `--`, because everything after `--` becomes the container's command. Prove it:
   ```bash
   k create job bad --image=busybox:stable -- date $do
   k get job bad
   k get job bad -o jsonpath='{.spec.template.spec.containers[0].command}'
   k delete job bad
   ```
   You should see `job.batch/bad created`: it was really created, because `--dry-run` and `-o yaml` were passed to the container as the command `date --dry-run=client -o yaml` instead of to kubectl. The `jsonpath` line prints that command back to you.
   Second, `k expose` reads an existing object from the cluster, so it only works once that Deployment exists; `k create service` does not need one.

4. **Explore the schema without leaving the terminal:**
   ```bash
   k explain deployment.spec.strategy
   k explain pod.spec.containers.resources --recursive
   k explain ingress.spec.rules.http.paths
   k api-resources | less
   ```
   Press `q` to leave `less`. In the recursive output look for `limits` and `requests`: that is where those blocks go. Then break it on purpose with a field that does not exist:
   ```bash
   k explain deployment.spec.nonsense
   ```
   It should answer something like `error: field "nonsense" does not exist`. That error means a field name is wrong, which is what you will see in the wild when you misspell a key.

5. **Extract data precisely:**
   ```bash
   k get pods -A -o wide --sort-by=.metadata.creationTimestamp
   k get pods -A -o jsonpath='{range .items[*]}{.metadata.namespace}{"\t"}{.metadata.name}{"\t"}{.spec.nodeName}{"\n"}{end}'
   k get deploy -A -o custom-columns=NS:.metadata.namespace,NAME:.metadata.name,IMAGE:.spec.template.spec.containers[0].image
   k get nodes -o jsonpath='{.items[0].status.allocatable}'
   ```
   The second command prints one tab-separated line per pod, such as `kube-system   coredns-6799fbcd5-x7k2p   myhost`. The third prints a three-column table of every Deployment and its first container's image. The last prints a small JSON blob such as `{"cpu":"4","memory":"16Gi","pods":"110"}`. Break it: change `[0]` to `[5]` in the third command. You should see `<none>` in the IMAGE column, not an error; `<none>` or empty output usually means "that path does not exist".

6. **Time yourself.** Create a Deployment called `drill` with image `nginx:stable`, 2 replicas, a container port of 80, and a label `tier=front`, then expose it on port 8080. Target: under 90 seconds, verified with `k get deploy,svc,ep` (`ep` is short for endpoints). If you get stuck, the solution is below.

7. **Clean up and commit.** Delete the drill objects, then check git ignores the Secret manifest and commit:
   ```bash
   k delete deploy,svc drill
   git status --ignored | grep -i secret
   git add . && git commit -m "drill: generated manifests and kubectl speed setup"
   ```
   You should see `api-secret.yaml` listed under "Ignored files" (the `*-secret.yaml` rule from week 1). If it shows as an untracked file instead, add `*-secret.yaml` to `.gitignore` before committing.

:::details Stuck? Reference solution for step 6
```bash
k create deployment drill --image=nginx:stable --replicas=2 --port=80 $do > drill.yaml
# add the label under metadata.labels and spec.template.metadata.labels
# (keep app: drill in the selector), then:
k apply -f drill.yaml
k expose deployment drill --port=8080 --target-port=80
k get deploy,svc,ep -l app=drill
```
`ep` is short for endpoints. You should see two pod IPs listed on port 80. On recent Kubernetes versions kubectl may print a warning that `v1 Endpoints is deprecated` in favour of EndpointSlices; the output is still correct, so ignore the warning.
:::

### Check yourself
:::details Why does `k create job once --image=busybox -- date $do` not do what you meant?
Everything after `--` becomes the container's command, so `$do` is not seen by kubectl. The Job is created for real and runs `date --dry-run=client -o yaml`. Put `$do` before `--`.
:::

:::details Where does `kubectl explain` get its information from, and why does that matter in an exam?
From the API description served by your cluster, so it always matches the cluster's version, and it works offline from any web page. In an exam you can find any field's path without leaving the terminal.
:::

:::details Write a jsonpath expression that prints every container image in the `kube-system` namespace.
```bash
kubectl get pods -n kube-system -o jsonpath='{.items[*].spec.containers[*].image}'
```
:::

### Extra reading (optional, not needed to finish today)
- The [kubectl Quick Reference](https://kubernetes.io/docs/reference/kubectl/quick-reference/) is a compact list of speed patterns. Skim "Viewing and finding resources" and "Updating resources". About 15 minutes.

Docs: qref compl jsonpath kexplain kconv

## Day 5: A terminal editor for YAML, and Helm basics
Goal: Edit YAML quickly in vim without breaking indentation, then install, upgrade and roll back a Helm release.

:::note
**Outside reading needed today: none.** Vim is taught on this page well enough for this course. Step 5 downloads the Helm installer from GitHub, which your machine does for you.
:::

### Learn (25 min)

#### Part 1: why you need one terminal editor
When you SSH into a machine, or sit an exam, there is no VS Code. There is a terminal, and `kubectl edit` throws you into an editor. So you need exactly one editor you can survive in. Vim is installed nearly everywhere. (If you prefer `nano`, that is fine for the course. Skip to Part 2 and set the two variables below instead of the vim ones in step 1. The vim lessons below are the exam-friendly choice.)

```bash
export EDITOR=nano KUBE_EDITOR=nano
```

#### Vim has modes, and that is the whole trick
Most editors are always "typing". Vim has modes, like a car with gears:
- **Normal mode** (where you start): keys are *commands*. `dd` deletes a line, `yy` copies one, `p` pastes. Typing letters does not insert text.
- **Insert mode**: keys type text. Press `i` to enter it and `Esc` to leave it.
- **Command line**: press `:` from normal mode to type commands such as `:w` (save), `:q` (quit), `:wq` (both) and `:q!` (quit and throw away changes).

If you are ever lost: press `Esc` a couple of times, then type `:q!` and Enter.

#### Why YAML and tabs don't mix
In YAML, **indentation is structure**: a line indented two spaces under `spec:` belongs to `spec`. A real **tab character** is forbidden, and looks identical to spaces on screen. So the rule is: tell vim to turn every Tab key press into spaces. That is the `expandtab` setting you add in step 1.

#### Part 2: Helm, a package manager for Kubernetes
Suppose you want to run a popular app, say a small demo web service. It needs a Deployment, a Service, maybe a ServiceAccount: five or six YAML files, with the same names repeated across them. If you wanted two copies you would copy-paste and change names.

A **Helm chart** is that bundle of YAML written once as **templates** with blanks, such as `replicas: {{ .Values.replicaCount }}`. A `values.yaml` file holds the answers to the blanks. It is like a mail-merge letter: one template, many filled-in versions.

```text How Helm turns a chart into a running app
chart (templates + default values)
        +  your values (--set or -f file)
        |
        v   helm renders it
plain Kubernetes YAML  --apply-->  cluster
        |
        v   helm records it as "release demo, revision 1"
```

- A **release** is one installed copy of a chart with a name you choose (`demo`). You can install the same chart many times under different release names.
- Each `helm upgrade` makes a new numbered **revision** and keeps the old one, so a rollback can go back to any of them. Helm stores this history as Secrets in the release's namespace.
- `helm template` only prints the rendered YAML and installs nothing. It is the best way to see what a chart will actually create.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Vim normal / insert mode | Keys are commands / keys type text |
| `expandtab` | Vim setting that turns Tab into spaces |
| `kubectl edit` | Opens the live object in your editor; saving applies it |
| Chart | A packaged, templated set of manifests |
| Values | The answers that fill the chart's blanks |
| Release | One named installation of a chart |
| Revision | One numbered version of a release |
| Repository | A website that serves charts |

### Do
1. **Set up vim for YAML:**
   ```bash
   sudo dnf install -y vim-enhanced
   cat >> ~/.vimrc <<'EOF'
   set expandtab tabstop=2 shiftwidth=2 softtabstop=2 autoindent
   set number ruler
   syntax on
   EOF
   echo 'export EDITOR=vim KUBE_EDITOR=vim' >> ~/.bashrc
   source ~/.bashrc
   ```
   `vim-enhanced` is the full vim on Rocky (the plain `vi` is a cut-down one). The `.vimrc` line makes every Tab become two spaces and keeps your indentation level on new lines. Check it. This should print a version:
   ```bash
   vim --version | head -1
   ```

2. **Practise the moves on a copy of a manifest.** Copy one and open the copy:
   ```bash
   cp ~/k8s-lab/phase-01-foundations/week-01/web/deployment.yaml /tmp/practice.yaml
   vim /tmp/practice.yaml
   ```
   Try each of these, using normal mode:
   - `i` then type then `Esc`: insert text
   - `>>` or `<<`: indent or un-indent the current line by two spaces
   - `V`, then `j` `j`, then `>`: select lines and indent the whole block
   - `yy`, then `p`: copy a line, paste it below
   - `dd`: delete (cut) a line
   - `u`: undo
   - `/image` Enter, then `n`: search, then jump to the next match
   - `:set paste`: run this before pasting from a browser, so vim does not add extra indentation
   - `:wq` / `:q!`: save and quit / quit without saving
   Finish with `:q!` so the practice copy is thrown away.

3. **Break it on purpose: a tab.** In vim, in insert mode, press `Ctrl+V` and then `Tab` to insert a real tab character before a field in `/tmp/practice.yaml` (the vimrc normally prevents tabs, this bypasses it). Save with `:wq`, then run:
   ```bash
   kubectl apply --dry-run=server -f /tmp/practice.yaml
   ```
   You should see something like `error: error parsing /tmp/practice.yaml: error converting YAML to JSON: yaml: line 12: found character that cannot start any token`. "Found character that cannot start any token" is YAML-speak for "there is a tab here". Open the file in vim again, run `:retab` (it converts tabs to spaces), check the line is still indented correctly, `:wq`, and re-run until you see `deployment.apps/web unchanged (server dry run)` (or `configured`, if your copy differs from the live object).

4. **Edit a live object.** `kubectl edit` fetches the object, opens it in your editor, and applies it when you save and quit:
   ```bash
   kubectl edit deploy web
   ```
   Change `replicas` and `:wq`. You should see `deployment.apps/web edited`. Confirm it:
   ```bash
   kubectl get deploy web
   ```
   Now try an invalid edit: change the `replicas` number to the word `two` and `:wq`. You should see the editor reopen with a comment at the top starting `# deployments.apps "web" was not valid:` and a line saying `replicas` has the wrong type (the exact wording varies between kubectl versions). If you `:q!` out, kubectl says `error: ... edit cancelled` and tells you where it kept a copy of your changes, a file such as `/tmp/kubectl-edit-1234.yaml`. That is the safety net: nothing is lost, nothing is applied. Remember to set `replicas` back (`kubectl edit` again, or apply your file).

5. **Install Helm and look at a chart before installing it:**
   ```bash
   curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
   helm version
   helm repo add podinfo https://stefanprodan.github.io/podinfo
   helm repo update
   helm search repo podinfo
   helm show values podinfo/podinfo | less
   helm template demo podinfo/podinfo --set replicaCount=2 | less
   ```
   The installer is a script that downloads the latest Helm. (Piping the internet into `bash` is only acceptable for well-known projects. To read the script first, download it and open it with `less`.) `helm version` should print a line like `version.BuildInfo{Version:"v3.x.y", ...}`. `helm repo add` prints `"podinfo" has been added to your repositories`. `helm show values` shows every blank you can fill, including `replicaCount`; `helm template` prints the finished YAML (look for `replicas: 2`). Press `q` to leave `less`.

6. **Install, upgrade and roll back:**
   ```bash
   helm install demo podinfo/podinfo -n demo --create-namespace
   helm upgrade demo podinfo/podinfo -n demo --set replicaCount=2 --set ui.message="hello from helm"
   helm history demo -n demo
   helm rollback demo 1 -n demo
   helm history demo -n demo
   helm get values demo -n demo --all | head -20
   ```
   `-n demo --create-namespace` means "into namespace demo, creating it". `install` prints `STATUS: deployed` and `REVISION: 1`. After the upgrade, `helm history` shows two revisions (1 `superseded`, 2 `deployed`). After the rollback you will see **three**: revision 3 says `Rollback to 1`. Helm never deletes history; a rollback is a new revision that copies an old one. Confirm with the pod list:
   ```bash
   kubectl -n demo get pods
   ```
   Break it with a nonsense value, read the error (a type error from the chart's schema or a failed rollout), then roll back again:
   ```bash
   helm upgrade demo podinfo/podinfo -n demo --set replicaCount=abc
   helm rollback demo -n demo
   ```

7. **Keep your settings as a file rather than flags**, so they can live in git. Create the folder, then save this as `apps/podinfo/values.yaml` in your repo:
   ```bash
   cd ~/k8s-lab && mkdir -p apps/podinfo
   ```
   ```yaml apps/podinfo/values.yaml
   replicaCount: 2
   ui:
     message: "hello from git"
   ```
   Then install or upgrade from it:
   ```bash
   helm upgrade --install demo podinfo/podinfo -n demo -f apps/podinfo/values.yaml
   ```
   `upgrade --install` means "install if missing, otherwise upgrade", so one command works both times.

8. **Commit.** Your vimrc stays in your home directory; copy it into `notes/vimrc` if you want a record of it.
   ```bash
   git add apps/podinfo && git commit -m "feat: podinfo values for helm"
   ```

:::note
Helm 4 may be the current major version by the time you read this. The commands above are the same in both; check the Helm docs for the version the install script gives you.
:::

### Check yourself
:::details What is the difference between `helm template` and `helm install --dry-run`?
`helm template` only renders the chart on your machine and never contacts the cluster. `helm install --dry-run` renders and also asks the cluster to validate, so it can catch more errors, but still installs nothing.
:::

:::details Where does Helm keep its release history, and what does `helm rollback` actually change?
As Secrets in the release's namespace (one per revision). Rollback creates a new revision that is a copy of the old one and applies it. It does not delete the newer revisions.
:::

:::details What happens if you save an invalid edit in `kubectl edit`?
Nothing is applied. kubectl reopens the editor with the error in a comment, and if you quit it keeps your changes in a file under `/tmp`.
:::

### Extra reading (optional, not needed to finish today)
- Helm's [Quickstart Guide](https://helm.sh/docs/intro/quickstart/) is a short official tour of install, release and uninstall. About 15 minutes.

Docs: helm helmusing helmcheat vimdocs

## Day 6 (weekend): Kustomize, then the phase 1 gate
Goal: Restructure your web app into a Kustomize base and overlay, wipe K3s, and rebuild everything from the repo with no manual fixes. Allow about 3 hours.

:::note
**Outside reading needed today: none.** Everything is on this page, including the full reference solution you can open when stuck. The "gate" at the end is a test of your own repo, not of anything you read.
:::

### Learn (25 min)

#### The problem: the same app, slightly different in each place
Next month you will run the same web app on two clusters. They are 95% identical. On the second one you want 3 replicas, a different namespace and a different image tag. Copy-pasting the YAML and editing it means two files that drift apart: fix a bug in one and forget the other.

Kustomize solves it by keeping **one shared copy** plus **small lists of differences**.

#### The cookie-cutter analogy
- The **base** is the plain cookie dough: ordinary, valid YAML that anyone could `kubectl apply` on its own.
- An **overlay** is one decoration recipe for one occasion: "use this dough, add sprinkles (a namespace), make it a set size (2 replicas), use the stable flavour (image tag)". It does not hold a copy of the dough. It points at the base.

```text The folder layout you will build
apps/web/
  base/                      <- the shared, plain YAML
    kustomization.yaml       <- "my ingredients are these 3 files"
    deployment.yaml
    service.yaml
    ingress.yaml
    index.html
  overlays/
    lab-k3s/                 <- the differences for this cluster
      kustomization.yaml     <- "start from ../../base, then change these things"
      namespace.yaml
```

Where the analogy breaks down: Kustomize never edits the base files. It reads them and prints a modified *copy*. Your base stays clean.

Kustomize is built into kubectl. `kubectl kustomize <folder>` **prints** the result and changes nothing, and `kubectl apply -k <folder>` applies it. Always preview first.

#### Reading a kustomization.yaml
```yaml apps/web/base/kustomization.yaml, annotated
apiVersion: kustomize.config.k8s.io/v1beta1   # fixed text: tells kubectl this is a Kustomize file
kind: Kustomization
resources:                    # the files that make up the app
  - deployment.yaml
  - service.yaml
  - ingress.yaml
labels:                       # stamp this label on every object
  - pairs:
      app.kubernetes.io/part-of: k8s-lab
configMapGenerator:           # build a ConfigMap from a file, so you do not write one by hand
  - name: web-html
    files:
      - index.html            # the file's text becomes a key named "index.html"
```

Three tools you use today:
- **`namespace:`** sets the namespace on every object.
- **`images:`** changes the image tag in the Deployment without editing it.
- **`patches:`** change anything else. A **JSON 6902 patch** is a list of precise edits (`op: replace`, `path: /spec/replicas`, `value: 2`). A **strategic merge patch** is a partial YAML object that is merged over the original, which is easier to read. You will meet both again in week 3.

#### The hash trick: why the ConfigMap name changes
`configMapGenerator` adds a short hash of the content to the name, like `web-html-7g5b9m4k2t`. It also automatically rewrites the Deployment so it points at that exact name. When you change `index.html`, the content, hash and name all change, so the Deployment's pod template changes, so **the pods roll automatically**. Without the hash, you would edit a ConfigMap and the running pods would keep serving the old page until you restarted them by hand (you saw this on week 1 Day 5).

#### The phase gate: proof you can rebuild
A "gate" is a test of your repo, not of your memory. You will delete K3s entirely, install it again, and rebuild the app from a fresh clone of your repo with no manual fixes. If it works, your repo really is the source of truth. If something needs a manual fix, your repo is missing a file: fix the repo and run the gate again.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Kustomize | Tool that builds YAML from a base plus overlays, with no templates |
| Base | The plain, shared manifests |
| Overlay | A folder that points at a base and lists the differences |
| Generator | Builds an object (such as a ConfigMap) from files or literals |
| Patch | A change applied to an object after it is read |
| Gate | A pass/fail check before moving on |

### Do
1. **Create the structure and copy the manifests into the base.**
   ```bash
   cd ~/k8s-lab
   mkdir -p apps/web/base apps/web/overlays/lab-k3s
   cp phase-01-foundations/week-01/web/{deployment,service,ingress}.yaml apps/web/base/
   cp phase-01-foundations/week-01/web/index.html apps/web/base/ 2>/dev/null || echo '<h1>web</h1>' > apps/web/base/index.html
   ls apps/web/base
   ```
   You should see four files. Two tidy-ups in the copies in `base/`: delete the `web2.lab.test` rule from `ingress.yaml` (web2 is not part of this app, and its Service will not exist in the new namespace), and if any file has a `namespace:` line under `metadata:`, delete it, because the overlay will set the namespace for everything.

2. **Make the Deployment use the generated ConfigMap.** Open `apps/web/base/deployment.yaml` and make sure the pod serves your page from a ConfigMap named `web-html`. Under the container add a mount, and under the pod spec add a volume:
   ```yaml
         containers:
           - name: nginx
             # ...image, ports and probes stay as they are...
             volumeMounts:
               - name: html
                 mountPath: /usr/share/nginx/html     # where nginx looks for the site
         volumes:
           - name: html
             configMap:
               name: web-html                          # Kustomize will add the hash for you
   ```
   If your week 1 file already mounts a ConfigMap, just rename it to `web-html`. Keep the indentation matching the rest of the file (`volumes:` sits beside `containers:`).

   While you are in this file, delete the whole `env:` block that reads `API_KEY` from the Secret `web-secret` (week 1 Day 5). That Secret exists only in the `default` namespace and not in git, so pods in the new `web` namespace, and pods after the gate's rebuild, would fail with `CreateContainerConfigError`.

3. **Write `apps/web/base/kustomization.yaml`:** list the three resources, add the common label `app.kubernetes.io/part-of: k8s-lab`, and generate the `web-html` ConfigMap from `index.html`. The annotated example above is exactly this; type it yourself rather than copying.

4. **Write `apps/web/overlays/lab-k3s/kustomization.yaml`:** point at `../../base`, set namespace `web`, add a `namespace.yaml`, set 2 replicas with a patch, and pin the nginx image with an `images:` entry. The reference solution is below if you get stuck. Then remove the week 1 copy of the app so there is only one Ingress for the host:
   ```bash
   kubectl delete deploy,svc,ing web --ignore-not-found
   ```
   (Without this, two Ingresses would claim `web.lab.test` and Traefik would pick one unpredictably.)

5. **Preview, apply and test.**
   ```bash
   kubectl kustomize apps/web/overlays/lab-k3s | less
   kubectl apply -k apps/web/overlays/lab-k3s
   kubectl -n web get all,cm,ing
   curl -s -H 'Host: web.lab.test' http://127.0.0.1/ | head
   ```
   The preview should show every object with `namespace: web`, the label, and a ConfigMap named like `web-html-7g5b9m4k2t`. After applying you should see a Deployment `2/2`, a Service, a ConfigMap with the hash suffix, an Ingress, and `curl` should print your `index.html`. Break it: misspell the patch target as `name: webb` and run `kubectl kustomize` again. You should see an error about no matches for the patch target. Fix it.

6. **See the hash trick work.** Change the text in `index.html`, then:
   ```bash
   kubectl apply -k apps/web/overlays/lab-k3s
   kubectl -n web get cm,rs
   kubectl -n web rollout status deploy/web
   curl -s -H 'Host: web.lab.test' http://127.0.0.1/
   ```
   You should see a *new* ConfigMap name and a new ReplicaSet, and the page shows your new text. (Old ConfigMaps may linger; `kubectl apply -k` leaves them unless you add `--prune`. Ignore that for now.)

7. **Commit and push.**
   ```bash
   git add apps/web && git commit -m "feat: web app as kustomize base and lab-k3s overlay" && git push
   ```

8. **The gate.** This **destroys** your K3s cluster and everything in it (including the Helm demo and any data). That is the point. Do not open any file you did not commit. Time the whole run.
   ```bash
   sudo /usr/local/bin/k3s-uninstall.sh
   curl -sfL https://get.k3s.io | sudo sh -
   mkdir -p ~/.kube && sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config && sudo chown $USER ~/.kube/config
   kubectl config rename-context default lab-k3s
   kubectl get nodes
   rm -rf /tmp/k8s-lab && cd /tmp && git clone git@github.com:you/k8s-lab.git && cd k8s-lab
   git switch phase-01/week-02-tools
   kubectl apply -k apps/web/overlays/lab-k3s
   kubectl -n web rollout status deploy/web
   curl -s -H 'Host: web.lab.test' http://127.0.0.1/ | head
   ```
   Replace `you` with your GitHub name. The fresh `k3s.yaml` names its context `default` again, so the `rename-context` line gives it back the name `lab-k3s` from week 1. `kubectl get nodes` should show `Ready` after about 30 seconds; if not, wait and re-run. Kustomize applies the Namespace before the objects that live in it, so `kubectl apply -k` should work the first time. If you do see `namespaces "web" not found`, check that `namespace.yaml` is listed under `resources:`, fix it, and run the apply again; note it in `notes/mistakes.md`. Success means the final `curl` prints your page.
   The nginx image is downloaded from the internet again on the fresh cluster, so allow a minute for the pods to start.

9. **If anything needed a manual fix**, write it down in `notes/mistakes.md`, fix the repo, and run the gate again. (Go back to `~/k8s-lab` for the work, not the `/tmp` clone.)

10. **Write the notes and merge.** Write `notes/week-02.md` (what you learned, the rebuild time, mistakes), commit it, open a pull request from `phase-01/week-02-tools` to `main`, merge it, and tag the merge:
    ```bash
    cd ~/k8s-lab
    git add notes && git commit -m "notes: week 2 and phase 1 gate" && git push
    # open and merge the PR in the web UI, or with the GitHub CLI:
    gh pr create --fill --base main && gh pr merge --merge
    git switch main && git pull
    git tag -a phase-01-complete -m "Phase 1 gate: rebuilt lab-k3s from git"
    git push origin phase-01-complete
    ```
    `gh` is GitHub's command-line tool; if you do not have it or have not run `gh auth login`, do the pull request on github.com instead (a button appears after you push the branch). The tag is the permanent sticker marking "phase 1 passed".

:::details Stuck? Reference solution (write yours first)
```yaml apps/web/base/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - deployment.yaml
  - service.yaml
  - ingress.yaml
labels:
  - pairs:
      app.kubernetes.io/part-of: k8s-lab
configMapGenerator:
  - name: web-html
    files:
      - index.html
```
```yaml apps/web/overlays/lab-k3s/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: web
resources:
  - namespace.yaml
  - ../../base
images:
  - name: docker.io/library/nginx
    newTag: stable
patches:
  - target:
      kind: Deployment
      name: web
    patch: |-
      - op: replace
        path: /spec/replicas
        value: 2
```
```yaml apps/web/overlays/lab-k3s/namespace.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: web
```
The `images:` entry's `name` must match your Deployment's image *without the tag*; if your week 1 file says `image: nginx:stable`, use `name: nginx`. The patch replaces an existing field, so the base Deployment must already have `replicas:` (it does from week 1).
:::

### Check yourself
:::details Why does `configMapGenerator` add a hash suffix, and what would go wrong without it?
The name changes whenever the content changes, so the Deployment's pod template changes and pods roll. Without it, you could edit the ConfigMap and the running pods would keep serving the old content until restarted by hand.
:::

:::details What belongs in a base, and what belongs in an overlay?
The base holds the plain shared manifests that are true everywhere. An overlay holds only what differs for one cluster or environment: namespace, replica count, image tag, patches.
:::

:::details Your rebuild needed one manual `kubectl create secret`. Does the gate pass? What would you change?
Not as it stands: a step you had to remember is a gap in the repo. Secrets must not be committed in plain form, so make creating them a documented part of the rebuild, like week 1's `create-secrets.sh`, and write that step in `README.md`, then re-run the gate. Phase 7 replaces the script with encrypted secrets you can commit.
:::

### Extra reading (optional, not needed to finish today)
- The official [Declarative Management of Kubernetes Objects Using Kustomize](https://kubernetes.io/docs/tasks/manage-kubernetes-objects/kustomization/) page has more generator and overlay examples than today covers. Look at "Bases and Overlays". About 20 minutes.

Docs: kust kustref k3sun gtag
