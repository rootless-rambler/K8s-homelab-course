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

### This week's git habit
- The repo already exists from week 1 day 0. Practise everyday git on `main` on day 1, then work on the branch `phase-01/week-02-tools` from day 2.
- Commit at the end of every session with a `feat:`, `fix:`, `drill:` or `notes:` prefix.
- On day 6, open a pull request to yourself, merge it, and tag `phase-01-complete` once the gate passes.

## Day 1: Everyday git
Goal: Read, undo and tidy your own commits with the handful of git commands you will use every day, using the week 1 history in `k8s-lab` as the material.

### Learn (20 min)
- Git keeps three places: the working tree (your files), the index or staging area (what the next commit will contain), and the commit history. `git status` shows the differences between them.
- `git diff` compares the working tree with the index (unstaged changes). `git diff --staged` compares the index with the last commit (what you are about to commit). A file can appear in both.
- `git log --oneline --graph` is the quick map of history, and `git show <ref>` prints one commit with its diff.
- `git restore <file>` throws away unstaged edits for good, so use it deliberately. `git restore --staged <file>` only unstages, and keeps the edit.
- `git commit --amend` replaces the last commit with a new one. That rewrites history, so use it only before you push. After a push, make a new commit (or `git revert`) instead.
- `git stash` shelves uncommitted work so you can switch task, and `git stash pop` brings it back.
- **How to learn this:**
  - **Anchor:** Three places (working tree, staging area, history), and `diff` versus `diff --staged` shows the gaps between them.
  - **Break it:** Amend a commit you have already pushed, try to push it, and read the rejection. Then `restore` a file you have not committed and notice the edit is gone.
  - **Recall:** Say which command shows unstaged changes, staged changes and one old commit, and how to unstage a file, without checking.
  - **Log in `notes/mistakes.md`:** Any edit you lost with `restore`, and any push git refused.
  - **Next:** Day 2 builds branches, merges, tags and `revert` on top of these commands.

### Do
1. Look at what you built in week 1:
   ```bash
   cd ~/k8s-lab
   git status
   git log --oneline --graph --all
   git show --stat HEAD~2
   git show HEAD~2:phase-01-foundations/week-01/web/deployment.yaml
   ```
   Find the commit from each week 1 day and read one message per day. Note which ones follow the `feat(week-01):` style.
2. Staged versus unstaged. Raise `replicas` in `phase-01-foundations/week-01/web/deployment.yaml`, then watch the change move through the three places:
   ```bash
   git diff
   git add phase-01-foundations/week-01/web/deployment.yaml
   git diff                 # empty: nothing unstaged
   git diff --staged        # the change you are about to commit
   ```
   Now make a second, different edit to the same file and run `git diff` and `git diff --staged` again. One file is in both lists.
3. Undo, carefully. Unstage the file, then discard the edits:
   ```bash
   git restore --staged phase-01-foundations/week-01/web/deployment.yaml
   git diff                 # both edits, now unstaged
   git restore phase-01-foundations/week-01/web/deployment.yaml
   git status               # clean: both edits are gone for good
   ```
   Then bring back an old version of a file from history without moving any branch: run `git restore --source=HEAD~3 -- phase-01-foundations/week-01/web/`, read `git status` and `git diff`, and put it back with `git restore -- phase-01-foundations/week-01/web/`.
4. Fix your last commit before pushing. Make a small note in `notes/week-01.md` and commit it with a deliberate typo in the message, then repair it:
   ```bash
   echo "- git: status, diff, restore" >> notes/week-01.md
   git commit -am "notes: week 1 gitt notes"
   git commit --amend -m "notes: week 1 git notes"
   echo "- everyday git practised" >> notes/week-01.md
   git commit -a --amend --no-edit          # fold a forgotten change into the same commit
   git log --oneline -3
   ```
5. Park work with stash. Start an edit, shelve it, check the tree is clean, and bring it back:
   ```bash
   echo "# half-done idea" >> notes/week-01.md
   git stash push -m "half-done idea"
   git status               # clean again
   git stash list
   git stash pop
   git restore notes/week-01.md
   ```
6. Push, and break it on purpose. Push your note commit, then amend it and try to push again:
   ```bash
   git push
   git commit --amend -m "notes: week 1 git notes, rewritten"
   git push
   ```
   The second push is rejected, because you rewrote a commit that the remote already has. Recover using the solution below, without force-pushing.
7. Finish with a real commit: add one more line to `notes/week-01.md`, then:
   ```bash
   git add notes && git commit -m "notes: everyday git practice" && git push
   ```

:::details Stuck? Reference solution for step 6
The remote has the original commit and your local branch now has a different one with the same parent, so the histories have diverged and git refuses a plain push. Do not use `--force` on `main`. Because the amend only changed the message, nothing is lost by throwing the amended commit away and going back to what the remote has:
```bash
git status                       # "have diverged"
git reset --hard origin/main     # discards the amended commit; safe here because the original is on the remote
git log --oneline -3
```
If the amend had also changed file contents, run `git reflog`, find the amended commit, and use `git cherry-pick <sha>` to bring its changes back as a new commit before you reset. Force-pushing (`--force-with-lease`) is only for your own short-lived branch that nobody else uses.
:::

### Check yourself
- You edited a file, ran `git add`, then edited it again. What do `git diff` and `git diff --staged` each show?
- What is the difference between `git restore file` and `git restore --staged file`, and which one can lose work?
- Why is `git commit --amend` fine before a push but a problem after it?

Docs: grec gstash gbook

## Day 2: Branch, merge, tag, revert
Goal: Use the git operations you'll rely on every week, on real manifests, until they are muscle memory.

### Learn (20 min)
- A branch is a movable pointer to a commit. `git switch -c name` creates one and moves you onto it; commits then advance that pointer only.
- A merge joins two lines of history. If `main` hasn't moved, git fast-forwards; otherwise it makes a merge commit with two parents. A pull request is the same merge, done through your git host so there is a written record.
- An annotated tag (`git tag -a`) is a permanent named pointer with a message. You'll tag every phase gate so you can always rebuild what passed.
- `git revert <sha>` creates a new commit that undoes an old one. History stays intact, which is why it is the safe way to undo anything already pushed.
- **How to learn this:**
  - **Anchor:** A branch is a movable pointer, a merge joins histories, and `revert` adds a new commit instead of rewriting.
  - **Break it:** Change the same line on two branches and resolve the conflict. Revert a commit you have already pushed and read the new log.
  - **Recall:** List the commands for branch, commit, push, pull request, merge and tag without checking.
  - **Log in `notes/mistakes.md`:** Any lost work, detached HEAD or confusing merge, plus how you got out.
  - **Next:** Day 3 uses a trail of small commits like these to bisect a break.
- **Tutorial (optional):** [Learn Git Branching](https://learngitbranching.js.org/). Go to: Introduction Sequence. Why: a visual, interactive way to see branches and merges move, with no repo at risk. About 30 min.

### Do
1. Start the week's branch:
   ```bash
   cd ~/k8s-lab
   git switch -c phase-01/week-02-tools
   ```
2. Change something real: in your week 1 web Deployment, raise `replicas` to 3. Apply it, check the pods, then commit:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl get pods -l app=web
   git commit -am "feat: run three web replicas"
   ```
3. Read history three ways and notice what each shows:
   ```bash
   git log --oneline --graph --all
   git show HEAD
   git diff main..HEAD
   ```
4. Simulate a fix on `main` while your branch is open, then merge `main` into your branch to pick it up:
   ```bash
   git switch main
   echo "- Rebuild: see README" >> notes/week-01.md
   git commit -am "notes: rebuild pointer"
   git switch phase-01/week-02-tools
   git merge main
   git log --oneline --graph --all
   ```
5. Make a bad change on purpose: set the image to `nginx:does-not-exist`, apply it, commit it, and watch the rollout stall with `kubectl rollout status deploy/web --timeout=30s`.
6. Undo it the shared-history way, then re-apply from git:
   ```bash
   git log --oneline -3
   git revert --no-edit HEAD
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl rollout status deploy/web
   ```
7. Practise tags on a throwaway name, then delete it so the real gate tag is still free:
   ```bash
   git tag -a practice-tag -m "practice"
   git show practice-tag --stat
   git tag -d practice-tag
   ```
8. Push the branch: `git push -u origin phase-01/week-02-tools`.

### Check yourself
- After `git revert`, how many commits does the bad change leave in history, and why is that a feature?
- When does `git merge` create a merge commit, and when does it fast-forward?
- Why tag a gate instead of just remembering the commit hash?

Docs: gbr gmerge gtag grevert

## Day 3: Find the breaking commit with bisect
Goal: Use `git bisect` to find which of many commits broke a deployment, by hand and then automatically.

### Learn (15 min)
- `git bisect` is a binary search through history. You mark one commit good and one bad; git checks out the midpoint and you test it. Each answer halves the range, so 64 commits take about 6 tests.
- `git bisect run <script>` automates it. The script's exit code is the verdict: 0 means good, 1 to 127 (except 125) means bad, and 125 means "can't test this one, skip it".
- Small commits make bisect precise. One giant commit tells you only that "something in here" broke it.
- **How to learn this:**
  - **Anchor:** Bisect is a binary search over commits, and the check script's exit code is the verdict.
  - **Break it:** Make the script return 125 on a commit you cannot test, and see bisect skip it. Put the bad change in the middle of a long history.
  - **Recall:** State how many tests 100 commits need (about 7) and what exit codes 0, 1 and 125 mean.
  - **Log in `notes/mistakes.md`:** The commit bisect found and whether it was the one you expected.
  - **Next:** Day 4 is about speed with `kubectl`, which makes the check scripts quicker to write.
- **Tutorial (optional):** [Git - Debugging with Git](https://git-scm.com/book/en/v2/Git-Tools-Debugging-with-Git). Go to: Binary Search. Why: the Pro Git explanation of how bisect halves the history, as a second description of the same idea. About 10 min.

### Do
1. Make a scratch branch with a run of small commits, one of which quietly breaks the readiness probe:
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
2. If your Deployment has no `readinessProbe` with `path: /`, add one first (see the day 5 solution in week 1) so step 1 has something to break.
3. Write a test script that deploys the current checkout and reports good or bad:
   ```bash
   cat > drills/check-web.sh <<'EOF'
   #!/bin/bash
   # exit 0 if the web Deployment becomes ready, 1 if not
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml >/dev/null
   kubectl rollout status deploy/web --timeout=60s >/dev/null 2>&1
   EOF
   chmod +x drills/check-web.sh
   ```
4. Bisect by hand first, so you see each step. Run the script at each midpoint and answer good or bad:
   ```bash
   git bisect start
   git bisect bad HEAD
   git bisect good HEAD~8
   ./drills/check-web.sh && git bisect good || git bisect bad
   # repeat the line above until git prints "is the first bad commit"
   git bisect reset
   ```
5. Now let git drive: `git bisect start HEAD HEAD~8 && git bisect run ./drills/check-web.sh`, then `git bisect reset`. Note that the script itself is untracked, so it stays put while git checks out old commits.
6. Clean up: switch back to your week branch, delete the scratch branch with `git branch -D scratch/bisect`, and re-apply the good Deployment.
7. Commit the check script on your week branch: `git add drills/check-web.sh && git commit -m "drill: rollout check script for bisect"`.

### Check yourself
- Bisecting 200 commits takes roughly how many tests?
- What should your script return for a commit that doesn't build at all, and why?
- Why does `git bisect reset` matter before you carry on working?

Docs: gbisect gbook

## Day 4: kubectl at speed
Goal: Generate any common manifest in seconds, find any field's documentation from the terminal, and pull exactly the data you need out of the API.

### Learn (20 min)
- Imperative commands (`kubectl create`, `run`, `expose`) are fast but leave no file. Adding `--dry-run=client -o yaml` turns them into manifest generators: the object is built locally and printed, not sent.
- `kubectl explain` reads the API schema from your cluster, so it is always correct for your version. `--recursive` shows the whole tree of a field.
- Output formats: `-o wide` adds columns, `-o yaml` shows everything, `-o jsonpath` and `-o custom-columns` extract fields, and `--sort-by` orders by any field path.
- Short names save typing: `po`, `deploy`, `svc`, `cm`, `ns`, `no`, `pv`, `pvc`, `sa`, `ing`, `netpol`. `kubectl api-resources` lists them all.
- **How to learn this:**
  - **Anchor:** `--dry-run=client -o yaml` turns any imperative command into a generator, and `explain` plus `jsonpath` find any field.
  - **Break it:** Run `kubectl explain` on a wrong path and `-o jsonpath` with a bad index, and read the errors until you can predict them.
  - **Recall:** Generate a Deployment, Service and ConfigMap manifest in under two minutes with no docs open.
  - **Log in `notes/mistakes.md`:** The command you had to look up most, with the correct form.
  - **Next:** Day 5 makes you quick at editing the YAML you have just generated.
- **Tutorial (optional):** [kubectl Quick Reference](https://kubernetes.io/docs/reference/kubectl/quick-reference/). Go to: Viewing and finding resources, then Updating resources. Why: a compact list of speed patterns to pick extra shortcuts from. About 15 min.

### Do
1. Put the speed setup in your shell for good:
   ```bash
   cat >> ~/.bashrc <<'EOF'
   alias k=kubectl
   complete -o default -F __start_kubectl k
   export do="--dry-run=client -o yaml"
   export now="--force --grace-period=0"
   EOF
   source ~/.bashrc
   ```
2. Generate one manifest of each common kind into a scratch folder, and read each one:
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
   ```
3. Notice two things in step 2. First, every flag (including `$do`) comes before `--`, because everything after `--` becomes the container command: try `k create job bad --image=busybox:stable -- date $do` and read the `command` it would create. Second, `k expose` reads an existing object from the API, so it only works once the Deployment exists; `k create service` doesn't need one.
4. Explore the schema without leaving the terminal:
   ```bash
   k explain deployment.spec.strategy
   k explain pod.spec.containers.resources --recursive
   k explain ingress.spec.rules.http.paths
   k api-resources | less
   ```
5. Extract data precisely:
   ```bash
   k get pods -A -o wide --sort-by=.metadata.creationTimestamp
   k get pods -A -o jsonpath='{range .items[*]}{.metadata.namespace}{"\t"}{.metadata.name}{"\t"}{.spec.nodeName}{"\n"}{end}'
   k get deploy -A -o custom-columns=NS:.metadata.namespace,NAME:.metadata.name,IMAGE:.spec.template.spec.containers[0].image
   k get nodes -o jsonpath='{.items[0].status.allocatable}'
   ```
6. Time yourself: create a Deployment called `drill` with image `nginx:stable`, 2 replicas, a container port of 80, and a label `tier=front`, then expose it on port 8080. Target: under 90 seconds, verified with `k get deploy,svc,ep`.
7. Clean up with `k delete deploy,svc drill`. Run `git status --ignored` and confirm `api-secret.yaml` is ignored by the `*-secret.yaml` rule, then commit the rest: `git add . && git commit -m "drill: generated manifests and kubectl speed setup"`.

:::details Stuck? Reference solution for step 6
```bash
k create deployment drill --image=nginx:stable --replicas=2 --port=80 $do > drill.yaml
# add the label under metadata.labels and spec.template.metadata.labels
# (keep app: drill in the selector), then:
k apply -f drill.yaml
k expose deployment drill --port=8080 --target-port=80
k get deploy,svc,ep -l app=drill
```
:::

### Check yourself
- Why does `k create job once --image=busybox -- date $do` not do what you meant?
- Where does `kubectl explain` get its information from, and why does that matter in an exam?
- Write a jsonpath expression that prints every container image in the `kube-system` namespace.

Docs: qref compl jsonpath kexplain kconv

## Day 5: A terminal editor for YAML, and Helm basics
Goal: Edit YAML quickly in vim without breaking indentation, then install, upgrade and roll back a Helm release.

### Learn (25 min)
- YAML indentation is structure, and tabs are illegal. A vimrc that expands tabs to two spaces and keeps indentation removes most exam typos.
- `kubectl edit` opens the live object in `$KUBE_EDITOR` or `$EDITOR`. If your edit is invalid, kubectl refuses it and saves a copy in `/tmp` so you don't lose the work.
- Helm packages a set of templated manifests as a chart. `helm install` renders the templates with your values and applies them as a release; each upgrade becomes a numbered revision you can roll back to.
- `helm template` renders without installing, which is the best way to see what a chart will actually create.
- **How to learn this:**
  - **Anchor:** YAML indentation is structure, and a Helm release is a rendered chart plus a numbered revision.
  - **Break it:** Put a tab into a manifest and read the parse error. Upgrade with a bad value, then `helm rollback` and check `helm history`.
  - **Recall:** List the Helm commands for install, upgrade, rollback, list, template and uninstall from memory.
  - **Log in `notes/mistakes.md`:** Each editing slip (indent, tab, wrong key) and the error it produced.
  - **Next:** Day 6 shows Kustomize, which reaches the same goal without templates.
- **Tutorial (optional):** [Quickstart Guide](https://helm.sh/docs/intro/quickstart/). Go to: Install a Chart from an OCI Registry, then Learn About Releases. Why: the official short tour of install, release and uninstall. About 15 min.

### Do
1. Set up vim for YAML:
   ```bash
   sudo dnf install -y vim-enhanced
   cat >> ~/.vimrc <<'EOF'
   set expandtab tabstop=2 shiftwidth=2 softtabstop=2 autoindent
   set number ruler
   syntax on
   EOF
   echo 'export EDITOR=vim KUBE_EDITOR=vim' >> ~/.bashrc
   ```
2. Practise the moves you'll use most, on a copy of a manifest: `>>` and `<<` to shift a line, `V` then `j` then `>` to shift a block, `dd` and `p` to move lines, `yy` to copy, `:set paste` before pasting from the browser, `u` to undo, and `/image` to search.
3. Break it on purpose: insert a real tab character before a field (in insert mode press `Ctrl+V` then `Tab`), save, and run `kubectl apply --dry-run=server -f file.yaml`. Read the error, then fix it with `:retab`.
4. Edit a live object: `k edit deploy web`, change `replicas`, save and quit, and confirm with `k get deploy web`. Then try an invalid edit (a string where a number belongs) and find the saved copy in `/tmp`.
5. Install Helm and look at a chart before installing it:
   ```bash
   curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
   helm version
   helm repo add podinfo https://stefanprodan.github.io/podinfo
   helm repo update
   helm search repo podinfo
   helm show values podinfo/podinfo | less
   helm template demo podinfo/podinfo --set replicaCount=2 | less
   ```
6. Install, upgrade and roll back:
   ```bash
   helm install demo podinfo/podinfo -n demo --create-namespace
   helm upgrade demo podinfo/podinfo -n demo --set replicaCount=2 --set ui.message="hello from helm"
   helm history demo -n demo
   helm rollback demo 1 -n demo
   helm get values demo -n demo --all | head -20
   ```
7. Keep your settings as a file rather than flags, so they can live in git: write `apps/podinfo/values.yaml` with `replicaCount: 2` and a `ui.message`, then run `helm upgrade --install demo podinfo/podinfo -n demo -f apps/podinfo/values.yaml`.
8. Commit: `git add apps/podinfo && git commit -m "feat: podinfo values for helm"`. Your vimrc stays in your home directory; copy it into `notes/vimrc` if you want a record of it.

:::note
Helm 4 may be the current major version by the time you read this. The commands above are the same in both; check the Helm docs for the version the install script gives you.
:::

### Check yourself
- What is the difference between `helm template` and `helm install --dry-run`?
- Where does Helm keep its release history, and what does `helm rollback` actually change?
- What happens if you save an invalid edit in `kubectl edit`?

Docs: helm helmusing helmcheat vimdocs

## Day 6 (weekend): Kustomize, then the phase 1 gate
Goal: Restructure your web app into a Kustomize base and overlay, wipe K3s, and rebuild everything from the repo with no manual fixes. Allow about 3 hours.

### Learn (25 min)
- Kustomize reads a `kustomization.yaml` that lists resources and transforms them: set a namespace, add labels, change image tags, and apply patches. It never uses templates, so the base stays plain, valid YAML.
- A base holds the shared manifests. An overlay points at the base and adds only what differs for one cluster. Later you'll have `overlays/lab-k3s` and `overlays/lab-kubeadm` for the same app.
- `configMapGenerator` builds a ConfigMap from files or literals and appends a hash of the content to its name. When the content changes, the name changes, so the Deployment rolls automatically.
- `kubectl kustomize dir` prints the result and `kubectl apply -k dir` applies it. Always preview before you apply.
- **How to learn this:**
  - **Anchor:** A base is plain YAML shared by all clusters; an overlay patches only what differs; generators add a content hash to names.
  - **Break it:** Change the `configMapGenerator` input and watch the name hash change and the pods roll. Preview with `kubectl kustomize` before every apply.
  - **Recall:** Write a `kustomization.yaml` with a namespace, an image change and one patch from memory.
  - **Log in `notes/mistakes.md`:** Every manual fix the rebuild needed; each is a gap to close before the gate.
  - **Next:** Phase 2 starts with Deployments in depth, using the repo habit you have just built.
- **Tutorial (optional):** [Declarative Management of Kubernetes Objects Using Kustomize](https://kubernetes.io/docs/tasks/manage-kubernetes-objects/kustomization/). Go to: Bases and Overlays. Why: the official worked examples of generators and overlays, with more variations than the day's lab. About 20 min.

### Do
1. Create the structure for the web app and move its manifests into the base:
   ```bash
   cd ~/k8s-lab
   mkdir -p apps/web/base apps/web/overlays/lab-k3s
   cp phase-01-foundations/week-01/web/{deployment,service,ingress}.yaml apps/web/base/
   cp phase-01-foundations/week-01/web/index.html apps/web/base/ 2>/dev/null || echo '<h1>web</h1>' > apps/web/base/index.html
   ```
2. Write `apps/web/base/kustomization.yaml`: list the three resources, add the common label `app.kubernetes.io/part-of: k8s-lab`, and generate the `web-html` ConfigMap from `index.html`. Make sure the Deployment mounts a ConfigMap named `web-html`.
3. Write `apps/web/overlays/lab-k3s/kustomization.yaml`: point at `../../base`, set namespace `web`, add a `namespace.yaml`, set 2 replicas, and pin the nginx image tag with an `images:` entry.
4. Preview, apply and test:
   ```bash
   kubectl kustomize apps/web/overlays/lab-k3s | less
   kubectl apply -k apps/web/overlays/lab-k3s
   kubectl -n web get all,cm,ing
   curl -s -H 'Host: web.lab.test' http://127.0.0.1/ | head
   ```
5. Change `index.html`, re-apply, and watch the ConfigMap name change and the pods roll: `kubectl -n web get cm,rs`.
6. Commit and push: `git add apps/web && git commit -m "feat: web app as kustomize base and lab-k3s overlay" && git push`.
7. The gate. Uninstall K3s, reinstall it, and redeploy from a fresh clone, timing the whole run. Don't open any file you didn't commit:
   ```bash
   sudo /usr/local/bin/k3s-uninstall.sh
   curl -sfL https://get.k3s.io | sudo sh -
   mkdir -p ~/.kube && sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config && sudo chown $USER ~/.kube/config
   kubectl get nodes
   cd /tmp && git clone git@github.com:you/k8s-lab.git && cd k8s-lab
   git switch phase-01/week-02-tools
   kubectl apply -k apps/web/overlays/lab-k3s
   kubectl -n web rollout status deploy/web
   curl -s -H 'Host: web.lab.test' http://127.0.0.1/ | head
   ```
8. If anything needed a manual fix, write it down in `notes/mistakes.md`, fix the repo, and run the gate again.
9. Write `notes/week-02.md` (what you learned, the rebuild time, mistakes), commit it, open a pull request from `phase-01/week-02-tools` to `main` with what you learned in the description, merge it, and tag the merge:
   ```bash
   git add notes && git commit -m "notes: week 2 and phase 1 gate" && git push
   # open and merge the PR in the web UI, or with the GitHub CLI:
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-01-complete -m "Phase 1 gate: rebuilt lab-k3s from git"
   git push origin phase-01-complete
   ```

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
:::

### Check yourself
- Why does `configMapGenerator` add a hash suffix, and what would go wrong without it?
- What belongs in a base, and what belongs in an overlay?
- Your rebuild needed one manual `kubectl create secret`. Does the gate pass? What would you change?

Docs: kust kustref k3sun gtag
