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
Six sessions, Days 1 to 6. Last week you made lab-kubeadm highly available. This week you keep it alive while you change it underneath: upgrade Kubernetes by one version, renew the certificates that would otherwise expire after a year, and throw away a worker and replace it. Each day has the same shape as before: **Learn** (read it first), **Do** (steps, each with what you should see), then **Check yourself**.

:::note
**Versions on this page.** The examples upgrade v1.36 to v1.37. If you built a different minor in week 8, add one to *your* number everywhere you see these, and always use the exact patch version that `kubeadm upgrade plan` offers you, not one copied from this page. The expected output shown here was written from how the tools behave, not captured from a real run, so small wording differences are normal. If the *meaning* differs, note it in `notes/mistakes.md`.
:::

### The shape of an upgrade, in one picture
You will learn each step properly on Days 1 to 3. This is just the map, so you know where each day fits.

```text The order of work for a kubeadm upgrade
0. Back up etcd                       (week 9 skill: your undo button)
1. First control plane (cp1):         new kubeadm → kubeadm upgrade apply → drain → new kubelet → uncordon
2. Other control planes (cp2, cp3):   new kubeadm → kubeadm upgrade node  → drain → new kubelet → uncordon
3. Each worker, one at a time:        new kubeadm → kubeadm upgrade node  → drain → new kubelet → uncordon
```

### This week's git habit
- Work on the branch `phase-03/week-10-upgrades`, created on Day 1.
- Every day ends with a commit; runbooks go in `infra/upgrade/`, drills in `drills/`.
- Day 6 pushes the branch, opens a pull request and merges it into `main`.
- Kubeconfigs and private keys never go into git.

## Day 1: Version skew, drain and disruption budgets
Goal: Know which version combinations are allowed, and move workloads off a node safely, including when a PodDisruptionBudget says no.

:::note
**Outside reading needed today: none.** The skew rules and how drain works are explained below. The official version skew policy page is linked at the bottom as an extra; it is the place to check if a future Kubernetes release changes the numbers.
:::

### Learn (25 min)

#### The problem: you can't stop the cluster to change it
An upgrade means replacing the programs that *are* the cluster: the API server, the scheduler, the controller manager, etcd, and the kubelet on every node. You can't swap them all at once without an outage. So you swap them a few at a time, and for a while the cluster runs a mix of old and new versions. Two questions follow:
1. Which mixes are safe? That is the **version skew policy**.
2. How do you replace the kubelet on a node without killing the apps running there? That is **drain**.

#### Reading a version number
`v1.37.2` has three parts: **major** `1` (has never changed), **minor** `37` (a new release every few months, with new features and removals) and **patch** `2` (bug and security fixes only). "One minor version" means 1.36 to 1.37. Patch upgrades inside one minor are small; minor upgrades are what this week is about.

#### The skew rules, and why they make sense
Think of the API server as a teacher and every other component as a pupil. A pupil can follow a teacher who knows *more* than they do (the teacher still understands the old way of asking). A pupil who knows *more* than the teacher would ask for things the teacher has never heard of. So **nothing may be newer than the API server**, and that rule alone fixes the upgrade order: control plane first, kubelets after.

| Component | Allowed versions compared with the API server |
|---|---|
| Other API servers (HA) | Within one minor of each other |
| kube-controller-manager, kube-scheduler | Same minor, or one older; never newer |
| kubelet | Same, or up to three minors older; never newer |
| kube-proxy | Same, or up to three minors older; never newer |
| kubectl | One minor newer or older |

Example with the API server at v1.37: a kubelet at v1.34 is allowed (three older), v1.33 is not (four older), and v1.38 is never allowed (newer). These numbers are from the current policy page; the kubelet window was two minors before v1.28 and became three then. If you read an older book that says "two", that is why.

One more rule: **kubeadm can't skip minors.** Going from v1.36 to v1.38 is two full upgrades, v1.36 to v1.37 and then v1.37 to v1.38. Each `kubeadm upgrade` only knows how to migrate the cluster's configuration from the minor just before it.

#### Cordon and drain: closing a till at the supermarket
Picture a supermarket checkout. To repair till 3 you first put up the "this till is closed" sign, so no new customers join. That is **cordon**: the node is marked unschedulable and the scheduler places no new pods there. Customers already in the queue are still there, though. You politely ask each one to move to another till. That is **drain**: cordon, then *evict* every pod on the node, one by one. A pod owned by a Deployment is recreated by its ReplicaSet on another node, because the ReplicaSet sees one pod missing (the controller loop from week 1).

`kubectl drain` does not just delete pods. It sends each one through the **Eviction API**, which is a polite request: "may I remove this pod?" The API server can say no. Who says no? A PodDisruptionBudget.

#### PodDisruptionBudgets: the shift manager who says "not yet"
A **PodDisruptionBudget** (PDB) is a rule like "at least 3 `keepup` pods must stay up at all times". On every eviction request the API server checks: if removing this pod would break the rule, the answer is no (HTTP 429, "too many requests"), and drain waits five seconds and asks again. When the replacement pod elsewhere becomes Ready, the count is back up and the next eviction is allowed. So a PDB *paces* a drain rather than stopping it.

Where the analogy breaks down: the shift manager never gets tired. If the rule can *never* be met (for example "at least 4 must be up" with exactly 4 replicas), every request is refused, forever. Drain has no timeout by default, so it just keeps retrying. That is a classic exam scenario: "the drain hangs, fix it".

```yaml pdb.yaml, annotated
apiVersion: policy/v1           # PDBs live in the "policy" API group
kind: PodDisruptionBudget
metadata:
  name: keepup
spec:
  minAvailable: 3               # at least 3 matching pods must be Ready during voluntary disruptions
                                # (the alternative is maxUnavailable: 1; you set one or the other, not both)
  selector:
    matchLabels:
      app: keepup               # which pods this budget protects (same idea as a Service selector)
```

A PDB only protects against **voluntary** disruptions: drains and evictions. If a node loses power, the PDB can't stop that.

#### The three things drain refuses to do without a flag
- **DaemonSet pods** (like `calico-node` and `kube-proxy`, one per node by design). Evicting them is pointless, because the DaemonSet would put them straight back. `--ignore-daemonsets` says "leave those alone and carry on". You need it on nearly every node.
- **Pods with `emptyDir` volumes**. That scratch data dies with the pod. `--delete-emptydir-data` says "I know, go ahead".
- **Bare pods** with no controller. Nothing would recreate them, so drain refuses. `--force` deletes them anyway, and they are gone for good.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Minor version | The middle number: 1.**37**.2 |
| Version skew | How far apart two components' versions may be |
| Cordon | Mark a node so no new pods are scheduled on it |
| Uncordon | Remove that mark |
| Drain | Cordon, then evict every pod from the node |
| Eviction | A polite delete that checks disruption budgets first |
| PodDisruptionBudget (PDB) | A rule for how many pods of an app must stay up during evictions |
| Voluntary disruption | A removal someone chose (drain, eviction), as opposed to a crash |

### Do
Run these from the Rocky host unless a step says `ssh`.

1. **Start the branch, back up etcd, and record versions.** A backup before any upgrade is your undo button.
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-03/week-10-upgrades
   kubectl config use-context lab-kubeadm
   ssh lab@cp1 'sudo systemctl start etcd-backup.service; ls -lt /var/backups/etcd | head -3'
   kubectl version
   kubectl get nodes -o custom-columns=NAME:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion,RUNTIME:.status.nodeInfo.containerRuntimeVersion
   ```
   You should see a fresh `cp1-YYYY-MM-DD-HHMM.db` at the top of the listing, then something like:
   ```text Expected output, roughly
   Client Version: v1.36.4
   Kustomize Version: v5.x.x
   Server Version: v1.36.4

   NAME      KUBELET   RUNTIME
   cp1       v1.36.4   containerd://2.x.x
   cp2       v1.36.4   containerd://2.x.x
   cp3       v1.36.4   containerd://2.x.x
   worker1   v1.36.4   containerd://2.x.x
   worker2   v1.36.4   containerd://2.x.x
   ```
   How to read it: "Server Version" is the API server. "Client Version" is the kubectl on your host, so it may differ from the server by one minor. Every kubelet matches the server today. Write these numbers into `notes/week-10.md` under "before". If the backup listing shows no new file, check the service and fix that before going on:
   ```bash
   ssh lab@cp1 'systemctl status etcd-backup.service --no-pager'
   ```

2. **Deploy a workload that must stay up, with a PDB.**
   ```bash
   kubectl create deploy keepup --image=nginx:stable --replicas=4
   kubectl create pdb keepup --selector=app=keepup --min-available=3
   kubectl get pods -l app=keepup -o wide
   kubectl get pdb keepup
   ```
   You should see four pods spread over `worker1` and `worker2` (the control planes are tainted, so no pods land there), and:
   ```text Expected output, roughly
   NAME     MIN AVAILABLE   MAX UNAVAILABLE   ALLOWED DISRUPTIONS   AGE
   keepup   3               N/A               1                     10s
   ```
   How to read it: **ALLOWED DISRUPTIONS** is the live answer to "how many may I evict right now?". 4 running minus 3 required is 1. If it says 0, the pods aren't all Ready yet; wait a few seconds.

3. **Drain a worker and watch the PDB pace the evictions.**
   ```bash
   kubectl drain worker1 --ignore-daemonsets --delete-emptydir-data
   ```
   You should see something like:
   ```text Expected output, roughly
   node/worker1 cordoned
   Warning: ignoring DaemonSet-managed Pods: calico-system/calico-node-7xk2p, calico-system/csi-node-driver-q8r4m, kube-system/kube-proxy-5bn9d
   evicting pod default/keepup-6d8f7b9c4-abcde
   evicting pod default/keepup-6d8f7b9c4-fghij
   error when evicting pods/"keepup-6d8f7b9c4-fghij" -n "default" (will retry after 5s): Cannot evict pod as it would violate the pod's disruption budget.
   pod/keepup-6d8f7b9c4-abcde evicted
   pod/keepup-6d8f7b9c4-fghij evicted
   node/worker1 drained
   ```
   How to read it: the first eviction is allowed (1 disruption allowed). The second is refused *until* the first pod's replacement is Ready on `worker2`, then it goes through. That "error ... will retry" line is the PDB doing its job, not a failure. Now look and put the node back:
   ```bash
   kubectl get pods -l app=keepup -o wide     # all four on worker2 now
   kubectl get nodes                          # worker1 shows Ready,SchedulingDisabled
   kubectl uncordon worker1
   ```
   Uncordoning does **not** move pods back. New pods may land on `worker1` from now on, but the four `keepup` pods stay where they are.

4. **Break it: a budget that can never be met.** Raise the budget to equal the replica count, then drain the other worker:
   ```bash
   kubectl patch pdb keepup -p '{"spec":{"minAvailable":4}}'
   kubectl get pdb keepup                     # ALLOWED DISRUPTIONS 0
   kubectl drain worker2 --ignore-daemonsets --delete-emptydir-data
   ```
   You should see the same "Cannot evict pod as it would violate the pod's disruption budget" line repeat every five seconds, with no pod ever evicted. This is what a stuck drain looks like. Press `Ctrl+C` to stop it, then investigate as if you didn't know the cause:
   ```bash
   kubectl get pdb -A
   ```
   Any row with **ALLOWED DISRUPTIONS 0** is your suspect. Fix it one of two ways. Either lower the budget:
   ```bash
   kubectl patch pdb keepup -p '{"spec":{"minAvailable":3}}'
   ```
   or add a pod:
   ```bash
   kubectl scale deploy keepup --replicas=5
   ```
   Then re-run the drain and it completes. Finally put the node back, because Ctrl+C left it cordoned:
   ```bash
   kubectl uncordon worker2
   ```
   What this teaches: a hanging drain is almost always a PDB, and `kubectl get pdb -A` finds it in one command.

5. **Break it: a bare pod.**
   ```bash
   kubectl run lonely --image=nginx:stable
   kubectl get pod lonely -o wide             # note which worker it landed on
   kubectl drain <that-worker> --ignore-daemonsets --delete-emptydir-data
   ```
   You should see an error like `cannot delete Pods that declare no controller (use --force to override): default/lonely`, and the drain stops (the node is still cordoned). Nothing would ever recreate `lonely`, so drain makes you choose. Run the same drain with `--force` added, then look for the pod:
   ```bash
   kubectl drain <that-worker> --ignore-daemonsets --delete-emptydir-data --force
   kubectl get pod lonely
   ```
   You get `NotFound`: it is gone for good. Uncordon the node afterwards:
   ```bash
   kubectl uncordon <that-worker>
   ```
   The lesson: in real clusters, bare pods are a maintenance trap; run things under a Deployment.

6. **Write the drill and commit.** Write `drills/maintenance/01-drain-blocked.md` with four headings: *Setup* (the commands from step 4 that create the problem), *Task* ("drain worker2 without deleting the PDB"), *Check* (`kubectl get nodes` shows worker2 drained, `keepup` still has 3 or more Ready) and *Budget* (5 minutes). Put the fix in `drills/solutions/maintenance/01-drain-blocked.md`. Then:
   ```bash
   git add drills && git commit -m "drill: drain blocked by a PDB"
   ```
   Leave `keepup` and its PDB running with 4 replicas and `minAvailable: 3`, as in step 2: Days 2 and 3 use them. If you fixed step 4 by scaling up, scale back:
   ```bash
   kubectl scale deploy keepup --replicas=4
   kubectl patch pdb keepup -p '{"spec":{"minAvailable":3}}'
   ```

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

:::details The API server is v1.37. May a kubelet be v1.34? v1.38?
v1.34 yes: a kubelet may be up to three minors older. v1.38 no: nothing may be newer than the API server.
:::

:::details Why must the control plane be upgraded before the kubelets?
Because no component may be newer than the API server. If you upgraded a kubelet first, it would be newer than the API server it talks to, which the skew policy forbids.
:::

:::details A drain hangs. Name two causes and the command that shows each.
A PodDisruptionBudget with zero allowed disruptions, or a pod whose replacement can't become Ready anywhere, so the budget never frees up. These commands show each:
```bash
kubectl get pdb -A
kubectl get pods -A -o wide
```
For the second, run `kubectl describe pod` on the Pending or unready replacement. A bare pod or emptyDir pod doesn't hang a drain; it makes drain stop with an error telling you which flag to add.
:::

:::details What is the difference between cordon and drain?
Cordon only stops new pods being scheduled on the node. Drain cordons and then evicts the pods already there.
:::

### Extra reading (optional)
- The [version skew policy](https://kubernetes.io/releases/version-skew-policy/#supported-version-skew) is the authority on the numbers in the table above.
- [Safely drain a node](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/) is the official version of today's lab.

Docs: skew drain pdb disruptions

## Day 2: Upgrade the first control plane
Goal: Upgrade `cp1` to the next minor with `kubeadm upgrade apply`, and keep the API available through HAProxy while you do it.

:::note
**Outside reading needed today: one quick check on Calico's website.** Before you upgrade, open the Calico documentation's "System requirements" page for the Calico version you installed in week 8 and check that it lists Kubernetes v1.37 (your target) as supported. That is the only thing to read there. If it isn't listed, upgrade Calico first or stop here and ask. Everything else is on this page.
:::

### Learn (20 min)

#### Three things called "upgrade", in a fixed order
On each node there are three separate programs, and they are upgraded in this order:

1. **kubeadm**, the installer tool. It must be the *new* version first, because the new kubeadm is what knows how to move the cluster to the new version. An old kubeadm has never heard of v1.37.
2. **The control plane components** (API server, controller manager, scheduler, etcd). These aren't packages at all on a kubeadm node. They are static pods: YAML files in `/etc/kubernetes/manifests/` that the kubelet runs (you met them in week 8). `kubeadm upgrade apply` rewrites those files with the new image tags, and the kubelet notices and restarts each component.
3. **The kubelet and kubectl** packages. The kubelet is the node agent that runs the pods, so you move the pods away (drain) before you restart it.

Analogy: renovating a restaurant kitchen while it's open. First you get the new instruction manual (kubeadm). Then you follow it to swap the big appliances, one at a time, while the other kitchens in the chain (cp2 and cp3) keep cooking. Last, you swap the head chef (the kubelet), which is the moment you close this kitchen briefly (drain) and reopen it afterwards (uncordon).

#### What `kubeadm upgrade plan` and `apply` actually do
- `kubeadm upgrade plan` changes nothing. It checks the cluster is healthy, works out which versions you may move to, and prints a table of current and target versions. Read it in full: it ends with the exact `apply` command to run.
- `kubeadm upgrade apply v1.37.X` does the real work on this node: it runs preflight checks, pulls the new images, rewrites each static pod manifest one at a time and waits for each component to come back healthy, **renews this node's control plane certificates** (Day 4 explains why that matters), and updates the cluster-wide kubeadm configuration to the new version. It asks for confirmation; type `y`.
- The **add-ons** CoreDNS and kube-proxy run as normal Deployments and DaemonSets, not static pods, so they are cluster-wide. In recent kubeadm versions they are upgraded only once *every* control plane node runs the new version, so on your three-control-plane cluster expect kube-proxy to keep its old image until `cp3` is done tomorrow. (Older kubeadm versions upgraded them during `apply`. Either way, check on Day 3 that they moved.)

#### Why the app doesn't notice
When `cp1`'s API server restarts, `kubectl` on the host is talking to `cp.lab`, which is HAProxy on `lb1` (week 9). HAProxy's health check sees `cp1` drop out and sends requests to `cp2` and `cp3`. The apps themselves never talk to the API server to serve traffic at all, so they keep running regardless. And etcd loses one of three members for a moment, which still leaves a majority (quorum).

#### The package repository trick
pkgs.k8s.io has one repository *per minor version*, and its address contains the minor: `.../core:/stable:/v1.36/rpm/`. Your repo file from week 8 points at v1.36, so dnf can't even *see* v1.37 packages until you change that line. The repo file also has an `exclude=` line listing the Kubernetes packages, so a routine `dnf update` never upgrades them by surprise. That means every Kubernetes install needs `--disableexcludes=kubernetes` to lift the exclusion for that one command.

```ini /etc/yum.repos.d/kubernetes.repo, annotated
[kubernetes]
name=Kubernetes
baseurl=https://pkgs.k8s.io/core:/stable:/v1.36/rpm/          # the minor is in the URL: change v1.36 to v1.37
enabled=1
gpgcheck=1
gpgkey=https://pkgs.k8s.io/core:/stable:/v1.36/rpm/repodata/repomd.xml.key   # and here
exclude=kubelet kubeadm kubectl cri-tools kubernetes-cni      # hidden from dnf unless you pass --disableexcludes=kubernetes
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| `kubeadm upgrade plan` | A dry look: what versions are available and what would change |
| `kubeadm upgrade apply` | Upgrade this control plane node and the cluster's recorded version; run on the first control plane only |
| Static pod manifest | A YAML file in `/etc/kubernetes/manifests/` that the kubelet runs directly |
| Add-on | A cluster-wide component kubeadm installs as a normal workload: CoreDNS and kube-proxy |
| `--disableexcludes=kubernetes` | Lift the repo file's `exclude=` line for this one dnf command |
| Patch version | The last number; `plan` tells you the newest one for the target minor |

### Do
Keep two terminals open: **Terminal A** on the Rocky host, **Terminal B** logged into `cp1`.

1. **Watch the app.** In Terminal A, start a live view and leave it running all session (stop it with `Ctrl+C` at the end):
   ```bash
   watch -n2 kubectl get pods -l app=keepup -o wide
   ```
   You should see four `Running` pods. If any of them restarts or goes away during the upgrade, something is wrong; stop and look.

2. **Break it first: forget the exclude flag.** In Terminal B:
   ```bash
   ssh lab@cp1
   sudo sed -i 's/v1.36/v1.37/g' /etc/yum.repos.d/kubernetes.repo
   grep v1.37 /etc/yum.repos.d/kubernetes.repo          # two lines: baseurl and gpgkey
   sudo dnf makecache
   sudo dnf install -y 'kubeadm-1.37.*'                 # deliberately missing --disableexcludes
   ```
   You should see dnf refuse with something like `All matches were filtered out by exclude filtering for argument: kubeadm-1.37.*` or `No match for argument` (the wording depends on your dnf version). This is the single most common upgrade mistake. Remember what it looks like.

3. **Upgrade kubeadm properly.**
   ```bash
   sudo dnf list --showduplicates kubeadm --disableexcludes=kubernetes | tail -3
   sudo dnf install -y 'kubeadm-1.37.*' --disableexcludes=kubernetes
   kubeadm version -o short
   ```
   You should see a list ending in a few `1.37.x` builds, then `v1.37.X` from the last command. If it still says v1.36, the repo file edit didn't take; re-check step 2's `grep`.

4. **Plan.** Read every line of the output before you go on:
   ```bash
   sudo kubeadm upgrade plan
   ```
   You should see something like (trimmed):
   ```text Expected output, roughly
   [preflight] Running pre-flight checks.
   [upgrade/config] Reading configuration from the "kubeadm-config" ConfigMap in namespace "kube-system"...
   [upgrade] Running cluster health checks
   [upgrade] Fetching available versions to upgrade to
   [upgrade/versions] Cluster version: 1.36.4
   [upgrade/versions] kubeadm version: v1.37.1
   ...
   Components that must be upgraded manually after you have upgraded the control plane with 'kubeadm upgrade apply':
   COMPONENT   NODE      CURRENT   TARGET
   kubelet     cp1       v1.36.4   v1.37.1
   kubelet     cp2       v1.36.4   v1.37.1
   ...
   Upgrade to the latest stable version:
   COMPONENT                 NODE   CURRENT   TARGET
   kube-apiserver            cp1    v1.36.4   v1.37.1
   kube-controller-manager   cp1    v1.36.4   v1.37.1
   kube-scheduler            cp1    v1.36.4   v1.37.1
   kube-proxy                       1.36.4    v1.37.1
   CoreDNS                          v1.x.y    v1.x.z
   etcd                      cp1    3.6.x-0   3.6.y-0

   You can now apply the upgrade by executing the following command:

           kubeadm upgrade apply v1.37.1
   ```
   How to read it: the first table is your to-do list for later (the kubelets, which kubeadm can't upgrade for you). The second is what `apply` will change. The last line is the exact command. If you also see a table of component config API versions, check that its "MANUAL UPGRADE REQUIRED" column says `no`.

5. **Apply**, using the exact version from *your* plan output:
   ```bash
   sudo kubeadm upgrade apply v1.37.1
   ```
   Type `y` at the prompt. It takes several minutes. You should see it work through each component (`[upgrade/staticpods] ... Moving new manifest to "/etc/kubernetes/manifests/kube-apiserver.yaml"` and so on) and finish with a line containing `SUCCESS!` and the new version. Meanwhile, Terminal A's `watch` keeps updating and keeps showing four `Running` pods: the pods never needed `cp1`, and the updates keep coming because HAProxy sends `kubectl` to `cp2` and `cp3`. If `apply` fails, read the last lines: it rolls the failed component back by itself, and a common cause is an image pull timeout. Re-run the same command.

6. **Drain `cp1`, upgrade its kubelet and kubectl, restart, uncordon.**
   ```bash
   kubectl drain cp1 --ignore-daemonsets
   sudo dnf install -y 'kubelet-1.37.*' 'kubectl-1.37.*' --disableexcludes=kubernetes
   sudo systemctl daemon-reload && sudo systemctl restart kubelet
   kubectl uncordon cp1
   kubectl get nodes
   ```
   You should see `cp1` with VERSION `v1.37.1` and the others still on `v1.36.4`. That mixed state is legal: every kubelet is the same or older than the API servers. The drain may evict a CoreDNS pod if one ran on `cp1`; that is normal. If `cp1` shows `NotReady` for more than a minute after the restart, read the kubelet's last error:
   ```bash
   sudo journalctl -u kubelet -n 30 --no-pager
   ```

7. **Look at what changed.**
   ```bash
   sudo grep image: /etc/kubernetes/manifests/*.yaml
   kubectl -n kube-system get ds kube-proxy -o jsonpath='{.spec.template.spec.containers[0].image}'; echo
   sudo kubeadm certs check-expiration | head -8
   exit
   ```
   You should see the four static pod manifests on v1.37 images (etcd has its own version number). kube-proxy probably still shows the v1.36 image for the reason in Learn; note what you see. The certificate dates now say about a year from *today*: the upgrade renewed them.

8. **See why every node needs its repo file changed.** From the host, look at what `cp2` (not yet touched) can see:
   ```bash
   ssh lab@cp2 "sudo dnf list --showduplicates kubeadm --disableexcludes=kubernetes | tail -3"
   ```
   You should see only `1.36.x` builds. Its repo file still points at the v1.36 repository, so v1.37 is invisible to it. Tomorrow's loop edits the repo file on every node first.

9. **Write the runbook and commit.** Create `infra/upgrade/control-plane.md` with each command from steps 2 to 7, and under each one a line saying what to check afterwards. Then:
   ```bash
   git add infra && git commit -m "notes: control plane upgrade runbook"
   ```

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

:::details Why upgrade the kubeadm package before running `kubeadm upgrade plan`?
Because the new kubeadm is the one that knows how to move the cluster to the new minor. The old one can only offer patch versions of the minor it belongs to.
:::

:::details What does `kubeadm upgrade apply` change on the node, and what does it leave for you?
It rewrites the static pod manifests (API server, controller manager, scheduler, etcd) to the new versions, renews the node's certificates and records the new cluster version. It leaves the kubelet and kubectl packages, which you upgrade yourself after draining the node. The CoreDNS and kube-proxy add-ons follow when all control planes are done (recent versions) or during apply (older ones).
:::

:::details Why did `keepup` stay available while `cp1`'s API server restarted?
The apps never needed the API server to serve traffic, and `kubectl` reached the API through HAProxy, which sent requests to `cp2` and `cp3` while `cp1` was down. etcd still had two of three members, a majority.
:::

:::details dnf says "No match for argument: kubeadm-1.37.*". Name two possible causes.
The repo file still points at the old minor, or you forgot `--disableexcludes=kubernetes`.
:::

### Extra reading (optional)
- [Upgrading kubeadm clusters](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/#upgrading-control-plane-nodes) is the official version of today's steps; compare it with your runbook.

Docs: upg kupgref skew

## Day 3: The other control planes and the workers
Goal: Finish the upgrade: `cp2`, `cp3`, then both workers, one at a time, with the app staying up.

:::note
**Outside reading needed today: none.** Today repeats yesterday's pattern on the remaining four nodes, with one command swapped.
:::

### Learn (15 min)

#### `apply` once, `node` everywhere else
Yesterday's `kubeadm upgrade apply` did two kinds of work: things for the **whole cluster** (record the new cluster version in the `kubeadm-config` ConfigMap, publish the new kubelet settings in the `kubelet-config` ConfigMap) and things for **that one node** (`cp1`'s static pods and certificates). The cluster-wide part only needs doing once. So every other node runs a lighter command, `kubeadm upgrade node`, which says "make *this* node match what the cluster already says".

| Node | Command | What it changes on the node |
|---|---|---|
| `cp1` (first control plane) | `kubeadm upgrade apply v1.37.X` | Cluster version, its own static pods and certificates |
| `cp2`, `cp3` | `kubeadm upgrade node` | Its own static pods and certificates, its kubelet config |
| `worker1`, `worker2` | `kubeadm upgrade node` | Only its kubelet config file (`/var/lib/kubelet/config.yaml`); workers have no static pods |

On every node, after that, the routine is the one you did on `cp1`: drain, new kubelet and kubectl packages, restart the kubelet, uncordon.

#### Why one at a time
Analogy: a bus company replacing the engines in its two buses. Take both off the road together and nobody gets to work. Take one off, and the other carries everyone (a bit crowded) until the first comes back. Your two workers are the two buses, and the PDB from Day 1 is the rule "never fewer than 3 seats running". With two workers, while one is drained, the other must hold all of `keepup`. That is why two workers is the minimum for a zero-downtime upgrade, and why you never drain the second before the first is back and uncordoned.

#### Turning a runbook into a script
You will do the same eight steps four times, so you'll write them as a small script that takes the node name and stops at the first error (`set -euo pipefail`). Read it before you type it:

```bash infra/upgrade/upgrade-node.sh, annotated
#!/bin/bash
# usage: infra/upgrade/upgrade-node.sh NODE OLD_MINOR NEW_MINOR    e.g. cp2 v1.36 v1.37
set -euo pipefail                      # stop at the first failing command; never carry on half-upgraded
N=$1 OLD=$2 NEW=$3
V=${NEW#v}                             # "v1.37" becomes "1.37", for the package names
# 1-3: repo file, new kubeadm, then make this node match the cluster
ssh lab@"$N" "sudo sed -i 's/$OLD/$NEW/g' /etc/yum.repos.d/kubernetes.repo &&
  sudo dnf makecache -q &&
  sudo dnf install -y 'kubeadm-$V.*' --disableexcludes=kubernetes &&
  sudo kubeadm upgrade node"
# 4: move the pods away (runs from the host)
kubectl drain "$N" --ignore-daemonsets --delete-emptydir-data
# 5-6: new kubelet and kubectl, restart the kubelet
ssh lab@"$N" "sudo dnf install -y 'kubelet-$V.*' 'kubectl-$V.*' --disableexcludes=kubernetes &&
  sudo systemctl daemon-reload && sudo systemctl restart kubelet"
# 7: wait until the node reports Ready again, then let pods back on
kubectl wait --for=condition=Ready node/"$N" --timeout=180s
kubectl uncordon "$N"
kubectl get nodes
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| `kubeadm upgrade node` | Make this node's local files match the version the cluster already has |
| `kubeadm-config` ConfigMap | Where kubeadm records the cluster's settings and version, in `kube-system` |
| `kubelet-config` ConfigMap | The shared kubelet settings each node copies into `/var/lib/kubelet/config.yaml` |
| `set -euo pipefail` | Bash: stop on errors, on unset variables, and on failures inside pipes |

### Do
Run everything from the Rocky host, in `~/k8s-lab`. Keep the `watch kubectl get pods -l app=keepup -o wide` view from yesterday running in a second terminal.

1. **Write the script** from the annotated version above (leave the comments out if you like) and make it executable:
   ```bash
   cd ~/k8s-lab
   vim infra/upgrade/upgrade-node.sh
   chmod +x infra/upgrade/upgrade-node.sh
   ```

2. **Upgrade `cp2`.**
   ```bash
   infra/upgrade/upgrade-node.sh cp2 v1.36 v1.37
   ```
   You should see dnf install kubeadm, then `kubeadm upgrade node` output ending with something like `[upgrade] The control plane instance for this node was successfully upgraded!` (it may also print `[upgrade/kubelet-config] The kubelet configuration for this node was successfully upgraded!`). Then the drain lines, the kubelet install, `node/cp2 condition met`, `node/cp2 uncordoned`, and the node table with `cp1` and `cp2` on v1.37. If the script stops, the last lines say which command failed; fix that and re-run it. Every step is safe to repeat.

3. **Upgrade `cp3`**, then check the add-ons:
   ```bash
   infra/upgrade/upgrade-node.sh cp3 v1.36 v1.37
   kubectl -n kube-system get ds kube-proxy -o jsonpath='{.spec.template.spec.containers[0].image}'; echo
   kubectl -n kube-system get deploy coredns -o jsonpath='{.spec.template.spec.containers[0].image}'; echo
   ```
   You should now see kube-proxy on the v1.37 image: with every control plane upgraded, kubeadm upgraded the add-ons during `cp3`'s `upgrade node`. If kube-proxy is *still* old, look back through `cp3`'s output for an `[upgrade/addon]` line or an error, and note it; you can safely re-run the node upgrade:
   ```bash
   ssh lab@cp3 'sudo kubeadm upgrade node'
   ```
   (If yours already changed on Day 2, your kubeadm version upgrades add-ons during `apply`; that's fine too.)

4. **Upgrade the workers, one at a time.** Watch `keepup` in the other terminal while each runs:
   ```bash
   infra/upgrade/upgrade-node.sh worker1 v1.36 v1.37
   kubectl get pods -l app=keepup -o wide
   infra/upgrade/upgrade-node.sh worker2 v1.36 v1.37
   kubectl get pods -l app=keepup -o wide
   ```
   On a worker, `kubeadm upgrade node` prints something like `Skipping phase. Not a control plane node.` before updating the kubelet config. That is expected. During each drain you should see the PDB pace the evictions as on Day 1, and the watch never shows fewer than three `Running` pods.

5. **Verify everything.**
   ```bash
   kubectl get nodes
   kubectl get pods -A | grep -v -E 'Running|Completed'
   infra/verify.sh
   ```
   You should see all five nodes `Ready` on v1.37, and the `grep` showing only the header line (no pod stuck). `verify.sh` ends with a successful `nslookup`. If one pod is in `CrashLoopBackOff` after the upgrade, this shows why:
   ```bash
   kubectl -n <ns> logs <pod> --previous
   ```
   Calico pods sometimes restart once while nodes change and settle by themselves within a minute or two.

6. **Make new nodes default to the new minor.** In `infra/node-prep.sh` change `K8S_MINOR=${K8S_MINOR:-v1.36}` to `v1.37`, and do the same in `infra/build-lab-kubeadm.sh`. Otherwise the next rebuild or replacement node would come up a minor behind. The add-ons stage needs no change: it reads the etcd version from the cluster. Record in `notes/week-10.md` how long each node took.

7. **Commit.**
   ```bash
   git add infra notes && git commit -m "feat: lab-kubeadm upgraded to v1.37"
   ```

:::details Stuck? Reference checks after the upgrade
```bash
kubectl get nodes -o custom-columns=NAME:.metadata.name,KUBELET:.status.nodeInfo.kubeletVersion
kubectl -n kube-system get pods -o custom-columns=NAME:.metadata.name,IMAGE:.spec.containers[0].image | grep -E 'apiserver|controller|scheduler|proxy|etcd'
kubectl get pods -A | grep -v -E 'Running|Completed'
kubectl get pods -l app=keepup -o wide
```
`kubeadm upgrade node` fails if kubeadm itself is still the old version, so check it first:
```bash
ssh lab@NODE kubeadm version -o short
```
:::

### Check yourself

:::details Which nodes run `kubeadm upgrade apply`, and which run `kubeadm upgrade node`?
Only the first control plane runs `apply`. Every other control plane and every worker runs `upgrade node`.
:::

:::details What does `kubeadm upgrade node` do on a worker?
It only rewrites the kubelet's configuration file from the cluster's `kubelet-config` ConfigMap. The kubelet package upgrade and restart are separate steps you do yourself.
:::

:::details How would you upgrade a cluster from v1.36 to v1.38?
Twice: the whole procedure to v1.37, then the whole procedure again to v1.38. kubeadm doesn't support skipping a minor.
:::

:::details Why must worker1 be uncordoned before you drain worker2?
While worker2 is drained, worker1 is the only place left for its pods. If worker1 is still cordoned, the replacement pods stay Pending, the PDB never frees up, and the drain hangs.
:::

### Extra reading (optional)
- [Upgrade worker nodes](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-upgrade/#upgrade-worker-nodes) in the official guide.

Docs: upg kupgref

## Day 4: Certificates and kubelet credentials
Goal: Check and renew control plane certificates by hand, and understand how kubelets rotate their own.

:::note
**Outside reading needed today: none.** Everything about certificates that today needs is explained below, from scratch.
:::

### Learn (20 min)

#### The problem: every conversation in the cluster shows ID
Every component talks to the API server over TLS (the "S" in HTTPS), and both sides prove who they are. The API server proves to `kubectl` that it really is your API server, and `kubectl` proves to the API server that it really is the admin. They do it with **certificates**. Certificates expire, and on a kubeadm cluster most of them expire after **one year**. If nobody renews them, one morning a year after `kubeadm init` the cluster stops accepting connections. This happens to real clusters all the time.

#### The passport office
- The **CA** (certificate authority) is the passport office. It has a secret stamp: the CA **private key**, `/etc/kubernetes/pki/ca.key`. Everyone in the cluster trusts this office, because they all have a copy of its public certificate, `ca.crt`.
- A **certificate** is a passport. It says who you are (the name on it) and has the office's stamp, so anyone who trusts the office believes it. Each passport has an expiry date.
- Each certificate comes with its own **private key**, the holder's secret. Showing a passport isn't enough; you must also prove you hold the matching key, so a stolen passport alone is useless.

Where the analogy breaks down: a real passport office can cancel a stolen passport. Kubernetes has no revocation list for these certificates. A certificate stays valid until it expires, which is one reason they are kept short.

#### Which certificates kubeadm made, and how long they last
kubeadm actually runs three passport offices: `ca` (the main one), `etcd-ca` (only for etcd) and `front-proxy-ca` (for API extensions). Under them it issued certificates for the API server, for the API server's connections to etcd and to kubelets, for etcd's members, and the client certificates embedded inside the kubeconfig files in `/etc/kubernetes/` (`admin.conf`, `super-admin.conf`, `controller-manager.conf`, `scheduler.conf`).

| What | Lasts (default) | Who renews it |
|---|---|---|
| The three CAs | 10 years | Nobody, automatically. Renewing a CA is a big, separate job |
| Control plane certificates and the kubeconfig client certificates | 1 year | `kubeadm upgrade` renews them, or `kubeadm certs renew` by hand |
| The kubelet's client certificate | 1 year, rotated automatically | The kubelet itself, well before expiry |

That middle row is why "upgrade at least once a year" is good advice: each upgrade quietly resets the one-year clock. Since kubeadm's v1beta4 config (Kubernetes v1.31), the one-year and ten-year periods can be changed in the kubeadm configuration; your cluster uses the defaults.

#### Renewing by hand: new passports don't help until you show them
`kubeadm certs renew all` writes new certificate files to disk (same keys, new expiry date). But the control plane programs read their certificates when they start, so **nothing uses the new files until each component restarts**. They are static pods, so the reliable way to restart them is to move their manifests out of `/etc/kubernetes/manifests/` (the kubelet stops them), wait, and move them back (the kubelet starts them again). The kubelet checks that folder about every 20 seconds, which is why the steps below wait.

Two traps:
- `kubeadm certs renew` updates `/etc/kubernetes/admin.conf`, but your **copies** of it (`~/.kube/config` on `cp1`, and the merged one on the host) still contain the old certificate. They keep working until the old date, then suddenly don't. Refresh them.
- Each control plane node has its **own** certificates. Renewing on `cp1` does nothing for `cp2` and `cp3`.

#### The kubelet looks after itself
Each kubelet has a client certificate (its passport to the API server) in `/var/lib/kubelet/pki/kubelet-client-current.pem`. kubeadm turns on `rotateCertificates: true`, so when about 70 to 90 percent of its lifetime has passed, the kubelet asks the API server for a new one through a CertificateSigningRequest (you'll meet those in week 11), and swaps the file. The kubelet also has a *serving* certificate (`kubelet.crt`, used when the API server connects to it for logs and exec); by default that one is self-signed by the kubelet.

```text Certificate map of one control plane node
/etc/kubernetes/pki/
  ca.crt  ca.key                   main CA (10 years)
  apiserver.crt/.key               the API server's own passport (1 year)
  apiserver-kubelet-client.*       API server → kubelets
  apiserver-etcd-client.*          API server → etcd
  front-proxy-ca.*, front-proxy-client.*
  etcd/ca.*  etcd/server.*  etcd/peer.*  etcd/healthcheck-client.*
/etc/kubernetes/*.conf             kubeconfigs with client certificates inside (1 year)
/var/lib/kubelet/pki/              the kubelet's own, rotated automatically
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| TLS | Encryption plus identity checking for network connections |
| Certificate | A signed statement: "this public key belongs to this name", with an expiry date |
| Private key | The secret that proves you are the certificate's owner |
| CA | The authority whose signature everyone trusts |
| SAN | Subject Alternative Name: the extra names and IPs a server certificate is valid for |
| Rotation | Replacing a certificate with a new one before it expires, automatically |

### Do

1. **Look at the expiry dates** on `cp1` and on a worker's kubelet:
   ```bash
   ssh lab@cp1 'sudo kubeadm certs check-expiration'
   ```
   You should see something like:
   ```text Expected output, roughly
   CERTIFICATE                EXPIRES                  RESIDUAL TIME   CERTIFICATE AUTHORITY   EXTERNALLY MANAGED
   admin.conf                 Dec 16, 2027 19:02 UTC   364d            ca                      no
   apiserver                  Dec 16, 2027 19:02 UTC   364d            ca                      no
   apiserver-etcd-client      Dec 16, 2027 19:02 UTC   364d            etcd-ca                 no
   apiserver-kubelet-client   Dec 16, 2027 19:02 UTC   364d            ca                      no
   controller-manager.conf    Dec 16, 2027 19:02 UTC   364d            ca                      no
   etcd-healthcheck-client    Dec 16, 2027 19:02 UTC   364d            etcd-ca                 no
   etcd-peer                  Dec 16, 2027 19:02 UTC   364d            etcd-ca                 no
   etcd-server                Dec 16, 2027 19:02 UTC   364d            etcd-ca                 no
   front-proxy-client         Dec 16, 2027 19:02 UTC   364d            front-proxy-ca          no
   scheduler.conf             Dec 16, 2027 19:02 UTC   364d            ca                      no
   super-admin.conf           Dec 16, 2027 19:02 UTC   364d            ca                      no

   CERTIFICATE AUTHORITY   EXPIRES                  RESIDUAL TIME   EXTERNALLY MANAGED
   ca                      Dec 10, 2036 18:40 UTC   9y              no
   etcd-ca                 Dec 10, 2036 18:40 UTC   9y              no
   front-proxy-ca          Dec 10, 2036 18:40 UTC   9y              no
   ```
   How to read it: the top table is the one-year certificates (the Day 2 upgrade reset `cp1`'s to about 364 days). The bottom is the CAs, dated from week 8. `super-admin.conf` only exists on `cp1`, the node where you ran `kubeadm init`. Now the kubelet:
   ```bash
   ssh lab@worker1 'sudo ls -l /var/lib/kubelet/pki/; sudo openssl x509 -in /var/lib/kubelet/pki/kubelet-client-current.pem -noout -subject -enddate'
   ```
   You should see `kubelet-client-current.pem` as a symlink (`->`) to a dated file, plus `kubelet.crt` and `kubelet.key`. The subject reads like `subject=O=system:nodes, CN=system:node:worker1`: that's the kubelet's identity. The symlink is how rotation works: the kubelet writes a new dated file and moves the link.

2. **Renew everything on `cp1` and restart its control plane.** Do this on one control plane at a time; the API stays up through the other two.
   ```bash
   ssh lab@cp1
   sudo kubeadm certs renew all
   ```
   You should see one `renewed` line per certificate, then a reminder like `You must restart the kube-apiserver, kube-controller-manager, kube-scheduler and etcd, so that they can use the new certificates.` That reminder is the whole lesson. Now restart them:
   ```bash
   sudo mkdir -p /root/manifests-hold
   sudo mv /etc/kubernetes/manifests/*.yaml /root/manifests-hold/
   sleep 30; sudo crictl ps | grep -E 'kube-|etcd' || echo "control plane stopped"
   sudo mv /root/manifests-hold/*.yaml /etc/kubernetes/manifests/
   sleep 60; sudo crictl ps | grep -E 'kube-|etcd'
   sudo kubeadm certs check-expiration | head -4
   ```
   You should see `control plane stopped` (only `kube-proxy` may still be listed, since it isn't a static pod; if apiserver lines remain, wait another 20 seconds and check again), then the four components back with a new `CREATED` time, and dates a few minutes later than before. If a component doesn't come back after two minutes, the kubelet's log usually names the file with a problem:
   ```bash
   sudo journalctl -u kubelet -n 30 --no-pager
   ```

3. **Refresh your copies of the admin kubeconfig.** Still on `cp1`:
   ```bash
   sudo cp /etc/kubernetes/admin.conf ~/.kube/config
   exit
   ```
   Then on the host. Your merged `~/.kube/config` has a user entry called `kubernetes-admin` (from week 8), so copy just the new certificate and key into it:
   ```bash
   kubectl config view --raw -o jsonpath='{.users[?(@.name=="kubernetes-admin")].user.client-certificate-data}' | base64 -d | openssl x509 -noout -enddate
   scp lab@cp1:.kube/config ~/.kube/lab-kubeadm.conf
   NEW=~/.kube/lab-kubeadm.conf
   kubectl config set users.kubernetes-admin.client-certificate-data "$(kubectl --kubeconfig $NEW config view --raw -o jsonpath='{.users[0].user.client-certificate-data}')"
   kubectl config set users.kubernetes-admin.client-key-data "$(kubectl --kubeconfig $NEW config view --raw -o jsonpath='{.users[0].user.client-key-data}')"
   kubectl config view --raw -o jsonpath='{.users[?(@.name=="kubernetes-admin")].user.client-certificate-data}' | base64 -d | openssl x509 -noout -enddate
   kubectl get nodes
   ```
   You should see the first `notAfter=` date (the old copy), then a later one after the update, and `kubectl get nodes` still working. `kubectl config set` accepts these fields as base64 text, which is exactly what the jsonpath prints. If `kubectl get nodes` now says `Unauthorized`, the certificate and key don't match each other; re-run both `set` commands.

4. **Break it: a missing API server certificate.** On `cp3`, hide the API server's passport and force the API server to restart:
   ```bash
   ssh lab@cp3
   sudo mv /etc/kubernetes/pki/apiserver.crt /etc/kubernetes/pki/apiserver.key /root/
   sudo crictl stop $(sudo crictl ps --name kube-apiserver -q)
   sleep 20; sudo crictl ps -a --name kube-apiserver
   ```
   You should see the kube-apiserver container `Exited`, with a growing `ATTEMPT` count each time you re-run the last command. (Restarting the kubelet alone wouldn't do it: a running API server already has the certificate in memory.) Read why it fails:
   ```bash
   sudo crictl logs $(sudo crictl ps -a --name kube-apiserver -q | head -1) 2>&1 | tail -3
   ```
   You should see an error naming the file, something like `open /etc/kubernetes/pki/apiserver.crt: no such file or directory`. From the host, `kubectl get nodes` still works: HAProxy routes around `cp3`. That's HA hiding a fault, which is good for users and bad for noticing.

   **Fix it, the hard way** (as if the files were truly lost). In a second terminal on the host (or leave `cp3` with `exit` first), export the cluster's kubeadm settings and copy them to `cp3`:
   ```bash
   kubectl -n kube-system get cm kubeadm-config -o jsonpath='{.data.ClusterConfiguration}' > ~/cc.yaml
   scp ~/cc.yaml lab@cp3:/tmp/cc.yaml
   ```
   Then back on `cp3` (`ssh lab@cp3` again if you left it):
   ```bash
   sudo kubeadm init phase certs apiserver --config /tmp/cc.yaml
   sudo openssl x509 -in /etc/kubernetes/pki/apiserver.crt -noout -ext subjectAltName
   sudo systemctl restart kubelet
   sleep 30; sudo crictl ps --name kube-apiserver
   ```
   You should see `[certs] Generating "apiserver" certificate and key` with the names and IPs it is valid for, including `cp3`, `cp.lab`, `kubernetes.default.svc`, `10.96.0.1` and `192.168.122.13`. The `openssl` line shows the same list. This works because control plane nodes hold a copy of `ca.key`, so they can sign a new passport. Restarting the kubelet makes it retry straight away instead of waiting out its back-off; then the API server is `Running`. Clean up on `cp3`, leave it, and remove the exported file on the host:
   ```bash
   sudo rm /root/apiserver.crt /root/apiserver.key /tmp/cc.yaml
   exit
   rm ~/cc.yaml
   ```

5. **Write the runbook and commit.** `infra/upgrade/certificates.md`: how to check, renew, restart the static pods, refresh the kubeconfig copies, and regenerate one certificate. Then:
   ```bash
   git add infra && git commit -m "notes: certificate renewal runbook"
   ```

:::details Stuck? Reference for the missing API server certificate
```bash
sudo crictl ps -a | grep apiserver
sudo crictl logs $(sudo crictl ps -a --name kube-apiserver -q | head -1) 2>&1 | tail -3   # open ...apiserver.crt: no such file
# fix 1: move the files back
sudo mv /root/apiserver.* /etc/kubernetes/pki/
# fix 2: regenerate from the cluster's configuration (cc.yaml exported with kubectl on the host, copied to the node)
sudo kubeadm init phase certs apiserver --config /tmp/cc.yaml
sudo systemctl restart kubelet
```
After a renewal, check `sudo kubeadm certs check-expiration` and restart each static pod (move the manifests out and back).
:::

### Check yourself

:::details After `kubeadm certs renew all`, why does nothing change until you restart the static pods?
The components loaded their certificates into memory when they started. The new files sit on disk unused until each component restarts.
:::

:::details Which certificate does the kubelet renew by itself?
Its client certificate, `/var/lib/kubelet/pki/kubelet-client-current.pem`, because kubeadm enables `rotateCertificates`.
:::

:::details What does `kubeadm certs renew` not renew?
The CAs themselves, the kubelet's certificates, and any copies of `admin.conf` you made (such as `~/.kube/config`).
:::

:::details Your cluster has never been upgraded and was built 364 days ago. What happens in two days, and what do you do today?
The one-year control plane and kubeconfig certificates expire and components start refusing connections. Today: `kubeadm certs renew all` on every control plane node, restart the static pods on each, and refresh your kubeconfig copies. (Or upgrade, which renews them as a side effect.)
:::

### Extra reading (optional)
- [Certificate management with kubeadm](https://kubernetes.io/docs/tasks/administer-cluster/kubeadm/kubeadm-certs/) covers external CAs and renewing the CA itself, which this course doesn't do.

Docs: certs pki kubelettls

## Day 5: Remove, reset and replace a node
Goal: Take a worker out of the cluster cleanly, wipe it, and join a replacement, as you would after a hardware failure.

:::note
**Outside reading needed today: none.**
:::

### Learn (15 min)

#### Two ways a node leaves: planned and unplanned
A node can leave the cluster politely (you are retiring or rebuilding it) or rudely (it lost power, its disk died). Kubernetes handles the two very differently, and today you do both.

#### Planned: three steps, three different places
A node exists in **three places**, and removing it cleanly means clearing each one:

| Where | What lives there | How you clear it |
|---|---|---|
| Its pods | Workloads running on it | `kubectl drain` (Day 1): they move elsewhere first |
| The API | A **Node object**, the cluster's record of the machine | `kubectl delete node NAME` |
| The machine | Certificates, kubelet config, `/etc/kubernetes` | `kubeadm reset` on the machine itself |

Analogy: an employee leaving a company. Hand their work to colleagues (drain), remove them from the staff directory (delete the Node object), and collect their badge and wipe their laptop (reset). Skip the directory step and the company keeps a ghost employee. Skip the laptop step and the old machine still holds a working badge.

`kubeadm reset` undoes what `kubeadm join` (or `init`) did on that machine: it stops the kubelet, removes the containers kubeadm started, and deletes `/etc/kubernetes/` and the kubelet's state. It openly tells you what it does **not** clean up: the CNI configuration in `/etc/cni/net.d`, the iptables or nftables rules kube-proxy and Calico wrote, and your own kubeconfig files. Removing `/etc/cni/net.d` by hand, then rebooting (which clears the network rules and Calico's leftover interfaces), gives you a clean machine.

#### Unplanned: heartbeat, taint, eviction
Every kubelet sends a heartbeat to the API server every few seconds. When a node goes silent, the cluster waits before acting, because a short network blip shouldn't move every pod in the building:

```text What happens after a worker dies (default timings, roughly)
t = 0          the machine dies; heartbeats stop
t ≈ 40-50 s    node-lifecycle controller marks the node NotReady (status Unknown)
               and adds the taint node.kubernetes.io/unreachable:NoExecute
t ≈ 5 min      pods' default toleration for that taint (300 seconds) runs out;
               they are marked for deletion, and their Deployments create
               replacements on healthy nodes
```

A **taint** is a "keep out" sign on a node (you met them in week 4). The `NoExecute` kind evicts pods already there. Every pod gets an automatic toleration of 300 seconds for "unreachable" and "not-ready", which is where the five minutes comes from. The grace period before `NotReady` is a controller manager setting (`--node-monitor-grace-period`; its default was 40 seconds for a long time and is 50 seconds in recent releases, so you may measure either).

The old pods on the dead node show `Terminating` and stay that way, because there is no kubelet left to confirm they stopped. They disappear when the node comes back or when you delete the Node object.

#### Replacing a machine with the same name
A brand new VM with the old name joins exactly like the first time: fresh token, `kubeadm join`. Delete the old Node object first, so the new kubelet registers a fresh record instead of colliding with the ghost. And because the new VM has new SSH host keys, your host's `~/.ssh/known_hosts` will (rightly) shout `REMOTE HOST IDENTIFICATION HAS CHANGED`; remove the old entry with `ssh-keygen -R`.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Node object | The API's record of a machine; deleting it doesn't touch the machine |
| `kubeadm reset` | Undo `kubeadm join` or `init` on this machine |
| Heartbeat | The kubelet's regular "I'm alive" message |
| `NoExecute` taint | A keep-out sign that also evicts pods already on the node |
| `tolerationSeconds` | How long a pod may stay on a node with a matching taint before eviction |

### Do

1. **Remove `worker2` cleanly**, one place at a time:
   ```bash
   kubectl drain worker2 --ignore-daemonsets --delete-emptydir-data
   kubectl delete node worker2
   ssh lab@worker2 'sudo kubeadm reset -f'
   ```
   Read `kubeadm reset`'s output carefully. You should see it stop the kubelet, delete files under `/etc/kubernetes` and `/var/lib/kubelet`, and end with notes saying roughly: *the reset process does not clean CNI configuration* (remove `/etc/cni/net.d`), *does not reset or clean up iptables rules or IPVS tables*, and *does not clean your kubeconfig files*. Write those three into `notes/week-10.md`; they're a favourite exam question. Now finish the cleanup:
   ```bash
   ssh lab@worker2 'sudo rm -rf /etc/cni/net.d && sudo reboot'
   sleep 60; kubectl get nodes
   ```
   You should see four nodes: `worker2` is gone from the API, while the VM itself is still there. Confirm it:
   ```bash
   sudo virsh list
   ```
   `worker2` should show as `running`.

2. **Rejoin it** with a fresh token:
   ```bash
   JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
   echo "$JOIN"
   ssh lab@worker2 "sudo $JOIN"
   kubectl get nodes -w
   ```
   The `echo` shows a line like `kubeadm join cp.lab:6443 --token abcdef.0123456789abcdef --discovery-token-ca-cert-hash sha256:...`. The join ends with `This node has joined the cluster`. In the watch, `worker2` appears `NotReady`, then turns `Ready` within a minute or so as Calico starts on it. Stop the watch with `Ctrl+C`. If it stays `NotReady`, check whether Calico's pod is starting on it:
   ```bash
   kubectl -n calico-system get pods -o wide | grep worker2
   ```

3. **Simulate a hardware failure** and time it. Start a stopwatch (or note `date`) and pull the virtual plug on `worker1`:
   ```bash
   date; sudo virsh destroy worker1
   kubectl get nodes -w
   ```
   Note the time `worker1` turns `NotReady`, then `Ctrl+C` and look at the taints and the pods:
   ```bash
   kubectl describe node worker1 | grep -A2 -i taints
   kubectl get pods -l app=keepup -o wide -w
   ```
   You should see taints like `node.kubernetes.io/unreachable:NoExecute` and `node.kubernetes.io/unreachable:NoSchedule`. About five minutes after `NotReady`, the `keepup` pods on `worker1` go `Terminating` and new ones appear on `worker2`. Write both times in `notes/week-10.md` next to the settings that control them (`--node-monitor-grace-period`, and the 300-second default toleration). During those five minutes, `keepup` had only the pods running on `worker2`; step 1 moved them all to `worker1`, so probably none. That's the price of not draining first.

4. **Replace it with a brand new VM** instead of repairing it, and time the whole thing:
   ```bash
   kubectl delete node worker1
   infra/destroy-vm.sh worker1 21
   infra/create-vm.sh worker1 4 16384 60 21
   ssh-keygen -R worker1; ssh-keygen -R 192.168.122.21
   ```
   Then prepare and join it exactly as in week 8: wait for cloud-init, copy `infra/hosts` and `infra/node-prep.sh`, run node-prep as a worker (it now defaults to v1.37), and join with a fresh token. Step 6 turns this into a script, so writing it out by hand once now is the point. If `ssh` asks you to confirm a new host key, that's expected after the `ssh-keygen -R`; type `yes`. The stuck `Terminating` pods disappeared when you deleted the old Node object.

5. **Check the cluster is clean.**
   ```bash
   kubectl get nodes
   kubectl get pods -A -o wide | grep -v -E 'Running|Completed'
   infra/verify.sh
   ```
   You should see five `Ready` nodes all on v1.37, no stuck pods, and `verify.sh` passing.

6. **Script it and commit.** Write `infra/replace-worker.sh NAME OCTET` that wraps step 4 (reference below), then:
   ```bash
   chmod +x infra/replace-worker.sh
   git add infra notes && git commit -m "feat: replace-worker script"
   ```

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
ssh-keygen -R "$NAME" >/dev/null 2>&1 || true
ssh-keygen -R "192.168.122.$OCT" >/dev/null 2>&1 || true
sleep 90
ssh -o StrictHostKeyChecking=accept-new lab@"$NAME" 'cloud-init status --wait >/dev/null'
scp hosts node-prep.sh lab@"$NAME":/tmp/
ssh lab@"$NAME" "cat /tmp/hosts | sudo tee -a /etc/hosts >/dev/null && sudo K8S_MINOR=${K8S_MINOR:-v1.37} bash /tmp/node-prep.sh worker"
JOIN=$(ssh lab@cp1 'sudo kubeadm token create --print-join-command')
ssh lab@"$NAME" "sudo $JOIN"
kubectl wait --for=condition=Ready node/"$NAME" --timeout=300s
kubectl get nodes
```
The `ssh-keygen -R` lines matter: without them, `accept-new` still refuses to connect, because the old host key for that name is on file and the new VM's key differs.
:::

### Check yourself

:::details What does `kubeadm reset` leave behind?
The CNI configuration in `/etc/cni/net.d`, the iptables or nftables (and IPVS) rules, and any kubeconfig files you copied, such as `~/.kube/config`. It also doesn't delete the Node object from the API; that's `kubectl delete node`.
:::

:::details How long after a worker dies are its pods recreated elsewhere, and what decides that?
Roughly five to six minutes: the node-monitor grace period (40 to 50 seconds) before it is marked `NotReady` and tainted, then the pods' default 300-second toleration for the `unreachable` taint.
:::

:::details Why delete the old Node object before a replacement with the same name joins?
So the new kubelet registers a fresh Node record. Otherwise it collides with the stale one (kubeadm join may refuse if a Node with that name exists), and old status and labels hang around.
:::

:::details Why does draining first avoid the five-minute gap you saw in step 3?
Drain moves pods while the node is still healthy, one at a time under the PDB. A dead node can't be drained, so the cluster waits out the grace period and toleration before it acts.
:::

### Extra reading (optional)
- [kubeadm reset](https://kubernetes.io/docs/reference/setup-tools/kubeadm/kubeadm-reset/#reset-workflow) and [Taint-based evictions](https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/#taint-based-evictions) are the official pages behind today.

Docs: kreset nodes taint

## Day 6 (weekend): Gate rehearsal: build fresh, upgrade, back up and restore
Goal: Run the first three parts of the phase 3 gate against the clock: build a fresh cluster at the old minor, upgrade it, and take and restore an etcd backup. Allow about 3.5 hours.

:::note
**Outside reading needed today: none.** Today you use only your own `infra/` scripts and runbooks, plus kubernetes.io if you get stuck. Counting how often you need kubernetes.io is part of the exercise.
:::

### Learn (10 min)

#### What the gate is, and why rehearse it now
The phase 3 gate (week 12, Day 6) has four parts: build a fresh cluster from the VMs, take and restore an etcd backup, upgrade it one minor version, and fix three faults you haven't seen before. Today you rehearse the first three. The fourth needs week 12's troubleshooting method.

A rehearsal is like a fire drill. Nobody learns anything new in a fire drill; you find out which door is locked. Here, every time you stop to search for a command, that's a missing line in a runbook or script. Write it down and fix the runbook afterwards.

#### Single control plane today, on purpose
Build today's cluster with **one** control plane (`HA=0`). The restore you practised in week 9 was the single-member kind, which is also the exam-style task. Restoring a three-member etcd cluster is a different, longer procedure. You'll rebuild the normal HA cluster at the end, because weeks 11 and 12 and phase 5 use it.

In the `HA=0` build there's no `lb1`, so `cp.lab` must point at `cp1` (`192.168.122.11`) in `infra/hosts` and in the host's `/etc/hosts`, as it did before week 9 Day 4. Check this before you start the timer (step 1 shows how), or `kubeadm init` and your kubeconfig will point at a load balancer that doesn't exist.

#### Why restore *before* you upgrade
You might expect to snapshot, upgrade, then restore. Think about what's inside the snapshot: not just your Deployments, but kubeadm's own records, such as the `kubeadm-config` ConfigMap saying "this cluster is v1.36" and the kube-proxy DaemonSet with the v1.36 image. Restoring a pre-upgrade snapshot onto upgraded nodes rolls those records back too, while the static pod files and kubelets on disk stay on v1.37. You'd get a confusing half-and-half cluster. So today, as in the real gate, you **restore first, then upgrade**. The lesson for real life: take a fresh snapshot right before an upgrade, and if the upgrade goes badly, restoring it means also putting the old packages and manifests back.

#### Concepts used today, in one table

| Stage | What you're proving | Taught in |
|---|---|---|
| Build | The cluster comes from code, unattended | Week 8 Day 6, week 9 Day 6 |
| Snapshot and restore | You can go back in time and prove it with markers | Week 9 Day 2 |
| Upgrade | One minor, node by node, nothing goes down | This week, Days 1 to 3 |

### Do
Start a stopwatch for each stage and write the times in `notes/week-10.md`. Also keep a tally: every time you open anything outside `infra/`, your runbooks and kubernetes.io, add a mark.

1. **Tear down.** Destroy every lab-kubeadm VM and the context:
   ```bash
   cd ~/k8s-lab
   for v in lb1:10 cp1:11 cp2:12 cp3:13 worker1:21 worker2:22; do infra/destroy-vm.sh ${v%%:*} ${v##*:}; done
   kubectl config delete-context lab-kubeadm
   kubectl config delete-user kubernetes-admin
   kubectl config delete-cluster kubernetes
   sudo virsh list --all
   ```
   You should see none of those six VMs listed. Why delete the user and cluster entries too: the new cluster gets a brand new CA and admin certificate under the *same* names, and when you merge kubeconfig files the entry already in `~/.kube/config` wins. Leave the old ones and `kubectl` would present the old certificate to the new cluster and fail with `x509: certificate signed by unknown authority`. Then check that `cp.lab` points at `cp1` (see Learn):
   ```bash
   grep cp.lab infra/hosts /etc/hosts
   ```
   Both lines must start with `192.168.122.11`. If they still show `192.168.122.10 lb1 cp.lab`, move the name back (the reverse of week 9 Day 4 step 2):
   ```bash
   sed -i -e 's/^192.168.122.10 lb1 cp.lab/192.168.122.10 lb1/' -e 's/^192.168.122.11 cp1$/192.168.122.11 cp1 cp.lab/' infra/hosts
   sudo sed -i -e 's/ lb1 cp.lab/ lb1/' -e 's/ cp1$/ cp1 cp.lab/' /etc/hosts
   ```

2. **Stage 1: build at the old minor** (start the timer):
   ```bash
   K8S_MINOR=v1.36 HA=0 infra/build-lab-kubeadm.sh
   ```
   The script reads the Calico version from `infra/kubeadm/calico-version`. Merge the kubeconfig as the script tells you (week 8 Day 3 step 5), then `infra/verify.sh`. Stop the timer when `verify.sh` passes. You should see three nodes `Ready` on v1.36. If the build stops part way, the last lines say which stage failed; fix the script, not just the cluster, then destroy and start again. That's the whole point.

3. **Stage 2: snapshot and restore** (start the timer). The build script's add-ons stage (week 9 Day 1 step 8) has already put `etcdctl`, `etcdutl` and `~/etcd.env` on the fresh `cp1`; if `ssh lab@cp1 etcdutl version` says "command not found", that's a script gap to fix before you go on. Don't source `~/etcd.env` today, though: the snapshot command types the four flags out in full, exactly as an exam would make you. Set up the markers:
   ```bash
   kubectl create deploy gate-before --image=nginx:stable
   ssh lab@cp1 'sudo mkdir -p /var/backups/etcd; sudo etcdctl --endpoints=https://127.0.0.1:2379 --cacert=/etc/kubernetes/pki/etcd/ca.crt --cert=/etc/kubernetes/pki/etcd/server.crt --key=/etc/kubernetes/pki/etcd/server.key snapshot save /var/backups/etcd/gate.db && sudo etcdutl snapshot status /var/backups/etcd/gate.db -w table'
   kubectl create deploy gate-after --image=nginx:stable
   ```
   You should see `Snapshot saved at /var/backups/etcd/gate.db` and a status table with a hash, revision and key count. Now restore it from your week 9 runbook, without looking at this page. Prove it:
   ```bash
   kubectl get deploy
   ```
   You should see `gate-before` and not `gate-after`. Stop the timer.

4. **Break it: restore over the live data directory.** On `cp1`:
   ```bash
   ssh lab@cp1 'sudo etcdutl snapshot restore /var/backups/etcd/gate.db --data-dir /var/lib/etcd-restore'
   ```
   Your restore in step 3 already created `/var/lib/etcd-restore`, so this time it exists. You should see etcdutl refuse with an error saying the data directory already exists (the exact wording varies by etcd version). What this teaches: etcdutl never writes into an existing data directory, which protects you from mixing old and new data. A second restore always needs a new directory name, for example `/var/lib/etcd-restore2`, and the `hostPath` in `etcd.yaml` changed to match.

5. **Stage 3: upgrade to v1.37.** First recreate `keepup` and its PDB from Day 1, so you can prove nothing went down. Then start the timer and upgrade using only your runbook and `infra/upgrade/upgrade-node.sh`:
   - on `cp1`: repo file, kubeadm, `kubeadm upgrade plan`, `kubeadm upgrade apply`, drain, kubelet and kubectl, uncordon;
   - then `infra/upgrade/upgrade-node.sh worker1 v1.36 v1.37` and the same for `worker2`.

   Stop the timer when `kubectl get nodes` shows everything on v1.37 and `sudo kubeadm upgrade plan` on `cp1` says there's nothing newer in this minor to apply.

6. **Rebuild the normal cluster.** Destroy the rehearsal cluster again, point `cp.lab` back at `lb1` (`192.168.122.10`), and build the HA cluster at the new minor, because weeks 11 and 12 and Istio in phase 5 run on it:
   ```bash
   K8S_MINOR=v1.37 HA=1 infra/build-lab-kubeadm.sh
   ```
   Delete the old context, user and cluster entries as in step 1, merge the new kubeconfig and run `infra/verify.sh`. There's nothing to reinstall: the add-ons stage has already put back the etcd tools and the backup timer on `cp1`. Check the timer has a `NEXT` run time:
   ```bash
   ssh lab@cp1 systemctl list-timers etcd-backup.timer
   ```

7. **Write up, commit, push, open a pull request and merge.** In `notes/week-10.md`: the three stage times, the tally of lookups, and for each lookup the line you added to a runbook. Then:
   ```bash
   git add . && git commit -m "drill: gate rehearsal build, upgrade, restore" && git push -u origin phase-03/week-10-upgrades
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```
   You should see a pull request URL from `gh pr create`, then a merge message. On `main`, this shows this week's commits:
   ```bash
   git log --oneline -5
   ```

:::details Worked answer: the single-member restore (stage 2)
```bash
ssh lab@cp1
sudo etcdutl snapshot status /var/backups/etcd/gate.db -w table               # check the file first
sudo mkdir -p /root/hold                                                      # stop the writers
sudo mv /etc/kubernetes/manifests/{kube-apiserver,kube-controller-manager,kube-scheduler}.yaml /root/hold/
sudo etcdutl snapshot restore /var/backups/etcd/gate.db --data-dir /var/lib/etcd-restore \
  --name cp1 --initial-cluster cp1=https://192.168.122.11:2380 \
  --initial-advertise-peer-urls https://192.168.122.11:2380
sudo sed -i 's#path: /var/lib/etcd$#path: /var/lib/etcd-restore#' /etc/kubernetes/manifests/etcd.yaml
sudo grep -n -A1 hostPath /etc/kubernetes/manifests/etcd.yaml                 # only etcd-data changed
sleep 30; sudo crictl ps --name etcd                                          # a new etcd container
sudo mv /root/hold/*.yaml /etc/kubernetes/manifests/                          # start the writers
sudo systemctl restart kubelet
exit
kubectl get deploy                                                            # gate-before yes, gate-after no
```
Why each line: the API server, controller manager and scheduler are stopped so nothing writes to the old data mid-swap and nothing acts on cached pre-restore state; the restore builds a brand new directory with the same member name and peer address etcd already had; editing the manifest makes the kubelet restart etcd on it. It is the week 9 Day 2 procedure, unchanged.
:::

:::details Worked answer: the upgrade order on a one-control-plane cluster (stage 3)
`cp1` alone runs `kubeadm upgrade apply`, because it is the first (and only) control plane. Each worker runs `kubeadm upgrade node`. With one control plane, the add-ons (CoreDNS, kube-proxy) are upgraded during `apply`, since every control plane is already on the new version at that point. And the API *does* go away for a minute or two while `cp1`'s API server restarts, because there is no second one; your apps keep serving, but `kubectl` may fail briefly. That's the difference HA makes.
:::

### Check yourself

:::details Which of the three stages took longest, and what in the repo would make it faster?
Your own answer. Usually the build (waiting on cloud-init and image pulls) or the restore (typing the steps). A script for the restore, like the one in the worked answer, saves most of the time.
:::

:::details Did you need anything that isn't in `infra/` or your runbooks?
Your own answer. Every "yes" should now be a new line in a runbook. Aim for zero by week 12.
:::

:::details If the upgrade had failed halfway, what would you have restored from?
A snapshot taken right before the upgrade, plus the old kubeadm, kubelet and kubectl packages and the old static pod manifests (kubeadm keeps backups of the manifests it replaces under `/etc/kubernetes/tmp/`). etcd alone isn't enough, because the upgrade also changed files on the nodes.
:::

:::details Why can't you restore into a directory that already exists?
etcdutl refuses, to stop you mixing a snapshot with existing data. Always restore into a new directory and point the `hostPath` at it.
:::

Docs: upg etcd kinit
