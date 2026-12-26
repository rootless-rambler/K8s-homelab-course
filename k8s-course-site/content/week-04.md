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

**What "scheduling" means.** When you create a pod, it is not yet on any machine. A component called the **scheduler** picks a node for it. This week is about the rules that steer that choice (labels, affinity, taints, priority) and about what you see when no node qualifies: a pod that sits in `Pending` with a written explanation. Each day has the same shape as before: **Learn** (plain-English teaching, read it first), **Do** (steps with what you should see) and **Check yourself** (answers hidden until you click). A bold box at the top of each day says whether you need to read anything on another website; links at the bottom are optional extras.

### Every week in phase 2
- Do the labs on lab-k3s and commit the manifests under `phase-02-cka-core/week-04/`.
- Practise with only the kubernetes.io docs open.
- Fix last week's break/fix scenario from `drills/` without notes, then add a new one.

## Day 1: How the scheduler decides
Goal: Know the scheduler's two phases, place pods with labels and `nodeSelector`, and read a scheduling failure in seconds.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The link at the bottom is extra.
:::

### Learn (20 min)

#### The problem: a new pod has no home yet
When you create a pod, Kubernetes writes a record saying "this pod exists", but the record has an empty `nodeName` field: it is not assigned to any machine. Someone has to choose the machine. That someone is the **scheduler** (`kube-scheduler`), a control-plane program that watches for pods with no node and finds one for each.

#### The estate-agent analogy
The scheduler is an estate agent matching tenants (pods) to flats (nodes).
1. **Filter:** throw out every flat that cannot work. Too small (not enough free CPU or memory), wrong neighbourhood (the pod demands a label the node does not have), "no tenants like you" (a taint the pod does not tolerate).
2. **Score:** rank the survivors (spread the load, prefer flats that already have the image downloaded) and pick the best one.
3. **Bind:** write the chosen node name into the pod record. From then on, that node's **kubelet** (the agent on the node that actually starts containers) takes over.

If every flat is filtered out, the pod stays `Pending`, and the scheduler writes an event explaining each reason. That event is the most useful message in Kubernetes: `0/1 nodes are available: 1 node(s) didn't match Pod's node affinity/selector.` It reads as "I looked at 1 node, and here is why it did not qualify."

```text The scheduler's job
pod (no node) -> FILTER (who CAN run it?) -> SCORE (who is BEST?) -> BIND (write nodeName)
                      |
                      +-- none left? pod stays Pending + a FailedScheduling event
```

Where the analogy breaks: a real agent can move a tenant later. The scheduler decides **once**, at creation. After that, changing a node's labels does not move running pods.

#### Labels on nodes, and `nodeSelector`
Nodes carry labels just like pods. Kubernetes adds some itself: `kubernetes.io/hostname` (the node's name), `kubernetes.io/os` (`linux`) and `kubernetes.io/arch` (`amd64`). You can add your own, for example `disktype=ssd`.

`nodeSelector` is the simplest steering rule: a pod lists labels, and only nodes carrying **all** of them pass the filter.
```yaml ssd.yaml, annotated
apiVersion: v1
kind: Pod
metadata:
  name: ssd
spec:
  nodeSelector:          # "only nodes with ALL of these labels"
    disktype: ssd
  containers:
    - name: nginx
      image: nginx:stable
```

#### The shortcut you should almost never use
If you set `spec.nodeName` yourself, you skip the scheduler entirely. The kubelet on that node simply tries to run the pod, even if the pod does not fit. Real manifests almost never do this. You will do it once today to see what a failure looks like when no scheduler is involved.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Scheduler | Control-plane program that picks a node for each new pod |
| Kubelet | The agent on each node that starts and watches containers |
| Pending | The pod exists but is not assigned to a node (or not started yet) |
| Filter / score | The scheduler's two phases: who can, then who is best |
| `nodeSelector` | Pod rule: only nodes with these labels |
| `FailedScheduling` | The event explaining why a pod could not be placed |

### Do
1. **Start the branch and folder, and look at your node's labels.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull
   git switch -c phase-02/week-04-scheduling
   mkdir -p phase-02-cka-core/week-04 && cd $_
   kubectl create ns sched && kubectl config set-context --current --namespace=sched
   NODE=$(kubectl get nodes -o jsonpath='{.items[0].metadata.name}'); echo $NODE
   echo "export NODE=$NODE" >> ~/.bashrc     # later sessions use $NODE too
   kubectl get node $NODE --show-labels
   ```
   You should see your node's name, then one line ending with something like `beta.kubernetes.io/arch=amd64,...,kubernetes.io/hostname=myhost,kubernetes.io/os=linux,node-role.kubernetes.io/control-plane=true,...`. Your K3s node is both control plane and worker. If `$NODE` is empty, `kubectl get nodes` is not reaching your cluster; check your kubeconfig as in week 1.

2. **Label the node, then write a pod with a matching `nodeSelector`.**
   ```bash
   kubectl label node $NODE disktype=ssd
   kubectl run ssd --image=nginx:stable $do > ssd.yaml
   ```
   Open `ssd.yaml` and add `nodeSelector:` with `disktype: ssd` under `spec:` (beside `containers:`), as in the annotated example. Then:
   ```bash
   kubectl apply -f ssd.yaml && kubectl get pod ssd -o wide
   ```
   You should see `node/... labeled`, then the pod `Running` with your node in the NODE column.

3. **Break it on purpose: a selector nothing matches.** Copy `ssd.yaml` to `hdd.yaml`, change the selector to `disktype: hdd` and the pod name to `hdd`, apply it, and read the reason:
   ```bash
   kubectl apply -f hdd.yaml
   kubectl get pod hdd
   kubectl describe pod hdd | sed -n '/Events/,$p'
   kubectl get events --field-selector reason=FailedScheduling
   ```
   The pod is `Pending`, and the events show roughly:
   ```text Roughly
   Warning  FailedScheduling  5s  default-scheduler  0/1 nodes are available: 1 node(s) didn't match Pod's node affinity/selector.
   ```
   Read it left to right: "0 of 1 nodes can take it; the 1 rejected because its labels did not match the pod's selector". Whenever a pod is Pending, your first two commands are `kubectl get pod` then `kubectl describe pod`, and you read the Events.

4. **Fix it without touching the pod.** Label the node so it matches:
   ```bash
   kubectl label node $NODE disktype=hdd --overwrite
   kubectl get pods -w
   ```
   (`--overwrite` replaces the existing `disktype=ssd`.) Watch `hdd` leave `Pending` and start. Press `Ctrl+C`. Now notice that `ssd` keeps running even though its node no longer has `disktype=ssd`. Check it:
   ```bash
   kubectl get pod ssd
   ```
   The scheduler's rules apply **at scheduling time only**; nothing evicts a running pod because a label changed.

5. **Bypass the scheduler.** Write `bypass.yaml`: a pod `bypass` with `nodeName: <your node's name>` under `spec:` (paste the output of `echo $NODE`) and a CPU request far bigger than the node has:
   ```yaml bypass.yaml
   apiVersion: v1
   kind: Pod
   metadata:
     name: bypass
   spec:
     nodeName: PUT-YOUR-NODE-NAME-HERE
     containers:
       - name: nginx
         image: nginx:stable
         resources:
           requests:
             cpu: "100"        # 100 whole cores
   ```
   ```bash
   kubectl apply -f bypass.yaml
   kubectl get pod bypass
   kubectl describe pod bypass | sed -n '/Status/,/IP/p'
   ```
   You should see `STATUS OutOfcpu` (the pod has failed, not Pending), with a message such as `Pod was rejected: Node didn't have enough resource: cpu, requested: 100000, used: ..., capacity: ...`. The scheduler would have kept this pod Pending; with `nodeName` the kubelet is forced to try, and refuses. Compare the two statuses: Pending means "waiting for a home", `OutOfcpu` means "a node was told to take it and said no".

6. **Clean up and commit.**
   ```bash
   kubectl delete pod ssd hdd bypass
   kubectl label node $NODE disktype-
   cd ~/k8s-lab && git add . && git commit -m "feat: nodeSelector and nodeName lab"
   ```
   The trailing dash in `disktype-` means "remove this label".

### Check yourself
:::details In which phase, filtering or scoring, does a `nodeSelector` act?
Filtering. A node without the label is removed from the candidates entirely, so it never gets a score.
:::

:::details A running pod's node loses the label its `nodeSelector` needs. What happens to the pod?
Nothing. Scheduling rules are checked only when the pod is placed, so it keeps running.
:::

:::details Where do you find the scheduler's explanation for a Pending pod?
In the pod's Events, as a `FailedScheduling` warning that lists how many nodes each filter ruled out. Show them with:

```bash
kubectl describe pod <name>
```
:::

### Extra reading (optional, not needed to finish today)
- The official task [Assign Pods to Nodes](https://kubernetes.io/docs/tasks/configure-pod-container/assign-pods-nodes/) shows the simplest `nodeSelector` example. About 10 minutes.

Docs: sched assign labels

## Day 2: Node affinity, pod affinity and spreading
Goal: Express hard and soft placement rules, and see on one node exactly how required and preferred rules differ.

:::note
**Outside reading needed today: none.** Everything is on this page. The link at the bottom is extra.
:::

### Learn (25 min)

#### The problem: `nodeSelector` is too blunt
`nodeSelector` can only say "must have this exact label". Real life needs more: "any node *except* the ones labelled `maintenance`", "preferably an SSD node, but any will do if none is free", "keep this pod next to its cache", "keep the three copies apart from each other". Affinity rules express all of that.

#### The flat-hunting analogy
- **Node affinity** is your list for choosing the flat: "must be in zone A *or* B" (required) and "I'd like a balcony" (preferred).
- **Pod affinity** is "I want to live near my friend" (a pod with certain labels).
- **Pod anti-affinity** is "I do not want to live in the same building as my noisy sibling".
- **Spread constraints** are "make sure the group is spread evenly across buildings".

Where the analogy breaks: pod affinity is about *other pods*, which move around, whereas a flat's location is fixed. That is why the rule says "same node" or "same zone" explicitly with a `topologyKey`.

#### Required versus preferred
Both kinds have a long, unmissable name:
- `requiredDuringSchedulingIgnoredDuringExecution`: a **hard filter**. If no node satisfies it, the pod stays Pending.
- `preferredDuringSchedulingIgnoredDuringExecution`: a **soft score**. Matching nodes get bonus points (`weight`, 1 to 100), but if none match, the pod still lands somewhere.

Read "IgnoredDuringExecution" as: "this rule applies when the pod is being *scheduled*; once the pod runs, I will not evict it if things change." (Same as `nodeSelector` yesterday.)

#### The shape of the YAML (this is the hard part, so read it closely)
```yaml affinity block, annotated
spec:
  affinity:
    nodeAffinity:                                  # rules about NODES
      requiredDuringSchedulingIgnoredDuringExecution:
        nodeSelectorTerms:                         # a list of alternatives (OR)
          - matchExpressions:                      # conditions in one term (AND)
              - key: kubernetes.io/os
                operator: In                       # In, NotIn, Exists, DoesNotExist, Gt, Lt
                values: [linux]
      preferredDuringSchedulingIgnoredDuringExecution:
        - weight: 50                               # preferred rules are a list with weights
          preference:
            matchExpressions:
              - key: disktype
                operator: In
                values: [ssd]
    podAntiAffinity:                               # rules about OTHER PODS
      requiredDuringSchedulingIgnoredDuringExecution:
        - labelSelector:                           # "pods that look like this"
            matchLabels: {app: front}
          topologyKey: kubernetes.io/hostname      # "...and 'same place' means same node"
```
`topologyKey` defines what "near" means. `kubernetes.io/hostname` means "the same node". A zone label such as `topology.kubernetes.io/zone` would mean "the same zone". Required anti-affinity on hostname therefore says "no two of these pods on the same node": at most one per node.

#### Spreading evenly
`topologySpreadConstraints` is usually the better tool for "spread my replicas":
```yaml
topologySpreadConstraints:
  - maxSkew: 1                         # allowed difference between the fullest and emptiest node
    topologyKey: kubernetes.io/hostname
    whenUnsatisfiable: DoNotSchedule   # or ScheduleAnyway
    labelSelector:
      matchLabels: {app: front}
```
"Skew" is the difference in pod count between nodes. On a one-node cluster there is nothing to compare, so any number works.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Affinity | A rule attracting a pod to certain nodes or pods |
| Anti-affinity | A rule keeping a pod away from certain pods |
| Required / preferred | Hard filter / soft score |
| Operator | How labels are compared: `In`, `NotIn`, `Exists`... |
| `topologyKey` | Which node label defines "the same place" |
| Skew | Difference in pod counts between places |
| `maxSkew` | The largest skew allowed |

### Do
1. **Node affinity.** Write `affinity.yaml`: a Deployment `front` with 3 replicas (label `app: front`, image `nginx:stable`) and a required node affinity rule that the node's `kubernetes.io/os` is `In` `[linux]`. The reference solution is below, but type your own. Apply it:
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-04
   kubectl apply -f affinity.yaml
   kubectl get pods -l app=front -o wide
   ```
   All 3 should be `Running` on your node. If you misspell a key or put a block at the wrong indentation, `kubectl apply` says something like `unknown field "spec.template.spec.nodeAffinity"`: the affinity block must sit under `spec.template.spec.affinity`.

2. **Required anti-affinity.** To get a clean result, delete the Deployment first (otherwise the rolling update keeps your three old pods running and only one new one is Pending):
   ```bash
   kubectl delete deploy front
   ```
   Add the `podAntiAffinity` block from the annotated example to `affinity.yaml` (required, against `app: front`, topologyKey `kubernetes.io/hostname`), then:
   ```bash
   kubectl apply -f affinity.yaml
   kubectl get pods -l app=front -o wide
   kubectl describe pod -l app=front | grep -A3 FailedScheduling | head
   ```
   You should see **one** pod `Running` and **two** `Pending`. The events say roughly `0/1 nodes are available: 1 node(s) didn't match pod anti-affinity rules.` The rule says one `front` pod per node, and you have one node.

3. **Preferred instead of required.** Change the anti-affinity to a preferred rule (it needs a `weight` and a `podAffinityTerm`; see the comment in the reference solution). Apply it:
   ```bash
   kubectl apply -f affinity.yaml
   kubectl get pods -l app=front -o wide
   ```
   Within a few seconds all 3 are `Running` on the same node. A preferred rule only adds points; with only one node it cannot be satisfied and does not block anything. (If the old Pending pods are replaced by the rollout, that can take up to a minute.)

4. **Pod affinity.** Make a cache and an app that must sit next to it:
   ```bash
   kubectl create deploy cache --image=nginx:stable
   kubectl create deploy api --image=nginx:stable $do > api.yaml
   ```
   In `api.yaml` add, under `spec.template.spec`, the `podAffinity` block from the reference solution below (required, `matchLabels: {app: cache}`, topologyKey hostname). Apply it and check `api` runs. Then break the relationship:
   ```bash
   kubectl scale deploy cache --replicas=0
   kubectl delete pod -l app=api
   kubectl get pods -l app=api
   kubectl describe pod -l app=api | grep -A2 FailedScheduling
   ```
   The new `api` pod stays `Pending` with `node(s) didn't match pod affinity rules`, because there is no `cache` pod to be near. Scale `cache` back to 1 and watch `api` start:
   ```bash
   kubectl scale deploy cache --replicas=1
   kubectl get pods -l app=api -w
   ```

5. **Spread.** Add a `topologySpreadConstraints` entry to `front` with `maxSkew: 1`, `topologyKey: kubernetes.io/hostname` and `whenUnsatisfiable: DoNotSchedule` (and a `labelSelector` for `app: front`). Apply it. On one node all pods still run, because skew is measured between nodes and there is only one. Write in `notes/week-04.md` that you will revisit this on three nodes in phase 3.

6. **Clean up and commit.**
   ```bash
   kubectl delete deploy front cache api
   cd ~/k8s-lab && git add . && git commit -m "feat: node and pod affinity lab"
   ```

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
```yaml spread (spec.template.spec)
topologySpreadConstraints:
  - maxSkew: 1
    topologyKey: kubernetes.io/hostname
    whenUnsatisfiable: DoNotSchedule
    labelSelector:
      matchLabels: {app: front}
```
Note that the preferred block has a different shape from the required one: required is a list of terms directly, preferred is a list of `weight` plus `podAffinityTerm`.
:::

### Check yourself
:::details What does "IgnoredDuringExecution" mean for a pod that is already running?
The rule is only checked when the pod is placed. If labels change afterwards, the running pod is left alone.
:::

:::details Why does required hostname anti-affinity cap a Deployment at one pod per node?
The rule says "do not share a node (the hostname) with a pod labelled `app: front`". Every replica carries that label, so a node that already has one replica rejects the next.
:::

:::details When would you choose `topologySpreadConstraints` over pod anti-affinity?
When you want even spreading with some tolerance (`maxSkew`), not "at most one per node". With anti-affinity, replicas beyond the number of nodes cannot be scheduled at all; spread constraints can allow two per node when you have more replicas than nodes.
:::

### Extra reading (optional, not needed to finish today)
- The official task [Assign Pods to Nodes using Node Affinity](https://kubernetes.io/docs/tasks/configure-pod-container/assign-pods-nodes-using-node-affinity/) contrasts required and preferred. About 15 minutes.

Docs: assign spread labels

## Day 3: Taints and tolerations
Goal: Repel pods from a node with a taint, let chosen pods back in with a toleration, and know the difference between the three effects.

:::note
**Outside reading needed today: none.** Everything is on this page. One step briefly disrupts K3s's own system pods, which recover by themselves; the page tells you when.
:::

### Learn (20 min)

#### The problem: keeping pods off a node
Yesterday's rules were attractions that live on the pod ("I want an SSD node"). Sometimes you need the opposite, a rule that lives on the **node**: "this node is reserved for the database", "this node is being repaired, keep everyone away", "this node has a GPU, do not waste it on web servers". You want the node to push pods away, and let only specific pods through.

#### The VIP-room analogy
A **taint** is a "Staff only" sign on a door of a node. By default everyone is turned away. A **toleration** is a staff badge on a pod: it says "I am allowed to ignore that sign".

The key point: a badge lets you *enter* the room, it does not *send* you there. A pod with a toleration may land on the tainted node, but the scheduler is still free to put it anywhere else. To say "only these pods, and only on this node" you need both: the taint on the node (keeps others out) and a `nodeSelector` or affinity on the pod (pulls it in).

```text Taint on the node, toleration on the pod
node:  taint  dedicated=db:NoSchedule        "staff only"
pod A (no toleration)           -> turned away
pod B (toleration dedicated=db) -> allowed in, but may still go elsewhere
pod C (toleration + nodeSelector) -> allowed in AND pulled to this node
```

#### Anatomy of a taint: `key=value:Effect`
`dedicated=db:NoSchedule` has three parts: a key (`dedicated`), an optional value (`db`) and an **effect** that says how hard to push:

| Effect | What it does |
|---|---|
| `NoSchedule` | New pods without a toleration are not placed here. Pods already running stay |
| `PreferNoSchedule` | A soft version: the scheduler avoids the node if it can, but may use it |
| `NoExecute` | Like NoSchedule, and it also **evicts** running pods that do not tolerate it (optionally after `tolerationSeconds`) |

A matching toleration repeats the key, value and effect, with an operator: `Equal` (key and value match) or `Exists` (only the key matters). A toleration with `operator: Exists` and no key tolerates everything.

#### You already live with taints
Kubernetes adds taints itself: `node.kubernetes.io/not-ready`, `unreachable`, `disk-pressure` and others, so pods flee unhealthy nodes. kubeadm clusters put `node-role.kubernetes.io/control-plane:NoSchedule` on control-plane nodes, which is why ordinary pods never land there. (K3s does not do this to its single server node, so your pods run on it.) Every pod also gets two tolerations for `not-ready` and `unreachable` with `tolerationSeconds: 300`, so a node blip does not instantly kill your pod.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Taint | A mark on a node that repels pods |
| Toleration | A mark on a pod that ignores a matching taint |
| Effect | How strongly a taint repels: NoSchedule, PreferNoSchedule, NoExecute |
| Evict | Remove a running pod from a node |
| `tolerationSeconds` | How long a pod may stay after a `NoExecute` taint appears |

### Do
1. **Look at existing taints and the tolerations Kubernetes adds by default.**
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-04
   kubectl describe node $NODE | grep -i taints
   kubectl run t0 --image=nginx:stable
   kubectl get pod t0 -o jsonpath='{.spec.tolerations}' | tr ',' '\n'
   ```
   You should see `Taints: <none>` on a fresh K3s node, then two tolerations for `node.kubernetes.io/not-ready` and `unreachable` with `"tolerationSeconds":300`. (If `$NODE` is empty, open a new terminal or run `source ~/.bashrc`.)

2. **Taint the node `NoSchedule`** and see existing pods keep running while a new one stays Pending:
   ```bash
   kubectl taint nodes $NODE dedicated=db:NoSchedule
   kubectl run t1 --image=nginx:stable
   kubectl get pods t0 t1
   kubectl describe pod t1 | grep -A2 FailedScheduling
   ```
   `t0` stays `Running` (NoSchedule never evicts). `t1` is `Pending` with an event like `0/1 nodes are available: 1 node(s) had untolerated taint {dedicated: db}`. Read it as: "1 node was rejected because of a taint the pod does not tolerate, and here is the taint".

3. **Write `tolerate.yaml`**: a pod `db` with a toleration for `dedicated=db:NoSchedule` and a `nodeSelector` for `disktype: ssd`. First label the node again. The reference solution is below, but write yours first. Then apply it:
   ```bash
   kubectl label node $NODE disktype=ssd
   kubectl apply -f tolerate.yaml
   kubectl get pods
   ```
   `db` should be `Running` and `t1` still `Pending`. This is the "badge plus pull" combination.

4. **Break it on purpose, carefully: a `NoExecute` taint.** This evicts pods from the node, including K3s's own system pods (CoreDNS, Traefik, metrics-server). They are recreated by their controllers once you remove the taint, so keep it on for only about 20 seconds.
   ```bash
   kubectl taint nodes $NODE maint=now:NoExecute
   kubectl get pods -A -w      # watch for about 20 seconds, then Ctrl+C
   kubectl taint nodes $NODE maint=now:NoExecute-
   kubectl get pods -A          # system pods are recreated; bare pods are gone for good
   ```
   You should see pods go `Terminating`. After you remove the taint (the trailing dash means "remove"), the controllers recreate the system pods, but most of them stay `Pending` for now: the `dedicated=db:NoSchedule` taint from step 2 is still on the node and they do not tolerate it. Step 5 removes it. Note which pods survived and why: some system pods tolerate everything, and controllers recreate the rest. Your bare pods `t0` and `db` had no controller, so they are **gone for good**. Check what is left:
   ```bash
   kubectl get pods
   kubectl -n kube-system get pods
   ```

5. **Remove the `NoSchedule` taint** and confirm `t1` starts:
   ```bash
   kubectl taint nodes $NODE dedicated=db:NoSchedule-
   kubectl get pods
   ```
   `t1` moves from `Pending` to `Running` within a few seconds, because removing a taint makes the scheduler look at waiting pods again. The Pending system pods from step 4 start too; check with `kubectl get pods -A` that nothing is left `Pending`. If you mistyped and get `taint "dedicated=db:NoSchedule" not found`, list the real taints:
   ```bash
   kubectl describe node $NODE | grep -A3 Taints
   ```

6. **Clean up and commit.**
   ```bash
   kubectl delete pod t1 --ignore-not-found
   kubectl label node $NODE disktype-
   cd ~/k8s-lab && git add . && git commit -m "feat: taints and tolerations lab"
   ```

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
:::details Does a toleration make a pod go to the tainted node?
No. It only lets the pod ignore the taint. The pod may still be scheduled anywhere. To force it there you also need a `nodeSelector` or node affinity.
:::

:::details What's the difference between `NoSchedule` and `NoExecute` for a pod that's already running?
`NoSchedule` leaves it alone and only blocks new pods. `NoExecute` evicts it, unless it tolerates the taint (optionally for `tolerationSeconds`).
:::

:::details Why don't ordinary pods run on a kubeadm control plane node?
kubeadm puts the taint `node-role.kubernetes.io/control-plane:NoSchedule` on those nodes, and ordinary pods have no matching toleration.
:::

### Extra reading (optional, not needed to finish today)
- The official page on [Taints and Tolerations](https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/) is the reference for everything above. Read "Concepts" and "Example Use Cases". About 15 minutes.

Docs: taint assign

## Day 4: DaemonSets and static pods
Goal: Run one pod per node with a DaemonSet, and run a pod straight from the kubelet with a static manifest, the way kubeadm runs the control plane.

:::note
**Outside reading needed today: none.** Everything is on this page. Two steps need `sudo` on the K3s machine to read a folder and a log.
:::

### Learn (20 min)

#### The problem: some programs must run on every machine
A Deployment says "run N copies somewhere". But some jobs are per **machine**, not per number: a log collector that reads each node's log files, a monitoring agent measuring each node's CPU, the network plugin that wires up each node. You want exactly one on every node, and a new one the moment a node joins.

#### The security-guard analogy
- A **DaemonSet** is "one security guard per building". You do not say how many guards; the number of buildings decides. Open a new building and a guard appears; close one and its guard goes with it.
- A **static pod** is a guard hired directly by the building's own caretaker (the kubelet), by leaving a written instruction in a drawer. No head office (API server, scheduler, controllers) is involved. If the guard dies, the caretaker hires another from the note. If you remove the note, the guard leaves.

Where the analogy breaks: a static pod does show up in `kubectl get pods`, but only as a **mirror pod**, a read-only reflection that the kubelet creates in the API so you can see it. Deleting the mirror does nothing because the caretaker simply recreates it.

```text Two ways to run a pod without a Deployment
DaemonSet:   you -> API server -> DaemonSet controller -> one pod per matching node -> scheduler binds -> kubelet runs
Static pod:  you write a file into the kubelet's folder -> kubelet runs it   (+ mirror pod in the API)
```

#### Why static pods matter: this is how the control plane starts
On a kubeadm cluster the API server, scheduler, controller manager and etcd are themselves pods, but there is no API server yet to ask for pods! So kubeadm writes their manifests into `/etc/kubernetes/manifests` on the control-plane node, and the kubelet starts them directly. When you edit a control-plane manifest in week 8 or 9, you are editing a static pod file. On K3s the folder is `/var/lib/rancher/k3s/agent/pod-manifests`. (K3s runs the control plane inside one process, so you will not find these control-plane files on K3s.)

#### DaemonSet details
A DaemonSet looks like a Deployment minus `replicas`: it has a `selector` and a pod `template`. It does respect taints: a DaemonSet pod is not placed on a node whose taint it does not tolerate. Networking and monitoring DaemonSets therefore usually include `tolerations: [{operator: Exists}]`, which tolerates every taint, so they run on every node including control-plane nodes. DaemonSets also do rolling updates (`updateStrategy` with `maxUnavailable`).

There is no `kubectl create daemonset`, so you generate a Deployment and change it:
```yaml turning a generated Deployment into a DaemonSet
apiVersion: apps/v1
kind: DaemonSet          # was: Deployment
metadata:
  name: nodeinfo
spec:                    # delete: replicas, strategy, and the "status: {}" line
  selector: ...
  template: ...
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| DaemonSet | Runs one pod on every (matching) node |
| Static pod | A pod the kubelet runs from a file, with no API server involved |
| Mirror pod | A read-only copy of a static pod shown in the API |
| Kubelet | The agent on each node that starts containers |
| `staticPodPath` | The folder where the kubelet looks for static pod files |

### Do
1. **Generate a DaemonSet.**
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-04
   kubectl create deploy nodeinfo --image=busybox:stable $do -- sh -c 'while true; do hostname; sleep 60; done' > ds.yaml
   vim ds.yaml
   ```
   In vim: change `kind: Deployment` to `kind: DaemonSet`, and delete the `replicas:`, `strategy: {}` and `status: {}` lines (put the cursor on a line and press `dd`). Save with `:wq`, then:
   ```bash
   kubectl apply -f ds.yaml
   kubectl get ds,pods -o wide
   ```
   You should see `daemonset.apps/nodeinfo` with `DESIRED 1  CURRENT 1  READY 1` (one node means one pod). If you see `strict decoding error: unknown field "spec.replicas"`, you forgot to delete a Deployment-only field.

2. **Taint and watch.** Taint the node `NoSchedule` and delete the DaemonSet pod:
   ```bash
   kubectl taint nodes $NODE dedicated=db:NoSchedule
   kubectl get ds nodeinfo
   kubectl get pods -l app=nodeinfo
   kubectl delete pod -l app=nodeinfo
   kubectl get pods -l app=nodeinfo
   ```
   As soon as the node is tainted, `get ds` shows `DESIRED 0`: the DaemonSet no longer counts a node whose taint it does not tolerate. The running pod survives the taint (NoSchedule does not evict), but after you delete it nothing replaces it. Now fix it by adding a toleration to the pod template (`spec.template.spec`) in `ds.yaml`:
   ```yaml
         tolerations:
           - operator: Exists
   ```
   Apply it; the pod returns. Then remove the taint:
   ```bash
   kubectl apply -f ds.yaml
   kubectl get pods -l app=nodeinfo
   kubectl taint nodes $NODE dedicated=db:NoSchedule-
   ```

3. **Find the K3s static pod folder.**
   ```bash
   sudo ls -la /var/lib/rancher/k3s/agent/pod-manifests/
   ```
   The folder exists, and is usually empty on a standard K3s server. On kubeadm the equivalent folder would hold the four control-plane manifests. (You may also see the setting in the kubelet's configuration under `/var/lib/rancher/k3s/agent/etc/`, but because the kubelet is built into the `k3s` process, `ps` will not show a separate kubelet command line, so do not rely on it.)

4. **Create a static pod by writing a file into that folder.**
   ```bash
   kubectl run static-web --image=nginx:stable $do | \
     sudo tee /var/lib/rancher/k3s/agent/pod-manifests/static-web.yaml
   sleep 20
   kubectl get pods -A | grep static-web      # name ends with the node name
   ```
   `tee` writes what it receives into the file (and prints it); `sudo tee` is the usual way to write a root-owned file from a pipe. After up to 20 seconds you should see a pod called `static-web-<your node name>` in the `default` namespace, `Running`. The node name on the end is how you recognise a mirror pod.

5. **Try to delete it.**
   ```bash
   kubectl delete pod -n default static-web-$NODE
   kubectl get pods -n default
   ```
   It is deleted and then reappears within seconds, because the kubelet still has the file. To remove it for real, delete the file:
   ```bash
   sudo rm /var/lib/rancher/k3s/agent/pod-manifests/static-web.yaml
   sleep 20; kubectl get pods -n default
   ```
   The pod disappears for good.

6. **Break it on purpose: a broken manifest.** Write a static manifest with a mistake, for example a misspelt key:
   ```bash
   kubectl run bad-static --image=nginx:stable $do | sed 's/containers:/contianers:/' | \
     sudo tee /var/lib/rancher/k3s/agent/pod-manifests/bad.yaml
   sleep 20; kubectl get pods -A | grep bad-static
   ```
   No pod appears and `kubectl` says nothing at all. There is no API object to complain about. Find the complaint in the log, which is where the kubelet logs go on K3s:
   ```bash
   sudo journalctl -u k3s --since "5 min ago" | grep -i -E 'static|manifest' | tail
   ```
   You should see lines naming `bad.yaml` and an error about parsing or a missing `containers`. Remove the file:
   ```bash
   sudo rm /var/lib/rancher/k3s/agent/pod-manifests/bad.yaml
   ```
   On kubeadm the kubelet is its own service, so the same hunt uses its log instead:
   ```bash
   sudo journalctl -u kubelet --since "5 min ago"
   ```
   This is the situation when you break `/etc/kubernetes/manifests/kube-apiserver.yaml`: the API server just does not come back, and `kubectl` is dead, so the log is your only clue.

7. **Clean up and commit.** Keep a copy of the static manifest in git so you can see what you did:
   ```bash
   kubectl delete ds nodeinfo
   kubectl run static-web --image=nginx:stable $do > static-web.yaml
   cd ~/k8s-lab && git add . && git commit -m "feat: daemonset and static pod lab"
   ```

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
:::details Why can't you delete a static pod with `kubectl delete`?
The pod you see is only a mirror. The real definition is a file on the node, and the kubelet recreates the mirror from it. You must delete the file.
:::

:::details How does a DaemonSet know how many pods to run?
It runs one on every node that matches its selector and whose taints it tolerates. The node count decides, not a number you set.
:::

:::details A static pod manifest has a typo. Where do you look, on K3s and on kubeadm?
In the kubelet's log. On K3s the kubelet is part of the `k3s` service; on kubeadm it is its own `kubelet` service:

```bash
sudo journalctl -u k3s       # K3s
sudo journalctl -u kubelet   # kubeadm
```

The API shows nothing, because the pod never got created.
:::

### Extra reading (optional, not needed to finish today)
- The official task [Create static Pods](https://kubernetes.io/docs/tasks/configure-pod-container/static-pod/) walks through the same idea. Read "Observe static pod behavior". About 15 minutes.

Docs: ds static k3sadv

## Day 5: Requests, priority and preemption
Goal: See how requests drive placement, read `Insufficient cpu` failures, and use PriorityClasses to decide who gets evicted when the node is full.

:::note
**Outside reading needed today: none.** Everything is on this page. The lab fills your node's CPU with idle placeholder pods, so run it when you are not in the middle of other work, and clean up at the end.
:::

### Learn (20 min)

#### The problem: what does "full" mean?
Yesterday's pods were refused because of labels and taints. Today's reason is the plainest one: **the node is full**. But "full" does not mean what you might think. A node can sit at 2% CPU use and still refuse a new pod, because it has been *promised* away.

#### The hotel-booking analogy
A node is a hotel with 4 CPU "rooms". Every pod's **request** is a booking. The scheduler is the receptionist: it adds up the bookings, not the guests actually in the rooms. If the bookings already total 4 rooms, the hotel is "full" even if most rooms are empty because the guests booked and have not arrived. The scheduler does not look at actual usage (`kubectl top`); it looks at requests. That is on purpose: it keeps a promise that every pod can use what it asked for.

```text What the scheduler adds up
allocatable CPU (node capacity minus reserved for system/kubelet)   e.g. 4000m
 - sum of all pods' CPU requests already placed                      e.g. 3700m
 = free for new pods                                                 =  300m
new pod requests 500m -> "Insufficient cpu" -> Pending
```

`kubectl describe node` shows this exactly: a **Capacity** block, an **Allocatable** block (the number that matters), and under **Allocated resources** the request totals.

#### Priority and preemption: the VIP who bumps someone
Sometimes a full hotel must still take an important guest. A **PriorityClass** gives pods a number. When a high-priority pod cannot fit, the scheduler may **preempt**: it picks lower-priority pods on a node, **evicts** them to make room, and places the important pod there. The evicted pods go back to being Pending (if a controller owns them, a replacement is created and waits).

- `value`: the number; higher wins. Pods with no class have priority 0.
- `preemptionPolicy: Never` on the class: pods of this class go to the front of the queue but **never evict** others. They wait politely.
- Two built-in classes, `system-cluster-critical` and `system-node-critical`, protect components like CoreDNS. Never use them for your own apps: you could evict the cluster's own plumbing.

```yaml a PriorityClass and its use
apiVersion: scheduling.k8s.io/v1
kind: PriorityClass
metadata:
  name: high
value: 100000
description: "must run"
---
# in the pod spec:
spec:
  priorityClassName: high
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Allocatable | What a node can offer pods (capacity minus system reservations) |
| Allocated | The sum of requests already promised on the node |
| `Insufficient cpu` / `memory` | The scheduler's reason when requests do not fit |
| PriorityClass | A named priority number for pods |
| Preemption | Evicting lower-priority pods to place a higher-priority one |
| `preemptionPolicy: Never` | Queue priority without the right to evict |

### Do
1. **Park last week's leftovers, then read the node's numbers.** Pods without a priority class have priority 0, which is *below* the `low` class you make in step 2, so the scheduler would evict them before a filler pod. Scale week 3's `many` Deployment to zero for today (Day 6 brings it back):
   ```bash
   cd ~/k8s-lab/phase-02-cka-core/week-04
   kubectl -n capped scale deploy many --replicas=0
   kubectl describe node $NODE | sed -n '/Allocatable/,/System Info/p;/Allocated resources/,/Events/p'
   kubectl get node $NODE -o jsonpath='{.status.allocatable.cpu}{"\n"}'
   ```
   You should see an Allocatable block with `cpu: 4` (cores) and `memory`, and an Allocated resources table such as `cpu 400m (10%)  0 (0%)`. If allocatable is `4` and 400m is requested, about 3600m is free. Write your own free number down. (If `capped` no longer exists, the first command just says so; carry on.)

2. **Create the priority classes first**, so that the filler pods carry the low one from the start:
   ```bash
   kubectl create priorityclass low --value=100 --description="batch"
   kubectl create priorityclass high --value=100000 --description="must run"
   kubectl get priorityclass
   ```
   You should see `low`, `high` and the two built-in `system-...` classes.

3. **Fill the node.** Create a Deployment `filler` with a CPU request that is about 40% of the free CPU you wrote down (for 3600m free, `1400m`; for 7600m free, `3000m`), 3 replicas, priority class `low`. Two pods then fit and the third does not:
   ```bash
   kubectl create deploy filler --image=nginx:stable --replicas=3 $do > filler.yaml
   vim filler.yaml
   ```
   Under the container add `resources: {requests: {cpu: 1400m}}` and under the pod `spec:` add `priorityClassName: low` (use your own number instead of 1400m). Apply and look:
   ```bash
   kubectl apply -f filler.yaml
   kubectl get pods -l app=filler
   kubectl describe pod -l app=filler | grep -m1 -A2 FailedScheduling
   ```
   You should see two pods `Running` and one `Pending`, with an event like `0/1 nodes are available: 1 Insufficient cpu.` Compare with the node's real usage:
   ```bash
   kubectl top node
   ```
   The node is probably nearly idle. The nginx pods are not busy; the node is full of *promises*. That is the lesson of the day.

4. **Trigger preemption.** Write `important.yaml`, a pod `important` with priority class `high` that requests the same CPU as one filler pod (reference solution below). Apply it and watch:
   ```bash
   kubectl apply -f important.yaml
   kubectl get pods -w
   ```
   Within seconds one `filler` pod goes `Terminating`, `important` starts `Running`, and the Deployment's replacement filler pod is `Pending` (the node is full again). Press `Ctrl+C`. Read the evidence:
   ```bash
   kubectl get events --sort-by=.lastTimestamp | grep -i preempt
   ```
   You should see an event like `Preempted by pod <uid> on node <name>` on the victim. A running low-priority pod was evicted because a high-priority pod needed its space.

5. **`preemptionPolicy: Never`.** Make another class that cannot evict, and a second important pod:
   ```bash
   kubectl create priorityclass high-polite --value=90000 --preemption-policy=Never --description="waits politely"
   kubectl run polite --image=nginx:stable $do > polite.yaml
   ```
   Add `priorityClassName: high-polite` and the same CPU request under `spec` / the container, then apply it and check:
   ```bash
   kubectl apply -f polite.yaml
   kubectl get pod polite
   ```
   It stays `Pending` with an `Insufficient cpu` event: it ranks above the fillers in the queue but is not allowed to evict anything. Delete it:
   ```bash
   kubectl delete pod polite
   ```

6. **Break it on purpose: memory.** Compare the message for memory:
   ```bash
   kubectl run bigmem --image=nginx:stable $do > bigmem.yaml
   ```
   Add `resources: {requests: {memory: 500Gi}}` to the container, then apply it and read the event:
   ```bash
   kubectl apply -f bigmem.yaml
   kubectl describe pod bigmem | grep -A2 FailedScheduling
   ```
   You should see `Insufficient memory` (and, because the pod has default priority, `No preemption victims found`). Same idea, different resource. Then clean up everything from today:
   ```bash
   kubectl delete deploy filler; kubectl delete pod important bigmem --ignore-not-found
   kubectl delete priorityclass low high high-polite
   kubectl -n capped scale deploy many --replicas=8
   ```
   The last line puts week 3's break/fix scenario back for Day 6.

7. **Commit.**
   ```bash
   cd ~/k8s-lab && git add . && git commit -m "feat: requests, priority and preemption lab"
   ```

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
          cpu: 1400m
```
```yaml filler.yaml (the parts you add to the generated file)
spec:
  template:
    spec:
      priorityClassName: low
      containers:
        - name: nginx
          image: nginx:stable
          resources:
            requests:
              cpu: 1400m
```
:::

### Check yourself
:::details An idle node shows `Insufficient cpu`. How is that possible?
The scheduler counts requests, not actual usage. If the pods already placed have requested most of the node's allocatable CPU, there is nothing left to promise, however idle the pods are.
:::

:::details What does a PriorityClass change about the scheduling queue, and what about eviction?
Higher-priority pods are scheduled first from the queue, and may preempt (evict) lower-priority running pods to make room. With `preemptionPolicy: Never` it still gets queue priority but never evicts.
:::

:::details Which pods should never get a high PriorityClass you made up?
Nothing of your own should use `system-cluster-critical` or `system-node-critical`, and your ordinary apps should not outrank the cluster's essential components. A made-up very high number is also risky: it can evict anything.
:::

### Extra reading (optional, not needed to finish today)
- The official page [Resource requests and limits of Pod and container](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/#resource-requests-and-limits-of-pod-and-container) is the reference for how requests are counted. About 10 minutes.

Docs: res prio sched

## Day 6 (weekend): Timed scheduling drills and break/fix
Goal: Do scheduling tasks against the clock with only the docs open, and add a scheduling scenario to `drills/`. Allow about 2.5 hours.

:::note
**Outside reading needed today: none for the concepts, which are all on this page.** The timed tasks are meant to be done with the Kubernetes docs open (kubernetes.io), as in an exam, so you will look up YAML blocks there on purpose. Pages to bookmark: "Assigning Pods to Nodes" and "Taints and Tolerations" (both linked under Docs below). Worked answers are in the boxes after the tasks.
:::

### Learn (15 min)

#### Why drills?
Everything this week was understanding. Drills turn understanding into speed. Scheduling tasks are mostly about knowing **where in the YAML a block goes**, and every block exists as a copy-ready example in the docs. The skill is finding the example in seconds, pasting it, and changing the names.

#### The first two commands for any Pending pod
1. `kubectl get pod <name> -o wide`: is it Pending, or has it a node?
2. `kubectl describe pod <name>`: read the Events at the bottom. The `FailedScheduling` line lists every filter that failed and how many nodes each filter removed.

Example, reading a stacked failure: `0/1 nodes are available: 1 node(s) had untolerated taint {team: blue}, 1 node(s) didn't match Pod's node affinity/selector.` That means two things are wrong at once: a taint and a selector. Fix both, not one.

#### Verify outcomes, not commands
After each task, check the **result**: `kubectl get pod -o wide` for the node, `describe` for events, `kubectl get ds` for the number of pods. A task is not done when you typed the command; it is done when the output proves it.

```text Where each block goes (pod spec level unless noted)
nodeSelector:                         # simple label match
affinity:                             # nodeAffinity / podAffinity / podAntiAffinity
tolerations:                          # list of {key, operator, value, effect}
topologySpreadConstraints:            # list
priorityClassName:                    # a string
nodeName:                             # bypasses the scheduler
(for a Deployment/DaemonSet, all of these sit under spec.template.spec)
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Drill | A short task practised against the clock |
| Break/fix scenario | A deliberately broken setup you must diagnose and repair |
| Stacked failure | Two or more independent reasons a pod is Pending |

### Do
1. **Reset.** Clear last session's objects, start a timer for each task, and write each time down.
   ```bash
   kubectl delete ns sched
   kubectl create ns drills && kubectl config set-context --current --namespace=drills
   kubectl get nodes
   ```
   Deleting `sched` removes everything you made this week in that namespace; it may take 30 seconds. Then check there are no leftover labels or taints on the node:
   ```bash
   kubectl describe node $NODE | grep -iE 'taints|labels' -A3
   ```

2. **Task A (4 min):** label the node `tier=gold`, then create a pod `gold` (image `nginx:stable`) that only runs on nodes with that label.

3. **Task B (6 min):** create a Deployment `web` with 2 replicas that must run on nodes where `tier` exists, and prefers nodes with `disktype=ssd`.

4. **Task C (5 min):** taint the node `team=blue:NoSchedule`. Create a pod `blue` that runs on it, and show that a pod without a toleration stays Pending. Then remove the taint.

5. **Task D (6 min):** create a DaemonSet `agent` (image `busybox:stable`, command `sleep infinity`) that also runs on nodes tainted with anything.

6. **Task E (5 min):** create a static pod `audit` (image `busybox:stable`, command `sleep 3600`) on the node, then remove it again.

7. **Task F (4 min):** a pod `stuck` is Pending (create it yourself first with `nodeSelector: {zone: mars}`). Make it run without deleting or editing it.

8. **Write the drills into your repo.** Each task becomes a task file in `drills/scheduling/` and your solution in `drills/solutions/scheduling/`, in the same format as week 3's `01-quota.md`:
   ```markdown drills/scheduling/A-gold.md
   # Task (4 min)
   Label the node tier=gold. Create pod "gold" (nginx:stable) that runs only on nodes with that label.
   # Check
   kubectl get pod gold -o wide shows Running on the node
   ```
   Then write a break/fix scenario for next week, `drills/breakfix/02-pending.md`: someone else's pod is Pending for two stacked reasons, a taint and a selector. Put the commands that create the fault in a `Setup` section, and do **not** run them now: a taint left on your only node would block every new pod next week until the drill is fixed.
   ```markdown drills/breakfix/02-pending.md
   # Task (6 min)
   Pod "ghost" in namespace drills is Pending. Find every reason and make it run, without deleting the pod.
   # Check
   kubectl get pod ghost shows Running
   # Setup (run just before you start the timer)
   kubectl create ns drills
   kubectl -n drills run ghost --image=nginx:stable --overrides='{"spec":{"nodeSelector":{"zone":"mars"}}}'
   kubectl taint nodes $NODE team=red:NoSchedule
   ```

9. **Fix last week's break/fix scenario from memory** (`drills/breakfix/01-quota.md`: namespace `capped`, Deployment `many` stuck at 4 of 8). If you cleaned `capped` up, recreate it first:
   ```bash
   kubectl create ns capped
   kubectl apply -n capped -f ~/k8s-lab/phase-02-cka-core/week-03/limits.yaml
   kubectl -n capped run p1 --image=nginx:stable
   kubectl -n capped create deploy many --image=nginx:stable --replicas=8
   ```
   The fix is to raise `pods` in the quota to `"9"`. Time yourself:
   ```bash
   kubectl -n capped edit quota capped
   ```
   Once `kubectl -n capped get deploy many` shows `8/8`, delete the namespace so its pods stop holding CPU requests on the node (the drill file's `Setup` lines rebuild it):
   ```bash
   kubectl delete ns capped
   ```

10. **Clean up.** End the week with the lab in a known state: leftover pods keep holding CPU requests, and leftover labels or taints change where next week's pods land. Delete the drill namespace (the `Setup` lines in `02-pending.md` recreate it next week), remove what you labelled (errors saying a label does not exist are fine), and point your context back at `default`:
    ```bash
    kubectl delete ns drills --ignore-not-found
    kubectl label node $NODE tier- disktype- zone-
    kubectl config set-context --current --namespace=default
    kubectl describe node $NODE | grep -i taints
    ```
    You should see `Taints: <none>`. If a drill taint is still there, remove it with the same `kubectl taint` command and a `-` on the end. Nothing else from this week is needed later: `sched` and `capped` are already gone.

11. **Write `notes/week-04.md`** with your times, commit, push, open a pull request with what you learned, and merge it:
    ```bash
    cd ~/k8s-lab
    git add . && git commit -m "drill: scheduling tasks A to F" && git push -u origin phase-02/week-04-scheduling
    gh pr create --fill --base main && gh pr merge --merge
    git switch main && git pull
    ```
    If `gh` is not set up, open the pull request on github.com.

:::details Stuck? Reference solutions
```bash
# A
k label node $NODE tier=gold
k run gold --image=nginx:stable $do > gold.yaml
# add under spec: nodeSelector: {tier: gold}, then:
k apply -f gold.yaml

# B
k create deploy web --image=nginx:stable --replicas=2 $do > web.yaml
# add under spec.template.spec, then apply:
#   affinity:
#     nodeAffinity:
#       requiredDuringSchedulingIgnoredDuringExecution:
#         nodeSelectorTerms:
#           - matchExpressions: [{key: tier, operator: Exists}]
#       preferredDuringSchedulingIgnoredDuringExecution:
#         - weight: 50
#           preference:
#             matchExpressions: [{key: disktype, operator: In, values: [ssd]}]
k apply -f web.yaml

# C
k taint nodes $NODE team=blue:NoSchedule
k run blue --image=nginx:stable $do > blue.yaml
# add under spec: tolerations: [{key: team, operator: Equal, value: blue, effect: NoSchedule}], then:
k apply -f blue.yaml
k run plain --image=nginx:stable
k taint nodes $NODE team=blue:NoSchedule-

# D
k create deploy agent --image=busybox:stable $do -- sleep infinity > agent.yaml
# edit: kind: DaemonSet, delete replicas/strategy/status, add under spec.template.spec:
#   tolerations: [{operator: Exists}]
k apply -f agent.yaml

# E
k run audit --image=busybox:stable $do -- sleep 3600 | sudo tee /var/lib/rancher/k3s/agent/pod-manifests/audit.yaml
sudo rm /var/lib/rancher/k3s/agent/pod-manifests/audit.yaml

# F
k run stuck --image=nginx:stable $do > stuck.yaml
# add under spec: nodeSelector: {zone: mars}, then:
k apply -f stuck.yaml
k label node $NODE zone=mars
```
To verify each task, run these and compare with what is described after them:
```bash
k get pod gold stuck -o wide
k get pods -o wide
k get pod blue plain
k get ds agent
k get pods -n default | grep audit       # static pods without a namespace land in default
```
A and F: the pod is `Running` on your node. B: two `web` pods on the node (it has `tier=gold` from task A). C: `blue` is Running while `plain` stays Pending until the taint is removed. D: the DaemonSet's DESIRED equals your node count. E: the mirror pod is `audit-<node>` in the `default` namespace, and it disappears after you delete the file. Task F works without touching the pod because the scheduler retries Pending pods when a node's labels change.
:::

### Check yourself
:::details Which task was slowest, and was it typing, finding the docs page, or thinking?
Your own answer. The usual causes: not remembering which docs page holds the block (bookmark it), mis-indenting the YAML (use `kubectl explain pod.spec.affinity --recursive`), or not reading the FailedScheduling event. Write the fix in `notes/week-04.md`.
:::

:::details In task F, why does labelling the node fix the pod without touching it?
The pod's `nodeSelector` still asks for `zone=mars`. Once a node has that label the filter passes, and the scheduler, which retries Pending pods whenever node labels change, binds it.
:::

:::details What two commands do you run first for any Pending pod?
`kubectl get pod <name> -o wide`, then `kubectl describe pod <name>` and read the `FailedScheduling` event at the bottom.
:::

### Extra reading (optional, not needed to finish today)
- Skim the official [Assigning Pods to Nodes](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/) page once, so you know where its examples are.

Docs: assign taint ds static
