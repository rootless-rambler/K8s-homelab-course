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
6. Commit: `git add . && git commit -m "notes: rebuild procedure draft"`.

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
6. Fix the README and scripts wherever you improvised, and commit: `git add . && git commit -m "fix: lab-k3s rebuild procedure"`.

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
6. Fix the README and scripts wherever you improvised, and commit: `git add . && git commit -m "fix: lab-kubeadm rebuild procedure"`.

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
6. Commit the notes: `git add notes && git commit -m "notes: bad commit incidents and reverts"`.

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

### Do
1. Pick the cluster whose first rebuild needed more fixes, wipe it, and rebuild it with only the README open. Time it.
2. Add a check after every step in the README that lacks one (a command and the expected output).
3. Add a short "Recovery data" section: what is backed up, where, how often, and how to restore it (etcd snapshots, the database dump, `/data` from rocky1, the keys).
4. Ask yourself what a stranger would trip over: undefined names (`cp.lab`, `lab-k3s`), versions, the GitHub token, the host prerequisites. Fix each.
5. Commit: `git add . && git commit -m "docs: rebuild procedure tested twice"`.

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
5. Decide what happens to the lab: keep both clusters running under GitOps, shut lab-kubeadm down to save memory (`virsh shutdown`), or keep only the repo. Whatever you choose, the README now says how to get it back. Keep lab-k3s running if you go on to phase 8: it stores the Terraform state.

### Check yourself
- Can you rebuild both clusters from the README and your keys alone, and how long does each take?
- Does `git tag -l` show every phase tag and `cka-passed`?
- What's the one thing in this lab you'd show someone first?

Docs: grevert gtag cgoa
