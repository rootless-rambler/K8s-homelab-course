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

This is a test week more than a learning week, so the Learn sections are shorter and the Do sections longer. You need everything from weeks 27 to 29: Argo CD with the `root` Application on lab-k3s, Flux on lab-kubeadm, SealedSecrets and SOPS files in git, and the off-host key backups from week 29 Day 6. **You will destroy both clusters.** Don't start Day 2 until Day 1's input check passes.

### This week's git habit
- Work on `phase-07/week-30-dr`, commit at the end of every day, and merge on Day 6.
- Every time you improvise during a rebuild, fix the README or script in the same day's commit. The README is the product this week.
- Day 4's bad change and its revert go through their own pull requests to `main`, because that's how production changes travel.

### What you'll have by Sunday
- `README.md` with a rebuild procedure for both clusters that someone else could follow.
- Timed, successful rebuilds of lab-k3s and lab-kubeadm from nothing.
- A recorded bad-commit incident and its `git revert`, and the tag `phase-07-complete`.

## Day 1: Write the procedure and check the inputs
Goal: Write the rebuild procedure for both clusters, and check that every script, key and backup it depends on exists before you destroy anything.

:::note
**Outside reading needed today: none.** Everything you need is on this page and in your own repo and notes.
:::

### Learn (25 min)

#### What "disaster recovery" really means
**Disaster recovery** (DR) is the answer to one question: *if this machine vanished tonight, how would I get everything back, and how long would it take?* Not "is it backed up somewhere", but "have I actually brought it back, start to finish, from what I kept".

Think of moving house after a flood. You need two things:
- **The plan of the house**: which rooms, which furniture where. For you that's the **configuration**: what should run. It's in git, and Argo CD and Flux turn it back into a running cluster.
- **Your belongings**: photos, papers. For you that's the **data**: rows in the database, files in rocky1's `/data`, VM disks. Git doesn't hold these. A rebuilt cluster with an empty database is a house with no furniture: it stands, but it's not home.

So DR = configuration from git + data from backups + the keys that unlock both.

#### The inputs that aren't in git are the risk
Everything in git is safe as long as GitHub and your clones are. The dangerous parts are the few things that aren't:

| Input | Why it matters | Where it came from |
|---|---|---|
| Sealed Secrets key | unlocks every SealedSecret on lab-k3s | week 29 Day 1 |
| age keys | unlock the `*.enc.yaml` files on lab-kubeadm | week 29 Day 3 |
| GitHub access | clone, `flux bootstrap`, deploy keys | your account |
| The Rocky host and its NFS export | everything runs on it | baseline page, `infra/host-nfs.md` |
| Data backups | the furniture | today, step 5 |

If any one of these is missing, the rebuild stops at that step. Today you check them while nothing is broken, which is when checking is cheap.

#### Order follows dependencies
You can't hang pictures before the walls exist. The rebuild order is fixed by what needs what:

```text
host services (NFS, libvirt, firewall)
  -> the cluster (K3s, or VMs + kubeadm)
    -> pre-GitOps add-ons that GitOps can't install itself (Istio charts on lab-kubeadm)
      -> the decryption keys (sealing key, sops-age)
        -> the GitOps tool (Argo CD + repo credential + root, or flux bootstrap)
          -> everything else, pulled from git
            -> data restore
```

The keys come *before* the GitOps tool on purpose: if Argo CD or Flux syncs encrypted files before the keys exist, they fail (and on lab-k3s the controller makes a new key, as you worked out in week 29).

#### What a good procedure looks like
A procedure you can follow at 2am is short and boring. Each step is one command (or one script from the repo) followed by a **check**: a command whose output tells you the step worked. No paragraphs of "then set up the networking". If a step needs judgement, it's not a step yet.

```bash A good step
# 3. Restore the sealing key.
kubectl apply -f ~/sealed-secrets-key-backup.yaml
# Check: this lists at least one Secret.
kubectl -n kube-system get secret -l sealedsecrets.bitnami.com/sealed-secrets-key
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Disaster recovery (DR) | Getting everything back after losing it, and proving you can |
| Configuration vs data | What should run (git) vs what the apps stored (backups) |
| Rebuild input | Anything the rebuild needs; the risky ones are outside git |
| Check | A command after a step whose output proves the step worked |
| `bash -n` | Read a script for syntax errors without running it |

### Do
1. **Start the branch and gather what earlier weeks produced.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-07/week-30-dr
   ls infra/ clusters/*/ ci/
   cat notes/rebuild.md notes/ownership.md
   ```
   You should see your VM scripts in `infra/` (such as `build-lab-kubeadm.sh`, `destroy-vm.sh`, `verify.sh`), the per-cluster folders, the `ci/` scripts from week 29, and the notes. If `notes/ownership.md` doesn't exist, create it now from week 28's ownership table.

2. **Write a "Rebuild" section in `README.md`** with two numbered procedures, every step a command plus a check (see the skeleton in the reference below).
   - lab-k3s: host firewall and NFS (from `infra/host-nfs.md`), K3s install, kubeconfig and context name, restore the Sealed Secrets key and start the controller, install Argo CD from the pinned manifest, apply the sealed repo credential, apply the root Application, restore data.
   - lab-kubeadm: `infra/build-lab-kubeadm.sh` with `HA=1` (its add-ons stage already restores the etcd tools and backup timer on `cp1`, the NFS CSI driver with its StorageClass, and metrics-server), MetalLB, Gateway API CRDs and Istio `install.sh`, KubeVirt `install.sh` (if `notes/ownership.md` keeps it, as week 28 did), the `sops-age` Secret, `flux bootstrap`, restore data.

   Copy commands from your notes, not from memory. Where you can't find the command you used, that's a gap: write `TODO` and find it today.

3. **Check every input exists.**
   ```bash
   for s in infra/*.sh clusters/*/*/install.sh ci/*.sh; do bash -n "$s" && echo "ok $s"; done
   ls -l clusters/lab-k3s/argocd/install.yaml clusters/lab-k3s/argocd/root.yaml clusters/lab-k3s/argocd/repo-credential.sealed.yaml
   ls -l ~/sealed-secrets-key-backup.yaml ~/.config/sops/age/*.txt
   gh auth status
   ```
   You should see `ok` for every script (`bash -n` reads a script for syntax errors without running it; any error prints the file and line), the three Argo CD files, the three key files, and `Logged in to github.com`. A missing file is a step that would fail during the rebuild: fix it now.

4. **Close the "installed by hand" gaps.** Anything running that the procedure doesn't cover will silently not come back. List what's there:
   ```bash
   helm --kube-context lab-k3s list -A
   argocd app list -o name
   ```
   Anything in the Helm list that isn't managed by Argo CD (for example the NFS CSI driver or Envoy Gateway from weeks 5 and 6) gets one of three fates: becomes an Argo CD Application in `lab-infra`, becomes a numbered step in the README, or is removed because you no longer need it. Record each decision in `notes/ownership.md`.

5. **Take the data backups the procedure will restore**, and keep them outside the clusters:
   ```bash
   mkdir -p ~/dr-backup
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo -u postgres pg_dump app' > ~/dr-backup/app.sql
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo tar -C /data --exclude=pgsql -czf - .' > ~/dr-backup/rocky1-data.tgz
   ls -lh ~/dr-backup/ && head -5 ~/dr-backup/app.sql
   ssh cp1 'sudo ls -t /var/backups/etcd/ | head -3'
   ```
   You should see two non-empty files, the dump starting with `-- PostgreSQL database dump`, and your three newest etcd snapshots (use the folder your week 9 timer writes to). An empty `app.sql` means the command failed inside the VM: run the same `virtctl ssh` without `> file` to see the error. You won't restore etcd into the rebuilt cluster, because GitOps recreates the objects. Write in `notes/week-30.md` why the snapshots are still worth keeping (answer in Check yourself).

6. **Break it on purpose: a missing key.**
   ```bash
   mv ~/sealed-secrets-key-backup.yaml{,.moved}
   ls -l ~/sealed-secrets-key-backup.yaml ~/.config/sops/age/*.txt
   ```
   You should see `No such file or directory` for the key backup. Find the README step that would now fail and write its number in `notes/week-30.md`, along with what would happen downstream (every SealedSecret stays sealed). Put it back:
   ```bash
   mv ~/sealed-secrets-key-backup.yaml{.moved,}
   ```

7. **Commit.**
   ```bash
   git add . && git commit -m "notes: rebuild procedure draft"
   ```
   `git status` must not list anything under `~/dr-backup` or any key: they're outside the repo, and must stay there.

:::details Stuck? Reference README skeleton
```bash README.md, "Rebuild lab-k3s" section (outline)
# 1. Host prerequisites (NFS, firewall). Check:
showmount -e localhost
# 2. Install K3s. Check:
kubectl get nodes
# 3. Restore the sealing key and start the controller. Check:
kubectl -n kube-system rollout status deploy/sealed-secrets-controller
# 4. Install Argo CD, apply the credential and root. Check:
argocd app list
# 5. Restore data. Check: the row count in the app
```
Every step is a command with a check. In your real README the full commands for each step go in the same way, one fenced block per step.
:::

### Check yourself
:::details Which inputs to the rebuild are not in git, and where is each one?
The Sealed Secrets key backup, the lab-kubeadm and personal age keys, GitHub access, the host and its NFS export, and the data backups. Each should have a copy off the host.
:::

:::details Which data would be lost if you rebuilt today without today's backups?
Everything the apps stored: the `app` database rows and files in rocky1's `/data`, plus anything else on PVCs. Git only brings back what *should* run, not what was stored.
:::

:::details Why restore the Sealed Secrets key before Argo CD syncs, not after?
If the controller starts without it, it generates a new key, and every SealedSecret Argo CD applies fails to unseal. Restoring first means everything opens on the first sync.
:::

:::details Why keep etcd snapshots if the rebuild doesn't use them?
They're a different kind of recovery: rolling back one cluster to an exact moment, including objects created outside git (Events, leases, anything a controller made). They're also your fallback if git and the cluster ever disagree badly.
:::

Docs: boot etcdrecovery sealed

## Day 2: Wipe and rebuild lab-k3s
Goal: Uninstall K3s completely and bring lab-k3s back with only the procedure, timing each step.

:::note
**Outside reading needed today: none.** You follow your own README. If you need anything else, that's a gap in the README: note it and fix it.
:::

### Learn (15 min)

#### What the uninstall removes, and what it doesn't
`k3s-uninstall.sh` (installed next to K3s in `/usr/local/bin`) stops K3s, kills its containers, and deletes `/var/lib/rancher/k3s` and `/etc/rancher/k3s`. That means the cluster's database, every object in it, the node's certificates and the cached images: the whole cluster.

It does **not** touch the NFS export in `/srv/nfs/k3s`. The old volume folders stay on disk. But the new cluster doesn't know they exist: its PersistentVolumeClaims get new, empty folders. So your data isn't destroyed, it's orphaned, and restoring it is a separate, deliberate step. That's why Day 1 made dumps.

#### The one loop you break by hand
Draw the dependencies on lab-k3s and you find a circle:

```text
Argo CD needs the repo credential to read the repo
   the repo credential is a SealedSecret in the repo
      a SealedSecret needs the Sealed Secrets controller to unseal it
         the controller is an Argo CD Application ... which Argo CD can't read yet
```

A circle has no starting point, so you cut it by hand, once:

1. Restore the sealing key (so the controller will reuse it instead of making a new one).
2. Start the controller yourself with `helm template ... | kubectl apply`. `helm template` just prints the chart's manifests, with no Helm release recorded in the cluster. When Argo CD syncs the `sealed-secrets` Application later, it finds the objects already there with the same content and adopts them.
3. Install Argo CD.
4. Apply the sealed repo credential by hand. The controller unseals it; Argo CD can now read the repo.
5. Apply `root.yaml`. From here, everything comes from git, ordered by sync waves (KubeVirt, CDI, then the VMs and apps).

#### Timing is part of the result
Today you time every step. "How long does recovery take?" is the question anyone will ask about your lab, and the only honest answer is a measured one. The usual slow parts are image pulls and VM disk imports, not your typing.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `k3s-uninstall.sh` | K3s's own script that removes the cluster and its data from the host |
| Orphaned volume | Data still on the NFS server that no cluster object points to any more |
| Bootstrap loop | A circle of dependencies you break by doing one step by hand |
| `helm template` | Print a chart's manifests without installing a release |

### Do
Start a timer, or write the clock time, before each step in `notes/week-30.md`. Have the README open; follow it, not this page, wherever they differ, and fix whichever is wrong.

1. **Record what runs now, then wipe.** First save a "before" picture to compare with later:
   ```bash
   cd ~/k8s-lab
   kubectl --context lab-k3s get nodes -o wide | tee ~/dr-backup/before-k3s.txt
   kubectl --context lab-k3s -n argocd get applications | tee -a ~/dr-backup/before-k3s.txt
   kubectl --context lab-k3s get vm -A | tee -a ~/dr-backup/before-k3s.txt
   kubectl --context lab-k3s get ingress -A | tee -a ~/dr-backup/before-k3s.txt
   ```
   Note the K3s version in the `VERSION` column (such as `v1.3x.y+k3s1`): you'll install the same one. Now the point of no return:
   ```bash
   sudo /usr/local/bin/k3s-uninstall.sh
   ls /var/lib/rancher/k3s 2>/dev/null || echo "k3s data gone"
   ip link | grep -E 'cni0|flannel' || echo "network clean"
   ```
   You should see a lot of output from the script, then `k3s data gone` and `network clean`. If interfaces remain, a reboot clears them.

2. **Install K3s and fix up the kubeconfig.** Use the version you noted (and any install flags your week 1 notes used):
   ```bash
   curl -sfL https://get.k3s.io | sudo INSTALL_K3S_VERSION="v1.3x.y+k3s1" sh -
   sudo cat /etc/rancher/k3s/k3s.yaml > /tmp/k3s.yaml && chmod 600 /tmp/k3s.yaml
   ```
   Your `~/.kube/config` still holds the *old* lab-k3s entries, with certificates the new cluster won't accept. Find their names, remove them, and merge the new ones in:
   ```bash
   cp ~/.kube/config ~/.kube/config.bak
   kubectl config get-contexts lab-k3s                # note its CLUSTER and AUTHINFO (usually both "default")
   kubectl config delete-context lab-k3s
   kubectl config delete-cluster default               # use the CLUSTER name you noted
   kubectl config delete-user default                  # use the AUTHINFO name you noted
   KUBECONFIG=/tmp/k3s.yaml kubectl config rename-context default lab-k3s
   KUBECONFIG=/tmp/k3s.yaml:$HOME/.kube/config kubectl config view --flatten > /tmp/merged \
     && mv /tmp/merged ~/.kube/config && chmod 600 ~/.kube/config && rm /tmp/k3s.yaml
   kubectl config use-context lab-k3s && kubectl get nodes
   ```
   You should see your host's node `Ready` within a minute, and `kubectl config get-contexts` still lists `lab-kubeadm` too. If `kubectl get nodes` says `x509: certificate signed by unknown authority`, the old cluster entry is still being used: check the deletes above. If you get lost, put the old file back:
   ```bash
   cp ~/.kube/config.bak ~/.kube/config
   ```

   **Before Argo CD arrives, make rocky1's disks buildable from nothing.** Since week 24 Day 6, `apps/vms/rocky1/root-dv.yaml` and `data-dv.yaml` clone from `restore-…` PVCs that died with the old cluster, so as they stand the DataVolumes would never finish. Point the root disk back at the Rocky image week 24 first imported, and make the data disk blank (Day 1's tarball refills it):
   ```bash
   git switch main && git pull && git switch -c fix/rocky1-disks-from-scratch
   # root-dv.yaml: replace the "pvc: {...}" source line with
   #   http: {url: https://dl.rockylinux.org/pub/rocky/10/images/x86_64/Rocky-10-GenericCloud-Base.latest.x86_64.qcow2}
   # data-dv.yaml: replace the "pvc: {...}" source line with
   #   blank: {}
   grep -A1 'source:' apps/vms/rocky1/root-dv.yaml apps/vms/rocky1/data-dv.yaml
   git commit -am "fix: rocky1 disks rebuildable from nothing" && git push -u origin fix/rocky1-disks-from-scratch
   gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge --delete-branch
   git switch phase-07/week-30-dr && git merge main
   ```
   It has to be on `main` before step 3, because that's what Argo CD reads. Note it in the README: from now on, a rebuild re-imports the image and restores `/data` from the backup.

3. **Break the bootstrap loop by hand, and see what happens in the wrong order.** Restore the key and start the controller (use the chart version pinned in your `sealed-secrets` Application):
   ```bash
   kubectl apply -f ~/sealed-secrets-key-backup.yaml
   helm repo add sealed-secrets https://bitnami-labs.github.io/sealed-secrets 2>/dev/null; helm repo update
   helm template sealed-secrets-controller sealed-secrets/sealed-secrets -n kube-system \
     --version "<chart-version>" --include-crds | kubectl apply -n kube-system -f -
   kubectl -n kube-system rollout status deploy/sealed-secrets-controller
   kubectl -n kube-system logs deploy/sealed-secrets-controller | head -20
   ```
   You should see `successfully rolled out`. In the log, look for lines showing it *found* existing keys. If instead you see something like `New key written to kube-system/sealed-secrets-key...`, it didn't see your backup: check the key Secret is there, then restart the controller:
   ```bash
   kubectl -n kube-system get secret -l sealedsecrets.bitnami.com/sealed-secrets-key
   kubectl -n kube-system delete pod -l app.kubernetes.io/name=sealed-secrets
   ```

   Now install Argo CD and log the CLI in (the admin password is new):
   ```bash
   kubectl create namespace argocd
   kubectl apply -n argocd --server-side --force-conflicts -f clusters/lab-k3s/argocd/install.yaml
   kubectl -n argocd rollout status deploy/argocd-server
   kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d; echo
   ```
   Log in the way you did in week 27, with the password printed above:
   ```bash
   argocd login --port-forward --port-forward-namespace argocd --insecure --username admin
   ```

   **Break it on purpose:** apply the root *before* the credential:
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/root.yaml
   sleep 30; argocd app list
   ```
   You should see `root` with a sync status of `Unknown` and a `ComparisonError` mentioning repository access or authentication (`argocd app get root` shows the full message). Argo CD can't read your private repo yet. Now apply the credential and watch it recover by itself:
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/repo-credential.sealed.yaml
   kubectl -n argocd get secret -l argocd.argoproj.io/secret-type=repository
   argocd app get root --refresh
   ```
   You should see the unsealed `repo-k8s-lab` Secret, then `root` goes `Synced` and the child Applications appear. No other action needed: the controller loop retries.

4. **Wait for everything, then restore data.**
   ```bash
   watch -n 10 'argocd app list; kubectl get vm -A'
   ```
   (`Ctrl+C` leaves `watch`.) Wait until every Application is `Synced` and `Healthy` and rocky1 shows `Running`. KubeVirt, CDI and the VM disk import are the slow part; 10 to 20 minutes is normal.

   rocky1 now has a fresh root disk and a blank data disk, so it needs week 24's `/data` mount and week 26's `pg-setup.sh` before the restore. `pg-setup.sh` installs PostgreSQL with `dnf`, but since week 25 rocky1's only egress is the `allow-dns` policy; in week 26 you deleted it for the install. Argo CD would now put it straight back, so pause the root and `vms` first, as you practised in week 28 Day 5:
   ```bash
   argocd app set root --sync-policy none && argocd app set vms --sync-policy none
   kubectl -n vms delete networkpolicy allow-dns
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c "sudo mkfs.xfs /dev/disk/by-id/virtio-data1 && sudo mkdir -p /data && echo '/dev/disk/by-id/virtio-data1 /data xfs defaults,nofail 0 0' | sudo tee -a /etc/fstab && sudo systemctl daemon-reload && sudo mount -a && df -h /data"
   APP_PW=$(kubectl -n vms get secret notes-db -o jsonpath='{.data.PGPASSWORD}' | base64 -d)
   virtctl -n vms scp -i ~/.ssh/id_ed25519 apps/vms/rocky1/pg-setup.sh lab@vm/rocky1:/tmp/
   virtctl -n vms scp -i ~/.ssh/id_ed25519 ~/dr-backup/app.sql lab@vm/rocky1:/tmp/
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c "sudo APP_PW='$APP_PW' bash /tmp/pg-setup.sh"
   unset APP_PW
   ```
   You should see `df` show `/data`, then the same `pg-setup.sh` output as in week 26 (`Initializing database in '/data/pgsql'`, `CREATE ROLE`). The password comes from the unsealed `notes-db` Secret, so the notes app and the database agree. Now restore the dump and the files, then switch Argo CD back on; the root restores `vms`'s sync policy, which puts `allow-dns` back:
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo -u postgres psql app < /tmp/app.sql'
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'sudo tar -C /data -xzf -' < ~/dr-backup/rocky1-data.tgz
   argocd app set root --sync-policy automated --self-heal --auto-prune
   sleep 30; kubectl -n vms get networkpolicy allow-dns
   ```
   If `virtctl ssh` says host key verification failed, the VM has a new host key: remove the old entry with the `ssh-keygen -R` command it suggests. Also check `systemctl is-active nginx` in the guest: if cloud-init's package install at first boot hit the same egress block, nginx is missing, so install it in the same paused window. Every one of these commands goes in the README.

5. **Compare with the "before" picture.** Run the step 1 commands again and compare with `~/dr-backup/before-k3s.txt`: same Applications, same VMs, same Ingress hostnames. Open the apps in a browser and check the `notes` app shows its rows. Write in `notes/week-30.md` each step's time, and every place you improvised.

6. **Fix the README and commit.** Every improvisation becomes a README fix, a script fix, or both:
   ```bash
   git add . && git commit -m "fix: lab-k3s rebuild procedure"
   ```

:::details Stuck? Reference timing record
Record `step, start, end, check passed, improvised?` for: K3s install, kubeconfig, key restore and controller, Argo CD, credential and root, all Applications Healthy, data restore. Expected result: every Application Synced and Healthy, the VM running, the pages serving, the `notes` rows back. Something like 30 to 60 minutes end to end is typical for a first run, most of it waiting for images and the VM disk.
:::

### Check yourself
:::details How long did lab-k3s take from uninstall to all Applications Healthy?
Your measured number. If you don't have one, the timing step was skipped: the next rebuild (Day 5) is your chance.
:::

:::details Why did `root` recover by itself once you applied the credential?
Argo CD keeps retrying the comparison. Once the repository Secret existed (unsealed by the controller), the next attempt could read the repo, so it synced without any action from you.
:::

:::details What happened to the old volumes on the NFS server?
They're still in `/srv/nfs/k3s`, orphaned. The new cluster created new, empty volume folders, which is why you restored from the dumps. Clean up the old folders once you're sure you don't need them.
:::

:::details Why `helm template | kubectl apply` for the controller, and not `helm install`?
`helm template` leaves no Helm release, so when Argo CD syncs the `sealed-secrets` Application it simply adopts the existing objects. A real Helm release would be a second owner to clean up.
:::

Docs: k3sun argo sealed

## Day 3: Wipe and rebuild lab-kubeadm
Goal: Destroy lab-kubeadm's VMs and rebuild the HA cluster, Istio and everything Flux manages from the repo.

:::note
**Outside reading needed today: none.** You follow your own README and the scripts from weeks 8 to 10. Allow a long evening: this rebuild starts from empty VMs.
:::

### Learn (15 min)

#### Why this one takes longer
lab-k3s was one command away from a cluster. lab-kubeadm starts from nothing at all: there are no machines. The order, from the bottom up:

```text
1. VMs (lb1, cp1-3, worker1-2) from cloud-init      infra/build-lab-kubeadm.sh
2. node prep, kubeadm init behind HAProxy, joins    (same script, HA=1)
3. Calico (pod network)                             (same script)
4. add-ons: etcd tools + backup timer, NFS CSI      (same script)
   + StorageClass, metrics-server
5. pre-GitOps layer: MetalLB + pool, Gateway API CRDs, Istio charts
6. the age key: Secret sops-age in flux-system
7. flux bootstrap                                   -> Flux pulls Bookinfo, mesh config, web, podinfo
8. checks: drills, gateway, decrypted web-token
```

#### Why some things stay outside Flux
In week 28 you kept Istio's charts outside Flux on purpose and install them with `clusters/lab-kubeadm/istio/install.sh`. The mesh is the floor that Bookinfo and the routing rules stand on, and Istio's own objects (`VirtualService`, `DestinationRule`) can't even be applied until Istio's CRDs exist. So the floor goes in first, by script, and Flux handles everything standing on it. The same goes for MetalLB and the storage driver: the procedure installs them before Flux (the storage driver as part of the build script).

#### Running `flux bootstrap` again is safe
`flux bootstrap github` is **idempotent**: running it twice gives the same result as running it once. On a fresh cluster pointed at the same repo and path, it:
1. finds its own manifests already in `clusters/lab-kubeadm/flux/flux-system/` and leaves them (or commits an update if your CLI is newer);
2. installs the controllers from those manifests;
3. makes a new SSH deploy key, stores it in the cluster, and registers it on GitHub;
4. creates the `flux-system` GitRepository and Kustomization, which then pull everything else.

#### Why `sops-age` goes in first
The moment bootstrap finishes, Flux starts applying the `web` Kustomization, which has encrypted files. If `sops-age` doesn't exist yet, that first attempt fails. It's not a disaster (Flux retries on its interval, and you can force it), but doing it in order means it works the first time, which is what a good procedure aims for.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Idempotent | Safe to run again: the second run changes nothing extra |
| Pre-GitOps layer | Things installed by script before the GitOps tool, because everything else depends on them |
| Deploy key | An SSH key that gives one tool access to one repo |

### Do
Time each step in `notes/week-30.md`. Follow the README.

1. **Record the state, then destroy the VMs.**
   ```bash
   cd ~/k8s-lab
   { kubectl --context lab-kubeadm get nodes -o wide
     flux --context lab-kubeadm get kustomizations
     istioctl --context lab-kubeadm version; } | tee ~/dr-backup/before-kubeadm.txt
   for vm in worker2 worker1 cp3 cp2 cp1 lb1; do infra/destroy-vm.sh $vm; done
   sudo virsh list --all
   ```
   You should see the node list with its Kubernetes version (note it), the Flux Kustomizations all `True`, the Istio version, and finally `virsh list --all` with none of the six VMs. If a VM remains, run the destroy script for it again and read its error.

2. **Rebuild the cluster.** Use the Kubernetes minor version you noted (the one you upgraded to in week 10) and your Calico version:
   ```bash
   HA=1 K8S_MINOR=v1.3x CALICO=<version> infra/build-lab-kubeadm.sh
   infra/verify.sh
   ```
   You should see the script create six VMs, then `verify.sh` report all nodes `Ready`. The cluster has a new certificate authority, so your old lab-kubeadm kubeconfig entries are useless. If the build script doesn't refresh them for you, replace them the same way as yesterday: delete the `lab-kubeadm` context, cluster and user, then fetch `/etc/kubernetes/admin.conf` from cp1, rename its context to `lab-kubeadm`, and merge (week 8 Day 3 has the merge commands). Check with `kubectl --context lab-kubeadm get nodes`.

3. **Add the pre-GitOps layer** in the README's order. Each one as in the week where you first installed it. The build script has already restored the NFS CSI driver with its default StorageClass, metrics-server and the etcd tools and backup timer, so first switch context, then install MetalLB (week 16), using the commands from your notes:
   ```bash
   kubectl config use-context lab-kubeadm
   ```
   When MetalLB's pods are running, apply its address pool:
   ```bash
   kubectl apply -f clusters/lab-kubeadm/metallb/pool.yaml
   ```
   Next install the Gateway API CRDs (the pinned version from your notes), then Istio, and check the result:
   ```bash
   clusters/lab-kubeadm/istio/install.sh
   istioctl version && kubectl -n istio-system get pods
   kubectl get storageclass
   ```
   You should see Istio's control plane and data plane versions match, `istiod` and the gateway pods `Running`, and one StorageClass marked `(default)`. If your ownership notes keep KubeVirt on lab-kubeadm, run `clusters/lab-kubeadm/kubevirt/install.sh` now too (nested virtualisation is a VM setting, so the build script should already have it; week 26 has the check). If `pool.yaml` fails with `no matches for kind "IPAddressPool"`, MetalLB's CRDs aren't ready yet: wait for its pods, then apply again.

4. **Restore the age key and bootstrap Flux.**
   ```bash
   kubectl create namespace flux-system
   kubectl -n flux-system create secret generic sops-age --from-file=age.agekey=$HOME/.config/sops/age/lab-kubeadm.txt
   read -rs GITHUB_TOKEN && export GITHUB_TOKEN        # paste the token; nothing is shown
   flux bootstrap github --owner=$(gh api user -q .login) --repository=k8s-lab --branch=main \
     --path=clusters/lab-kubeadm/flux --personal
   unset GITHUB_TOKEN
   flux get kustomizations --watch
   ```
   You need a GitHub token with the same permissions as in week 28 (contents and administration on `k8s-lab`); make a fresh one if you deleted the old one. You should see bootstrap print steps ending in something like `all components are healthy`, then the Kustomizations appear and go `Ready True` one by one. `Ctrl+C` stops the watch. In the repo's GitHub settings, under Deploy keys, you may now see a new Flux key; delete any stale Flux key from before the rebuild.

5. **Check the result** against `~/dr-backup/before-kubeadm.txt`:
   ```bash
   drills/istio/matrix.sh
   kubectl -n web get secret web-token -o jsonpath='{.data.TOKEN}' | base64 -d; echo
   sops --decrypt --extract '["data"]["TOKEN"]' apps/web/overlays/lab-kubeadm/web-token.enc.yaml | base64 -d; echo
   ```
   You should see the same matrix as in week 28, and the same token printed twice. Open Bookinfo and the web page through their gateways. Record the times.

6. **Break it on purpose: take the key away.** Simulate "forgot `sops-age`" without another rebuild:
   ```bash
   kubectl -n flux-system delete secret sops-age
   flux reconcile kustomization web --with-source
   flux get kustomizations web
   ```
   You should see `Ready False` with a message about the decryption Secret, something like `failed to get the decryption secret flux-system/sops-age ... not found`. The running Secret and app are untouched: Flux only stops applying new changes. Put it back and recover:
   ```bash
   kubectl -n flux-system create secret generic sops-age --from-file=age.agekey=$HOME/.config/sops/age/lab-kubeadm.txt
   flux reconcile kustomization web --with-source
   ```
   `Ready` returns to `True`.

7. **Fix the README and scripts, then commit.**
   ```bash
   git add . && git commit -m "fix: lab-kubeadm rebuild procedure"
   git fetch origin && git merge origin/main            # bootstrap may have committed to main
   ```

:::details Stuck? Reference timing record
Record the same columns as Day 2 for: VM creation, `kubeadm init`, joins, Calico, kubeconfig, add-ons, Istio, `flux bootstrap`, all Kustomizations Ready, drills. The slowest parts are usually node preparation and image pulls. Moving the rest of the pre-GitOps layer (MetalLB, Gateway API CRDs, Istio) into the build script's add-ons stage, or into one `infra/addons-lab-kubeadm.sh`, is the obvious next improvement.
:::

### Check yourself
:::details Which part of the lab-kubeadm rebuild took longest, and could it be scripted further?
Your measured answer. Usually VM creation and node prep; the add-ons are the easiest to script next.
:::

:::details Why must `sops-age` exist before Flux's first reconcile?
So the `web` Kustomization's encrypted files decrypt on the first attempt. Without it, that Kustomization fails until the Secret appears.
:::

:::details What did you have to install before Flux could apply Bookinfo, and why isn't it in Flux?
Istio (its CRDs and control plane), plus MetalLB, storage and the Gateway API CRDs. Bookinfo's routing objects need Istio's CRDs to exist, and week 28 chose to install the mesh by script as the floor Flux stands on.
:::

:::details What did Flux do to the running app when the key was missing?
Nothing. It stopped applying changes to `web` and reported `Ready False`; the existing Secret and pods kept running.
:::

Docs: fluxboot fluxsops kinit

## Day 4: Break production with a bad commit, and revert it
Goal: Merge a change that passes every check but breaks the cluster, see it roll out, and roll it back with `git revert`, on both clusters.

:::note
**Outside reading needed today: none.** Everything you need, including how `git revert` works on a merge commit, is on this page.
:::

### Learn (20 min)

#### Valid is not the same as right
Week 29's checks answer "is this well-formed?" They can't answer "is this what I meant?" A spell-checker passes "I'll meet you at the bank" whether you meant the river or the building. An image tag that doesn't exist, a port that nothing listens on, a NetworkPolicy that blocks your own users: all perfectly valid YAML. CI goes green, you merge, and GitOps applies the mistake to the cluster, faithfully, on both clusters at once.

So you need a fast, boring, well-practised way back. With GitOps, that way is a commit.

#### `git revert`: an undo that keeps the history
`git revert <commit>` creates a **new** commit that does the exact opposite of the old one. The bad commit stays in history; the new one cancels it out.

```text
before:  A --- B --- BAD              (main, cluster runs BAD)
after:   A --- B --- BAD --- REVERT   (main, cluster runs the same as B)
```

Like a bank: you don't tear a page out of the ledger when a payment was wrong, you add a refund line. Everyone can see what happened, and the fix travels the same road as every other change: a branch, a pull request, CI, merge, sync.

Why not the other tools?
- **`git reset` plus force-push** tears pages out of a shared ledger. Anyone (and any controller) with the old history is now out of step, and you've lost the record of the incident. Wrong tool for a shared branch.
- **`argocd app rollback`** points the cluster at an older revision, but `main` still contains the bad change. With automated sync on, Argo CD refuses to roll back at all; with it off, the next sync brings the bad change straight back. Git is the source of truth, so the fix has to be in git.

#### Reverting a merge commit: `-m 1`
Your pull requests are merged with merge commits. A merge commit has two parents: parent 1 is `main` before the merge, parent 2 is the branch you merged. Git needs to know which side to go back to, so you say `-m 1`: "undo this merge, keep main's side".

```text
       o---o  (your bad branch)       parent 2
      /     \
A----B-------M  (main)                M = merge commit; parent 1 = B
git revert -m 1 M   ->   main looks like B again
```

#### What actually breaks, and when
Today's bad change has two parts, and they fail differently, which is worth understanding:
- **The bad image tag** goes into the Deployment. As in week 1, a rolling update never removes an old pod until a new one is Ready. The new pod is stuck in `ImagePullBackOff`, and the old pods keep serving. Argo CD shows the app `Progressing`, then `Degraded` after the Deployment's progress deadline (10 minutes by default).
- **The wrong `targetPort`** goes into the Service. A Service change has no rollout; it applies instantly. The Service now sends traffic to a port the old pods don't listen on. *That* is the outage.

#### Measure the incident
For every incident, record four times: **merged** (when the bad change landed), **detected** (when you noticed), **reverted** (when the fix merged), **recovered** (when the app worked again). Detected minus merged is how long you were blind; recovered minus merged is the **time to recovery**, the number people care about.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `git revert` | Make a new commit that undoes an old one |
| Merge commit | The commit a pull request merge creates; it has two parents |
| `-m 1` | When reverting a merge, go back to parent 1 (main's side) |
| Time to recovery | From the bad change landing to things working again |
| Post-incident note | A short write-up: what changed, impact, detection, recovery, prevention |

### Do
Keep `notes/week-30.md` open and write the clock time at each marked moment.

1. **Write the bad change on a branch.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c incident/web-port
   ```
   In `apps/web/base`, change the container port and the Service's `targetPort` to a value nginx doesn't listen on (for example `8081`), and set the image to a tag that doesn't exist (for example `nginx:no-such-tag`). Then confirm your checks are happy:
   ```bash
   ci/validate.sh >/dev/null && echo "validate: PASS"
   ```
   You should see `validate: PASS`. That's the lesson in one line: every check passes a wrong change.

2. **Merge it and watch it break.** Write the time when it merges (**merged**):
   ```bash
   git commit -am "feat: move web to port 8081" && git push -u origin incident/web-port
   gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   ```
   Then watch both clusters:
   ```bash
   argocd app get web --refresh | head -20                     # lab-k3s
   kubectl --context lab-k3s -n web get pods
   flux --context lab-kubeadm reconcile kustomization web --with-source
   flux --context lab-kubeadm get kustomizations web
   kubectl --context lab-kubeadm -n web get pods
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: web.lab.test' http://<lab-k3s host IP>/
   ```
   You should see the old pods `Running` plus one new pod in `ImagePullBackOff` on each cluster, Argo CD reporting `Progressing` (later `Degraded`), and Flux reporting `Ready False` with a health-check failure. Week 28 gave the `web` Kustomization `wait: true` and a 5-minute `timeout`, so Flux waits for the Deployment to become healthy, and `flux reconcile` itself sits there until that timeout runs out. Without `wait`, Flux would say `Ready True`: it applied the files, and only the pods are unhappy. The `curl` should give `502` or `503` or hang: the Service now points to port 8081, which the old pods don't listen on. Write the time you saw it (**detected**).

3. **Roll back with `git revert`, through a pull request.**
   ```bash
   git switch main && git pull
   git log --oneline --merges -3
   ```
   You should see your pull request's merge commit at the top, something like `9f1c2ab Merge pull request #42 from <you>/incident/web-port`. Revert it:
   ```bash
   BAD=9f1c2ab                         # your merge commit's sha
   git switch -c fix/revert-web-port
   git revert --no-edit -m 1 $BAD
   git show --stat HEAD
   ```
   You should see a new commit `Revert "Merge pull request #42 ..."` that changes the same files back. Ship it the normal way, and write the time it merges (**reverted**):
   ```bash
   git push -u origin fix/revert-web-port
   gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   ```

4. **Watch both clusters recover.**
   ```bash
   argocd app get web --refresh | grep -E 'Sync Status|Health Status'
   flux --context lab-kubeadm reconcile kustomization web --with-source
   kubectl --context lab-k3s -n web get pods
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: web.lab.test' http://<lab-k3s host IP>/
   ```
   You should see `Synced` and `Healthy`, the stuck pod gone, and `200` from curl. Check lab-kubeadm's web page through its Gateway too. Write the time (**recovered**).

5. **A subtler incident.** Change the NetworkPolicy in `apps/vms/netpol` so the rule that lets Traefik reach rocky1 is gone, and merge it through a pull request. This time, pretend you don't know what changed. All you notice is the symptom: rocky1's page times out. Find the cause from git:
   ```bash
   git log --oneline -5 -- apps/vms/
   git log -p -1 -- apps/vms/netpol
   ```
   You should see the recent commit and its diff with the removed rule. Revert it as in step 3 and confirm the page loads. Write up both incidents in `notes/week-30.md` (see the reference note below).

6. **Break it on purpose: try the wrong rollback.**
   ```bash
   argocd app history web
   argocd app rollback web <an-older-ID>
   ```
   With automated sync on, you should see an error like `rollback cannot be initiated when auto-sync is enabled`. That's Argo CD telling you the same thing as this page: with GitOps, the rollback is a commit.

7. **Commit the notes.**
   ```bash
   git switch phase-07/week-30-dr && git merge main
   git add notes && git commit -m "notes: bad commit incidents and reverts"
   ```

:::details Stuck? Reference incident note
```markdown
## Incident: bad web image tag and port
- Change: PR #42 merged at 19:02. Image tag does not exist; Service targetPort 8081.
- Impact: web returned 502 on both clusters; new pods ImagePullBackOff, old pods kept running.
- Detection: 19:06 via curl and Argo CD's app status (4 minutes blind).
- Recovery: a revert of the merge commit (`-m 1`) merged at 19:11, healthy at 19:12 (10 minutes to recovery).
- Prevention: a CI check that the image tag exists in the registry; a check that
  Service targetPort matches a containerPort.
```
:::

### Check yourself
:::details How long did each incident last from merge to recovery, and which part was slowest?
Your measured numbers. Usually detection is the slowest part: nothing alerted you, you had to look.
:::

:::details Why is `git revert` the right rollback here, and not `argocd app rollback` or `git reset`?
Git is the source of truth. A revert changes git through the normal review path and keeps the history. `argocd app rollback` leaves the bad change in git (and is refused with auto-sync on); `git reset` with a force-push rewrites shared history.
:::

:::details Why did the site go down even though the rolling update kept the old pods?
The Service change applied instantly: it pointed traffic at port 8081, which the old pods don't listen on. The rolling update only protects Deployment changes.
:::

:::details What check could catch the NetworkPolicy mistake before merge?
A test that renders the policies and checks the expected paths stay open (for example a CI job running a policy test tool), or a server dry run plus a smoke test against a staging namespace. Schema validation alone can't, because the policy is valid.
:::

Docs: grevert argoapp fluxks

## Day 5: Run the whole drill again, with only the README
Goal: Rebuild both clusters a second time following only the README, and make it good enough for someone else to use.

:::note
**Outside reading needed today: none.** That's the whole point of today: the README must be enough. If you reach for anything else, the README has a gap.
:::

### Learn (10 min)

#### Why do it twice?
On Days 2 and 3 you improvised, then fixed the README. But there's a trap: after a rebuild, your *head* knows the workarounds. You may have fixed the README, or you may just remember "oh, and then I had to restart that pod". The second run tells you which.

Think of a recipe you wrote while cooking. The real test is handing it to a friend who's never seen you make it. You can't do that tonight, so you do the next best thing: follow it like a stranger. Read only the README, type only what it says, and the moment you do something it doesn't say, stop and fix the README.

#### What a stranger trips over
Things that feel obvious to you are invisible gaps to someone else:
- **Names** they don't know: `cp.lab`, `lab-k3s` as a context name, `lab-infra`.
- **Environment** you forgot you had: an exported `GITHUB_TOKEN`, the current kubectl context, being in `~/k8s-lab`, a tool in `~/.local/bin`.
- **Versions**: "install K3s" without saying which one.
- **Preconditions**: the host's NFS export, nested virtualisation, the off-host keys being plugged in.

A fresh terminal with nothing exported finds most of these for you.

#### Every step needs a check
A step without a check leaves the reader guessing whether it worked, and they find out three steps later when something odd fails. After every command, the README should say what to run and what output means "good".

### Do
1. **Pick the harder cluster and rebuild it again, README only.** Choose whichever cluster needed more fixes on Day 2 or 3. Wipe it the same way (the README should say how). Then open a **fresh terminal** with nothing exported:
   ```bash
   env -i HOME=$HOME PATH=/usr/local/bin:/usr/bin:/bin:$HOME/.local/bin TERM=$TERM bash --noprofile --norc
   cd ~/k8s-lab
   ```
   `env -i` starts a shell with an empty environment except what you list, so nothing from your usual session leaks in. Follow the README from the top, timing each step. Leave this shell with `exit` when done.

   Every time a command fails because it assumed something (a variable, a context, a directory, a tool), mark it in `notes/week-30.md` and fix the README before carrying on. Expect things like `kubectl: error: current-context is not set`, `GITHUB_TOKEN environment variable not set`, or `sops: command not found`.

2. **Add a check to every step that lacks one.** Go through the README and, for each step, make sure there's a command and the output that means success. See the reference step below for the format.

3. **Add a "Recovery data" section.** For each thing that isn't configuration, say what's backed up, where, how often, and how to restore it:

   | Data | Backed up how | Where | How often | Restore |
   |---|---|---|---|---|
   | etcd (lab-kubeadm) | week 9 timer | `/var/backups/etcd` on cp1, copied off | daily | week 9 procedure |
   | `app` database | `pg_dump` | `~/dr-backup`, copied off | before each rebuild (or a timer) | load the dump back (Day 2, step 4) |
   | rocky1 `/data` | `tar` | `~/dr-backup`, copied off | before each rebuild | unpack the tarball into `/data` (Day 2, step 4) |
   | keys | manual | off the host | when they change | `notes/rebuild.md` |

   Fill in *your* values. If a row says "before each rebuild", be honest in the README that this data is only as fresh as your last manual backup.

4. **Read it as a stranger.** Read the README top to bottom and underline every name that is used before it's explained. For each: explain it on first use, or link to where it's defined (for example the [Homelab baseline](#baseline) page's table of names).

5. **Commit.**
   ```bash
   git add . && git commit -m "docs: rebuild procedure tested twice"
   ```

:::details Stuck? Reference README step with a check
```bash A README step with its check
# 4. Install Argo CD from the pinned manifest.
kubectl apply -n argocd --server-side --force-conflicts -f clusters/lab-k3s/argocd/install.yaml
# Check: this prints "successfully rolled out".
kubectl -n argocd rollout status deploy/argocd-server
```
:::

### Check yourself
:::details Was the second rebuild faster, and did you need anything not in the README?
Your measured answer. Faster is expected. Needing nothing outside the README is the real goal; each thing you did need is a fix you've now made.
:::

:::details Why rebuild from a shell started with `env -i`?
It has none of your exported variables, aliases or functions, so any step that silently depended on them fails loudly instead of being hidden.
:::

:::details Does every step in the README have a check?
It should, after step 2. A step without a check is one where the reader can't tell if it worked.
:::

:::details Could a colleague rebuild your lab from the README and the keys alone?
That's the target. The honest gaps are usually the host setup (NFS, nested virtualisation) and access to your GitHub account, which the README should state as prerequisites.
:::

Docs: boot fluxboot k3s

## Day 6 (weekend): Phase 7 gate, the README, and the tag
Goal: Pass the full rebuild gate, write the README as a portfolio piece, and tag `phase-07-complete`. Allow about 3 hours.

:::note
**Outside reading needed today: none.** The CNCF Certified GitOps Associate exam page is linked below for interest only; the exam is optional.
:::

### Learn (15 min)

#### The gate is evidence, not a feeling
The gate: "Both clusters come back from the repo with one documented procedure, and a `git revert` rolls back a bad change. Tag `phase-07-complete` and write up the whole procedure in the README, because that is your portfolio piece."

You pass it with things you can point at: rebuild times in `notes/week-30.md`, the incident notes from Day 4, a README that someone else could follow, and a git **tag** marking the commit where all of it was true.

#### What a tag is
A **tag** is a permanent name for one commit. A branch is a sticky note that moves forward with every commit; a tag is a pin that stays where you put it. An **annotated tag** (`git tag -a`) also stores who made it, when, and a message, which is what you want for milestones. Tags are not pushed by `git push` on its own; you push each one by name.

```text
A --- B --- C --- D   main (moves)
            ^
            phase-07-complete (stays on C forever)
```

#### What makes a good portfolio README
Someone reading your README for two minutes should learn three things: what you built, how you think, and that it works. Short and accurate beats long:
1. What this is: two clusters, what runs where, a small diagram (text is fine).
2. How the repo is laid out, and who owns what (the GitOps ownership table).
3. How secrets work.
4. How to rebuild each cluster, with measured times.
5. Incidents: what broke and how it was rolled back.
6. Milestones: the phase tags.
7. What you'd do next.

#### The CNCF GitOps exam (optional)
The CNCF's Certified GitOps Associate (CGOA) covers the ideas of this phase: principles, Argo CD and Flux, patterns. It's optional and this course doesn't depend on it.

### Do
1. **Confirm the gate.** Answer each with evidence from your notes, not memory:
   - Both clusters rebuilt from the README this week, with times? (Days 2, 3, 5)
   - The revert incident recorded with its four times? (Day 4)
   - Any manual fix from a rebuild that's *not* in the README yet?

   If the last answer is yes, rebuild that cluster once more after fixing the README. The gate is only passed when the README alone works.

2. **Finish `README.md`** using the outline in Learn: overview and diagram, repo layout, ownership table, secrets, rebuild procedures with times, incident write-ups, milestone tags (`phase-01-complete` to `phase-07-complete` and `cka-passed`), and what's next. Keep keys' exact storage locations out of it: "off the host" is enough.

3. **Write the phase notes.** Tick the gate checklist on the phase 7 page, then write `notes/phase-07.md` (what you built, timings, what surprised you) and `notes/retrospective.md` (what you'd do differently across the course so far, and what to learn next).

4. **Merge and tag.**
   ```bash
   git add . && git commit -m "docs: portfolio readme and phase 7 gate" && git push -u origin phase-07/week-30-dr
   gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-07-complete -m "Phase 7: full rebuild from git gate passed"
   git push origin phase-07-complete
   git tag -l
   ```
   You should see the `validate` check pass, the merge, then your list of tags including `phase-07-complete`. Check it landed on the right commit:
   ```bash
   git show phase-07-complete --stat | head -12
   ```
   You should see the tag's message, then the merge commit of today's pull request.

5. **Break it on purpose: a wrong tag, and how to remove it.**
   ```bash
   git tag phase-07-test HEAD~3 && git push origin phase-07-test
   git ls-remote --tags origin | grep phase-07
   git tag -d phase-07-test && git push origin --delete phase-07-test
   git ls-remote --tags origin | grep phase-07
   ```
   You should see `phase-07-test` on the remote, then gone. A tag must be deleted in two places: your clone (`tag -d`) and the remote (`push --delete`). You'll need this the day a tag lands on the wrong commit.

6. **Decide what happens to the lab.** Choose one and write it in `notes/phase-07.md`: keep both clusters running under GitOps, shut lab-kubeadm down to save memory, or keep only the repo. To shut lab-kubeadm down:
   ```bash
   for vm in worker2 worker1 cp3 cp2 cp1 lb1; do sudo virsh shutdown $vm; done
   ```
   Whatever you choose, the README says how to get it back. **Keep lab-k3s running if you go on to phase 8**: week 32 stores Terraform's state in it.

:::details Stuck? Reference README outline
- What this is, with a two-line diagram of both clusters.
- Repo layout.
- Ownership table.
- Secrets approach.
- Rebuild procedures with times.
- Incident write-ups.
- Milestone tags.
- What I would do next.
:::

### Check yourself
:::details Can you rebuild both clusters from the README and your keys alone, and how long does each take?
Your measured times from this week. If the answer to the first half is "nearly", the gate isn't passed yet.
:::

:::details Does `git tag -l` show every phase tag and `cka-passed`?
It should list `phase-01-complete` through `phase-07-complete` and `cka-passed`. A missing one can be added later on the right commit (put the tag name and the commit's hash in place of the placeholders):

```bash
git tag -a <name> <commit>
```
:::

:::details What's the difference between a branch and a tag?
A branch moves forward with each new commit. A tag stays on one commit forever, which makes it right for milestones.
:::

:::details What's the one thing in this lab you'd show someone first?
Your answer. A good one: the rebuild with its time, because it proves everything else.
:::

Docs: grevert gtag cgoa
