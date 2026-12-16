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
The examples upgrade v1.35 to v1.36. If you built a different minor in week 8, add one to it everywhere you see these numbers, and use the exact patch version that `kubeadm upgrade plan` offers, not one from this page.

### Order of work
- Back up etcd before you touch anything.
- First control plane: `kubeadm upgrade apply`. Other control planes: `kubeadm upgrade node`. Then each worker in turn.
- On every node: drain, upgrade the packages, restart the kubelet, uncordon. One node at a time.

## Day 1: Version skew, drain and disruption budgets
Goal: Know which version combinations are allowed, and move workloads off a node safely, including when a PodDisruptionBudget says no.

### Learn (25 min)
- Skew rules (check the policy page for the current wording): in an HA cluster, API servers may differ by at most one minor version. The kubelet and kube-proxy may be up to three minors older than the API server, never newer. The controller manager and scheduler may be one minor older than the API server, never newer. `kubectl` may be one minor either side.
- That's why the order is fixed: control plane first, then kubelets. And why you can't skip a minor with `kubeadm`: v1.35 to v1.37 is two upgrades.
- `kubectl cordon` marks a node unschedulable. `kubectl drain` cordons it and then evicts its pods through the Eviction API, respecting PodDisruptionBudgets. `--ignore-daemonsets` is almost always needed; `--delete-emptydir-data` acknowledges that emptyDir data will be lost.
- A PodDisruptionBudget (`minAvailable` or `maxUnavailable`) limits how many pods of an app may be evicted at once. A PDB that can never be satisfied blocks a drain forever, which is a classic exam scenario.
- Bare pods (no controller) aren't recreated after eviction, so drain refuses to remove them unless you add `--force`.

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
6. Write `drills/maintenance/01-drain-blocked.md` (setup, task, check, budget 5 minutes) and commit: `git add drills && git commit -m "drill: drain blocked by a PDB"`.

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
- The API server is v1.36. May a kubelet be v1.33? v1.37?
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

### Do
1. On `cp1`, switch the repository to the next minor and upgrade kubeadm only:
   ```bash
   ssh lab@cp1
   sudo sed -i 's/v1.35/v1.36/g' /etc/yum.repos.d/kubernetes.repo
   sudo dnf makecache
   sudo dnf list --showduplicates kubeadm --disableexcludes=kubernetes | tail -3
   sudo dnf install -y 'kubeadm-1.36.*' --disableexcludes=kubernetes
   kubeadm version -o short
   ```
2. Plan, read the whole output, then apply the exact version it suggests:
   ```bash
   sudo kubeadm upgrade plan
   sudo kubeadm upgrade apply v1.36.0      # use the version from the plan output
   ```
   While it runs, keep `watch kubectl get pods -l app=keepup` going on the host: the app never notices.
3. Drain `cp1`, upgrade its kubelet and kubectl, restart, and uncordon:
   ```bash
   kubectl drain cp1 --ignore-daemonsets
   sudo dnf install -y 'kubelet-1.36.*' 'kubectl-1.36.*' --disableexcludes=kubernetes
   sudo systemctl daemon-reload && sudo systemctl restart kubelet
   kubectl uncordon cp1
   kubectl get nodes
   ```
4. Look at what changed: `sudo grep image: /etc/kubernetes/manifests/*.yaml`, `kubectl -n kube-system get ds kube-proxy -o jsonpath='{.spec.template.spec.containers[0].image}'`, and `sudo kubeadm certs check-expiration` (the dates moved).
5. Break it on purpose, safely: on `cp2` (not yet upgraded) run `sudo dnf install -y kubelet --disableexcludes=kubernetes` without changing the repo file. Note what dnf offers (the newest v1.35 patch) and that it doesn't jump minors. Undo nothing: a patch upgrade of the old minor is harmless, and tomorrow's upgrade replaces it.
6. Commit an upgrade runbook as you go: `infra/upgrade/control-plane.md` with each command and what to check after it. `git add infra && git commit -m "notes: control plane upgrade runbook"`.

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

### Do
1. Upgrade `cp2` and `cp3` in turn:
   ```bash
   for h in cp2 cp3; do
     ssh lab@$h "sudo sed -i 's/v1.35/v1.36/g' /etc/yum.repos.d/kubernetes.repo &&
       sudo dnf install -y 'kubeadm-1.36.*' --disableexcludes=kubernetes &&
       sudo kubeadm upgrade node"
     kubectl drain $h --ignore-daemonsets
     ssh lab@$h "sudo dnf install -y 'kubelet-1.36.*' 'kubectl-1.36.*' --disableexcludes=kubernetes &&
       sudo systemctl daemon-reload && sudo systemctl restart kubelet"
     kubectl uncordon $h
     kubectl get nodes
   done
   ```
2. Upgrade the workers the same way, checking `keepup` between them:
   ```bash
   for h in worker1 worker2; do
     ssh lab@$h "sudo sed -i 's/v1.35/v1.36/g' /etc/yum.repos.d/kubernetes.repo &&
       sudo dnf install -y 'kubeadm-1.36.*' --disableexcludes=kubernetes &&
       sudo kubeadm upgrade node"
     kubectl drain $h --ignore-daemonsets --delete-emptydir-data
     ssh lab@$h "sudo dnf install -y 'kubelet-1.36.*' 'kubectl-1.36.*' --disableexcludes=kubernetes &&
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
5. Commit: `git add infra notes && git commit -m "feat: lab-kubeadm upgraded to v1.36"`.

### Check yourself
- Which nodes run `kubeadm upgrade apply`, and which run `kubeadm upgrade node`?
- What does `kubeadm upgrade node` do on a worker?
- How would you upgrade a cluster from v1.35 to v1.37?

Docs: upg kupgref

## Day 4: Certificates and kubelet credentials
Goal: Check and renew control plane certificates by hand, and understand how kubelets rotate their own.

### Learn (20 min)
- kubeadm's component certificates last one year. Every `kubeadm upgrade` renews them, which is one reason to upgrade regularly. `kubeadm certs renew` does it by hand; the control plane static pods must then be restarted to load the new files.
- The kubeconfig files in `/etc/kubernetes` contain embedded client certificates and are renewed by the same command. Your copied `~/.kube/config` is not: copy `admin.conf` again after a renewal.
- The kubelet's client certificate rotates automatically (`rotateCertificates: true`), stored under `/var/lib/kubelet/pki/`. Its serving certificate is self-signed by default.
- The CA itself lasts ten years. Renewing the CA is a much bigger job, and `kubeadm certs renew` doesn't do it.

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

### Do
1. Destroy lab-kubeadm completely (all VMs, the `lab-kubeadm` context) and reset your scripts to the old minor (`K8S_MINOR=v1.35`).
2. Start a timer and build: `K8S_MINOR=v1.35 CALICO=<version> infra/build-lab-kubeadm.sh`. Merge the kubeconfig and run `infra/verify.sh`. Record the time.
3. Create a marker Deployment `gate-before`, take an etcd snapshot to `/var/backups/etcd/gate.db`, then create `gate-after`.
4. Upgrade the whole cluster one minor version from your runbook, without looking anything up outside the repo and the kubernetes.io docs. Record the time.
5. Restore the snapshot from step 3 and prove `gate-before` exists and `gate-after` doesn't. Record the time.
6. Rebuild lab-kubeadm the normal way afterwards (`HA=1`, new minor), because Istio in phase 5 runs on it.
7. Write `notes/week-10.md` with your three stage times and anything you had to look up, then commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "drill: gate rehearsal build, upgrade, restore" && git push -u origin phase-03/week-10-upgrades
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

### Check yourself
- Which of the three stages took longest, and what in the repo would make it faster?
- Did you need anything that isn't in `infra/` or your runbooks?
- If the upgrade had failed halfway, what would you have restored from?

Docs: upg etcd kinit
