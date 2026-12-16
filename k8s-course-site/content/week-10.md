---
week: 10
phase: 3
title: Upgrades and node maintenance
short: Upgrades and node maintenance
cluster: lab-kubeadm
branch: phase-03/week-10-upgrades
summary: Upgrade one minor version with `kubeadm upgrade`, control plane first, then workers. Practise `cordon`, `drain` and `uncordon`, and learn the version skew rules.
lede: You upgrade lab-kubeadm by one minor version without taking your apps down, renew its certificates, and replace a node, then rebuild and upgrade again against the clock as a rehearsal for the phase 3 gate.
links: upg skew drain
---
The examples upgrade v1.36 to v1.37. If you built a different minor in week 8, add one to it everywhere you see these numbers, and use the exact patch version that `kubeadm upgrade plan` offers, not one from this page.

### Order of work
- Back up etcd before you touch anything.
- First control plane: `kubeadm upgrade apply`. Other control planes: `kubeadm upgrade node`. Then each worker in turn.
- On every node: drain, upgrade the packages, restart the kubelet, uncordon. One node at a time.

## Day 1: Version skew, drain and disruption budgets
Goal: Know which version combinations are allowed, and move workloads off a node safely, including when a PodDisruptionBudget says no.

### Learn (25 min)
- Skew rules (check the policy page for the current wording): in an HA cluster, API servers may differ by at most one minor version. The kubelet and kube-proxy may be up to three minors older than the API server, never newer. The controller manager and scheduler may be one minor older than the API server, never newer. `kubectl` may be one minor either side.
- That's why the order is fixed: control plane first, then kubelets. And why you can't skip a minor with `kubeadm`: v1.36 to v1.38 is two upgrades.
- `kubectl cordon` marks a node unschedulable. `kubectl drain` cordons it and then evicts its pods through the Eviction API, respecting PodDisruptionBudgets. `--ignore-daemonsets` is almost always needed; `--delete-emptydir-data` acknowledges that emptyDir data will be lost.
- A PodDisruptionBudget (`minAvailable` or `maxUnavailable`) limits how many pods of an app may be evicted at once. A PDB that can never be satisfied blocks a drain forever, which is a classic exam scenario.
- Bare pods (no controller) aren't recreated after eviction, so drain refuses to remove them unless you add `--force`.
- **How to learn this:**
  - **Anchor:** Skew rules fix the upgrade order. A drain asks politely through the Eviction API, so a PDB can say no.
  - **Inspect or break:** Set `minAvailable` equal to the replica count and watch the drain stall. Then try draining a node that holds a bare pod.
  - **Recall check:** Write the allowed skew for kube-apiserver, kubelet, kube-proxy and kubectl from memory.
  - **Log it:** Log each drain refusal and its fix in `notes/mistakes.md`.
  - **Next:** Day 2 uses a drain on the first control plane you upgrade.
- **Read more:** [Version skew policy: supported version skew](https://kubernetes.io/releases/version-skew-policy/#supported-version-skew); [Safely drain a node](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/#use-kubectl-drain-to-remove-a-node-from-service)
- **Tutorial (optional):** [Safely Drain a Node](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/). Go to: Use kubectl drain. Why: the official description of how drain evicts pods and respects disruption budgets. About 10 min.

### Do
1. Start the branch, back up etcd, and record versions:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-10-upgrades
   kubectl config use-context lab-kubeadm
   ssh lab@cp1 'sudo systemctl start etcd-backup.service; ls -lt /var/backups/etcd | head -3'
   kubectl version
   kubectl get nodes -o custom-columns=NAME:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion,RUNTIME:.status.nodeInfo.containerRuntimeVersion
   ```
2. Deploy a workload that needs to stay up, with a PDB:
   ```bash
   kubectl create deploy keepup --image=nginx:stable --replicas=4
   kubectl create pdb keepup --selector=app=keepup --min-available=3
   kubectl get pdb keepup
   ```
3. Drain a worker and watch the PDB pace the evictions:
   ```bash
   kubectl drain worker1 --ignore-daemonsets --delete-emptydir-data
   kubectl get pods -o wide -l app=keepup
   kubectl uncordon worker1
   ```
4. Break it on purpose: set the PDB to `minAvailable: 4` with 4 replicas and drain `worker2`. The drain retries forever with "Cannot evict pod as it would violate the pod's disruption budget". Stop it with Ctrl+C, find the PDB with `kubectl get pdb -A`, and fix it by scaling up or relaxing the budget.
5. Run a bare pod on a worker (`kubectl run lonely --image=nginx:stable`) and try to drain its node. Read the refusal, then decide: `--force` loses the pod for good.
6. Write `drills/maintenance/01-drain-blocked.md` (setup, task, check, budget 5 minutes) and its solution in `drills/solutions/maintenance/01-drain-blocked.md`, then commit: `git add drills && git commit -m "drill: drain blocked by a PDB"`.

:::details Stuck? Reference solution for the PDB as YAML
```yaml pdb.yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: keepup
spec:
  minAvailable: 3
  selector:
    matchLabels:
      app: keepup
```
:::

### Check yourself
- The API server is v1.37. May a kubelet be v1.34? v1.38?
- Why must the control plane be upgraded before the kubelets?
- A drain hangs. Name two causes and the command that shows each.

Docs: skew drain pdb disruptions

## Day 2: Upgrade the first control plane
Goal: Upgrade `cp1` to the next minor with `kubeadm upgrade apply`, and keep the API available through HAProxy while you do it.

### Learn (20 min)
- `kubeadm upgrade plan` checks the cluster, shows the versions you can move to, and lists component config changes. `kubeadm upgrade apply vX.Y.Z` upgrades the static pod manifests (API server, controller manager, scheduler, etcd), renews the node's certificates, and updates CoreDNS and kube-proxy.
- `kubeadm` is upgraded first, from the new minor's package repository. The kubelet and kubectl are upgraded after, once the node is drained.
- The pkgs.k8s.io repository URL contains the minor version, so moving to a new minor means changing the repo file. The `exclude=` line means every Kubernetes package install needs `--disableexcludes=kubernetes`.
- Check that your CNI plugin supports the new Kubernetes version before you upgrade. Calico publishes a support matrix in its docs.
- **How to learn this:**
  - **Anchor:** Upgrade the tool first, then the cluster component, then the node agent. `kubeadm` leads, `kubelet` follows.
  - **Inspect or break:** Watch `keepup` during `kubeadm upgrade apply`, then compare the static pod images before and after. Read `kubeadm upgrade plan` in full.
  - **Recall check:** Without notes, write the command order for the first control plane, from repo change to uncordon.
  - **Log it:** Log any repo, exclude or version-string mistake in `notes/mistakes.md`.
  - **Next:** Day 3 repeats this for the other nodes, with `upgrade node` instead of `apply`.
- **Read more:** [Upgrading kubeadm clusters: control plane nodes](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/#upgrading-control-plane-nodes); [kubeadm upgrade reference](https://kubernetes.io/docs/reference/setup-tools/kubeadm/kubeadm-upgrade/)
- **Tutorial (optional):** [Upgrading kubeadm clusters](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/). Go to: Upgrading control plane nodes. Why: the official upgrade sequence, to compare with your own order of steps. About 20 min.

### Do
1. On `cp1`, switch the repository to the next minor and upgrade kubeadm only:
   ```bash
   ssh lab@cp1
   sudo sed -i 's/v1.36/v1.37/g' /etc/yum.repos.d/kubernetes.repo
   sudo dnf makecache
   sudo dnf list --showduplicates kubeadm --disableexcludes=kubernetes | tail -3
   sudo dnf install -y 'kubeadm-1.37.*' --disableexcludes=kubernetes
   kubeadm version -o short
   ```
2. Plan, read the whole output, then apply the exact version it suggests:
   ```bash
   sudo kubeadm upgrade plan
   sudo kubeadm upgrade apply v1.37.0      # use the version from the plan output
   ```
   While it runs, keep `watch kubectl get pods -l app=keepup` going on the host: the app never notices.
3. Drain `cp1`, upgrade its kubelet and kubectl, restart, and uncordon:
   ```bash
   kubectl drain cp1 --ignore-daemonsets
   sudo dnf install -y 'kubelet-1.37.*' 'kubectl-1.37.*' --disableexcludes=kubernetes
   sudo systemctl daemon-reload && sudo systemctl restart kubelet
   kubectl uncordon cp1
   kubectl get nodes
   ```
4. Look at what changed: `sudo grep image: /etc/kubernetes/manifests/*.yaml`, `kubectl -n kube-system get ds kube-proxy -o jsonpath='{.spec.template.spec.containers[0].image}'`, and `sudo kubeadm certs check-expiration` (the dates moved).
5. Break it on purpose, safely: on `cp2` (not yet upgraded) run `sudo dnf install -y kubelet --disableexcludes=kubernetes` without changing the repo file. Note what dnf offers (the newest v1.36 patch) and that it doesn't jump minors. Undo nothing: a patch upgrade of the old minor is harmless, and tomorrow's upgrade replaces it.
6. Commit an upgrade runbook as you go: `infra/upgrade/control-plane.md` with each command and what to check after it. `git add infra && git commit -m "notes: control plane upgrade runbook"`.

:::details Stuck? Reference runbook for the first control plane
```bash
sudo sed -i 's/v1.36/v1.37/g' /etc/yum.repos.d/kubernetes.repo && sudo dnf makecache
sudo dnf install -y 'kubeadm-1.37.*' --disableexcludes=kubernetes
sudo kubeadm upgrade plan
sudo kubeadm upgrade apply v1.37.X          # the exact patch from the plan
kubectl drain cp1 --ignore-daemonsets
sudo dnf install -y 'kubelet-1.37.*' 'kubectl-1.37.*' --disableexcludes=kubernetes
sudo systemctl daemon-reload && sudo systemctl restart kubelet
kubectl uncordon cp1
```
Replace `X` with the patch the plan prints. Check afterwards with `kubectl get nodes` and `kubeadm version -o short`.
:::

### Check yourself
- Why upgrade the kubeadm package before running `kubeadm upgrade plan`?
- What does `kubeadm upgrade apply` change on the node, and what does it leave for you?
- Why did `keepup` stay available while `cp1`'s API server restarted?

Docs: upg kupgref skew

## Day 3: The other control planes and the workers
Goal: Finish the upgrade: `cp2`, `cp3`, then both workers, one at a time, with the app staying up.

### Learn (15 min)
- Additional control planes use `kubeadm upgrade node`, not `apply`. It upgrades the local static pods and kubelet config to match the cluster version that `apply` already set.
- Workers also use `kubeadm upgrade node`, which only updates the local kubelet configuration, then you upgrade the kubelet package.
- Doing workers one at a time, with a PDB in place, is what keeps workloads available. Two workers is the minimum for this to work at all.
- **How to learn this:**
  - **Anchor:** Only the first control plane runs `apply`. Every other node runs `upgrade node`, one at a time, drained.
  - **Inspect or break:** Run `kubectl get nodes` with the kubelet version column between every node. Check that `keepup` never drops below its PDB.
  - **Recall check:** Write the worker upgrade sequence from memory, and say what `kubeadm upgrade node` changes on a worker.
  - **Log it:** Log node timings and any surprise in `notes/week-10.md`.
  - **Next:** Day 4 looks at the certificates that this upgrade just renewed.
- **Read more:** [Upgrade worker nodes](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/#upgrade-worker-nodes); [kubeadm upgrade reference](https://kubernetes.io/docs/reference/setup-tools/kubeadm/kubeadm-upgrade/)
- **Tutorial (optional):** [Upgrading kubeadm clusters](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/). Go to: Upgrade worker nodes. Why: the official worker upgrade steps and the closing status checks. About 10 min.

### Do
1. Upgrade `cp2` and `cp3` in turn:
   ```bash
   for h in cp2 cp3; do
     ssh lab@$h "sudo sed -i 's/v1.36/v1.37/g' /etc/yum.repos.d/kubernetes.repo &&
       sudo dnf install -y 'kubeadm-1.37.*' --disableexcludes=kubernetes &&
       sudo kubeadm upgrade node"
     kubectl drain $h --ignore-daemonsets
     ssh lab@$h "sudo dnf install -y 'kubelet-1.37.*' 'kubectl-1.37.*' --disableexcludes=kubernetes &&
       sudo systemctl daemon-reload && sudo systemctl restart kubelet"
     kubectl uncordon $h
     kubectl get nodes
   done
   ```
2. Upgrade the workers the same way, checking `keepup` between them:
   ```bash
   for h in worker1 worker2; do
     ssh lab@$h "sudo sed -i 's/v1.36/v1.37/g' /etc/yum.repos.d/kubernetes.repo &&
       sudo dnf install -y 'kubeadm-1.37.*' --disableexcludes=kubernetes &&
       sudo kubeadm upgrade node"
     kubectl drain $h --ignore-daemonsets --delete-emptydir-data
     ssh lab@$h "sudo dnf install -y 'kubelet-1.37.*' 'kubectl-1.37.*' --disableexcludes=kubernetes &&
       sudo systemctl daemon-reload && sudo systemctl restart kubelet"
     kubectl uncordon $h
     kubectl get pods -l app=keepup -o wide
   done
   ```
3. Verify everything: all nodes on the new version, all system pods healthy, and a new Deployment schedules and serves:
   ```bash
   kubectl get nodes
   kubectl get pods -A | grep -v -E 'Running|Completed'
   infra/verify.sh
   ```
4. Update `infra/node-prep.sh` and the build script so new nodes default to the new minor, and record the upgrade in `notes/week-10.md` with how long each node took.
5. Commit: `git add infra notes && git commit -m "feat: lab-kubeadm upgraded to v1.37"`.

:::details Stuck? Reference checks after the upgrade
```bash
kubectl get nodes -o custom-columns=NAME:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion
kubectl -n kube-system get pods -o custom-columns=NAME:.metadata.name,IMAGE:.spec.containers[0].image | grep -E 'apiserver|controller|scheduler|proxy|etcd'
kubectl get pods -A | grep -v -E 'Running|Completed'
kubectl get pods -l app=keepup -o wide
```
`kubeadm upgrade node` fails on a worker only if kubeadm itself is still the old version, so check `kubeadm version -o short` first.
:::

### Check yourself
- Which nodes run `kubeadm upgrade apply`, and which run `kubeadm upgrade node`?
- What does `kubeadm upgrade node` do on a worker?
- How would you upgrade a cluster from v1.36 to v1.38?

Docs: upg kupgref

## Day 4: Certificates and kubelet credentials
Goal: Check and renew control plane certificates by hand, and understand how kubelets rotate their own.

### Learn (20 min)
- kubeadm's component certificates last one year. Every `kubeadm upgrade` renews them, which is one reason to upgrade regularly. `kubeadm certs renew` does it by hand; the control plane static pods must then be restarted to load the new files.
- The kubeconfig files in `/etc/kubernetes` contain embedded client certificates and are renewed by the same command. Your copied `~/.kube/config` is not: copy `admin.conf` again after a renewal.
- The kubelet's client certificate rotates automatically (`rotateCertificates: true`), stored under `/var/lib/kubelet/pki/`. Its serving certificate is self-signed by default.
- The CA itself lasts ten years. Renewing the CA is a much bigger job, and `kubeadm certs renew` doesn't do it.
- **How to learn this:**
  - **Anchor:** Control plane certificates expire after a year, and an upgrade renews them. Kubelet client certificates rotate themselves. Nothing renews the CA.
  - **Inspect or break:** Run `check-expiration` before and after `renew all`, then hide `apiserver.crt` on `cp3` and find the crash from `crictl logs`.
  - **Recall check:** Without notes, state what renews on upgrade, what rotates automatically, and what you must restart after a manual renewal.
  - **Log it:** Log the exact crash message from the missing certificate in `notes/mistakes.md`.
  - **Next:** Day 5 removes and replaces a node, which also exercises the kubelet's bootstrap certificate.
- **Read more:** [Certificate management: manual certificate renewal](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-certs/#manual-certificate-renewal); [Kubelet TLS bootstrapping](https://kubernetes.io/docs/reference/access-authn-authz/kubelet-tls-bootstrapping/)
- **Tutorial (optional):** [Certificate Management with kubeadm](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-certs/). Go to: Certificate expiry and management, then Manual certificate renewal. Why: the official guide to checking and renewing every kubeadm certificate. About 15 min.

### Do
1. Look at expiry dates on `cp1` and on a worker's kubelet:
   ```bash
   ssh lab@cp1 'sudo kubeadm certs check-expiration'
   ssh lab@worker1 'sudo ls -l /var/lib/kubelet/pki/; sudo openssl x509 -in /var/lib/kubelet/pki/kubelet-client-current.pem -noout -enddate'
   ```
2. Renew everything on `cp1` and restart its control plane pods by moving the manifests out and back:
   ```bash
   ssh lab@cp1
   sudo kubeadm certs renew all
   sudo mkdir -p /root/manifests-hold
   sudo mv /etc/kubernetes/manifests/*.yaml /root/manifests-hold/
   sleep 20; sudo crictl ps | grep -E 'kube-|etcd' || echo "control plane stopped"
   sudo mv /root/manifests-hold/*.yaml /etc/kubernetes/manifests/
   sleep 40; sudo kubeadm certs check-expiration | head -8
   ```
   Do one control plane at a time: HAProxy keeps the API available through the other two.
3. Refresh your copies of the admin kubeconfig (on `cp1` and on the host) and confirm the new certificate is in use:
   ```bash
   ssh lab@cp1 'sudo cp /etc/kubernetes/admin.conf ~/.kube/config'
   kubectl config view --raw -o jsonpath='{.users[?(@.name=="kubernetes-admin")].user.client-certificate-data}' | base64 -d | openssl x509 -noout -enddate
   ```
   If the host's copy still shows the old date, merge `admin.conf` into `~/.kube/config` again as in week 8.
4. Break it on purpose: on `cp3`, move `apiserver.crt` and `apiserver.key` out of `/etc/kubernetes/pki/` and restart the kubelet. The API server container crash-loops. Find the reason with `sudo crictl ps -a | grep apiserver` and `sudo crictl logs`, then fix it by moving the files back, or regenerate them from the cluster's own settings: `kubectl -n kube-system get cm kubeadm-config -o jsonpath='{.data.ClusterConfiguration}' > /tmp/cc.yaml` (from another node) and `sudo kubeadm init phase certs apiserver --config /tmp/cc.yaml` on `cp3`.
5. Commit a certificate runbook in `infra/upgrade/certificates.md`: `git add infra && git commit -m "notes: certificate renewal runbook"`.

:::details Stuck? Reference for the missing API server certificate
```bash
sudo crictl ps -a | grep apiserver
sudo crictl logs $(sudo crictl ps -a --name kube-apiserver -q | head -1) 2>&1 | tail -3   # open ...apiserver.crt: no such file
# fix 1: move the files back
sudo mv /root/apiserver.* /etc/kubernetes/pki/
# fix 2: regenerate from the cluster's configuration
kubectl -n kube-system get cm kubeadm-config -o jsonpath='{.data.ClusterConfiguration}' > /tmp/cc.yaml
sudo kubeadm init phase certs apiserver --config /tmp/cc.yaml
sudo systemctl restart kubelet
```
After a renewal, check `sudo kubeadm certs check-expiration` and restart each static pod (move the manifests out and back).
:::

### Check yourself
- After `kubeadm certs renew all`, why does nothing change until you restart the static pods?
- Which certificate does the kubelet renew by itself?
- What does `kubeadm certs renew` not renew?

Docs: certs pki kubelettls

## Day 5: Remove, reset and replace a node
Goal: Take a worker out of the cluster cleanly, wipe it, and join a replacement, as you would after a hardware failure.

### Learn (15 min)
- Removing a node is three steps: drain it, delete the Node object, and run `kubeadm reset` on the machine to remove its certificates, manifests and kubelet config. `kubeadm reset` doesn't clean iptables or nftables rules or CNI config; the output tells you what to remove by hand.
- A node that dies without being drained shows `NotReady`, then `unreachable` taints; its pods are evicted after five minutes and recreated elsewhere if there's room.
- A rebuilt machine joins with a fresh token just like the first time. If it had the same name, delete the old Node object first.
- **How to learn this:**
  - **Anchor:** Removing a node is drain, delete the Node object, then reset the machine. A node that dies is slower: heartbeat loss, taint, then eviction.
  - **Inspect or break:** Time a hard failure with `virsh destroy` from the first `NotReady` to the pods running elsewhere. Read what `kubeadm reset` tells you it didn't clean.
  - **Recall check:** State the three steps to remove a node, and the two things `kubeadm reset` leaves behind.
  - **Log it:** Log your measured failover time in `notes/mistakes.md` next to the setting that controls it.
  - **Next:** Day 6 puts build, upgrade and restore against the clock.
- **Read more:** [kubeadm reset: reset workflow](https://kubernetes.io/docs/reference/setup-tools/kubeadm/kubeadm-reset/#reset-workflow); [Taint-based evictions](https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/#taint-based-evictions)

### Do
1. Remove `worker2` cleanly:
   ```bash
   kubectl drain worker2 --ignore-daemonsets --delete-emptydir-data
   kubectl delete node worker2
   ssh lab@worker2 'sudo kubeadm reset -f && sudo rm -rf /etc/cni/net.d && sudo systemctl restart containerd'
   kubectl get nodes
   ```
2. Rejoin it with a fresh token and check it comes back Ready:
   ```bash
   JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
   ssh lab@worker2 "sudo $JOIN"
   kubectl get nodes -w
   ```
3. Simulate a hardware failure: `sudo virsh destroy worker1` and leave it. Watch the node go `NotReady`, read its taints with `kubectl describe node worker1 | grep -i taint`, and time how long until its pods are recreated on `worker2`.
4. Replace it with a brand new VM instead of repairing it: destroy it with `infra/destroy-vm.sh worker1 21`, recreate it with `infra/create-vm.sh`, prep it, delete the old Node object, and join it. Time the whole replacement.
5. Check that the cluster is clean: no leftover Node objects, all pods Running, `infra/verify.sh` passes.
6. Add `infra/replace-worker.sh NAME OCTET` that wraps step 4, and commit: `git add infra && git commit -m "feat: replace-worker script"`.

:::details Stuck? Reference replace-worker.sh
```bash infra/replace-worker.sh
#!/bin/bash
# usage: infra/replace-worker.sh NAME OCTET
set -euo pipefail
NAME=$1 OCT=$2
cd "$(dirname "$0")"
kubectl drain "$NAME" --ignore-daemonsets --delete-emptydir-data --force --timeout=60s || true
kubectl delete node "$NAME" --ignore-not-found
./destroy-vm.sh "$NAME" "$OCT" || true
./create-vm.sh "$NAME" 4 16384 60 "$OCT"
sleep 90
ssh -o StrictHostKeyChecking=accept-new lab@"$NAME" 'cloud-init status --wait >/dev/null'
scp hosts node-prep.sh lab@"$NAME":/tmp/
ssh lab@"$NAME" "cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null && sudo K8S_MINOR=${K8S_MINOR:-v1.37} bash /tmp/node-prep.sh worker"
JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
ssh lab@"$NAME" "sudo $JOIN"
kubectl get nodes
```
:::

### Check yourself
- What does `kubeadm reset` leave behind?
- How long after a worker dies are its pods recreated elsewhere, and what decides that?
- Why delete the old Node object before a replacement with the same name joins?

Docs: kreset nodes taint

## Day 6 (weekend): Gate rehearsal: build fresh, upgrade, back up and restore
Goal: Run the first three parts of the phase 3 gate against the clock: build a fresh cluster at the old minor, upgrade it, and take and restore an etcd backup. Allow about 3.5 hours.

### Learn (10 min)
- The phase 3 gate: build a fresh cluster from the VMs, upgrade it one minor version, take and restore an etcd backup, and fix three scenarios you haven't seen before. Today covers everything except the scenarios, which come in week 12.
- Restore on a single control plane is the exam-style task. Build today's rehearsal cluster with one control plane (`HA=0`) so the restore matches what you practised in week 9.
- **How to learn this:**
  - **Anchor:** The gate rewards a repeatable procedure. Every minute spent searching is a missing line in a runbook.
  - **Inspect or break:** Restore into an existing data directory on purpose and read why `etcdutl` refuses. Count each lookup outside `infra/` and the kubernetes.io docs.
  - **Recall check:** Do the three stages in order without opening notes, then diff your commands against your runbook.
  - **Log it:** Log stage times and each lookup in `notes/week-10.md`; log the slowest stage in `notes/mistakes.md`.
  - **Next:** Week 11 moves from running the cluster to controlling who can use it.
- **Read more:** [Upgrading kubeadm clusters](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/); [Restoring an etcd cluster](https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/#restoring-an-etcd-cluster)

### Do
1. Destroy lab-kubeadm completely (all VMs, the `lab-kubeadm` context) and reset your scripts to the old minor (`K8S_MINOR=v1.36`).
2. Start a timer and build: `K8S_MINOR=v1.36 CALICO=<version> infra/build-lab-kubeadm.sh`. Merge the kubeconfig and run `infra/verify.sh`. Record the time.
3. Create a marker Deployment `gate-before`, take an etcd snapshot to `/var/backups/etcd/gate.db`, then create `gate-after`.
4. Upgrade the whole cluster one minor version from your runbook, without looking anything up outside the repo and the kubernetes.io docs. Record the time.
5. Restore the snapshot from step 3 and prove `gate-before` exists and `gate-after` doesn't. Record the time.
6. Rebuild lab-kubeadm the normal way afterwards (`HA=1`, new minor), because Istio in phase 5 runs on it.
7. Break it on purpose: try `etcdutl snapshot restore /var/backups/etcd/gate.db --data-dir /var/lib/etcd` while that directory exists. Read the refusal, then restore into a new directory as in week 9.
8. Write `notes/week-10.md` with your three stage times and anything you had to look up, then commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "drill: gate rehearsal build, upgrade, restore" && git push -u origin phase-03/week-10-upgrades
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference sequence and the restore refusal
```bash
# stage 1: K8S_MINOR=v1.36 CALICO=<release> HA=0 infra/build-lab-kubeadm.sh && infra/verify.sh
# stage 2: snapshot, marker, upgrade (week 10 runbook), then restore
sudo etcdutl snapshot restore /var/backups/etcd/gate.db --data-dir /var/lib/etcd
#   fails: the data dir already exists. Restore into a new directory instead:
sudo etcdutl snapshot restore /var/backups/etcd/gate.db --data-dir /var/lib/etcd-restore
```
After the restore the cluster is back at the control plane version of the snapshot's time, so check `kubectl get nodes` for version skew between restored state and the upgraded kubelets, and re-run `kubeadm upgrade` if needed.
:::

### Check yourself
- Which of the three stages took longest, and what in the repo would make it faster?
- Did you need anything that isn't in `infra/` or your runbooks?
- If the upgrade had failed halfway, what would you have restored from?

Docs: upg etcd kinit
