---
week: 12
phase: 3
title: Troubleshooting and the phase 3 gate
short: Troubleshooting
cluster: lab-kubeadm
branch: phase-03/week-12-troubleshooting
summary: Write break/fix scenarios for yourself, or ask a friend to break the cluster, and fix them with `journalctl -u kubelet`, `crictl`, `kubectl describe` and the control plane logs.
lede: Troubleshooting is 30% of the CKA. This week you work through every failure on the course list, build a script that breaks the cluster at random so you can't prepare, and finish by passing the phase 3 gate without notes.
links: dbgc dbgpod dbgsvc crictl
---
Each session breaks one layer and fixes it from the symptoms. Resist reading the cause before you've found it: the skill you're building is the search, not the answer.

### Scenarios to cover
- A node stuck `NotReady`; a stopped kubelet or container runtime.
- A typo in a static pod manifest.
- Broken cluster DNS; a Service with the wrong selector.
- A NetworkPolicy that blocks too much; a pod that cannot be scheduled.

## Day 1: A method, and nodes that go NotReady
Goal: A fixed troubleshooting order you can run without thinking, applied to dead kubelets and runtimes.

### Learn (25 min)
- Work from the outside in and from the symptom to the layer: `kubectl get` (what state?), `kubectl describe` and events (what does the cluster say?), logs (what does the component say?), then the node itself (`systemctl`, `journalctl`, `crictl`).
- A node is `NotReady` when its kubelet stops posting status, or posts that something is wrong (runtime down, CNI not ready, disk or memory pressure). The Conditions table in `kubectl describe node` gives the reason and the time of the last heartbeat.
- On the node, the kubelet is a systemd service, so `systemctl status kubelet` and `journalctl -u kubelet` are the first stops. If the kubelet is fine but complains about the runtime, check `systemctl status containerd` and `crictl info`.
- `kubectl debug node/NAME -it --image=busybox:stable` starts a pod on the node with the host filesystem at `/host`, which is handy when you can't SSH, as in some exam setups.
- **How to learn this:**
  - **Anchor:** Troubleshooting is a fixed funnel: object state, events, component logs, then the node. The order matters more than any single command.
  - **Inspect or break:** Stop the kubelet, then the runtime, then break its config. Compare the `describe node` conditions each time.
  - **Recall check:** Recite your funnel and the first three commands for a `NotReady` node, without notes.
  - **Log it:** Log the symptom and layer of each fault in `notes/troubleshooting.md` and `notes/mistakes.md`.
  - **Next:** Day 2 breaks the control plane so far that `kubectl` stops working.
- **Read more:** [Troubleshooting clusters: worker nodes](https://kubernetes.io/docs/tasks/debug/debug-cluster/#worker-nodes); [Debugging a node with kubectl debug](https://kubernetes.io/docs/tasks/debug/debug-cluster/kubectl-node-debug/)
- **Tutorial (optional):** [Troubleshooting Clusters](https://kubernetes.io/docs/tasks/debug/debug-cluster/). Go to: Example: debugging a down/unreachable node. Why: the official worked example of tracing a down node, as a second method alongside yours. About 15 min.

### Do
1. Start the branch, and write the method on a card in `notes/troubleshooting.md` so you can recite it:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-12-troubleshooting
   mkdir -p drills/breakfix
   kubectl config use-context lab-kubeadm
   ```
2. Scenario: stopped kubelet. Break, then diagnose only from the outside first:
   ```bash
   ssh lab@worker1 'sudo systemctl stop kubelet'
   kubectl get nodes -w           # about 50 s until NotReady
   kubectl describe node worker1 | sed -n '/Conditions/,/Addresses/p'
   ```
   Then fix it from the node: `ssh lab@worker1 'systemctl status kubelet --no-pager; sudo systemctl enable --now kubelet'`.
3. Scenario: stopped runtime. Stop `containerd` on `worker2` and compare the node condition message and the kubelet log with step 2:
   ```bash
   ssh lab@worker2 'sudo systemctl stop containerd'
   ssh lab@worker2 'sudo journalctl -u kubelet --since "2 min ago" --no-pager | tail -15'
   ```
4. Scenario: kubelet that won't start. On `worker1`, change `clientCAFile` in `/var/lib/kubelet/config.yaml` to a path that doesn't exist and restart the kubelet. It crash-loops. Find the line in `journalctl -u kubelet` that names the file, and fix it.
5. Use `kubectl debug node` to look at `worker2`'s kubelet config without SSH:
   ```bash
   kubectl debug node/worker2 -it --image=busybox:stable -- cat /host/var/lib/kubelet/config.yaml | head
   kubectl get pods | grep node-debugger    # clean up these pods afterwards
   ```
6. Write each scenario as `drills/breakfix/NN-name.md` (break and symptoms) with its fix in `drills/solutions/breakfix/NN-name.md` and commit: `git add drills notes && git commit -m "drill: node NotReady scenarios"`.

:::details Stuck? Reference fixes for the node scenarios
```bash
# stopped kubelet
ssh lab@worker1 'sudo systemctl enable --now kubelet'
# stopped runtime
ssh lab@worker2 'sudo systemctl start containerd && sudo systemctl restart kubelet'
# bad clientCAFile
ssh lab@worker1 "sudo sed -i 's#clientCAFile: .*#clientCAFile: /etc/kubernetes/pki/ca.crt#' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"
```
The tell-tales: a stopped kubelet shows `Kubelet stopped posting node status`; a stopped runtime keeps heartbeating but reports `container runtime is down` or `PLEG is not healthy`; the bad file path shows up as an explicit `no such file` line in `journalctl -u kubelet`. Save these as `drills/solutions/breakfix/` entries.
:::

### Check yourself
- A node is `NotReady`. What are your first three commands, in order?
- How does a stopped containerd look different from a stopped kubelet in `kubectl describe node`?
- Where does the kubelet read its configuration from on a kubeadm node?

Docs: dbgc nodes kdebug

## Day 2: Broken control plane components
Goal: Fix a control plane that you can't reach with `kubectl`, using only the node, `crictl` and logs.

### Learn (20 min)
- A typo in `/etc/kubernetes/manifests/kube-apiserver.yaml` stops the API server. If it's your only API server, `kubectl` stops too, and only node-level tools work: `crictl ps -a`, `crictl logs`, `journalctl -u kubelet` and the files in `/var/log/pods/` and `/var/log/containers/`.
- YAML syntax errors stop the kubelet from even creating the pod, so there's no container to read: the kubelet log has the parse error. A bad flag value lets the container start and crash, so `crictl logs` on the exited container has the error.
- A broken scheduler leaves new pods Pending with no events. A broken controller manager leaves Deployments without ReplicaSets or pods, and nothing reconciles. Both look like "the cluster ignores me".
- With three control planes behind HAProxy, a broken API server on one node is hidden by the other two. To practise the single-node experience, talk to that node directly: `kubectl --server=https://cp1:6443`.
- **How to learn this:**
  - **Anchor:** Static pod manifests are the control plane. When they break, only the node's own tools can see why.
  - **Inspect or break:** Break one flag and then one indent, and find where each error lives: container log or kubelet log. Break the scheduler and the controller manager and read the quiet symptoms.
  - **Recall check:** Write the three node-level places to look when `kubectl` says connection refused.
  - **Log it:** Log the quiet symptom of each broken component in `notes/mistakes.md`.
  - **Next:** Day 3 turns to the cluster's naming and routing layers.
- **Read more:** [Troubleshooting clusters: control plane nodes](https://kubernetes.io/docs/tasks/debug/debug-cluster/#control-plane-nodes); [crictl](https://kubernetes.io/docs/tasks/debug/debug-cluster/crictl/)
- **Tutorial (optional):** [Debugging Kubernetes nodes with crictl](https://kubernetes.io/docs/tasks/debug/debug-cluster/crictl/). Go to: Example crictl commands. Why: the crictl commands you need when the API server is down and kubectl fails. About 10 min.

### Do
1. Scenario: a flag typo in the API server on `cp1`. Back up the manifest, break it, and watch from `cp1` only:
   ```bash
   ssh lab@cp1
   sudo cp /etc/kubernetes/manifests/kube-apiserver.yaml /root/apiserver.bak
   sudo sed -i 's/--secure-port=6443/--secure-prot=6443/' /etc/kubernetes/manifests/kube-apiserver.yaml
   kubectl --server=https://cp1:6443 get nodes        # fails
   sudo crictl ps -a --name kube-apiserver
   sudo crictl logs $(sudo crictl ps -a --name kube-apiserver -q | head -1) 2>&1 | tail -5
   ```
   Fix it by editing the manifest, not by restoring the backup.
2. Scenario: a YAML error in the same file (delete a space so a line's indentation breaks). This time there's no new container. Find the parse error in `sudo journalctl -u kubelet --since "2 min ago" | grep -i apiserver`.
3. Scenario: wrong etcd address. Change `--etcd-servers` to port 2380 on `cp1`, find the connection errors in the API server container log, and fix it.
4. Scenario: a broken scheduler. On all three control planes, change the scheduler's `--kubeconfig` path to one that doesn't exist (or move `kube-scheduler.yaml` out of the folder on all three). Create a Deployment and describe one of its Pending pods: no events. Find the crashing or missing scheduler with `kubectl -n kube-system get pods -l component=kube-scheduler`, and fix it.
5. Scenario: a broken controller manager. Do the same to `kube-controller-manager` on all three. `kubectl create deploy x --image=nginx:stable` succeeds, but `kubectl get rs` shows nothing. Fix it.
6. Write all five scenarios into `drills/breakfix/` and commit: `git add drills && git commit -m "drill: control plane break/fix scenarios"`.

:::details Stuck? Reference fixes for the control plane scenarios
```bash
# flag typo
sudo vi /etc/kubernetes/manifests/kube-apiserver.yaml           # --secure-port=6443
# YAML error: journalctl -u kubelet shows the parse error; fix the indent, the kubelet retries by itself
# wrong etcd address
sudo grep etcd-servers /etc/kubernetes/manifests/kube-apiserver.yaml     # https://127.0.0.1:2379
# scheduler or controller manager (do all three nodes)
sudo grep -n kubeconfig /etc/kubernetes/manifests/kube-scheduler.yaml    # /etc/kubernetes/scheduler.conf
ls /etc/kubernetes/manifests/                                            # all four files present?
kubectl -n kube-system get pods -l component=kube-scheduler
```
Remember a manifest edit restarts the pod by itself; you don't run anything afterwards.
:::

### Check yourself
- `kubectl` gets "connection refused". Which three node-level places do you look?
- What's the difference in symptoms between a YAML error and a bad flag in a static pod manifest?
- A Deployment exists but has no ReplicaSet. Which component do you check?

Docs: dbgc static crictl

## Day 3: DNS and Services
Goal: Diagnose name resolution and Service routing failures layer by layer.

### Learn (20 min)
- Test DNS from a pod, never from the node: `kubectl run t --rm -it --image=busybox:stable --restart=Never -- nslookup kubernetes.default`. If that fails, check the CoreDNS pods, their logs, the `kube-dns` Service and its endpoints, and the Corefile.
- If DNS works but a Service doesn't answer, check its endpoints. Empty endpoints mean the selector doesn't match or the pods aren't Ready. Endpoints present but connections refused usually means a wrong `targetPort`.
- The pod's `/etc/resolv.conf` points at the `kube-dns` Service IP, which comes from the kubelet's `clusterDNS` setting. If they disagree, every pod on that node has broken DNS.
- **How to learn this:**
  - **Anchor:** Test from a pod, one layer at a time: name, Service, endpoints, port, then the pod itself.
  - **Inspect or break:** Break CoreDNS three ways, then a selector and a `targetPort`. For each, name the one command that points at it.
  - **Recall check:** Without notes, give the diagnosis order for 'Service doesn't work' and the symptom of each break.
  - **Log it:** Log each break's tell-tale in `notes/mistakes.md`.
  - **Next:** Day 4 adds the two layers that silently block traffic: policy and scheduling.
- **Read more:** [Debugging DNS resolution](https://kubernetes.io/docs/tasks/administer-cluster/dns-debugging-resolution/); [Debug Services](https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/)
- **Tutorial (optional):** [Debug Services](https://kubernetes.io/docs/tasks/debug/debug-application/debug-service/). Go to: Does the Service work by DNS name?, then Does the Service have any EndpointSlices?. Why: the official ordered checklist for a Service that does not work. About 20 min.

### Do
1. Scenario: CoreDNS has no replicas. `kubectl -n kube-system scale deploy coredns --replicas=0`. Diagnose from a test pod, then fix.
2. Scenario: a broken Corefile. Edit the `coredns` ConfigMap and misspell a plugin name (for example `forwrd`), then restart CoreDNS. The pods crash-loop. Read why with `kubectl -n kube-system logs -l k8s-app=kube-dns --previous` and fix it.
3. Scenario: the `kube-dns` Service selects nothing. Patch its selector to `k8s-app: kube-dnss`. Pods time out on lookups even though CoreDNS is Running. Find it through the empty endpoints and fix it.
4. Scenario: a Service with the wrong selector. Create a Deployment `shop` and a Service whose selector has a typo; a client gets "connection refused" or times out. Find and fix it from the EndpointSlice.
5. Scenario: the wrong `targetPort`. Point the Service at port 8080 when nginx listens on 80. Endpoints exist; connections are refused. Prove it by connecting to a pod IP directly on 80 and 8080.
6. Scenario: node-level DNS config. On `worker2`, change `clusterDNS` in `/var/lib/kubelet/config.yaml` to `10.96.0.99` and restart the kubelet. Only new pods on `worker2` break. Find it by comparing `/etc/resolv.conf` in pods on each node.
7. Write the scenarios into `drills/breakfix/` and commit: `git add drills && git commit -m "drill: dns and service break/fix scenarios"`.

:::details Stuck? Reference fixes for DNS and Service scenarios
```bash
kubectl -n kube-system scale deploy coredns --replicas=2
kubectl -n kube-system edit cm coredns                      # fix the plugin name, then
kubectl -n kube-system rollout restart deploy coredns
kubectl -n kube-system patch svc kube-dns -p '{"spec":{"selector":{"k8s-app":"kube-dns"}}}'
kubectl get endpointslices -l kubernetes.io/service-name=shop
kubectl patch svc shop -p '{"spec":{"ports":[{"port":80,"targetPort":80}]}}'
ssh lab@worker2 "sudo sed -i 's/10.96.0.99/10.96.0.10/' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"
```
Take the real `kube-dns` address from `kubectl -n kube-system get svc kube-dns`. Empty endpoints mean a selector problem; endpoints with refused connections mean a port problem.
:::

### Check yourself
- DNS lookups fail but CoreDNS pods are Running. What two things do you check next?
- A Service has endpoints but connections are refused. What's the likely cause?
- Why test DNS from a pod rather than from the node?

Docs: dnsdebug dbgsvc dns

## Day 4: Policies and scheduling failures
Goal: Find traffic blocked by NetworkPolicy and pods blocked by the scheduler, quickly and without guessing.

### Learn (20 min)
- If traffic between pods fails and DNS and endpoints look right, list the NetworkPolicies in both the source and destination namespaces. A default deny on either side, or a missing DNS egress rule, explains most cases.
- Calico enforces policy on lab-kubeadm. `kubectl get networkpolicy -A` and `kubectl describe networkpolicy` show the selectors; read them as "which pods does this select, and what does it allow in or out".
- Pending pods always have a `FailedScheduling` event, unless the scheduler is down. The message lists every reason: insufficient resources, taints, affinity, unbound PVCs, or node selectors.
- `kubectl get pod -o wide` plus `kubectl describe pod` plus `kubectl get events --sort-by=.lastTimestamp` cover nearly every pod-level failure.
- **How to learn this:**
  - **Anchor:** A NetworkPolicy selects pods and then allows only what it lists. A `FailedScheduling` event lists every reason a pod can't be placed.
  - **Inspect or break:** Apply default-deny and add back the minimum. Make a pod unschedulable for three reasons and fix them one by one.
  - **Recall check:** Write a deny-all and a DNS-egress policy from the docs example in under three minutes.
  - **Log it:** Log each policy you got wrong and why in `notes/mistakes.md`.
  - **Next:** Day 5 randomises all of this so you can't predict it.
- **Read more:** [Network policies: default policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/#default-policies); [Debug Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/)
- **Tutorial (optional):** [Debug Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/). Go to: My pod stays pending. Why: the official causes and fixes for Pending, Waiting and crashing pods. About 15 min.

### Do
1. Scenario: a policy that blocks too much. In namespace `shop`, apply a default-deny for both Ingress and Egress, then watch the app fail. List the policies, explain each failure (including DNS), and add the minimum policies to make it work again: frontend to backend on its port, and DNS egress.
2. Scenario: the wrong namespace label. Write a policy that allows ingress from namespaces labelled `team=web` and forget to label the client namespace. Find it by comparing the policy's selector with `kubectl get ns --show-labels`.
3. Scenario: unschedulable for three reasons at once. Create a pod that requests 64 CPUs, has a `nodeSelector` nobody matches, and uses a PVC with a nonexistent StorageClass. Read the event and fix each reason in turn, re-reading the event after each fix.
4. Scenario: cordoned nodes. Cordon both workers and scale a Deployment up. Find the cause and uncordon.
5. Scenario: application failures. Create one pod each with a bad image tag, a command that exits 1, and a liveness probe on a wrong port. Name the status of each (`ImagePullBackOff`, `CrashLoopBackOff`, restarting `Running`) and the command that shows the reason.
6. Write the scenarios into `drills/breakfix/` and commit: `git add drills && git commit -m "drill: policy and scheduling break/fix scenarios"`.

:::details Stuck? Reference policies and event reading
```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: allow-dns-egress, namespace: shop}
spec:
  podSelector: {}
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: kube-system}}
          podSelector: {matchLabels: {k8s-app: kube-dns}}
      ports: [{protocol: UDP, port: 53}, {protocol: TCP, port: 53}]
```
```bash
kubectl label ns clients team=web                   # when the policy allows namespaces labelled team=web
kubectl describe pod <p> | sed -n '/Events/,$p'     # read every reason in "0/N nodes are available"
kubectl uncordon worker1 worker2
kubectl logs <pod> --previous                       # a crashed container's last output
```
:::

### Check yourself
- Traffic fails after someone adds a policy. Which two namespaces' policies do you read?
- A pod event says "0/5 nodes are available" with four different reasons. How do you work through them?
- How do you see the logs of a container that already crashed?

Docs: np dbgpod assign

## Day 5: A random break script
Goal: A script that breaks lab-kubeadm in one of many ways you can't predict, so the gate tests diagnosis rather than memory.

### Learn (10 min)
- The gate asks you to fix three scenarios you haven't seen before. A friend is the best breaker. If you don't have one, a script that picks at random, from a list larger than you remember, is the next best thing.
- Each break needs a matching restore path in case you get stuck, kept where you won't see it during the drill (a separate file, read only afterwards).
- **How to learn this:**
  - **Anchor:** Real faults are unseen. A random break tests the method, not the memory.
  - **Inspect or break:** Run `break.sh` without looking at which function ran. After each fix, read the log and see whether the method found it or you guessed.
  - **Recall check:** Name your slowest diagnosis and the first command you should have run.
  - **Log it:** Log every break you couldn't place in `notes/mistakes.md`, and add a new one to the script.
  - **Next:** Day 6 is the gate: build, upgrade, restore and three unseen fixes.
- **Read more:** [Troubleshooting clusters](https://kubernetes.io/docs/tasks/debug/debug-cluster/); [Debug Pods](https://kubernetes.io/docs/tasks/debug/debug-application/debug-pods/)

### Do
1. Write `drills/breakfix/break.sh` with at least 12 numbered break functions covering every scenario type this week, and a `restore` note for each in `drills/solutions/breakfix/restore.md`. Pick at random and record the choice in a file you don't read:
   ```bash drills/breakfix/break.sh (skeleton)
   #!/bin/bash
   # usage: break.sh            breaks one random thing and records which in ~/.lastbreak
   set -euo pipefail
   b01() { ssh lab@worker1 'sudo systemctl stop kubelet'; }
   b02() { ssh lab@worker2 'sudo systemctl stop containerd'; }
   b03() { kubectl -n kube-system scale deploy coredns --replicas=0; }
   b04() { kubectl -n default patch svc shop -p '{"spec":{"selector":{"app":"shopp"}}}'; }
   b05() { ssh lab@worker1 "sudo sed -i 's#clientCAFile: .*#clientCAFile: /etc/kubernetes/pki/nope.crt#' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"; }
   # ... b06 to b12: static pod typo on all control planes, wrong targetPort,
   # deny-all policy in shop, cordon both workers, taint both workers,
   # Corefile typo, kube-dns selector typo
   n=$(printf '%02d' $(( RANDOM % 12 + 1 )))
   echo "b$n $(date)" >> ~/.lastbreak
   "b$n"
   echo "Something is broken. Start the clock."
   ```
2. Set up a baseline app for the breaks to hit: a Deployment and Service `shop` in `default` with a client pod that curls it every 5 seconds, so you notice when something fails.
3. Run the script three times (fixing in between) and time each diagnosis. Note any break where you didn't know where to start.
4. Commit: `git add drills && git commit -m "drill: random break script"`.

:::details Stuck? Reference restore notes for the break script
```text
b01 ssh lab@worker1 'sudo systemctl enable --now kubelet'
b02 ssh lab@worker2 'sudo systemctl start containerd'
b03 kubectl -n kube-system scale deploy coredns --replicas=2
b04 kubectl patch svc shop -p '{"spec":{"selector":{"app":"shop"}}}'
b05 fix clientCAFile in /var/lib/kubelet/config.yaml, restart kubelet
b06 to b12: one line each, written when you write the break
```
Keep this file in `drills/solutions/breakfix/restore.md`. Never open it before a drill; open it only if you are truly stuck, and log that in `notes/mistakes.md`.
:::

### Check yourself
- Which break took longest to find, and which layer was it in?
- Did your method from day 1 lead you there, or did you guess?

Docs: dbgc dbgsvc dbgpod

## Day 6 (weekend): The phase 3 gate
Goal: Build a fresh cluster from the VMs, upgrade it one minor version, take and restore an etcd backup, and fix three scenarios you haven't seen before, with no notes. Then commit and tag `phase-03-complete`. Allow about 4 hours.

### Learn (10 min)
- The gate: build a fresh cluster from the VMs, upgrade it one minor version, take and restore an etcd backup, and fix three scenarios you haven't seen before. Commit the scripts and your notes, and tag `phase-03-complete`.
- "No notes" means no `notes/` and no browser history of this week's pages. Your `infra/` scripts and the kubernetes.io docs are allowed, because the scripts are the point of the phase.
- **How to learn this:**
  - **Anchor:** The gate tests whether the whole phase is automated and understood, not just remembered.
  - **Inspect or break:** Set a timer for each part and write down each time you reached for a note, even mentally.
  - **Recall check:** Teach the funnel and the restore steps out loud as if to a colleague, with no notes.
  - **Log it:** Log the gate times and gaps in `notes/phase-03.md`, and the worst gap in `notes/mistakes.md`.
  - **Next:** Week 13 turns phase 3 knowledge into exam speed.
- **Read more:** [Upgrading kubeadm clusters](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/); [Troubleshooting clusters](https://kubernetes.io/docs/tasks/debug/debug-cluster/)

### Do
1. Destroy lab-kubeadm and build it fresh at the old minor from `infra/` (single control plane, as in week 10's rehearsal), and verify it.
2. Take an etcd snapshot, make a change, and restore the snapshot. Prove the change is gone.
3. Upgrade the cluster one minor version, node by node, with a workload and a PDB staying available throughout.
4. Have a friend break it three times, or run `drills/breakfix/break.sh` three times on breaks you haven't used yet (add new ones first if you've seen them all). Fix each without notes. Record each diagnosis time.
5. Rebuild lab-kubeadm in its normal HA form at the current minor with the `nfs-csi` StorageClass, ready for Istio.
6. Write `notes/week-12.md` and a phase 3 summary in `notes/phase-03.md`: what you can now do, the times, and the gaps. Commit, push, merge the pull request, and tag:
   ```bash
   git add . && git commit -m "notes: phase 3 gate" && git push -u origin phase-03/week-12-troubleshooting
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-03-complete -m "Phase 3 gate: build, upgrade, restore and three unseen fixes"
   git push origin phase-03-complete
   ```

:::details Stuck? What a passing gate looks like
- Build: `infra/build-lab-kubeadm.sh` runs unattended and `infra/verify.sh` is green.
- Backup: a snapshot taken with the four TLS flags, `etcdutl snapshot status` clean, marker gone after restore.
- Upgrade: all nodes on the next minor with `keepup` available throughout and `kubeadm upgrade plan` showing nothing left.
- Three unseen faults found with the funnel (state, events, logs, node), each with a recorded time.
- Repo: scripts committed, no kubeconfig or key in git, `phase-03-complete` tag pushed.
:::

### Check yourself
- Could you do the whole gate again tomorrow, from the repo, on a new host?
- Which troubleshooting layer is still slowest for you, and how will you drill it in week 13?
- Is everything you built this phase in `infra/`, with no secrets committed?

Docs: kinit upg etcd dbgc
