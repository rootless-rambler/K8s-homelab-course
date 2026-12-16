---
week: 30
phase: 7
title: Disaster recovery
short: Disaster recovery
cluster: lab-k3s and lab-kubeadm
branch: phase-07/week-30-dr
summary: Wipe both clusters and rebuild them using only the repo and a short written procedure. Then break production on purpose with a bad commit and roll it back with `git revert`.
lede: This week tests everything from the first seven phases. You write one short rebuild procedure, wipe lab-k3s and lab-kubeadm completely, and bring both back from the repo and your backed-up keys. Then you push a bad change through the whole pipeline, watch it break the cluster, and roll it back with `git revert`. The README becomes your portfolio piece.
links: grevert boot fluxboot etcdrecovery
---
"Production" this week means whatever runs on your clusters from `main`. The gate: "Both clusters come back from the repo with one documented procedure, and a `git revert` rolls back a bad change. Tag `phase-07-complete` and write up the whole procedure in the README, because that is your portfolio piece."

### What you'll have by Sunday
- `README.md` with a rebuild procedure for both clusters that someone else could follow.
- Timed, successful rebuilds of lab-k3s and lab-kubeadm from nothing.
- A recorded bad-commit incident and its `git revert`, and the tag `phase-07-complete`.

## Day 1: Write the procedure and check the inputs
Goal: Write the rebuild procedure for both clusters, and check that every script, key and backup it depends on exists before you destroy anything.

### Learn (25 min)
- Disaster recovery has two halves: configuration (what should run) and data (what the apps stored). Git and GitOps cover the first. Data needs backups: etcd snapshots, database dumps, copies of VM disks. A rebuilt cluster with empty databases is only half recovered.
- A good procedure is short, ordered, and has a check after each step. Each step is a command or script from the repo, not a paragraph of instructions.
- The inputs that aren't in git are the risk: the Sealed Secrets key, the age keys, GitHub access, the Rocky host itself and its NFS export. List them, and know where each one is.
- Rebuild order follows dependencies: host services (NFS, libvirt), the cluster, the secrets decryption keys, the GitOps tool, then everything else through GitOps.

- **How to learn this:**
  - Anchor: Disaster recovery has two halves: configuration (git) and data (backups). The procedure is a list of commands with checks.
  - Inspect or break: Run `bash -n` on every script and open each key backup; anything that fails here would fail at 2am.
  - Recall: List every rebuild input that is not in git and where it lives, without notes.
  - Log: each missing input or unclear step in `notes/mistakes.md`.
  - Next: Day 2 executes the lab-k3s half of the procedure.

### Do
1. Start the branch and gather what earlier weeks produced:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-07/week-30-dr
   ls infra/ clusters/*/ ci/
   cat notes/rebuild.md notes/ownership.md
   ```
2. Write a "Rebuild" section in `README.md` with two numbered procedures. lab-k3s: host firewall and NFS (from `infra/host-nfs.md`), K3s install, kubeconfig and context name, restore the Sealed Secrets key, install Argo CD from the pinned manifest, apply the sealed repo credential, apply the root Application, restore data. lab-kubeadm: `infra/build-lab-kubeadm.sh` with `HA=1`, MetalLB, the NFS CSI driver, Gateway API CRDs and Istio `install.sh`, the `sops-age` Secret, `flux bootstrap`, restore data.
3. Check every input exists: each script runs with `--help` or `bash -n`, the pinned manifests are present, and the key backups open:
   ```bash
   for s in infra/*.sh clusters/*/*/install.sh; do bash -n "$s" && echo "ok $s"; done
   ls -l ~/sealed-secrets-key-backup.yaml ~/.config/sops/age/*.txt
   gh auth status
   ```
4. Anything installed by hand that the procedure doesn't cover (for example the NFS CSI driver or Envoy Gateway on lab-k3s from weeks 5 and 6) either becomes an Argo CD Application in `lab-infra`, a step in the procedure, or is dropped. Update `notes/ownership.md`.
5. Take data backups the procedure will restore, and store them outside the clusters:
   ```bash
   mkdir -p ~/dr-backup
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo -u postgres pg_dump app' > ~/dr-backup/app.sql
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo tar -C /data --exclude=pgsql -czf - .' > ~/dr-backup/rocky1-data.tgz
   ssh cp1 'sudo ls -t /var/backups/etcd/ | head -3'
   ```
   Use the paths from your week 9 etcd timer. You won't restore etcd into a rebuilt cluster (GitOps recreates the objects), but note why it's still worth keeping.
6. Break it on purpose: move a key backup aside (`mv ~/sealed-secrets-key-backup.yaml{,.moved}`), rerun the input check from step 3 and note which README step would now fail. Move it back.
7. Commit: `git add . && git commit -m "notes: rebuild procedure draft"`.

:::details Stuck? Reference README skeleton
```markdown
## Rebuild lab-k3s
1. Host prerequisites (NFS, firewall). Check: `showmount -e localhost`
2. Install K3s. Check: `kubectl get nodes`
3. Restore the sealing key and controller. Check: `kubectl -n kube-system rollout status deploy/sealed-secrets-controller`
4. Install Argo CD, apply the credential and root. Check: `argocd app list`
5. Restore data. Check: row count in the app
```
Every step is a command with a check.
:::

### Check yourself
- Which inputs to the rebuild are not in git, and where is each one?
- Which data would be lost if you rebuilt today without today's backups?
- Why restore the Sealed Secrets key before Argo CD syncs, not after?

Docs: boot etcdrecovery sealed

## Day 2: Wipe and rebuild lab-k3s
Goal: Uninstall K3s completely and bring lab-k3s back with only the procedure, timing each step.

### Learn (15 min)
- `k3s-uninstall.sh` removes K3s, its data and its containers. PVs on the NFS server are not deleted by an uninstall, but the rebuilt cluster creates new volumes, so restoring data is a separate step.
- With the sealing key restored first, the controller decrypts the SealedSecrets that Argo CD applies, and the apps start with their real credentials. Without it, the controller makes a new key and your SealedSecrets stay sealed.
- There's one bootstrap loop to break by hand: Argo CD needs the repo credential to read the repo, the credential is a SealedSecret, and the controller that decrypts it is itself an Argo CD Application. Starting the controller by hand once breaks the loop. After that, sync waves bring the rest up in order: KubeVirt, CDI, then the VMs and apps.

- **How to learn this:**
  - Anchor: The rebuild order follows dependencies: cluster, sealing key, controller, Argo CD, credential, root, then data.
  - Inspect or break: Time each step; run `argocd app list` and `kubectl get vm -A` against your before-record.
  - Recall: Explain why the sealing key must be restored before Argo CD syncs.
  - Log: every improvisation and the README fix it caused.
  - Next: Day 3 runs the lab-kubeadm half, which starts from VMs.

### Do
1. Record what runs now (`kubectl --context lab-k3s get applications -n argocd`, `kubectl get vm -A`), then wipe:
   ```bash
   sudo /usr/local/bin/k3s-uninstall.sh
   ls /var/lib/rancher 2>/dev/null; ip link | grep -E 'cni0|flannel' || echo clean
   ```
2. Start a timer and follow the README, step by step, without improvising. Install K3s, rename the context to `lab-k3s`, and check the node:
   ```bash
   curl -sfL https://get.k3s.io | sudo sh -
   mkdir -p ~/.kube && sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/k3s.yaml && sudo chown $USER ~/.kube/k3s.yaml
   # merge into ~/.kube/config as in week 7, then:
   kubectl config use-context lab-k3s && kubectl get nodes
   ```
3. Restore the sealing key, start the Sealed Secrets controller by hand (Argo CD can't install it yet, because it can't read your private repo until the sealed repo credential is decrypted), then install Argo CD, the credential and the root:
   ```bash
   kubectl apply -f ~/sealed-secrets-key-backup.yaml
   helm repo add sealed-secrets https://bitnami.github.io/sealed-secrets
   helm template sealed-secrets-controller sealed-secrets/sealed-secrets -n kube-system --version 2.22.0 | kubectl apply -n kube-system -f -
   kubectl -n kube-system rollout status deploy/sealed-secrets-controller
   kubectl create namespace argocd
   kubectl apply -n argocd --server-side --force-conflicts -f clusters/lab-k3s/argocd/install.yaml
   kubectl -n argocd rollout status deploy/argocd-server
   kubectl apply -f clusters/lab-k3s/argocd/repo-credential.sealed.yaml
   kubectl -n argocd get secret -l argocd.argoproj.io/secret-type=repository
   kubectl apply -f clusters/lab-k3s/argocd/root.yaml
   argocd app list
   ```
   Use the chart version pinned in your `sealed-secrets` Application. `helm template` leaves no Helm release behind, so Argo CD simply adopts the controller when it syncs.
4. Wait until every Application is Synced and Healthy and rocky1 is running. Restore the data from Day 1:
   ```bash
   virtctl -n vms scp -i ~/.ssh/id_ed25519 ~/dr-backup/app.sql lab@vm/rocky1:/tmp/
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo -u postgres psql app < /tmp/app.sql'
   ```
   (Run `pg-setup.sh` first if the database server isn't set up on the fresh root disk.)
5. Check the result against your record from step 1: apps, VMs, Ingress hostnames, the `notes` app's row count. Write each step's time and every place you had to improvise in `notes/week-30.md`.
6. Break it on purpose (on this rebuild, before step 3 finishes if you can): apply `root.yaml` before the sealed repo credential. Read the `ComparisonError` in `argocd app list`, then apply the credential and watch the Applications recover without further action.
7. Fix the README and scripts wherever you improvised, and commit: `git add . && git commit -m "fix: lab-k3s rebuild procedure"`.

:::details Stuck? Reference timing record
Record `step, start, end, check passed, improvised?` for K3s install, key restore, Argo CD, credential and root, all Applications Healthy, data restore. Expected result: every Application Synced and Healthy, the VM running and the page serving.
:::

### Check yourself
- How long did lab-k3s take from uninstall to all Applications Healthy?
- Where did you have to improvise, and what did you change so you won't next time?
- What happened to the old volumes on the NFS server?

Docs: k3sun argo sealed

## Day 3: Wipe and rebuild lab-kubeadm
Goal: Destroy lab-kubeadm's VMs and rebuild the HA cluster, Istio and everything Flux manages from the repo.

### Learn (15 min)
- lab-kubeadm's rebuild is longer because it starts from VMs: create them, prepare nodes, `kubeadm init` behind HAProxy, join control planes and workers, Calico, then the add-ons the cluster needs before GitOps (storage, MetalLB, Gateway API CRDs, Istio charts).
- `flux bootstrap` is safe to run again against the same repo and path: it installs the controllers, finds its own manifests already in git, and reconciles. Create the `sops-age` Secret first, so encrypted files decrypt on the first pass.
- Istio's charts stay outside Flux by design (week 28), so `install.sh` must run before Flux applies Bookinfo and the mesh configuration.

- **How to learn this:**
  - Anchor: `flux bootstrap` is re-runnable, and `sops-age` must exist before the first reconcile so encrypted files decrypt first time.
  - Inspect or break: Run `flux get kustomizations --watch`, `istioctl version` and the drills; compare with your recorded state.
  - Recall: State from memory what must exist before Flux can apply Bookinfo, and why it is outside Flux.
  - Log: slow or manual steps as candidates for scripting.
  - Next: Day 4 deliberately breaks what you just rebuilt.

### Do
1. Record the state (`flux get kustomizations`, `istioctl version`, `kubectl get nodes`), then destroy all lab-kubeadm VMs with your script:
   ```bash
   for vm in worker2 worker1 cp3 cp2 cp1 lb1; do infra/destroy-vm.sh $vm; done
   sudo virsh list --all
   ```
2. Start a timer and rebuild the cluster: `HA=1 K8S_MINOR=v1.36 CALICO=<version> infra/build-lab-kubeadm.sh`, then `infra/verify.sh`. Use the Kubernetes version you upgraded to in week 10, and check the KubeVirt support matrix if you plan to reinstall it here.
3. Add the pre-GitOps layer in the README's order: the NFS CSI driver and default StorageClass, MetalLB and its pool, Gateway API CRDs, then Istio:
   ```bash
   kubectl apply -f clusters/lab-kubeadm/metallb/pool.yaml      # after installing MetalLB as in week 16
   clusters/lab-kubeadm/istio/install.sh
   istioctl version && kubectl -n istio-system get pods
   ```
4. Restore the age key and bootstrap Flux:
   ```bash
   kubectl create namespace flux-system
   kubectl -n flux-system create secret generic sops-age --from-file=age.agekey=$HOME/.config/sops/age/lab-kubeadm.txt
   read -rs GITHUB_TOKEN && export GITHUB_TOKEN
   flux bootstrap github --owner=$(gh api user -q .login) --repository=k8s-lab --branch=main --path=clusters/lab-kubeadm/flux --personal
   unset GITHUB_TOKEN
   flux get kustomizations --watch
   ```
5. Check the result: Bookinfo through the gateway, `drills/istio/matrix.sh`, `drills/istio/split.sh`, the web overlay on its own Gateway, and the decrypted `web-token`. Record times in `notes/week-30.md`.
6. Break it on purpose: on a spare run, bootstrap Flux before creating `sops-age`. Read the decryption error in `flux get kustomizations web`, create the Secret, then run `flux reconcile kustomization web --with-source`.
7. Fix the README and scripts wherever you improvised, and commit: `git add . && git commit -m "fix: lab-kubeadm rebuild procedure"`.

:::details Stuck? Reference timing record
Record the same columns for VM creation, `kubeadm init`, joins, Calico, add-ons, Istio, `flux bootstrap` and the drills. The usual slowest parts are node preparation and image pulls; scripting the add-on order is the next improvement.
:::

### Check yourself
- Which part of the lab-kubeadm rebuild took longest, and could it be scripted further?
- Why must `sops-age` exist before Flux's first reconcile?
- What did you have to install before Flux could apply Bookinfo, and why isn't it in Flux?

Docs: fluxboot fluxsops kinit

## Day 4: Break production with a bad commit, and revert it
Goal: Merge a change that passes every check but breaks the cluster, see it roll out, and roll it back with `git revert`, on both clusters.

### Learn (20 min)
- Validation catches invalid manifests, not wrong ones. A valid change with a bad image tag, a wrong port or a too-strict NetworkPolicy passes CI and GitOps applies it faithfully.
- `git revert <sha>` makes a new commit that undoes an old one. History stays intact and the rollback goes through the same review and sync path as any change. `git reset` and force-pushing rewrite shared history and are the wrong tool here.
- Argo CD's own rollback (`argocd app rollback`) only works with automated sync off, and the next sync would undo it anyway, because git still holds the bad change. With GitOps, the rollback is a commit.
- Measure time to recovery: when the bad change merged, when you noticed, when the revert merged, when the cluster was healthy again.

- **How to learn this:**
  - Anchor: Validation catches invalid changes, not wrong ones, so a rollback has to be one commit away.
  - Inspect or break: Use `git log --oneline --merges -3`, `git revert -m 1 <sha>`, `argocd app get web --refresh` and `flux get kustomizations web`.
  - Recall: Explain why `git revert` rather than `git reset` or `argocd app rollback`.
  - Log: Write a short post-incident note per incident in `notes/mistakes.md`.
  - Next: Day 5 reruns the rebuild with only the README to prove it stands alone.
- **Tutorial (optional):** [How to Revert a Commit in Git?](https://www.atlassian.com/git/tutorials/undoing-changes/git-revert). Go to: "How it works" and "Resetting vs. reverting". Why: it explains with diagrams why revert is the safe rollback on a shared branch and reset is not. About 10 min.

### Do
1. Write the bad change on a branch: in `apps/web/base`, change the container port and the Service's `targetPort` to different values, and set the image to a tag that doesn't exist. Check it passes `ci/validate.sh`.
2. Open a pull request, watch CI pass, merge it, and note the time. Then watch both clusters:
   ```bash
   argocd app get web --refresh          # lab-k3s: Degraded or Progressing forever
   flux get kustomizations web           # lab-kubeadm
   kubectl --context lab-k3s -n web get pods
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: web.lab.test' http://<lab-k3s host IP>/
   ```
3. Roll back with `git revert`, through a pull request, and note the times:
   ```bash
   git switch main && git pull
   git log --oneline --merges -3                 # find the bad pull request's merge commit
   BAD=<sha of that merge commit>
   git switch -c fix/revert-web
   git revert --no-edit -m 1 $BAD                # -m 1: keep main's side of the merge
   git push -u origin fix/revert-web && gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   ```
4. Watch both clusters recover. On lab-kubeadm, run `flux reconcile kustomization web --with-source` if you don't want to wait for the interval. Check the web page on both clusters.
5. Do a second, subtler incident: a NetworkPolicy change in `apps/vms/netpol` that drops the Traefik rule. Merge it, notice it only through the symptom (rocky1's page times out), find the cause with `git log -p apps/vms/netpol`, and revert it. Write both incidents up in `notes/week-30.md` as short post-incident notes: what changed, impact, detection, time to recover, and what check might have caught it.
6. Break it on purpose: the incidents above are the exercise. Also try `argocd app rollback web` while automated sync is on and read the error; this is why the rollback here is a commit.
7. Commit the notes: `git add notes && git commit -m "notes: bad commit incidents and reverts"`.

:::details Stuck? Reference incident note
```markdown
## Incident: bad web image tag
- Change: PR merged at HH:MM, image tag does not exist
- Impact: web pods ImagePullBackOff on both clusters
- Detection: noticed at HH:MM via `argocd app get web`
- Recovery: `git revert -m 1 <sha>` merged at HH:MM, healthy at HH:MM
- Prevention: a check that the tag exists in the registry
```
:::

### Check yourself
- How long did each incident last from merge to recovery, and which part was slowest?
- Why is `git revert` the right rollback here, and not `argocd app rollback` or `git reset`?
- What check could catch the NetworkPolicy mistake before merge?

Docs: grevert argoapp fluxks

## Day 5: Run the whole drill again, with only the README
Goal: Rebuild both clusters a second time following only the README, and make it good enough for someone else to use.

### Learn (10 min)
- The second run shows whether you fixed the gaps or just remembered the workarounds. Read only the README; if you need anything else, the README is wrong.
- A procedure is also judged by its checks: after each step, the reader should know whether it worked.

- **How to learn this:**
  - Anchor: A procedure is good when a stranger can follow it. The second run shows whether you fixed gaps or just remembered workarounds.
  - Inspect or break: Rebuild with only the README open; every time you reach for anything else, fix the README.
  - Recall: Say what each step's check is, without notes.
  - Log: each assumed name, variable and prerequisite.
  - Next: Day 6 turns the README into the portfolio piece and tags the gate.

### Do
1. Pick the cluster whose first rebuild needed more fixes, wipe it, and rebuild it with only the README open. Time it.
2. Add a check after every step in the README that lacks one (a command and the expected output).
3. Add a short "Recovery data" section: what is backed up, where, how often, and how to restore it (etcd snapshots, the database dump, `/data` from rocky1, the keys).
4. Ask yourself what a stranger would trip over: undefined names (`cp.lab`, `lab-k3s`), versions, the GitHub token, the host prerequisites. Fix each.
5. Break it on purpose: open a fresh terminal with no exported variables and follow the README from the top. Mark every command that fails because it assumed an environment variable, context or path, and fix the README.
6. Commit: `git add . && git commit -m "docs: rebuild procedure tested twice"`.

:::details Stuck? Reference README step with a check
```markdown
4. Install Argo CD from the pinned manifest.
   Command: `kubectl apply -n argocd --server-side --force-conflicts -f clusters/lab-k3s/argocd/install.yaml`
   Check: `kubectl -n argocd rollout status deploy/argocd-server` prints `successfully rolled out`.
```
:::

### Check yourself
- Was the second rebuild faster, and did you need anything not in the README?
- Does every step in the README have a check?
- Could a colleague rebuild your lab from the README and the keys alone?

Docs: boot fluxboot k3s

## Day 6 (weekend): Phase 7 gate, the README, and the tag
Goal: Pass the full rebuild gate, write the README as a portfolio piece, and tag `phase-07-complete`. Allow about 3 hours.

### Learn (10 min)
- Gate: "Both clusters come back from the repo with one documented procedure, and a `git revert` rolls back a bad change. Tag `phase-07-complete` and write up the whole procedure in the README, because that is your portfolio piece."
- A portfolio README shows what you built and how you think: architecture, decisions and trade-offs, how to rebuild, and what you'd do next. Short and accurate beats long.
- The CNCF's Certified GitOps Associate exam exists if you want a credential for this phase, but it's optional.

- **How to learn this:**
  - Anchor: A gate is evidence: timings, an incident record, a tag. The README says what you built and how to get it back.
  - Inspect or break: Run `git tag -l`, `argocd app list` and `flux get all -A` as the final proof.
  - Recall: Explain the whole phase in two minutes without notes.
  - Log: Write the retrospective: what to do differently and what to learn next.
  - Next: Phase 8 moves one layer down, to the VMs and network underneath.

### Do
1. Confirm the gate: both clusters were rebuilt from the README this week, and the revert incident is recorded. If either rebuild had manual fixes that aren't yet in the README, rebuild that cluster once more.
2. Finish `README.md`: an overview of the two clusters and what runs where, a simple diagram (text is fine), the repo layout, the GitOps ownership table, the secrets approach, the rebuild procedures with times, the incident write-ups, and the course's tags (`phase-01-complete` to `phase-07-complete`, `cka-passed`) as milestones.
3. Tick the gate checklist on the phase 7 page and write `notes/phase-07.md` and a course retrospective in `notes/retrospective.md`: what you'd do differently, what to learn next.
4. Merge and tag:
   ```bash
   git add . && git commit -m "docs: portfolio readme and phase 7 gate" && git push -u origin phase-07/week-30-dr
   gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-07-complete -m "Phase 7: full rebuild from git gate passed" && git push origin phase-07-complete
   git tag -l
   ```
5. Break it on purpose: create a wrong tag (`git tag phase-07-test && git push origin phase-07-test`), then remove it (`git tag -d phase-07-test && git push origin --delete phase-07-test`). You will need this when a tag lands on the wrong commit.
6. Decide what happens to the lab: keep both clusters running under GitOps, shut lab-kubeadm down to save memory (`virsh shutdown`), or keep only the repo. Whatever you choose, the README now says how to get it back. Keep lab-k3s running if you go on to phase 8: it stores the Terraform state.

:::details Stuck? Reference README outline
1. What this is, with a two-line diagram of both clusters. 2. Repo layout. 3. Ownership table. 4. Secrets approach. 5. Rebuild procedures with times. 6. Incident write-ups. 7. Milestone tags. 8. What I would do next.
:::

### Check yourself
- Can you rebuild both clusters from the README and your keys alone, and how long does each take?
- Does `git tag -l` show every phase tag and `cka-passed`?
- What's the one thing in this lab you'd show someone first?

Docs: grevert gtag cgoa
