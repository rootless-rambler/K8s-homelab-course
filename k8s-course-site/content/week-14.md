---
week: 14
phase: 4
title: Simulation
short: Simulation
cluster: lab-kubeadm and lab-k3s
branch: phase-04/week-14-simulation
summary: Run three scenario rounds on freshly rebuilt lab-k3s and lab-kubeadm clusters, then take your first killer.sh session under exam conditions: one sitting, no notes, docs only. Spend a full day reviewing every task you missed or ran slowly, and write the lessons into `notes/`.
lede: This week you leave the cluster you know. You rebuild your own labs so nothing is left over from earlier work, run unseen-style scenario rounds on them, then take your first killer.sh simulator session under exam conditions and spend a full day reviewing it.
links: killer tips
---
Last week you drilled tasks you had seen before. This week removes the safety net. You rebuild your clusters so no leftover state helps you, work through tasks worded differently from your drills, and then take a **killer.sh** session, a practice exam that is deliberately harder than the real one. Each day teaches one skill (how to meet an unfamiliar task, how to read the environment instead of assuming it, how to run a simulator session, how to turn a score into a plan) and gives worked answers with the reasons.

:::note
**Outside reading this week:** two days genuinely need another website, and each says so in a box at the top. **Day 4** needs you to read the Linux Foundation's exam rules pages, and **Day 5** needs you to go to killer.sh to activate and use your simulator session. Exam rules and what your registration includes can change, so **check the current Linux Foundation pages**. As the Linux Foundation describes it, an exam registration includes two killer.sh attempts, each open for 36 hours from activation, but not every exam-only registration includes the simulator, so check your own account before you plan around it.
:::

### This week's plan
- Days 1 to 3: scenario rounds by domain on freshly rebuilt clusters, using your own `drills/` bank reworded so the tasks are unfamiliar, plus a short extra set each evening.
- Day 4: read the rules, warm up, and plan the simulator slot.
- Day 5: killer.sh session 1, in one sitting.
- Day 6: a full review day that turns the score into next week's plan.

### This week's git habit
- Today's branch is `phase-04/week-14-simulation`, created on Day 1.
- Every day ends with a commit, for example `drill: week 14 scenario round, workloads and scheduling`.
- Day 6 ends with a push, a pull request and a merge.

## Day 1: Scenario round, workloads and scheduling
Goal: Work through a round of reworded workload and scheduling scenarios on freshly rebuilt clusters, and keep your times in a log.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The two links at the bottom are the docs pages you would use for static pods and node assignment; opening them once is a good docs-race warm-up.
:::

### Learn (20 min)

#### Why rebuild the cluster first?
Over weeks of practice a cluster collects *leftovers*: namespaces you already made, labels you already set, an alias that only exists in your old shell. Your drills pass partly because of them, and the exam has none. Rebuilding both clusters removes the leftovers, so each task meets you cold, like the exam does. It is like practising a speech in an empty hall instead of in your living room with your notes on the table.

#### Reworded tasks test technique, not memory
If you only ever redo the same task, you learn the answer. If you change the names, numbers and the one awkward detail, you must use the *method*. A good rewording changes: every name and namespace, a number (replicas, port), one requirement (a different object or direction), and adds a way to prove it.

#### Three scheduling tools you must tell apart
Where a pod lands is decided by the **scheduler**. You steer it with:
- **nodeSelector**: "only nodes with this label". Simple and strict. A pod that matches no node stays `Pending`.
- **Taints and tolerations**: a **taint** on a node says "keep out unless you tolerate me", a **toleration** on a pod says "I may enter". Control-plane nodes carry a taint, which is why normal pods avoid them.
- **cordon and drain**: `cordon` marks a node unschedulable (no *new* pods); `drain` cordons it **and** evicts the pods already running there so they restart on other nodes; `uncordon` lets it take work again.

Both nodeSelector and taints are checked **when a pod is being placed**. Changing a label afterwards does not move pods that already run, which matters for today's break-it.

#### Static pods: pods without the cluster
A **static pod** is a pod defined by a file on a node, not by the API. The kubelet on that node watches a folder (on kubeadm nodes, `/etc/kubernetes/manifests`), and starts a pod for every YAML file there. Delete the file and the pod goes. This is how the control plane itself runs on kubeadm. The API server shows a read-only "mirror" copy named `PODNAME-NODENAME`. You cannot delete it with `kubectl`; you remove the file. Do not assume the folder: read it from the kubelet's config on that node.

```bash
sudo grep staticPodPath /var/lib/kubelet/config.yaml
```

#### Words you just met
| Word | Plain meaning |
|---|---|
| Scenario | A task worded differently from the ones you practised |
| nodeSelector | A pod setting: only run on nodes carrying this label |
| Taint / toleration | A node's "keep out" sign / a pod's permission to ignore it |
| Cordon | Stop new pods landing on a node |
| Drain | Cordon, then evict the node's pods so they restart elsewhere |
| Static pod | A pod run by the kubelet straight from a file on the node |
| Mirror pod | The read-only copy of a static pod that the API server shows |

### Do
1. Start the branch and a log file:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-04/week-14-simulation
   printf '| scenario | domain | budget | time | pass | lesson |\n|---|---|---|---|---|---|\n' > notes/scenarios.md
   ```
2. Rebuild so you start clean.
   - **lab-kubeadm:** rebuild it as in week 12 Day 6: destroy the VMs with the loop from step 1, then follow step 4 (`cp.lab` pointing at `lb1`, old kubeconfig entries cleared, the `HA=1 infra/build-lab-kubeadm.sh` command, the new kubeconfig merged). The script's add-ons stage restores everything else the cluster had: `etcdctl`, `etcdutl` and the backup timer on `cp1`, the NFS CSI driver and `nfs-csi` StorageClass, and metrics-server. If one of them is missing, fix the script, not just the cluster.
   - **lab-k3s:** the quick way is to delete every namespace your drills created (keep the system ones, `envoy-gateway-system`, and `net`, where `lab-gw` lives). For a full reinstall, uninstall and reinstall K3s as in week 2's gate, but **do not** copy `k3s.yaml` over `~/.kube/config`, which now also holds lab-kubeadm. Merging isn't enough on its own either: the old lab-k3s cluster and user entries (both usually named `default`) stay in `~/.kube/config` with the old certificates, the entry already there wins a merge, and `kubectl` fails with `x509: certificate signed by unknown authority`. So remove the old entries, rename the new context, then merge:
     ```bash
     sudo /usr/local/bin/k3s-uninstall.sh
     curl -sfL https://get.k3s.io | sudo sh -           # add INSTALL_K3S_VERSION=... after sudo if your notes pin one
     sudo cat /etc/rancher/k3s/k3s.yaml > /tmp/k3s.yaml && chmod 600 /tmp/k3s.yaml
     cp ~/.kube/config ~/.kube/config.bak
     kubectl config get-contexts lab-k3s                # note its CLUSTER and AUTHINFO (usually both "default")
     kubectl config delete-context lab-k3s
     kubectl config delete-cluster default               # use the CLUSTER name you noted
     kubectl config delete-user default                  # use the AUTHINFO name you noted
     KUBECONFIG=/tmp/k3s.yaml kubectl config rename-context default lab-k3s
     KUBECONFIG=/tmp/k3s.yaml:$HOME/.kube/config kubectl config view --flatten > /tmp/merged \
       && mv /tmp/merged ~/.kube/config && chmod 600 ~/.kube/config && rm /tmp/k3s.yaml
     ```
     `kubectl config get-contexts` should list both `lab-k3s` and `lab-kubeadm`. If you get lost, put the old file back with `cp ~/.kube/config.bak ~/.kube/config`. Then reinstall Envoy Gateway and `lab-gw` from week 5 Day 4, which Day 3 needs.

   Check both clusters:
   ```bash
   infra/verify.sh
   kubectl --context lab-kubeadm get storageclass
   kubectl --context lab-kubeadm top nodes
   kubectl --context lab-k3s get nodes
   kubectl --context lab-k3s get ns
   ```
   You should see all nodes `Ready`, `nfs-csi (default)`, CPU and memory for every lab-kubeadm node (metrics-server needs a minute after a build), and only the lab-k3s namespaces you meant to keep. If a rebuild fails, that is itself a useful drill: read the error and fix it, but budget your time, since the point of today is the tasks.
3. Pick six workload and scheduling tasks from your `drills/` bank (Deployments, rollouts, ConfigMaps, Secrets, resources, scheduling, taints, DaemonSets, static pods). Reword each in `drills/exam/week-14-workloads.md` using the recipe above, and give each a budget of about 6 minutes. Do them with the shell setup typed fresh each time (alias, completion, `$do`, `$now`, vimrc).
4. Log each in `notes/scenarios.md`: budget, your time, pass or fail, and one lesson.
5. Back on lab-kubeadm, do this short set from memory:
   - E1 (4 min) `use-context lab-kubeadm`. Create a static pod `audit-log` on `worker1` running `busybox:stable` with `sleep 3600`.
   - E2 (5 min) `use-context lab-kubeadm`. Make sure no new pods are scheduled on `worker2`, move its existing pods elsewhere, then let it accept pods again.
   - E3 (5 min) `use-context lab-kubeadm`. Create a Deployment `pinned` with 2 replicas that runs only on nodes labelled `disk=ssd` (label `worker1`), and show where the pods landed.
6. Break it on purpose: after E3 is working, remove the label, scale `pinned` to 4, and look at the pods:
   ```bash
   k label node worker1 disk-
   k scale deploy pinned --replicas=4
   k get pods -l app=pinned -o wide
   ```
   Then run `k describe pod POD_NAME` on a `Pending` one. The two original pods keep running (the selector is only checked at placement time) but the two new ones are `Pending`. Read the `FailedScheduling` event and say which part of the pod spec caused it (the `nodeSelector`).
7. Save your solutions to `drills/solutions/exam/week-14-workloads.md` and commit:
   ```bash
   git add notes drills && git commit -m "drill: week 14 scenario round, workloads and scheduling"
   ```

:::details Worked solutions, E1 to E3, and why each works
**E1: static pod.**
```bash
k config use-context lab-kubeadm
ssh lab@worker1
sudo grep staticPodPath /var/lib/kubelet/config.yaml      # staticPodPath: /etc/kubernetes/manifests
sudo tee /etc/kubernetes/manifests/audit-log.yaml >/dev/null <<'YAML'
apiVersion: v1
kind: Pod
metadata:
  name: audit-log
spec:
  containers:
    - name: audit-log
      image: busybox:stable
      command: ["sleep", "3600"]
YAML
exit
k get pod audit-log-worker1
```
You should see `audit-log-worker1   1/1   Running` within a few seconds of saving the file. The name is the pod name plus `-` plus the node name; that is how you know it is a mirror. Write the YAML on the node, because `kubectl` may not be configured there. Remember the `exit`. Why it works: the kubelet notices the new file and runs it; no API call was involved. To remove it, delete the file.

**E2: drain and uncordon.**
```bash
k drain worker2 --ignore-daemonsets --delete-emptydir-data
k get nodes                # worker2 shows Ready,SchedulingDisabled
k get pods -A -o wide | grep worker2     # only DaemonSet pods left
k uncordon worker2
```
`--ignore-daemonsets` is needed because DaemonSet pods are meant to run on every node and would refuse to be evicted. `--delete-emptydir-data` accepts that scratch `emptyDir` data is lost. If drain stops with "cannot delete Pods declaring no controller", a bare pod would be lost for good; add `--force` only if the task says it is fine. Drain already cordons, so the "no new pods" requirement is covered.

**E3: pods only on labelled nodes.**
```bash
k label node worker1 disk=ssd
k create deploy pinned --image=nginx:stable --replicas=2 $do > pinned.yaml
vi pinned.yaml            # add under spec.template.spec:  nodeSelector: {disk: ssd}
k apply -f pinned.yaml && k get pods -l app=pinned -o wide
```
In the file, `nodeSelector` sits at the same level as `containers:` (the pod spec, not the Deployment spec). The `-o wide` NODE column should say `worker1` for both. In the break-it, the event reads roughly `0/5 nodes are available: 3 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 2 node(s) didn't match Pod's node affinity/selector` (your node counts will differ): the scheduler lists every reason each node was rejected.
:::

### Check yourself
:::details Which scenario took longest, and why?
Name the task and the cause: slow typing, unfamiliar field, or a rebuild leftover you suddenly missed. Put it in `notes/scenarios.md`.
:::
:::details Where does the kubelet's static pod folder come from, and how did you check it on `worker1`?
From the `staticPodPath` setting in the kubelet's config file. On `worker1` you check it with the command below; on kubeadm the answer is `/etc/kubernetes/manifests`.
```bash
sudo grep staticPodPath /var/lib/kubelet/config.yaml
```
:::
:::details Did you verify every scenario's result before you marked it done?
Verifying means a proof command (`-o wide`, `rollout status`, `can-i`), not "apply printed created". If you skipped it on any, that is a verification miss.
:::

Docs: static drain assign

## Day 2: Scenario round, cluster architecture and troubleshooting
Goal: Do reworded cluster administration and troubleshooting scenarios, and one unseen break on your own cluster.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The links at the bottom (the kubeadm upgrade page and the troubleshooting page) are the ones to open in the exam; the upgrade page in particular lists the exact package commands for both `dnf` and `apt`.
:::

### Learn (20 min)

#### Read the environment, do not remember your own
The exam cluster is not your cluster. Node names, file paths, the package manager (`apt` instead of your `dnf`), even the network plugin may differ. If your habit is "the kubelet config is in `/var/lib/kubelet/config.yaml`" it is usually right, but the fast, safe habit is to **ask the machine**:
```bash
ps aux | grep kubelet                      # shows the exact flags, including --config=...
sudo grep -E 'staticPodPath|clusterDNS' /var/lib/kubelet/config.yaml
ls /etc/kubernetes/manifests               # the control-plane pods, as files
sudo cat /etc/kubernetes/manifests/etcd.yaml | grep -E 'data-dir|cert-file|key-file|trusted-ca'
```
A good comparison is a delivery driver in a new town: they do not drive from memory of their old town, they glance at the street signs. Reading costs seconds and prevents a wrong path.

#### What "unseen" fault-finding looks like
When you do not know what is broken, you do not guess; you run the same first three commands every time:
```bash
k get nodes
k get pods -A | grep -v -E 'Running|Completed'
k get events -A --sort-by=.lastTimestamp | tail -15
```
They answer, in order: is a node down, which pod is sick, and what did the cluster just complain about? Everything after that depends on what these show. If everything looks healthy, the fault is probably in a specific object (a Service with no endpoints, a bad NetworkPolicy), so check the thing the task mentions.

#### Procedures worth knowing by heart
These are the cluster architecture tasks that come as lists. Learn the *shape* of each:
- **etcd restore.** Restoring puts a snapshot into a *new data directory*, then you point etcd at it. On the control-plane node:
  ```bash
  sudo etcdutl snapshot restore /opt/etcd-backup.db --data-dir /var/lib/etcd-restore
  ```
  Then edit `/etc/kubernetes/manifests/etcd.yaml` so the `hostPath` for the `etcd-data` volume is `/var/lib/etcd-restore`. The kubelet notices the changed file and restarts etcd. Wait a minute, then check:
  ```bash
  k get nodes
  ```
  (If your node only has the older `etcdctl`, its `snapshot restore` does the same job; check the etcd docs page.)
- **Joining a node.** On the control plane, this prints the exact join command; run what it prints with `sudo` on the new node:
  ```bash
  sudo kubeadm token create --print-join-command
  ```
- **Upgrade.** Control plane: upgrade the `kubeadm` package, then run `sudo kubeadm upgrade apply vX` (your target version), then drain, upgrade `kubelet` and `kubectl`, restart kubelet, uncordon. Worker: upgrade the `kubeadm` package, run `sudo kubeadm upgrade node`, drain, upgrade `kubelet`, restart, uncordon. The official page lists the commands for your package manager.

#### Leader election and Leases
Some control-plane components run on several nodes but only one is "in charge" at a time. They elect a leader by writing their name into a small object called a **Lease** in `kube-system`. Reading the Lease tells you who currently leads. Its holder name looks like `cp2_3f7a...`: the node name, an underscore, and a random id. To get just the node name you cut at the underscore.

#### Words you just met
| Word | Plain meaning |
|---|---|
| clusterDNS | The kubelet setting telling new pods which DNS server address to use |
| Lease | A tiny object used to elect a leader and to prove a node is alive |
| Leader election | Several copies of a component, one active; the others wait to take over |
| Restore (etcd) | Rebuilding the database from a snapshot into a new folder |
| Join command | The one-line command a new node runs to enter the cluster |

### Do
1. Reword six cluster architecture and troubleshooting tasks from your `drills/` bank (etcd backup and restore, kubeadm upgrade steps, joining a node, RBAC, a CSR user, a node fault) into `drills/exam/week-14-cluster.md`, with budgets of 6 to 8 minutes. Do them and log each in `notes/scenarios.md`. Do the shell setup fresh each time.
2. On lab-kubeadm, run the break script once, without looking at which function ran, and fix the result within 10 minutes using the three first commands from Learn. Log what the fault was and which command revealed it.
   ```bash
   drills/breakfix/break.sh
   ```
3. Short set:
   - E4 (6 min) `use-context lab-kubeadm`. The kubelet on `worker1` uses the wrong cluster DNS address (break it yourself first by editing `clusterDNS`). Fix it so new pods resolve names.
   - E5 (5 min) `use-context lab-kubeadm`. Find which node the `kube-scheduler` leader is running on and write the node name to `/tmp/leader.txt`.
4. Break it on purpose: in E5, first write the file from the Lease holder **without** `cut`, and look at it. You should see something like `cp2_3f7a91c2-...`. A checker expecting the node name `cp2` would fail that. Then add the `cut` and note why.
5. Save solutions to `drills/solutions/exam/week-14-cluster.md` and commit:
   ```bash
   git add notes drills && git commit -m "drill: week 14 scenario round, cluster and troubleshooting"
   ```

:::details Worked solutions, E4 and E5, and why each works
**E4: wrong DNS address in the kubelet.** To break it first, run this on `worker1` (it keeps a copy of the config):
```bash
sudo cp /var/lib/kubelet/config.yaml /root/kubelet.bak
sudo sed -i 's/- 10.96.0.10/- 10.96.0.99/' /var/lib/kubelet/config.yaml
sudo systemctl restart kubelet
```
Symptom: a *new* pod on `worker1` cannot resolve names (`nslookup kubernetes.default` times out or says server failure), while pods on other nodes are fine, because each kubelet writes the DNS address into its own pods' `/etc/resolv.conf`.

The fix:
```bash
k -n kube-system get svc kube-dns -o jsonpath='{.spec.clusterIP}'      # the real DNS address, e.g. 10.96.0.10
ssh lab@worker1 "sudo grep -A2 clusterDNS /var/lib/kubelet/config.yaml"
ssh lab@worker1 "sudo sed -i 's/- 10.96.0.99/- 10.96.0.10/' /var/lib/kubelet/config.yaml && sudo systemctl restart kubelet"
```
Then **create a new pod** on that node and test (pods that already existed keep their old `resolv.conf`, which is a classic trap):
```bash
k run t --rm -it --image=busybox:stable --restart=Never --overrides='{"spec":{"nodeName":"worker1"}}' -- nslookup kubernetes.default
```
You should see an answer with the Service address. Why it works: the cluster DNS Service (`kube-dns`, served by CoreDNS) has a fixed IP, and the kubelet must be told it.

**E5: scheduler leader.**
```bash
k -n kube-system get lease kube-scheduler -o jsonpath='{.spec.holderIdentity}'; echo
k -n kube-system get lease kube-scheduler -o jsonpath='{.spec.holderIdentity}' | cut -d_ -f1 > /tmp/leader.txt
cat /tmp/leader.txt
```
`cut -d_ -f1` means "split on underscore, keep field 1". The first line prints something like `cp2_3f7a91c2-...`, and `/tmp/leader.txt` should hold just `cp2`. If your cluster is not in HA mode, there is only one scheduler and it is always on `cp1`.
:::

### Check yourself
:::details What did you have to look up because the task differed from your lab?
Write each in `notes/scenarios.md`. If the list is long, drill reading the environment (the commands in the Learn section) until it is a reflex.
:::
:::details Which troubleshooting step do you now do first, every time?
Your answer should be the same three commands from Learn: nodes, unhealthy pods, and recent events. If you say "describe" first, fine, as long as you always start somewhere fixed.
:::

Docs: upg etcd dbgc

## Day 3: Scenario round, networking and storage
Goal: Finish reworded scenarios for services, networking and storage, and close the gaps they reveal.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The two links at the bottom (Gateway API and StorageClasses) are the pages you would open in the exam. Check the current Linux Foundation pages for whether the Gateway API site is on your exam's allowed list.
:::

### Learn (20 min)

#### Hidden requirements live in small words
In a networking or storage scenario the task often hides its hardest requirement in two or three small words: **only from**, **on port**, **in namespace**, **while in use**, **keep the data**. Before writing YAML, copy the task onto scratch paper and underline them. Then, after you write the YAML, tick each underlined word off against a line in the file. Each word maps to a specific field:
```text
"only from pods labelled X"        -> podSelector in the policy's  from:
"in namespace Y"                   -> namespaceSelector, or metadata.namespace
"on port 8080"                     -> ports: - port: 8080
"allow all namespaces"             -> allowedRoutes.namespaces.from: All
"keep the data after deleting"     -> reclaimPolicy: Retain
```
It is like checking a recipe: "only if the oven is hot" is one small word that ruins a cake if you skip it.

#### The Gateway API in layers
Three objects, three owners:
- **GatewayClass**: which implementation runs gateways (here `eg`, Envoy Gateway). Like a brand of router.
- **Gateway**: a listener. "Listen for HTTP on port 8081 for host names matching `*.gw.lab.test`." It also decides **who may attach**: `allowedRoutes`.
- **HTTPRoute**: the rules ("requests for host X, path Y, go to Service Z"), which must *attach* to a Gateway with `parentRefs`.

The `allowedRoutes.namespaces.from` field has three values: `Same` (only routes in the Gateway's own namespace, the default), `All`, or `Selector`. A route from another namespace that is not allowed does not error loudly: it sits there, ignored, and its **status conditions** say why. Learning to read those conditions is the skill.

#### StorageClasses and what "Retain" means
A **StorageClass** is a template for making volumes on demand: the provisioner (which driver), parameters (where, for NFS), a **reclaim policy** and a **binding mode**.
- `reclaimPolicy: Delete` (the default): delete the claim and the volume and its data go too.
- `reclaimPolicy: Retain`: delete the claim and the **PV stays**, with its data, in state `Released`. It is not reused automatically, because it still remembers the old claim. An admin frees it (see the worked answer).
- `volumeBindingMode: Immediate` makes the volume as soon as the claim exists; `WaitForFirstConsumer` waits until a pod uses it, so the volume lands near the pod. If a claim sits `Pending` with "waiting for first consumer", that is normal, not a fault.

Most "my claim is Pending" answers are one of: no such class name, nothing matches the size or access mode, or the provisioner is not running. Check those before anything else.

#### Words you just met
| Word | Plain meaning |
|---|---|
| GatewayClass | Which gateway implementation to use |
| Gateway | A listener: port, protocol, host name, and who may attach routes |
| allowedRoutes | The Gateway's guest list for routes from other namespaces |
| Status conditions | The `Accepted`, `ResolvedRefs`, etc. lines in an object's status that explain what happened |
| Reclaim policy | What happens to a volume when its claim is deleted |
| Released | A retained PV whose claim was deleted; it keeps data and is not yet reusable |

### Do
1. Reword six tasks from your `drills/` bank for Services, DNS, Ingress, Gateway API, NetworkPolicy, PVs, PVCs and StorageClasses into `drills/exam/week-14-network-storage.md`. Underline the small words in each. Do them across lab-k3s and lab-kubeadm and log each in `notes/scenarios.md`.
2. Short set:
   - E6 (5 min) `use-context lab-k3s`. Create a Gateway `web-gw` in namespace `gw` using GatewayClass `eg`, listening for HTTP on port 8081 for hostname `*.gw.lab.test`, and allow routes from all namespaces. (Not 8080: week 5's `lab-gw` already holds that port on the host.)
   - E7 (6 min) `use-context lab-kubeadm`. Create a StorageClass `slow` with provisioner `nfs.csi.k8s.io` (same parameters as `nfs-csi`; `k get sc nfs-csi -o yaml` shows them), `reclaimPolicy: Retain`, and use it for a 1Gi claim `keep` in `apps`. Delete the claim and show the PV remains.
3. Break it on purpose: in E6 set `allowedRoutes.namespaces.from: Same` and re-apply, then create namespace `other` and apply the HTTPRoute `probe-route.yaml` from the worked answer there. Read the route's status conditions to see why it isn't accepted:
   ```bash
   k -n other describe httproute probe
   ```
   You should see something like `Accepted: False` with a reason such as `NotAllowedByListeners`. Switch the Gateway back to `All` and the same route becomes `Accepted: True`.
4. Go through `notes/scenarios.md` and list every scenario that failed or went over budget. That list is the input for Day 6.
5. Save solutions to `drills/solutions/exam/week-14-network-storage.md` and commit:
   ```bash
   git add notes drills && git commit -m "drill: week 14 scenario round, networking and storage"
   ```

:::details Worked solutions, E6 and E7, and why each works
**E6: the Gateway.**
```yaml e6.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata: {name: web-gw, namespace: gw}
spec:
  gatewayClassName: eg              # which implementation runs it
  listeners:
    - name: http
      protocol: HTTP
      port: 8081
      hostname: "*.gw.lab.test"     # matches anything.gw.lab.test
      allowedRoutes:
        namespaces: {from: All}     # routes from any namespace may attach
```
```bash
k config use-context lab-k3s
k create ns gw && k apply -f e6.yaml
k -n gw get gateway web-gw
```
You should see `PROGRAMMED True` once Envoy Gateway has set it up (it may take a few seconds). If it stays `Unknown` or `False`, read the conditions; a wrong `gatewayClassName` is the usual cause:
```bash
k -n gw describe gateway web-gw
k get gatewayclass
```

For the break-it, a route from another namespace (`other`) pointing at a Service called `probe` (it need not exist: a missing backend shows in the `ResolvedRefs` condition, not in `Accepted`). Apply it with `k create ns other && k apply -f probe-route.yaml`:
```yaml probe-route.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: {name: probe, namespace: other}
spec:
  parentRefs: [{name: web-gw, namespace: gw}]    # namespace is required when the Gateway is elsewhere
  hostnames: ["probe.gw.lab.test"]
  rules: [{backendRefs: [{name: probe, port: 80}]}]
```
With `from: Same` the route's status shows it was not accepted; with `from: All` it is accepted. (Condition and reason names come from the Gateway API spec and may differ slightly in your Envoy Gateway version, so read what your status actually says.)

**E7: Retain and a released PV.**
```yaml e7.yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: slow}
provisioner: nfs.csi.k8s.io
parameters: {server: 192.168.122.1, share: /srv/nfs/kubeadm}
reclaimPolicy: Retain
volumeBindingMode: Immediate
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: keep, namespace: apps}
spec:
  accessModes: [ReadWriteMany]
  storageClassName: slow
  resources: {requests: {storage: 1Gi}}
```
```bash
k config use-context lab-kubeadm
k create ns apps                                        # skip if it exists
k apply -f e7.yaml && k -n apps get pvc keep          # Bound
k -n apps delete pvc keep
k get pv                                                # the PV is still there, STATUS Released
```
The server address and share are the ones in `nfs-csi` (from the baseline page: the host's address on the `default` network, and the kubeadm export). To reuse a released volume, clear its memory of the old claim (use the PV's real name from `k get pv`):
```bash
k patch pv PVNAME -p '{"spec":{"claimRef":null}}'
```
After that it shows `Available` and a new matching claim can bind. Why: `Retain` protects data from accidental deletion, so a human must say "yes, reuse".
:::

### Check yourself
:::details Which words in a NetworkPolicy task change the YAML most?
"Only from" (selects who may connect; mind AND versus OR), "in namespace" (a namespaceSelector), the port, and the direction (ingress or egress). Missing any one gives valid YAML that does the wrong thing.
:::
:::details What happens to a `Retain` PV after its claim is deleted, and how would you reuse it?
It stays with its data, status `Released`. Reuse: clear `spec.claimRef` so it becomes `Available` (the patch command is in the worked answer), or create a new PV and copy the data.
:::

Docs: gw np sc

## Day 4: Rehearse the exam session
Goal: Get the logistics and rules of a simulator session settled so tomorrow is only about the tasks.

:::note
**Outside reading needed today: yes, about 30 minutes.** Read these two Linux Foundation pages in full, because they are the authority on what is allowed and how the exam works, and nobody can safely summarise them for you (rules change):
1. **Important Instructions: CKA and CKAD** (https://docs.linuxfoundation.org/tc-docs/certification/tips-cka-and-ckad)
2. **The candidate handbook** (https://docs.linuxfoundation.org/tc-docs/certification/lf-handbook2)

**Check the current Linux Foundation pages** if either link has moved; search the Linux Foundation training site for "CKA candidate handbook". While reading, you are looking for the answers to the blanks in the note-taking template in step 1 below.
:::

### Learn (20 min)

#### Why rules are part of the exam
You can fail an exam you were good enough to pass because of something that is not Kubernetes: a forbidden browser tab, a wrong ID, a monitor the proctor cannot see around. So you learn the rules the way you learn the commands, in advance, so that on the day they cost you no attention. It is like learning the road signs before the driving test, and not discovering "no right turn" in the middle of it.

#### How to read a rules page
Do not read it start to finish like a story. Read with a list of questions and fill in each answer in your own words. The questions that matter for a command-line, proctored exam:
- **Allowed**: which websites and tools may you have open? (The course's earlier notes say the Kubernetes docs, blog, Helm docs and for the CKA the Gateway API docs, but confirm.)
- **Not allowed**: what is forbidden (other tabs, notes, second monitor, headphones, talking)?
- **The environment**: how do you reach nodes (`ssh NODE`), is `sudo -i` allowed, is nested ssh possible, what must you not reboot?
- **Keyboard and copy-paste**: the exam browser has its own shortcuts, such as Ctrl+Alt+W instead of Ctrl+W (which would close a tab), and copy/paste in the terminal with Ctrl+Shift+C and Ctrl+Shift+V.
- **The room**: desk, door, lighting, ID, what the proctor can ask you to show.
- **Time and breaks**: how long, and what happens if you need a break.
- **Score and result**: pass mark, when the result arrives, what a retake is.

#### Your first ten minutes, as a routine
Decide it now, so tomorrow you do not think about it:
```text
1. Shell setup (2 min): alias, completion, $do, $now, vimrc.
2. Skim ALL tasks and their weights (3 to 5 min). Mark quick, medium, long.
3. Start with the first quick one: run its use-context line, read the whole task, do it, verify.
4. Hit your budget? Flag the number on paper and leave it.
```
This is the "order of work". You will refine it after session 1.

#### A first session is a measurement
A low first score is normal and useful. It is not a verdict. Its value is the list of what went wrong, which you process on Day 6.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Proctor | The person (or software) watching you during the exam |
| Candidate handbook | The Linux Foundation's rules document for exam takers |
| Order of work | Your fixed plan for how to attack the task list |
| Flag | Write a task number down and leave it, to come back later |

### Do
1. Read the two pages above and write the rules that affect you into `notes/exam-rules.md`, answering each question from "How to read a rules page" in your own words. Where a page does not answer, write "unclear, ask support or re-read". Do **not** copy the reference below blindly; it is a prompt, and you are checking it against the pages.
2. Do a 30-minute warm-up of six quick tasks (tasks F1 to F6 below, or six from your drill bank), with the full shell setup typed at the start, so the routine is fresh. Time yourself.
3. Plan tomorrow: a quiet two-and-a-half-hour slot, the docs bookmarks you're allowed, water, nothing else open, and a phone out of reach.
4. Commit:
   ```bash
   git add notes && git commit -m "notes: exam rules and simulator plan"
   ```

Warm-up tasks (about 4 to 5 minutes each):
- F1 `use-context lab-k3s`. Create namespace `warm` and a pod `w1` in it (`nginx:stable`) with label `tier=front` and environment variable `MODE=test`.
- F2 Expose `w1` as a ClusterIP Service `w1` on port 8080, forwarding to port 80.
- F3 Create a Deployment `d1` (`nginx:1.27`, 3 replicas) in `warm`, update it to a non-existent image `nginx:nope`, see it stall, then undo it.
- F4 Create a ConfigMap `cfg1` with key `level=debug` in `warm` and inject it into Deployment `d1` as environment variables.
- F5 `use-context lab-kubeadm`. Label node `worker1` `zone=a`, and list only nodes with that label.
- F6 `use-context lab-k3s`. Create a CronJob `tick` in `warm` that runs `date` every 5 minutes with `busybox:stable`.

:::details Worked solutions for the warm-up, and why each works
```bash
# F1
k config use-context lab-k3s
k create ns warm
k -n warm run w1 --image=nginx:stable --labels=tier=front --env=MODE=test
# F2
k -n warm expose pod w1 --name=w1 --port=8080 --target-port=80
k -n warm get endpoints w1                                # should list the pod's IP:80
# F3
k -n warm create deploy d1 --image=nginx:1.27 --replicas=3
k -n warm set image deploy/d1 nginx=nginx:nope
k -n warm get pods                                         # new pod ImagePullBackOff; old ones keep serving
k -n warm rollout undo deploy/d1 && k -n warm rollout status deploy/d1
# F4
k -n warm create cm cfg1 --from-literal=level=debug
k -n warm set env deploy/d1 --from=configmap/cfg1
# F5
k config use-context lab-kubeadm
k label node worker1 zone=a && k get nodes -l zone=a
# F6
k config use-context lab-k3s
k -n warm create cronjob tick --image=busybox:stable --schedule="*/5 * * * *" -- date
```
Why they work: every one is a generator or a one-liner, so no YAML editing. F3 shows the rolling update safety: the bad pod never becomes ready, so the old pods stay, and `rollout undo` returns to the last good revision. F4's `set env --from=configmap/NAME` is the quick way to inject a whole ConfigMap. F2's `endpoints` check is your proof that the Service found the pod.
:::
:::details A reference notes/exam-rules.md (a prompt, to be checked against the Linux Foundation pages)
```text
Format: online, proctored, command line, 2 hours, 15 to 20 tasks, 66% to pass (Linux Foundation pages at time of writing)
Allowed: Kubernetes docs and its search, Kubernetes blog, Helm docs, Gateway API docs (CKA), the task's Quick Reference box
Environment: tasks run on a designated host (ssh NODE), sudo -i available, no nested ssh, never reboot the base node
Keys: Ctrl+Alt+W instead of Ctrl+W; Ctrl+Shift+C / Ctrl+Shift+V in the terminal
Room: clear desk, private, closed door, one monitor, wired connection preferred, valid government ID
Check the handbook again when you book: these pages change.
```
Any line here that your reading contradicts wins: the pages are right and this list is a memory aid.
:::

### Check yourself
:::details What does the candidate handbook say about the resources you may have open?
Answer from your own `notes/exam-rules.md`, not from memory of this page. If you cannot answer, re-read that section of the handbook.
:::
:::details What is your order of work for the first ten minutes of a session?
Shell setup (2 min), skim all tasks and weights, pick the first quick one, then per task: context, read, do, verify; flag at budget. Say it aloud once without looking.
:::

Docs: tips hand cka

## Day 5: killer.sh session 1
Goal: Take your first killer.sh session under exam conditions: one sitting, no notes, docs only. Allow about 2.5 hours.

:::note
**Outside reading needed today: yes, on killer.sh.** The simulator lives on the killer.sh website (https://killer.sh/), reached from your Linux Foundation exam account, and it shows its own instructions when you start. Read those instructions before you press go, because they describe the simulator's environment, how the clock works and how scoring and solutions are shown, and this page does not guess at those details. Remember that an exam registration is described as including two simulator attempts, each open for 36 hours from activation. **Check the current Linux Foundation pages and your own account**, and do not activate a session until you have a clear 2.5-hour block, because activation starts the 36-hour clock.
:::

### Learn (15 min)

#### What the simulator is for
killer.sh is a practice exam on a real cluster, with tasks written to feel like the exam and (commonly described as) harder than it. Its job is not to give you a nice score. Its job is to show you your weaknesses *under pressure*, while you can still fix them. So you want to treat it as the real thing: that is the only way the score tells you anything. A flight simulator is only useful if you do not pause it every time you are scared.

#### Exam conditions, and why each one matters
- **One sitting, a two-hour timer.** Pausing to look things up hides the speed problem, which is half of what you are measuring.
- **Only the terminal and the allowed docs.** Your own notes would hide knowledge gaps.
- **Shell setup first.** It is part of the routine you are testing.
- **Flag and leave.** Practise the move: when a task passes its budget, write its number on paper and go to the next, even if you are one command from finishing. Finishing "just this one" is how people run out of time on five other tasks.
- **Verify every result.** Run one proof command per task before moving on.

#### A scratch sheet you keep on paper
Keep a paper (or a plain text file outside the terminal) like this, filled in as you go:
```text
Task  Weight  Class (Q/M/L)  Start  Status (done/flag/skip)  Note
1     4       Q              0:07   done
2     6       M              0:12   flag (etcd restore, stuck on path)
```
Paper beats memory: under stress you forget which ones you flagged.

#### The fix-it habit
If a task leaves something half-created or broken (a pod stuck, a manifest applied wrongly), clean it up or fix it **before** moving on, then verify. A leftover broken resource can quietly fail a later task or add noise to your next `get pods -A`. But do not let cleanup eat your budget either: deleting is cheap.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Simulator | A practice exam environment with tasks like the real one |
| Activation | The moment the simulator's time window starts counting (36 hours, per the Linux Foundation) |
| Scratch sheet | Your paper list of tasks, weights and flags |
| Partial credit | Marks for the parts of a task that are correct, even if the whole task is not finished |

### Do
1. Start the session from your exam account, after reading its instructions. Set up the shell first (2 minutes), using your Day 1 routine.
2. Skim every task title and weight, classify each Q (quick and certain), M (medium) or L (long or unsure), and start your scratch sheet.
3. Work through the tasks in your order: certain ones first, flag the long ones, troubleshooting before the final 30 minutes. For each: run the context line, read all of it, do it, verify.
4. When time is up, stop, even mid-task. Note your score as shown and which tasks you did not reach.
5. Write a raw dump into `notes/killer-1.md` straight away: every task you missed, skipped or ran slowly, while you still remember why. Do not analyse yet; analysis is tomorrow.
6. Commit:
   ```bash
   git add notes && git commit -m "drill: killer.sh session 1 raw notes"
   ```

:::details Reference first-ten-minutes routine
```text
1. Shell setup (alias, completion, $do, $now, vimrc): 2 minutes
2. Skim every task title and weight; mark quick wins and the long ones
3. Task 1: run its use-context line, read all of it, do it, verify
4. Flag anything that passes its budget; write the number on the scratch list
5. Fix-it habit: if a task leaves something half-created or broken, clean it up or fix it before you move on
6. Troubleshooting before the final 30 minutes; leave 10 minutes to revisit flags
```
Reasoning: banking the certain points first means a hard task can only cost you its own marks, never the quick ones you could have had.
:::
:::details If you get stuck mid-session (decision guide)
```text
Stuck for 2 minutes with no idea        -> check the docs search once (20 s). Still nothing? flag it.
Know what to do but it errors           -> read the error aloud, check the namespace and the context, then once more. Over budget? flag it.
Task done but unsure it worked          -> run one proof command (get / describe / auth can-i / curl from a test pod).
Panicking after a bad run of tasks      -> stop for 10 seconds, breathe, go back to "context, read, do, verify" on the next task.
```
:::

### Check yourself
:::details How many tasks did you reach, and how many did you flag?
Write both numbers in `notes/killer-1.md`. Flagging some is healthy; flagging more than a third means pass 1 is too slow or triage is too timid.
:::
:::details Did you run the context command for every task?
If you skipped even one, that is a reading miss to fix first, because it can zero a task you actually knew.
:::

Docs: killer tips

## Day 6 (weekend): Review every miss
Goal: Turn session 1 into a precise list of weaknesses and fixes, and redo every task you missed. Allow a full day, about 5 hours.

:::note
**Outside reading needed today: yes, two places.** (1) The killer.sh simulator's own solutions for the tasks you missed, which you read **after** you have retried each task yourself. Check your account for how long the session stays open; do not assume. (2) The kubernetes.io page for each knowledge gap you find (step 3). Both are on other websites, and neither can be summarised here, because they depend on which tasks you missed.
:::

### Learn (20 min)

#### Why review matters more than the session
Taking the session measured you. Reviewing it is what changes you. A sensible way to think of it: the simulator is a blood test, and the review is the doctor reading the results. Most of the improvement in the next week comes from the next five hours.

#### Classify every miss
Every lost point is one of four things, and each has a different cure. Be strict: pick one.
```text
knowledge     "I did not know how."                      Read the docs page, write a drill, repeat.
speed         "I knew how, but it took too long."        Use a generator or a docs bookmark; drill 5 times.
reading       "I misread the task."                      Underline scope words (only, in namespace, on port) before you type.
verification  "I did it wrong and did not notice."       One proof command per task, every time.
```
Reading and verification misses feel embarrassing, and they are the cheapest to fix, because they need a habit, not new knowledge. Many people discover that most of their lost points were *not* knowledge at all.

#### Redo before you read the answer
For each missed task: close the solution, redo the task from scratch in the simulator (or your lab), **then** compare. If you read the solution first, your brain says "yes, obviously" and you learn nothing. When your answer and the solution differ, the difference is the lesson: a flag you did not know, a faster generator, a field you spelled differently.

#### From a list to a plan
After classifying, rank by **exam weight**, not by embarrassment. The exam's rough weights, per the Linux Foundation's curriculum at the time of writing (check the current CKA page): troubleshooting about 30%, cluster architecture about 25%, services and networking about 20%, workloads and scheduling about 15%, storage about 10%. A miss in troubleshooting is worth more than a miss in storage, so it goes higher in next week's plan. The plan is ten items, each a drill with a one-line fix.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Knowledge / speed / reading / verification | The four causes of a lost point |
| One-line fix | The single habit or command that would have prevented the miss |
| Drill | A small repeatable task that trains exactly one fix |
| Weakness plan | Your ranked list of fixes for next week |

### Do
1. For each task you missed or ran slowly, redo it in the simulator environment (if still open) or on your lab without looking at the solution, then compare with the provided solution. Write down where they differ.
2. Classify each one in `notes/killer-1.md`: knowledge, speed, reading or verification, plus the one-line fix. Use the table below as a model.
3. For every knowledge gap, read the relevant kubernetes.io page (this is the outside reading) and write a new drill in `drills/exam/` that tests exactly that.
4. For every speed gap, find a faster command or generator and drill it five times, timed.
5. Build your week 15 plan in `notes/week-15-plan.md`: the top ten weaknesses, ordered by exam weight (troubleshooting first), each with its drill and one-line fix.
6. Break it on purpose: redo your slowest task once with generators and docs shortcuts deliberately removed and once with them, and record the time saved. That number tells you how much a habit is worth.
7. Write `notes/week-14.md` (score, category counts, top three lessons), commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "notes: killer.sh session 1 review and week 15 plan" && git push -u origin phase-04/week-14-simulation
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Reference classification table (a model, not your results)
```text
| task | category     | cause                          | one-line fix                       | drill |
|------|--------------|--------------------------------|------------------------------------|-------|
| 4    | knowledge    | didn't know PV expansion flag  | allowVolumeExpansion on the class  | d-12  |
| 9    | speed        | typed the NetworkPolicy by hand| copy from docs, edit selectors     | d-13  |
| 11   | reading      | missed "in namespace x"        | underline scope words              | n/a   |
| 15   | verification | pod Running but wrong image    | check with jsonpath                | d-14  |
```
Order the week 15 plan by weight, troubleshooting first, then cluster architecture.
:::
:::details Worked example: turning one miss into a fix and a drill
Miss: "task 15, I created the Deployment, saw `Running`, moved on, and the image tag was wrong." Category: verification. One-line fix: after any Deployment task, print its images and compare with the task text:
```bash
k get deploy NAME -o jsonpath='{.spec.template.spec.containers[*].image}'
```
Drill `d-14`: create five Deployments from reworded tasks, each time finishing with that proof command, until it is automatic. Notice that nothing here needed new Kubernetes knowledge.
:::

### Check yourself
:::details Which category (knowledge, speed, reading, verification) cost you the most points?
Count them in `notes/killer-1.md`. If the biggest pile is reading or verification, next week is about habits, not new content.
:::
:::details What are your top three weaknesses, and is each now a drill in `drills/exam/`?
If a weakness has no drill, it will not get fixed, because "I should practise that" is not a plan. Write the drill now.
:::
:::details Which single change would raise your score most in one week?
Choose one concrete habit (for example "always run the context command, then one proof command") and commit to it. A single habit applied every task beats five good intentions.
:::

Docs: killer kdocs tips
