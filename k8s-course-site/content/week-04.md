---
week: 4
phase: 2
title: Scheduling
short: Scheduling
cluster: lab-k3s
branch: phase-02/week-04-scheduling
summary: `nodeSelector`, node and pod affinity, taints and tolerations, DaemonSets, static pods, and how requests and limits affect placement. Use `kubectl describe` to read scheduling failures.
lede: Every Pending pod has a reason, and the scheduler writes it down. This week you learn each rule that decides where a pod lands, and you practise reading the event that explains why it didn't.
links: assign taint ds static sched
---
lab-k3s has one node, which is actually useful here: you can't hide a scheduling mistake behind a second node. Every rule you write either fits on that node or leaves the pod Pending with an event you can read. In phase 3 you'll repeat the multi-node cases on lab-kubeadm.

### Every week in phase 2
- Do the labs on lab-k3s and commit the manifests under `phase-02-cka-core/week-04/`.
- Practise with only the kubernetes.io docs open.
- Fix last week's break/fix scenario from `drills/` without notes, then add a new one.

## Day 1: How the scheduler decides
Goal: Know the scheduler's two phases, place pods with labels and `nodeSelector`, and read a scheduling failure in seconds.

### Learn (20 min)
- The scheduler watches for pods with no `spec.nodeName`. For each one it filters out nodes that can't run it (not enough requested CPU or memory, wrong labels, untolerated taints, port conflicts), then scores the survivors and binds the pod to the best one.
- If no node survives filtering, the pod stays Pending and the scheduler records a `FailedScheduling` event such as `0/1 nodes are available: 1 node(s) didn't match Pod's node affinity/selector`.
- `nodeSelector` is the simplest rule: the node must carry every listed label. Nodes come with built-in labels such as `kubernetes.io/hostname`, `kubernetes.io/os` and `kubernetes.io/arch`.
- Setting `spec.nodeName` skips the scheduler completely. The kubelet on that node runs the pod even if it doesn't fit, which is why you almost never do it.
- **How to learn this:**
  - **Anchor:** The scheduler filters nodes out, then scores what remains; a Pending pod's `FailedScheduling` event names the filter that failed ([kube-scheduler](https://kubernetes.io/docs/concepts/scheduling-eviction/kube-scheduler/)).
  - **Break it:** Give a pod a `nodeSelector` that matches nothing and read the event. Then set `nodeName` directly and see the scheduler bypassed.
  - **Recall:** Name the two phases and four things that can filter a node out, with no notes.
  - **Log in `notes/mistakes.md`:** Each `FailedScheduling` message and which filter produced it.
  - **Next:** Day 2 replaces the simple selector with richer rules.
- **Tutorial (optional):** [Assign Pods to Nodes](https://kubernetes.io/docs/tasks/configure-pod-container/assign-pods-nodes/). Go to: Create a pod that gets scheduled to your chosen node. Why: the simplest nodeSelector example, as a baseline before the scheduler's finer rules. About 10 min.

### Do
1. Start the branch and folder, and look at your node's labels:
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-04-scheduling
   mkdir -p phase-02-cka-core/week-04 && cd $_
   kubectl create ns sched && kubectl config set-context --current --namespace=sched
   NODE=$(kubectl get nodes -o jsonpath='{.items[0].metadata.name}'); echo $NODE
   echo "export NODE=$NODE" >> ~/.bashrc     # later sessions use $NODE too
   kubectl get node $NODE --show-labels
   ```
2. Label the node, then write a pod with a matching `nodeSelector`:
   ```bash
   kubectl label node $NODE disktype=ssd
   kubectl run ssd --image=nginx:stable $do > ssd.yaml
   # add under spec:  nodeSelector: {disktype: ssd}
   kubectl apply -f ssd.yaml && kubectl get pod ssd -o wide
   ```
3. Break it on purpose: copy `ssd.yaml` to `hdd.yaml`, change the selector to `disktype: hdd` and the name to `hdd`, apply it, and read the reason:
   ```bash
   kubectl get pod hdd
   kubectl describe pod hdd | sed -n '/Events/,$p'
   kubectl get events --field-selector reason=FailedScheduling
   ```
4. Fix it without touching the pod: `kubectl label node $NODE disktype=hdd --overwrite`. Watch `hdd` start. Notice that `ssd` keeps running: the scheduler's rules apply at scheduling time only.
5. Bypass the scheduler: write a pod with `nodeName: $NODE` and a CPU request of `100` (cores). It is never scheduled, so the kubelet rejects it with `OutOfcpu`. Compare that status with a Pending pod.
6. Clean up the label (`kubectl label node $NODE disktype-`) and commit: `git add . && git commit -m "feat: nodeSelector and nodeName lab"`.

### Check yourself
- In which phase, filtering or scoring, does a `nodeSelector` act?
- A running pod's node loses the label its `nodeSelector` needs. What happens to the pod?
- Where do you find the scheduler's explanation for a Pending pod?

Docs: sched assign labels

## Day 2: Node affinity, pod affinity and spreading
Goal: Express hard and soft placement rules, and see on one node exactly how required and preferred rules differ.

### Learn (25 min)
- Node affinity is `nodeSelector` with operators (`In`, `NotIn`, `Exists`, `DoesNotExist`, `Gt`, `Lt`). `requiredDuringSchedulingIgnoredDuringExecution` is a hard filter; `preferredDuringSchedulingIgnoredDuringExecution` only adds weight to the score.
- Pod affinity places a pod near pods with certain labels; pod anti-affinity keeps it away from them. "Near" is defined by `topologyKey`: `kubernetes.io/hostname` means the same node, a zone label means the same zone.
- Required anti-affinity on hostname means "at most one of these per node". On a one-node cluster, replica two and onwards stay Pending, which is a perfect way to see the rule work.
- `topologySpreadConstraints` spread pods evenly across a topology with a `maxSkew`, and are usually a better tool than anti-affinity for "spread my replicas".
- **How to learn this:**
  - **Anchor:** Required rules filter, preferred rules only add score, and `topologyKey` defines what "near" means ([affinity](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/#affinity-and-anti-affinity)).
  - **Break it:** Use required pod anti-affinity on hostname with 3 replicas on one node and watch two stay Pending. Switch it to preferred and watch them run.
  - **Recall:** Write a node affinity block with both a required and a preferred term from memory.
  - **Log in `notes/mistakes.md`:** The wrong nesting or operator that failed validation, with the correct path.
  - **Next:** Day 3 adds the opposite tool: nodes that push pods away.
- **Tutorial (optional):** [Assign Pods to Nodes using Node Affinity](https://kubernetes.io/docs/tasks/configure-pod-container/assign-pods-nodes-using-node-affinity/). Go to: Schedule a Pod using required node affinity, then Schedule a Pod using preferred node affinity. Why: a short guided contrast of required and preferred affinity. About 15 min.

### Do
1. Write `affinity.yaml`: a Deployment `front` with 3 replicas and a required node affinity rule that the node's `kubernetes.io/os` is `In` `[linux]`. Apply it; all 3 run.
2. Add a required pod anti-affinity to `front` against its own label `app: front` with `topologyKey: kubernetes.io/hostname`. Apply it and count the Pending pods:
   ```bash
   kubectl apply -f affinity.yaml
   kubectl get pods -l app=front -o wide
   kubectl describe pod -l app=front | grep -A3 FailedScheduling | head
   ```
3. Change the anti-affinity from required to preferred (it needs a `weight` and a `podAffinityTerm`). Apply it and watch all 3 run on the same node: preferred rules give way when they can't be met.
4. Pod affinity: deploy `cache` (1 replica, label `app: cache`) and give a new Deployment `api` a required pod affinity to `app: cache` on hostname. Then scale `cache` to 0, delete the `api` pods, and see them stay Pending because there's no cache to sit next to.
5. Spread: add a `topologySpreadConstraints` entry to `front` with `maxSkew: 1`, `topologyKey: kubernetes.io/hostname` and `whenUnsatisfiable: DoNotSchedule`. On one node, any count works, because skew is measured between nodes. Note in `notes/week-04.md` that you'll revisit this on three nodes.
6. Commit: `git add . && git commit -m "feat: node and pod affinity lab"`.

:::details Stuck? Reference solution (write yours first)
```yaml affinity.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: front
spec:
  replicas: 3
  selector:
    matchLabels: {app: front}
  template:
    metadata:
      labels: {app: front}
    spec:
      affinity:
        nodeAffinity:
          requiredDuringSchedulingIgnoredDuringExecution:
            nodeSelectorTerms:
              - matchExpressions:
                  - key: kubernetes.io/os
                    operator: In
                    values: [linux]
        podAntiAffinity:
          # step 2: required; step 3: swap for the preferred block below
          requiredDuringSchedulingIgnoredDuringExecution:
            - labelSelector:
                matchLabels: {app: front}
              topologyKey: kubernetes.io/hostname
          # preferredDuringSchedulingIgnoredDuringExecution:
          #   - weight: 100
          #     podAffinityTerm:
          #       labelSelector:
          #         matchLabels: {app: front}
          #       topologyKey: kubernetes.io/hostname
      containers:
        - name: nginx
          image: nginx:stable
```
```yaml api pod affinity (spec.template.spec)
affinity:
  podAffinity:
    requiredDuringSchedulingIgnoredDuringExecution:
      - labelSelector:
          matchLabels: {app: cache}
        topologyKey: kubernetes.io/hostname
```
:::

### Check yourself
- What does "IgnoredDuringExecution" mean for a pod that is already running?
- Why does required hostname anti-affinity cap a Deployment at one pod per node?
- When would you choose `topologySpreadConstraints` over pod anti-affinity?

Docs: assign spread labels

## Day 3: Taints and tolerations
Goal: Repel pods from a node with a taint, let chosen pods back in with a toleration, and know the difference between the three effects.

### Learn (20 min)
- A taint on a node (`key=value:Effect`) repels every pod that doesn't tolerate it. A toleration on a pod lets it ignore a matching taint. It doesn't attract the pod to that node: combine it with a node affinity or `nodeSelector` for "only these pods, and only here".
- Effects: `NoSchedule` blocks new pods. `PreferNoSchedule` is a soft version. `NoExecute` also evicts running pods that don't tolerate it, optionally after `tolerationSeconds`.
- Kubernetes taints nodes itself: `node.kubernetes.io/not-ready`, `unreachable`, `disk-pressure` and others. kubeadm taints control plane nodes with `node-role.kubernetes.io/control-plane:NoSchedule`, which is why ordinary pods never land there.
- A toleration with `operator: Exists` and no key tolerates everything. DaemonSets for networking and logging use that so they run on every node.
- **How to learn this:**
  - **Anchor:** A taint repels; a toleration permits but does not attract. Pair it with a selector to reserve a node ([taints](https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/#concepts)).
  - **Break it:** Taint the node with each of the three effects and see new pods blocked, then a running pod evicted by `NoExecute`.
  - **Recall:** Write a taint, remove it (trailing dash), and write the matching toleration without notes.
  - **Log in `notes/mistakes.md`:** Which effect did what, and any tolerations that silently did not match.
  - **Next:** Day 4 shows pods that ignore taints by design.

### Do
1. Look at existing taints and the tolerations Kubernetes adds by default:
   ```bash
   kubectl describe node $NODE | grep -i taints
   kubectl run t0 --image=nginx:stable
   kubectl get pod t0 -o jsonpath='{.spec.tolerations}' | tr ',' '\n'
   ```
2. Taint the node `NoSchedule` and see existing pods keep running while a new one stays Pending:
   ```bash
   kubectl taint nodes $NODE dedicated=db:NoSchedule
   kubectl run t1 --image=nginx:stable
   kubectl get pods t0 t1
   kubectl describe pod t1 | grep -A2 FailedScheduling
   ```
3. Write `tolerate.yaml`: a pod `db` with a toleration for `dedicated=db:NoSchedule` and a `nodeSelector` for `disktype: ssd` (label the node again). Apply it and check it runs while `t1` stays Pending.
4. Break it on purpose, carefully: add a `NoExecute` taint for 30 seconds and watch what gets evicted, then remove it straight away:
   ```bash
   kubectl taint nodes $NODE maint=now:NoExecute
   kubectl get pods -A -w      # watch for about 20 seconds, Ctrl+C
   kubectl taint nodes $NODE maint=now:NoExecute-
   kubectl get pods -A          # system pods are recreated; bare pods are gone for good
   ```
   Note which pods survived and why: some system pods tolerate everything, and controllers recreate the rest. Your bare pods `t0` and `db` had no controller, so they're gone.
5. Remove the `NoSchedule` taint (trailing dash) and confirm `t1` starts.
6. Commit: `git add . && git commit -m "feat: taints and tolerations lab"`.

:::details Stuck? Reference solution (write yours first)
```yaml tolerate.yaml
apiVersion: v1
kind: Pod
metadata:
  name: db
spec:
  nodeSelector:
    disktype: ssd
  tolerations:
    - key: dedicated
      operator: Equal
      value: db
      effect: NoSchedule
  containers:
    - name: db
      image: nginx:stable
```
:::

### Check yourself
- Does a toleration make a pod go to the tainted node?
- What's the difference between `NoSchedule` and `NoExecute` for a pod that's already running?
- Why don't ordinary pods run on a kubeadm control plane node?

Docs: taint assign

## Day 4: DaemonSets and static pods
Goal: Run one pod per node with a DaemonSet, and run a pod straight from the kubelet with a static manifest, the way kubeadm runs the control plane.

### Learn (20 min)
- A DaemonSet runs one copy of a pod on every node that matches its selector and tolerations, and adds one automatically when a node joins. Log shippers, node exporters and CNI agents are DaemonSets.
- DaemonSets support rolling updates (`maxUnavailable`) like Deployments, but they have no `replicas`: the node count decides.
- A static pod is a manifest file in the kubelet's static pod folder. The kubelet runs it directly, with no scheduler or controller involved, and creates a read-only "mirror pod" in the API so you can see it. Deleting the mirror pod does nothing; deleting the file stops the pod.
- On kubeadm the folder is `/etc/kubernetes/manifests` (set by `staticPodPath` in the kubelet config). K3s uses `/var/lib/rancher/k3s/agent/pod-manifests`.
- **How to learn this:**
  - **Anchor:** A DaemonSet's replica count is the node count, and a static pod is run by the kubelet from a file, no scheduler involved.
  - **Break it:** Delete a static pod's mirror object and see it return, then delete the file and see it go. Add a node taint and see whether the DaemonSet pod survives.
  - **Recall:** Say where static pod manifests live on kubeadm and on K3s without looking.
  - **Log in `notes/mistakes.md`:** Confusion between mirror pod and manifest file, and which one you actually edited.
  - **Next:** Day 5 looks at what the scheduler does when a node is full.
- **Tutorial (optional):** [Create static Pods](https://kubernetes.io/docs/tasks/configure-pod-container/static-pod/). Go to: Observe static pod behavior. Why: a step-by-step walk-through of creating and removing a static pod through the kubelet. About 15 min.

### Do
1. Generate a DaemonSet. There is no `kubectl create daemonset`, so start from a Deployment and edit it:
   ```bash
   kubectl create deploy nodeinfo --image=busybox:stable $do -- sh -c 'while true; do hostname; sleep 60; done' > ds.yaml
   # change kind to DaemonSet, delete replicas, strategy and status
   vim ds.yaml
   kubectl apply -f ds.yaml
   kubectl get ds,pods -o wide
   ```
2. Taint the node `NoSchedule` and watch the DaemonSet pod: it keeps running (NoSchedule doesn't evict), but if you delete it, it won't come back. Add a toleration with `operator: Exists` to the DaemonSet, apply it, and see the pod return. Remove the taint.
3. Find the K3s static pod folder and confirm what the kubelet is configured with:
   ```bash
   sudo ls -la /var/lib/rancher/k3s/agent/pod-manifests/
   ps -ef | grep -o 'pod-manifest-path=[^ ]*' | head -1
   ```
4. Create a static pod by writing a file into that folder:
   ```bash
   kubectl run static-web --image=nginx:stable $do | \
     sudo tee /var/lib/rancher/k3s/agent/pod-manifests/static-web.yaml
   kubectl get pods -A | grep static-web      # name ends with the node name
   ```
5. Try to delete the mirror pod with `kubectl delete pod -n default static-web-$NODE` and watch it come straight back. Then delete the file and watch it go.
6. Break it on purpose: write a static manifest with a YAML error (a tab, or `contianers:`). No pod appears and `kubectl` shows nothing at all. Find the complaint in the K3s log, which is where the kubelet logs go on K3s:
   ```bash
   sudo journalctl -u k3s --since "5 min ago" | grep -i static
   ```
   Fix or remove the file. On kubeadm the same hunt uses `journalctl -u kubelet`.
7. Commit the DaemonSet and a copy of the static manifest: `git add . && git commit -m "feat: daemonset and static pod lab"`.

:::details Stuck? Reference solution (write yours first)
```yaml ds.yaml
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: nodeinfo
spec:
  selector:
    matchLabels: {app: nodeinfo}
  template:
    metadata:
      labels: {app: nodeinfo}
    spec:
      tolerations:
        - operator: Exists
      containers:
        - name: info
          image: busybox:stable
          command: ["sh", "-c", "while true; do hostname; sleep 60; done"]
```
:::

### Check yourself
- Why can't you delete a static pod with `kubectl delete`?
- How does a DaemonSet know how many pods to run?
- A static pod manifest has a typo. Where do you look, on K3s and on kubeadm?

Docs: ds static k3sadv

## Day 5: Requests, priority and preemption
Goal: See how requests drive placement, read `Insufficient cpu` failures, and use PriorityClasses to decide who gets evicted when the node is full.

### Learn (20 min)
- The scheduler compares a pod's requests with the node's allocatable minus what's already requested. Actual usage doesn't matter: an idle node can still be "full" of requests.
- Allocatable is capacity minus what's reserved for the system and the kubelet. `kubectl describe node` shows both, plus a table of requests and limits per pod.
- A PriorityClass gives pods a priority number. When a high-priority pod can't fit, the scheduler can preempt (evict) lower-priority pods to make room. `preemptionPolicy: Never` gives a pod queue priority without the right to evict.
- Two built-in classes, `system-cluster-critical` and `system-node-critical`, protect components such as CoreDNS. Don't use them for your own apps.
- **How to learn this:**
  - **Anchor:** Placement uses requests, not actual usage, so an idle node can be full ([requests](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/#resource-requests-and-limits-of-pod-and-container)).
  - **Break it:** Request more CPU than allocatable, read `Insufficient cpu`, then add a high PriorityClass pod and watch preemption.
  - **Recall:** Compare allocatable and requested totals in `kubectl describe node` and predict whether a new pod fits.
  - **Log in `notes/mistakes.md`:** Any surprise between the real usage from `kubectl top` and what the scheduler thought.
  - **Next:** Day 6 times all of this against the clock.

### Do
1. Read the node's numbers: `kubectl describe node $NODE | sed -n '/Capacity/,/System Info/p;/Allocated resources/,/Events/p'`. Work out how much CPU is left to request.
2. Fill the node: create a Deployment `filler` with a CPU request that is about 40% of allocatable each (for example `--requests=cpu=1600m` on a 4-core host) and scale it to 3:
   ```bash
   kubectl create deploy filler --image=nginx:stable --replicas=3
   kubectl set resources deploy/filler --requests=cpu=1600m
   kubectl get pods -l app=filler
   kubectl describe pod -l app=filler | grep -m1 -A2 FailedScheduling
   ```
3. Create two PriorityClasses and write `important.yaml`, a pod `important` with priority class `high` that requests the same CPU as one filler pod:
   ```bash
   kubectl create priorityclass low --value=100 --description="batch"
   kubectl create priorityclass high --value=100000 --description="must run"
   kubectl patch deploy filler -p '{"spec":{"template":{"spec":{"priorityClassName":"low"}}}}'
   kubectl apply -f important.yaml
   kubectl get pods -w        # a filler pod is preempted to make room
   kubectl get events --sort-by=.lastTimestamp | grep -i preempt
   ```
4. Try `preemptionPolicy: Never` on a second high-priority pod. It waits in the queue instead of evicting anything.
5. Break it on purpose: request more memory than the node has (`--requests=memory=500Gi`) and compare the message with the CPU one. Then delete `filler`, the priority pods and both PriorityClasses.
6. Commit: `git add . && git commit -m "feat: requests, priority and preemption lab"`.

:::details Stuck? Reference solution (write yours first)
```yaml important.yaml
apiVersion: v1
kind: Pod
metadata:
  name: important
spec:
  priorityClassName: high
  containers:
    - name: app
      image: nginx:stable
      resources:
        requests:
          cpu: 1600m
```
:::

### Check yourself
- An idle node shows `Insufficient cpu`. How is that possible?
- What does a PriorityClass change about the scheduling queue, and what about eviction?
- Which pods should never get a high PriorityClass you made up?

Docs: res prio sched

## Day 6 (weekend): Timed scheduling drills and break/fix
Goal: Do scheduling tasks against the clock with only the docs open, and add a scheduling scenario to `drills/`. Allow about 2.5 hours.

### Learn (15 min)
- Scheduling tasks are mostly about knowing where the YAML goes. Bookmark the "Assigning Pods to Nodes" and "Taints and Tolerations" pages: they contain copy-ready examples of every block you need.
- When a pod is Pending, `kubectl describe pod` and the `FailedScheduling` event are always the first stop. The message lists every filter that failed and how many nodes it ruled out.
- Verify outcomes, not commands: `-o wide` shows the node, `describe` shows the events.
- **How to learn this:**
  - **Anchor:** Scheduling tasks are about finding the right YAML path quickly, then verifying the outcome, not the command.
  - **Break it:** Create a pod that is Pending for two stacked reasons (taint plus selector) and fix both from the events alone.
  - **Recall:** Do two tasks with only the docs open and no notes, then compare times with the budget.
  - **Log in `notes/mistakes.md`:** The slowest hesitation per task (which page, which field).
  - **Next:** Week 5 turns to how traffic gets to those pods.

### Do
1. Reset: `kubectl delete ns sched && kubectl create ns drills && kubectl config set-context --current --namespace=drills`. Start a timer for each task and write your time down.
2. Task A (4 min): label the node `tier=gold`, then create a pod `gold` (image `nginx:stable`) that only runs on nodes with that label.
3. Task B (6 min): create a Deployment `web` with 2 replicas that must run on nodes where `tier` exists, and prefers nodes with `disktype=ssd`.
4. Task C (5 min): taint the node `team=blue:NoSchedule`. Create a pod `blue` that runs on it, and show that a pod without a toleration stays Pending. Then remove the taint.
5. Task D (6 min): create a DaemonSet `agent` (image `busybox:stable`, command `sleep infinity`) that also runs on nodes tainted with anything.
6. Task E (5 min): create a static pod `audit` (image `busybox:stable`, command `sleep 3600`) on the node, then remove it again.
7. Task F (4 min): a pod `stuck` is Pending (create it yourself first with `nodeSelector: {zone: mars}`). Make it run without deleting or editing it.
8. Write each task and your solution as a task file in `drills/scheduling/` and a solution file in `drills/solutions/scheduling/`, using the format from week 3. Then write a break/fix scenario for next week (`drills/breakfix/02-pending.md`: someone else's pod is Pending for two stacked reasons, a taint and a selector).
9. Fix the week 3 break/fix scenario from memory. Write `notes/week-04.md` with your times, commit, push, open a pull request with what you learned, and merge it:
   ```bash
   cd ~/k8s-lab
   git add . && git commit -m "drill: scheduling tasks A to F" && git push -u origin phase-02/week-04-scheduling
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference solutions
```bash
# A
k label node $NODE tier=gold
k run gold --image=nginx:stable $do > gold.yaml   # add nodeSelector: {tier: gold}
# B (spec.template.spec)
#   affinity:
#     nodeAffinity:
#       requiredDuringSchedulingIgnoredDuringExecution:
#         nodeSelectorTerms:
#           - matchExpressions: [{key: tier, operator: Exists}]
#       preferredDuringSchedulingIgnoredDuringExecution:
#         - weight: 50
#           preference:
#             matchExpressions: [{key: disktype, operator: In, values: [ssd]}]
# C
k taint nodes $NODE team=blue:NoSchedule
#   tolerations: [{key: team, operator: Equal, value: blue, effect: NoSchedule}]
k taint nodes $NODE team=blue:NoSchedule-
# D: DaemonSet from a generated Deployment, with tolerations: [{operator: Exists}]
# E
k run audit --image=busybox:stable $do -- sleep 3600 | sudo tee /var/lib/rancher/k3s/agent/pod-manifests/audit.yaml
sudo rm /var/lib/rancher/k3s/agent/pod-manifests/audit.yaml
# F
k label node $NODE zone=mars
```
:::

### Check yourself
- Which task was slowest, and was it typing, finding the docs page, or thinking?
- In task F, why does labelling the node fix the pod without touching it?
- What two commands do you run first for any Pending pod?

Docs: assign taint ds static
